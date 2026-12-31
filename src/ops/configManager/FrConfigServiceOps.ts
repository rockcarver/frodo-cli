import {
  frodo,
  state,
  type FileSetReader,
  type FrodoError,
  type FullService,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { realmList } from '../../utils/configtree/FrConfig';
import { isThere } from '../../utils/configtree/TreeLinks';
import { realmFolderOf } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownIdInSingleQuotes,
} from '../../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../FileSetRuns';
import {
  nothingSeenOfFiles,
  readerOfFiles,
  withoutEmptyFolders,
  type FilesSeen,
} from '../FlatFileNarrowing';
import {
  asObject,
  leftAloneWords,
  type JsonObject,
} from '../ObjectFolderNarrowing';
import {
  mayHaveFailedTheNamed,
  nothingSeenOfSelection,
  selectionOutcomes,
  type SelectionSeen,
} from '../SelectedObjects';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { getWorkingDirectory } = frodo.utils;
const { deleteFullService, getFullServices } = frodo.service;
const { DEFAULT_REALM_KEY } = frodo.utils.constants;

/** The services that `pull services` never exports and that a delete of all services leaves alone. */
export const EXCLUDE_SERVICES = ['DataStoreService'];

/**
 * The service that the library names in the error it throws when it cannot read a service.
 * @param {unknown} error the nested error of one service that could not be read
 * @returns {string | undefined} the service id, or undefined if the message has another shape
 */
function readServiceNameOf(error: unknown): string | undefined {
  return (error as Error)?.message?.match(/ service '(.+)'$/)?.[1];
}

/**
 * The services of the realms: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullServicesConfig`, `pushServicesConfig`), run through
 * `pullIntoFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two commands
 * and the steps of `pull all`, `pull all-static` and `push all-static` call. A service is the file
 * `realms/<realm folder>/services/<name>.json`, and its next descendents are the files of the folder of the same name,
 * `realms/<realm folder>/services/<name>/<descendent>.json`. The id of a service is the `_type._id` that its JSON holds, never the
 * name of its file (the `_id` of a service is empty in the answer of the tenant). A push that names a service asks the library
 * for it (its selector), which reads the files and writes that service. A pull that names a service narrows what the library
 * gives instead (it keeps the file of the named service and the folder of its descendents): the selector of the library reads
 * only that one service, which would be other requests than the ones of a pull of all services that the command has always sent.
 */

// The folder of a sub-realm is a path (`alpha/sub`). No part of it below the first is taken for `services`: a folder of next
// descendents, `services/<name>`, could be taken for the folder of the services of a realm otherwise.
const REALM_FOLDER = String.raw`[^/]+(?:/(?!services(?:/|$))[^/]+)*`;

/** The folder of the services of one realm in the file set of the library: `realms/<realm folder>/services`. */
const SERVICES_FOLDER = new RegExp(`^realms/(${REALM_FOLDER})/services$`);

/** The file of a service in the file set of the library (a next descendent is in a folder below it). */
const SERVICE_FILE = new RegExp(
  `^realms/${REALM_FOLDER}/services/[^/]+\\.json$`
);

/** The folder of the services that a file is in or below. */
const SERVICES_OF_FILE = new RegExp(`^(realms/${REALM_FOLDER}/services)/`);

/** The realm that a command names, or undefined for every realm (the default realm key is no name). */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

/**
 * The id of the service that a JSON holds: the id of its type.
 * @param {JsonObject | undefined} service what the JSON of a service holds
 * @returns {string | undefined} the `_type._id`, or undefined when the JSON holds none that is a text
 */
function typeIdOf(service: JsonObject | undefined): string | undefined {
  const id = asObject(service?._type)?._id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * What a pull gave, cut down to the one service that was named: its file, the files of its next descendents, the findings about
 * its id and the findings about the realm (a realm that cannot be read may have been the one that holds the service).
 * @param {PullResult} pulled what the library gave for the realm
 * @param {string} realmFolder the folder of the realm that was pulled
 * @param {string} name the id of the service that was named (`_type._id`)
 * @returns {PullResult} the files and the findings of that service
 */
function narrowedServicesPull(
  pulled: PullResult,
  realmFolder: string,
  name: string
): PullResult {
  // the file of the service without its `.json`: the folder of its next descendents has this name
  const bases = pulled.fileSet.files
    .filter((file) => {
      if (!SERVICE_FILE.test(file.path)) return false;
      // the text of a pull is read as it is: the `\\${` that it holds for a `${` is a valid JSON string, and an id never holds one
      try {
        return typeIdOf(asObject(JSON.parse(file.content))) === name;
      } catch {
        return false;
      }
    })
    .map((file) => file.path.slice(0, -'.json'.length));
  return {
    fileSet: {
      files: pulled.fileSet.files.filter((file) =>
        bases.some(
          (base) =>
            file.path === `${base}.json` || file.path.startsWith(`${base}/`)
        )
      ),
      ownedFolders: pulled.fileSet.ownedFolders,
    },
    findings: pulled.findings.filter(
      (finding) =>
        finding.id === undefined ||
        finding.id === realmFolder ||
        finding.id === `${realmFolder}/${name}` ||
        finding.id.startsWith(`${realmFolder}/${name}/`)
    ),
  };
}

/**
 * Export all services to separate files in fr-config-manager format. Every service (and every file of its next descendents) is
 * one operation of the run: a service that cannot be pulled is a finding of the library, printed and named in the one summary,
 * and the other services of the realm and the other realms are still written. `DataStoreService` is never written.
 * Any failure of a pull of a named service fails the command whatever `allowFailures` says: no realm has it, a realm
 * cannot be read, it cannot be read or written, or the library refuses it or one of its next descendents.
 * @param {string} realm The realm to export services from
 * @param {string} name The name of the service to export
 * @param {boolean} allowFailures true to succeed although some services could not be exported (the failures are still summarised)
 * @returns {Promise<boolean>} false if a named service is not delivered, the realms cannot be listed, or a service cannot be read or exported (unless failures are allowed and no service is named). No services when none was named is a success.
 */
export async function configManagerExportServices(
  realm?: string,
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    const named = namedRealm(realm);
    const realms = named !== undefined ? [named] : await realmList();
    // the one service that is asked for is not forgiven
    const run = new OperationRun({
      unit: 'service',
      allowFailures: allowFailures && !name,
    });
    let exported = 0;
    // a pull that threw is printed already, and fails the command whatever `allowFailures` says
    let pullThrew = false;
    for (const current of realms) {
      // the root realm of a Cloud tenant has no services: nothing is asked for it
      if (
        current === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        continue;
      }
      let realmFolder: string | undefined;
      try {
        realmFolder = realmFolderOf(current);
      } catch {
        // the realm is no name of a folder: the library refuses it, and nothing of it is written
        realmFolder = undefined;
      }
      const done = await pullIntoFolder(
        async () => {
          let pulled = await frodo.service.pullServicesConfig(current);
          if (name && realmFolder !== undefined) {
            pulled = narrowedServicesPull(pulled, realmFolder, name);
          }
          exported += pulled.fileSet.files.filter((file) =>
            SERVICE_FILE.test(file.path)
          ).length;
          return withoutEmptyFolders(pulled);
        },
        'services',
        run
      );
      if (done === undefined) pullThrew = true;
    }
    if (exported === 0 && !run.hasFailures && !pullThrew) {
      if (name) {
        printMessage(`Service '${name}' not found.`, 'error');
        return false;
      }
      printMessage('No services found to export.');
      return true;
    }
    return run.finish() && !pullThrew;
  } catch (error) {
    printError(error, 'Service export failed');
  }
  return false;
}

/**
 * The reader that a push of the services is given: for the folder of the services of each realm that is listed, the reader of
 * the working directory, with what it met kept in a record of its own. The library selects the service that was named, so the
 * reader leaves nothing out: it refuses a file of the named service (of any service, when none is named) whose id another file
 * holds too, and lists a link that cannot be followed as a folder. A folder of next descendents without the file of its service
 * holds no service that was named.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {((service: JsonObject) => boolean) | undefined} isNamed says for the JSON of a service whether it is the service that was named
 * @param {SelectionSeen} selection where the reader tells which files hold the named service and which another one
 * @param {FilesSeen[]} seen where a record of each folder that was listed is put
 * @returns {FileSetReader} the reader for the library
 */
function readerOfServices(
  reader: FileSetReader,
  isNamed: ((service: JsonObject) => boolean) | undefined,
  selection: SelectionSeen,
  seen: FilesSeen[]
): FileSetReader {
  const { isLinkThatCannotBeFollowed } = pushSurroundings();
  const folders = new Map<string, FileSetReader>();
  const choose =
    isNamed === undefined
      ? undefined
      : (service: JsonObject) => ({ keep: true, found: isNamed(service) });
  return {
    readFile: (filePath) => {
      const folder = SERVICES_OF_FILE.exec(filePath)?.[1];
      return (
        folder === undefined ? reader : (folders.get(folder) ?? reader)
      ).readFile(filePath);
    },
    listDirectory: async (listed) => {
      if (!SERVICES_FOLDER.test(listed)) return reader.listDirectory(listed);
      const met = { ...nothingSeenOfFiles(), ...selection };
      seen.push(met);
      const scoped = readerOfFiles(
        reader,
        listed,
        choose,
        met,
        pushSurroundings().fill,
        {
          // the `_id` of a service is empty: a service is the id of its type, and two files that hold one are both refused
          idProperty: '_type._id',
          refusesSharedId: isNamed,
        }
      );
      folders.set(listed, scoped);
      const listing = await scoped.listDirectory(listed);
      if (listing === undefined) return listing;
      // a link that cannot be followed is listed as a folder, so that the library lists it and the reader fails it with the words of
      // the link: listed as a name that is not a folder, the folder of the next descendents of a service would be skipped, with
      // exit code 0 and nothing said
      const entries = await Promise.all(
        listing.map(async (entry) => {
          if (entry.isDirectory || entry.name.endsWith('.json')) return entry;
          try {
            return (await isLinkThatCannotBeFollowed(`${listed}/${entry.name}`))
              ? { ...entry, isDirectory: true }
              : entry;
          } catch {
            return entry;
          }
        })
      );
      const files = new Set(
        entries
          .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
          .map((entry) => entry.name.slice(0, -'.json'.length))
      );
      for (const entry of entries) {
        if (entry.isDirectory && !files.has(entry.name)) {
          selection.ofAnother.add(`${listed}/${entry.name}`);
        }
      }
      return entries;
    },
  };
}

/**
 * Import all services from disk in fr-config-manager format. Every realm directory under realms/ is visited, the directory
 * 'root' as the '/' realm, and the root realm is left out on cloud deployments.
 * Every service is one operation of the run: a service that cannot be imported is reported and does not stop the others, and one
 * summary names the services that failed (the library writes each service with its own request, and then each of its next
 * descendents). The realms are written in the order of the names of their folders. A service that is named is selected by the
 * library, and a service that no file holds fails the command whatever `allowFailures` says.
 * @param {string} name optional service name to import, imports all services if omitted
 * @param {string} realm option realm to import services to
 * @param {boolean} allowFailures true to succeed although some services could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} false if the realms folder or a named service does not exist, or a service cannot be read or imported (unless failures are allowed). No services when none was named is a success.
 */
export async function configManagerImportServices(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing services...'
  );
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    if (!isThere(realmsDir)) {
      stopProgressIndicator(
        indicatorId,
        `Realms folder not found: ${realmsDir}`,
        'fail'
      );
      return false;
    }

    const named = namedRealm(realm);
    const selected = name || undefined;
    const isNamed =
      selected === undefined
        ? undefined
        : (service: JsonObject) => typeIdOf(service) === selected;
    const run = new OperationRun({
      unit: 'service',
      allowFailures: allowFailures && selected === undefined,
    });
    const seen: FilesSeen[] = [];
    const selection = nothingSeenOfSelection();
    const leftOut: string[] = [];
    let outcomes: PushOutcome[] = [];
    const succeeded = await pushIntoFolder(
      async (folderReader) => {
        // the root realm of a Cloud tenant is never pushed: the library leaves it out, with a folder for it or without
        const pushed = await frodo.service.pushServicesConfig(
          readerOfServices(
            // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
            namingLinkedFolders(folderReader, 'realms'),
            isNamed,
            selection,
            seen
          ),
          named,
          selected === undefined ? undefined : { id: selected },
          // the realms in the order of their folders, the order in which a push of every realm has always written them
          'folder-name'
        );
        outcomes =
          selected === undefined
            ? pushed
            : selectionOutcomes(pushed, selection, leftOut);
        return outcomes;
      },
      'services',
      run
    );
    if (succeeded === undefined) {
      stopProgressIndicator(indicatorId, 'Service import failed.', 'fail');
      return false;
    }
    for (const left of leftOut) {
      printMessage(leftAloneWords(printable(left), 'service'), 'warn');
    }
    if (selected === undefined) {
      if (!seen.some((met) => met.files > 0) && !run.hasFailures) {
        stopProgressIndicator(
          indicatorId,
          `No services found to import in ${realmsDir}`,
          'success'
        );
        return true;
      }
    } else if (
      !seen.some((met) => met.found) &&
      !mayHaveFailedTheNamed(outcomes, selection)
    ) {
      stopProgressIndicator(
        indicatorId,
        `Service '${selected}' not found in ${realmsDir}`,
        'fail'
      );
      // the files of other services that cannot be used are summarised
      run.finish();
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? 'Service import completed with failures.'
        : 'Service import completed.',
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, 'Service import failed.', 'fail');
    printError(error, 'Error importing services');
  }
  return false;
}

/**
 * What a realm commonly depends on, for the services that are known for it: what goes with the
 * service when it is deleted, in a few words. A delete of all services says so for each of them in
 * its plan and a named delete says so after it ran. AM accepts the deletion of every one of them, and
 * nothing in the library says what uses a service, so this is a hint and not a refusal. The effects are
 * those that the documentation of the platform or the recordings of the services describe (the identity
 * stores that go with `id-repositories` are known from recordings); none was observed by this command.
 */
const REALM_SERVICE_NOTES: Record<string, string> = {
  'id-repositories': 'the identity stores of the realm go with it',
  'oauth-oidc':
    'the OAuth 2.0 provider of the realm, with its endpoints, goes with it',
  SocialIdentityProviders:
    'every social identity provider of the realm goes with it',
  email: 'the sender address and the mail transports of the realm go with it',
  pingOneWorkerService: 'the PingOne connection of the realm goes with it',
  selfServiceTrees:
    'the choice of the journey that runs each self-service flow goes with it',
  session: 'the session settings of the realm go with it',
  baseurl: 'the way the base URL of the realm is generated goes with it',
  validation: 'the list of the valid goto URLs of the realm goes with it',
  DataStoreService:
    'pull services never exports what it holds, so push services cannot bring it back',
};

/** The note of a service that a realm commonly depends on, or undefined. */
function noteOf(id: string): string | undefined {
  return Object.hasOwn(REALM_SERVICE_NOTES, id)
    ? REALM_SERVICE_NOTES[id]
    : undefined;
}

/** The sentence about a service that a realm commonly depends on, for a delete that names it, or undefined. */
function dependsLine(id: string): string | undefined {
  const note = noteOf(id);
  return note
    ? `Service '${id}' is one that a realm commonly depends on: ${note}.`
    : undefined;
}

/** One service of a realm that the delete would try, as the realm listed it. */
type ServiceToDelete = {
  realm: string;
  /** The id the realm lists: `service._type._id`, the key that `pull services` uses. */
  id: string;
  /** The next descendents that go with it, as `<type>/<id>`, written out. */
  descendents: string[];
  /** The next descendents whose type or id is not a plain name, as `<type>/<id>`, written out. */
  unsafeDescendents: string[];
};

/** What the library gave back for the services of one realm. */
type RealmRead = {
  realm: string;
  services: FullService[];
  /** The services that could not be read: they are not deleted. */
  unreadable: { id: string; reason: string; error: FrodoError }[];
  /** Why the services of the realm could not be listed, when they could not. */
  failure?: string;
};

/**
 * Reads the services of a realm the way `pull services` does (every service with its next
 * descendents, the services that Cloud does not offer left out). A service that cannot be read does
 * not stop the others: it is reported and not deleted.
 * @param {string} realm the realm
 * @returns {Promise<RealmRead>} the services, the ones that could not be read, or why none could be listed
 */
async function readServicesOfRealm(realm: string): Promise<RealmRead> {
  state.setRealm(realm);
  const unreadable: RealmRead['unreadable'] = [];
  try {
    const services = await getFullServices(false, (error?: FrodoError) => {
      if (!error) return;
      unreadable.push({
        id: readServiceNameOf(error) ?? 'a service',
        reason: causeOf(error),
        error,
      });
    });
    return { realm, services, unreadable };
  } catch (error) {
    printError(
      error,
      `Error reading the services of realm '${printable(realm)}'`
    );
    return { realm, services: [], unreadable, failure: causeOf(error) };
  }
}

/** The id that a realm lists for a service: a text, so that an id of another shape is refused as a name and not as a crash. */
const listedIdOf = (service: FullService): string =>
  String(service?._type?._id ?? '');

/** What a service of the realm is, for the delete: its id, and its next descendents with the ones that are not plain names apart. */
function toDeleteOf(realm: string, service: FullService): ServiceToDelete {
  const descendents: string[] = [];
  const unsafeDescendents: string[] = [];
  for (const descendent of service.nextDescendents ?? []) {
    const type = String(descendent?._type?._id ?? '');
    const id = String(descendent?._id ?? '');
    const shown = printable(`${type}/${id}`);
    descendents.push(shown);
    if (!isPlainName(type) || !isPlainName(id)) unsafeDescendents.push(shown);
  }
  return { realm, id: listedIdOf(service), descendents, unsafeDescendents };
}

/** The realm as a summary names it: the root realm is `root`, as everywhere in the group. */
const realmNameInRun = (realm: string): string =>
  realm === '/' ? 'root' : printable(realm);

/** What a service is called in the summary of a run: `alpha/email`, `root/session` for the root realm. */
const nameInRun = (realm: string, id: string): string =>
  `${realmNameInRun(realm)}/${printable(id)}`;

/** The line with which the command refuses a listed service whose own id is not a plain name. */
const notPlainServiceLine = (realm: string, id: string): string =>
  `Service ${shownIdInSingleQuotes(id)} is listed in realm '${printable(realm)}' with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no delete request was sent for it.`;

/** Why a service is not deleted: something it names is not a plain name. */
type Refusal = {
  /** The service, as the summary names it: `<realm>/<service>`. */
  name: string;
  /** The reason, as the summary gives it. */
  reason: string;
  /** One line for each id that is not a plain name. */
  messages: string[];
  /** The ids that are not plain names, as `<realm>/<service>` or `<realm>/<service>/<type>/<id>`. */
  listed: string[];
};

/**
 * What stops a service from being deleted without sending an id that names another object: its own id that
 * is not a plain name, or a next descendent whose type or id is not. The service is one failure of the run,
 * named `<realm>/<service>`, however many of its next descendents are such; each of them has a line of its own.
 * @param {ServiceToDelete} target the service
 * @returns {Refusal | undefined} why it is refused, or undefined if the service can be deleted
 */
function refusalOf(target: ServiceToDelete): Refusal | undefined {
  const name = nameInRun(target.realm, target.id);
  if (!isPlainName(target.id)) {
    return {
      name,
      reason: 'its id is not a plain name',
      messages: [notPlainServiceLine(target.realm, target.id)],
      listed: [name],
    };
  }
  const unsafe = target.unsafeDescendents;
  if (unsafe.length === 0) return undefined;
  const many = unsafe.length > 1;
  return {
    name,
    reason: `its next descendent${many ? 's' : ''} ${unsafe.join(', ')} ${many ? 'have' : 'has'} a type or an id that is not a plain name`,
    messages: unsafe.map(
      (descendent) =>
        `Next descendent '${descendent}' of service '${printable(target.id)}' is listed in realm '${printable(target.realm)}' with a type or an id that is not a plain name (${PLAIN_NAME_RULE}): the service is not deleted, and no delete request was sent for it.`
    ),
    listed: unsafe.map((descendent) => `${name}/${descendent}`),
  };
}

/** `1 service` or `3 services`. */
const countOf = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * What a delete of all services would do, as the text of a plan or of a dry run: how many services
 * in which realms, each service with the number of its next descendents and, for the ones that a
 * realm commonly depends on, what goes with them.
 * @param {ServiceToDelete[][]} byRealm what would be deleted, one list for each realm that has any
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @returns {string[]} the lines
 */
function bulkPlanLines(
  byRealm: ServiceToDelete[][],
  asPlan: boolean
): string[] {
  const total = byRealm.reduce((sum, services) => sum + services.length, 0);
  const realms = byRealm.map((services) => services[0].realm);
  const what = `${countOf(total, 'service')} in ${countOf(realms.length, 'realm')} (${realms.map(printable).join(', ')}) would be deleted, each with its next descendents.`;
  const lines = [
    asPlan ? `Plan: ${what}` : `Dry run: nothing is deleted. ${what}`,
  ];
  for (const services of byRealm) {
    lines.push(
      `  Realm '${printable(services[0].realm)}' (${countOf(services.length, 'service')}):`
    );
    for (const service of services) {
      const note = noteOf(service.id);
      lines.push(
        `    - ${printable(service.id)}${service.descendents.length > 0 ? ` (${countOf(service.descendents.length, 'next descendent')})` : ''}${note ? `: ${note}` : ''}`
      );
    }
  }
  return lines;
}

/**
 * Delete one service of a realm by id, or all services of the selected realms: what
 * `pull services` covers (every realm service that the realm lists and reads, except
 * `DataStoreService`, which it never exports). Global services are not touched. Skips the root
 * realm on Cloud deployments.
 *
 * The services of a realm are read the way `pull services` reads them. A named service is looked up
 * in that list (an exact, case-sensitive match on the id the realm lists) and the LISTED id is what is
 * deleted: the text of the command line never reaches a request, so it cannot be anything but an id. An
 * id that the realm lists for a service, or a type or an id of one of its next descendents, that is not a
 * plain name is never deleted: no delete request is sent for it. The library does not read a listed service id that
 * is not a plain id either, so such a service is one that could not be read; a named delete of it is refused with the
 * same line as when the service could be read, and `allowFailures` does not change that. A service that other objects
 * use is not refused: nothing in the library says what uses a service, so the plan and the messages say
 * which services a realm commonly depends on and what goes with them.
 *
 * Every service is one operation, named `<realm>/<service>`: one that cannot be read or deleted does
 * not stop the others, and the command ends with one summary and the answer to "did it succeed". A
 * named delete counts only the service that was named: another service of the realm that cannot be
 * read is a warning. A dry run reads and deletes nothing, and says what would be deleted and which
 * failures it would have.
 * @param {string} id Exact id of the service, for example `email`. A named delete needs a realm. An empty id is an error, never "all".
 * @param {string} realm Realm to process. Omit to process every realm of the tenant.
 * @param {boolean} dryRun Show what would be deleted without deleting anything.
 * @param {boolean} allowFailures Keep the result true when a service could not be read or deleted, or the services of a realm could not be listed. A named service that is not there is not a failure that it can turn into success.
 * @param {object} options `plan`: the dry run of a delete of all services is the plan that is shown before a question, so its text says plan and not dry run
 * @param {boolean} options.plan true for the plan shown before a question
 * @param {Function} [options.keep] for a delete of all services, why a service is kept (a preset): it is named and not deleted, and that is no failure
 * @returns {Promise<boolean>} False if the arguments are refused, the realms cannot be listed, a named service is not there or its id, or the type or id of one of its next descendents, is not a plain name, or, unless failures are allowed, a service or the services of a realm could not be read or deleted. Nothing to delete is a success.
 */
export async function configManagerDeleteServices(
  id?: string,
  realm?: string,
  dryRun = false,
  allowFailures = false,
  {
    plan = false,
    keep,
  }: {
    plan?: boolean;
    keep?: (serviceId: string) => string | undefined;
  } = {}
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty id must never select every service
  if (id !== undefined && id.trim() === '') {
    printMessage(
      'The service id (-i) must not be empty. To delete all services, use -a.',
      'error'
    );
    return false;
  }
  const concreteRealm =
    realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;
  if (id !== undefined && !concreteRealm) {
    printMessage(
      'The -i, --service-id option requires a realm argument to be specified.',
      'error'
    );
    return false;
  }
  // the realm is set for each realm below; the caller (the question of the bulk-delete guard names
  // the realm) must find it as it was
  const realmBefore = state.getRealm();
  try {
    let realms: string[];
    try {
      realms = concreteRealm ? [concreteRealm] : await realmList();
    } catch (error) {
      printError(error, 'Error reading realms');
      return false;
    }
    if (realms.length === 0) {
      printMessage('No realms found to delete services from.', 'warn');
      return true;
    }
    // a realm that is refused, or whose services could not be listed, is one failed operation, like any other
    const run = new OperationRun({ unit: 'service', allowFailures });
    const reads: RealmRead[] = [];
    let realmsRefused = 0;
    for (const currentRealm of realms) {
      if (
        currentRealm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        printMessage('The root realm (/) is skipped on a Cloud tenant.');
        continue;
      }
      // the tenant names the realm: it is a realm name, never a path (`pull services` asks the same)
      if (
        run.deriveOrFail(
          `realm ${currentRealm}`,
          () => realmFolderOf(currentRealm),
          'Its services are not deleted.'
        ) === undefined
      ) {
        realmsRefused++;
        continue;
      }
      reads.push(await readServicesOfRealm(currentRealm));
    }

    // a named delete of a listed id that is not a plain name is refused, whatever `--allow-failures` says, also when the
    // library could not read it (it refuses such an id before it sends a request)
    let namedRefused = false;
    for (const read of reads) {
      if (read.failure !== undefined) {
        run.recordFailure(`realm ${realmNameInRun(read.realm)}`, read.failure);
      }
      for (const unread of read.unreadable) {
        if (id !== undefined && unread.id !== id) {
          // a named delete is about the service that was named: another one that cannot be read is no failure of it
          printMessage(
            `Service '${printable(unread.id)}' of realm '${printable(read.realm)}' could not be read, and was not named: ${unread.reason}`,
            'warn'
          );
          continue;
        }
        // a kept service is not deleted, so that it cannot be read is no failure of this delete
        if (id === undefined && keep?.(unread.id) !== undefined) continue;
        if (id !== undefined && !isPlainName(id)) {
          printMessage(notPlainServiceLine(read.realm, id), 'error');
          namedRefused = true;
          continue;
        }
        printError(unread.error);
        run.recordFailure(nameInRun(read.realm, unread.id), unread.reason);
      }
    }
    if (namedRefused) return false;

    // what the realm lists, by realm: a named delete takes the one service, a delete of all what
    // `pull services` covers
    const selected = reads.map((read) => {
      if (id === undefined && keep) {
        for (const serviceId of [
          ...read.services.map(listedIdOf),
          ...read.unreadable.map((unread) => unread.id),
        ]) {
          const reason = keep(serviceId);
          if (reason !== undefined) {
            printMessage(
              `Keeping service '${printable(serviceId)}' in realm '${printable(read.realm)}': ${reason}.`
            );
          }
        }
      }
      const listed = read.services.filter(
        (service) =>
          (id === undefined &&
            !EXCLUDE_SERVICES.includes(listedIdOf(service)) &&
            keep?.(listedIdOf(service)) === undefined) ||
          (id !== undefined && listedIdOf(service) === id)
      );
      return {
        read,
        toDelete: listed.map((service) => toDeleteOf(read.realm, service)),
      };
    });
    const found = selected.flatMap((entry) => entry.toDelete);

    if (id !== undefined) {
      const target = found[0];
      if (!target) {
        const reported =
          realmsRefused > 0 ||
          reads.some(
            (read) =>
              read.failure !== undefined ||
              read.unreadable.some((unread) => unread.id === id)
          );
        // a named service that is not there fails the command whatever `--allow-failures` says
        if (!reported) {
          printMessage(
            `Service '${printable(id)}' not found in realm '${printable(concreteRealm as string)}'.`,
            'error'
          );
          return false;
        }
        return run.finish();
      }
      const refusal = refusalOf(target);
      if (refusal) {
        for (const message of refusal.messages) printMessage(message, 'error');
        return false;
      }
      const depends = dependsLine(target.id);
      if (dryRun) {
        printMessage(
          [
            `Dry run: Deleting service '${printable(target.id)}' in realm '${printable(target.realm)}'.`,
            ...(target.descendents.length > 0
              ? [
                  `  Next descendents that go with it: ${target.descendents.join(', ')}`,
                ]
              : []),
            ...(depends ? [`  ${depends}`] : []),
          ].join('\n')
        );
        return run.finish();
      }
    } else {
      for (const { read, toDelete } of selected) {
        if (
          toDelete.length === 0 &&
          read.failure === undefined &&
          read.unreadable.length === 0
        ) {
          printMessage(
            `No services found to delete in realm '${printable(read.realm)}'.`,
            'warn'
          );
        }
      }
      if (dryRun) {
        // the failures that a real run would have are the failures of the dry run: it says how it would end
        const blocked: string[] = [];
        const deletable = selected
          .map(({ toDelete }) =>
            toDelete.filter((service) => {
              const refusal = refusalOf(service);
              if (refusal) {
                run.recordFailure(refusal.name, refusal.reason);
                blocked.push(...refusal.listed);
              } else {
                run.recordSuccess();
              }
              return refusal === undefined;
            })
          )
          .filter((services) => services.length > 0);
        const lines =
          deletable.length > 0 ? bulkPlanLines(deletable, plan) : [];
        if (blocked.length > 0) {
          lines.push(
            `  These listed ids (of a service, or of a next descendent that goes with it) are not plain names (${PLAIN_NAME_RULE}). No delete request would be sent for them, the service would not be deleted, and it would count as one failed delete: ${blocked.join(', ')}.`
          );
        }
        const dataStore = reads.filter((read) =>
          read.services.some((service) =>
            EXCLUDE_SERVICES.includes(listedIdOf(service))
          )
        );
        if (dataStore.length > 0) {
          lines.push(
            `  ${EXCLUDE_SERVICES.join(', ')} is never deleted by a delete of all services.`
          );
        }
        if (lines.length > 0) printMessage(lines.join('\n'));
        const ended = run.finish();
        // the plan before a question: the question is not asked, and the user is told why and what is left
        if (plan && blocked.length > 0) {
          printMessage(
            `Nothing was asked and nothing was deleted: a delete of all services stops at a plan with ids that are not plain names (${blocked.join(', ')}). With -y the other services are deleted and the ones named here count as failed; with -i one service is deleted.`,
            'error'
          );
        }
        return ended;
      }
    }

    for (const target of found) {
      const refusal = refusalOf(target);
      if (refusal) {
        for (const message of refusal.messages) printMessage(message, 'error');
        run.recordFailure(refusal.name, refusal.reason);
        continue;
      }
      state.setRealm(target.realm);
      try {
        await deleteFullService(target.id);
        run.recordSuccess();
        printMessage(
          `Deleted service '${printable(target.id)}' in realm '${printable(target.realm)}'${target.descendents.length > 0 ? ` (with next descendents: ${target.descendents.join(', ')})` : ''}.`
        );
        const depends = dependsLine(target.id);
        if (id !== undefined && depends) printMessage(depends, 'warn');
      } catch (error) {
        printError(
          error,
          `Error deleting service '${printable(target.id)}' in realm '${printable(target.realm)}'`
        );
        run.recordFailure(nameInRun(target.realm, target.id), causeOf(error));
      }
    }
    return run.finish();
  } finally {
    state.setRealm(realmBefore);
  }
}
