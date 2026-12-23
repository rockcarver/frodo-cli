import fs from 'fs';
import {
  frodo,
  state,
  type CircleOfTrustSkeleton,
  type FileSetEntry,
  type FileSetReader,
  type PullFinding,
  type PullResult,
  type Saml2ExportInterface,
  type Saml2ProviderSkeleton,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import {
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ops/ApplicationOwnedObjects';
import {
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../ops/FileSetRuns';
import { asObject, scannedEntry } from '../ops/ObjectFolderNarrowing';
import { causeOf } from '../utils/advice/ErrorCause';
import {
  escapePlaceholders,
  realmList,
  replaceAllInJson,
} from '../utils/configtree/FrConfig';
import {
  isOneSafeSegment,
  nameInFolder,
  objectFilePath,
  pulledFilePath,
  PulledPaths,
  realmFolderOf,
} from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import type { ApplicationLayoutDecision } from '../utils/settings/TreeLayout';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';

const { getFilePath, saveJsonToFile, readJsonFile, getWorkingDirectory } =
  frodo.utils;
const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;
const { exportSaml2Provider, importSaml2Providers } =
  frodo.saml2.entityProvider;
const { exportCircleOfTrust, importCirclesOfTrust } =
  frodo.saml2.circlesOfTrust;

/**
 * Write one circle of trust in config-manager format:
 * `realms/<realm>/realm-config/saml/COT/<id>.json`. Shared by `pull saml` and
 * by the commands that pull a circle of trust because an application uses it.
 * @param {string} cotId id of the circle of trust
 * @param {string} realm the realm of the circle of trust (`/` is written as `root`); it must be the current realm of the state
 * @param {PulledPaths} pulledPaths Optional. The files of this pull, to refuse a file that another one replaces on a file system that ignores case
 * @throws {Error} if the realm or the id is not a name that a file can have
 * @throws {FrodoError} if the circle of trust cannot be read or its file cannot be written
 */
export async function exportCircleOfTrustToFile(
  cotId: string,
  realm: string,
  pulledPaths?: PulledPaths
): Promise<void> {
  // the tenant names the realm and the circle of trust: each is one name here, never a path
  const realmDir = realmFolderOf(realm);
  const fileName = nameInFolder(cotId);
  if (pulledPaths) pulledPaths.owner = cotId;
  const cotResult = await exportCircleOfTrust(cotId);
  const fileDirectory = `realms/${realmDir}/realm-config/saml/COT`;
  saveJsonToFile(
    cotResult.saml.cot[cotId],
    getFilePath(
      pulledFilePath(`${fileDirectory}/${fileName}.json`, pulledPaths),
      true
    ),
    false,
    true
  );
}

/**
 * Read one SAML provider in the shape of the files of config-manager: the
 * configuration of the hosted or remote provider and its metadata. Placeholders
 * in the content are escaped (`${` stays literal), as `pull saml` does.
 * @param {string} entityId entity id of the provider
 * @returns {Promise<{ location: 'hosted' | 'remote'; config: Saml2ProviderSkeleton; metadata: string }>} where the provider lives, its configuration and its metadata
 * @throws {FrodoError} if the provider cannot be exported, or is neither hosted nor remote
 */
export async function readSamlProviderForFile(entityId: string): Promise<{
  location: 'hosted' | 'remote';
  config: Saml2ProviderSkeleton;
  metadata: string;
}> {
  const result = escapePlaceholders(
    await exportSaml2Provider(entityId, { deps: false })
  );
  const hosted = Object.values(result.saml.hosted);
  const remote = Object.values(result.saml.remote);
  if (hosted.length === 0 && remote.length === 0) {
    throw new Error(
      `SAML provider ${entityId} is neither a hosted nor a remote provider.`
    );
  }
  const metadata = Object.values(result.saml.metadata)[0];
  return {
    location: hosted.length > 0 ? 'hosted' : 'remote',
    config: (hosted.length > 0
      ? hosted[0]
      : remote[0]) as Saml2ProviderSkeleton,
    metadata: Array.isArray(metadata) ? metadata.join('\n') : metadata,
  };
}

/**
 * What the library says of a named object that is not there: of a provider that the realm does not
 * hold, and of a read that the tenant answers with 404 (a circle of trust that it does not hold, a
 * realm that is not there). The command says it in its own words.
 */
const NOT_THERE = [
  'the realm has no object with this id',
  'it could not be read from the tenant (HTTP 404)',
];

/** One provider of a config file: its entity id, the name of its file and what to replace in it. */
interface ProviderEntry {
  entityId: string;
  fileName?: string;
  replacements?: { search: string | RegExp; replacement?: string }[];
}

/**
 * The providers of a realm that a pull reads: every one of them (neither member), the ones with
 * these entity ids, or those of the entries of a config file.
 */
interface ProvidersToPull {
  ids?: string[];
  entries?: ProviderEntry[];
}

/**
 * The providers of the current realm that this command pulls: in a tree that uses the application
 * layout ([one folder per application](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)) a provider that an application owns is named and left out, which is
 * not a failure. A realm whose applications, or providers, cannot be read is one failed operation.
 * @param {OperationRun} run the run of the command
 * @param {string} realm the realm, which is the current one of the state
 * @param {string} realmDir the folder of the realm
 * @param {ProviderEntry[] | undefined} entries the providers that were asked for; every one of the realm if left out
 * @param {OwnedObjects | undefined} owned who owns what, if the tree keeps what an application owns in its folder
 * @returns {Promise<ProvidersToPull | undefined>} what to pull, undefined when there is nothing to pull
 */
async function providersToPull(
  run: OperationRun,
  realm: string,
  realmDir: string,
  entries: ProviderEntry[] | undefined,
  owned: OwnedObjects | undefined
): Promise<ProvidersToPull | undefined> {
  if (!owned) return { entries };
  try {
    await owned.loadCurrentRealm();
  } catch (error) {
    printError(error, `Error reading the applications of realm '${realm}'`);
    run.recordFailure(`ownership of realm ${realmDir}`, causeOf(error));
    return undefined;
  }
  const isNotOwned = (entityId: string): boolean => {
    const owners = owned.ownersInCurrentRealm('saml2Provider', entityId);
    if (owners.length === 0) return true;
    printMessage(ownedObjectMessage('saml2Provider', entityId, owners), 'info');
    return false;
  };
  if (entries) {
    return { entries: entries.filter((entry) => isNotOwned(entry.entityId)) };
  }
  try {
    const stubs = await frodo.saml2.entityProvider.readSaml2ProviderStubs();
    const ids = stubs
      .map((stub) => stub.entityId)
      .sort()
      .filter(isNotOwned);
    return { ids };
  } catch (error) {
    printError(error, `Error reading the SAML providers of realm '${realm}'`);
    run.recordFailure(`realm ${realmDir}`, causeOf(error));
    return undefined;
  }
}

/**
 * The providers of a realm as the library pulls them, ready to be written. A provider of a config
 * file is pulled on its own, its values replaced in its configuration and its file named as the
 * entry says. A pull removes nothing, so no folder of the file set is owned.
 * @param {OperationRun} run the run of the command, which records a file that cannot be made
 * @param {string} realm the realm
 * @param {ProvidersToPull} providers what to pull
 * @param {PulledPaths} pulledPaths the files of this pull, to refuse a file that another one replaces
 * @returns {Promise<PullResult>} the files to write and the findings
 */
async function pullProviders(
  run: OperationRun,
  realm: string,
  { ids, entries }: ProvidersToPull,
  pulledPaths: PulledPaths
): Promise<PullResult> {
  const files = new Map<string, VirtualFile>();
  const findings: PullFinding[] = [];
  const calls: (ProviderEntry | undefined)[] = entries ?? [undefined];
  for (const entry of calls) {
    const select = entry ? [entry.entityId] : ids;
    const pulled = await frodo.saml2.entityProvider.pullSaml2ProvidersConfig(
      select ? undefined : realm,
      select && { [realm]: select }
    );
    findings.push(...pulled.findings);
    for (let { path, content } of pulled.fileSet.files) {
      try {
        if (entry?.replacements) {
          const data = JSON.parse(content);
          data.config = replaceAllInJson(data.config, entry.replacements);
          content = `${frodo.utils.json.stringify(data)}\n`;
        }
        // the file name is the one the config file gives: one name, never a path
        if (entry?.fileName) {
          path = `${path.slice(0, path.lastIndexOf('/'))}/${nameInFolder(entry.fileName)}.json`;
        }
        // two providers that ask for one file name: the second is refused, not written over the first
        pulledPaths.owner = entry?.entityId;
        files.set(pulledFilePath(path, pulledPaths), { path, content });
      } catch (error) {
        const of = entry ? `'${entry.entityId}' ` : '';
        printError(
          error,
          `Error exporting SAML provider ${of}of realm '${realm}'`
        );
        run.recordFailure(
          entry ? `provider ${entry.entityId} in realm ${realm}` : path,
          causeOf(error)
        );
      }
    }
  }
  return {
    fileSet: { files: [...files.values()], ownedFolders: [] },
    findings,
  };
}

/**
 * The circles of trust of a realm as the library pulls them. In a pull of every circle of trust one
 * whose id is not one name that a file can have (empty, `.`, `..`, or an id with `/`, `\` or a
 * control character) is skipped with a warning, which is not a failure.
 * @param {OperationRun} run the run of the command, which records a file that cannot be written
 * @param {string} realm the realm
 * @param {string} realmDir the folder of the realm
 * @param {string[] | undefined} ids the circles of trust to pull; every one of the realm if left out
 * @param {PulledPaths} pulledPaths the files of this pull, to refuse a file that another one replaces
 * @returns {Promise<PullResult>} the files to write and the findings
 */
async function pullCircles(
  run: OperationRun,
  realm: string,
  realmDir: string,
  ids: string[] | undefined,
  pulledPaths: PulledPaths
): Promise<PullResult> {
  const pulled = await frodo.saml2.circlesOfTrust.pullCirclesOfTrustConfig(
    ids ? undefined : realm,
    ids && { [realm]: ids }
  );
  // the id of a finding about a circle of trust is below the folder of its realm
  const below = `${realmDir}/`;
  const findings = pulled.findings.filter((finding) => {
    if (ids || finding.kind !== 'refused' || !finding.id?.startsWith(below)) {
      return true;
    }
    const id = finding.id.slice(below.length);
    if (isOneSafeSegment(id)) return true;
    printMessage(
      `Skipping circle of trust '${printable(id)}' of realm '${realm}': its id is not one name that a file can have.`,
      'warn'
    );
    return false;
  });
  // a realm that differs from another only in case would take its files on some file systems
  const files = pulled.fileSet.files.filter(({ path }) => {
    try {
      pulledPaths.owner = undefined;
      pulledFilePath(path, pulledPaths);
      return true;
    } catch (error) {
      printError(error, `Error exporting circle of trust of realm '${realm}'`);
      run.recordFailure(path, causeOf(error));
      return false;
    }
  });
  return { fileSet: { files, ownedFolders: [] }, findings };
}

/**
 * Export SAML configurations in fr-config-manager format:
 * `realms/<realm>/realm-config/saml/{hosted,remote}/<name>.json` for the providers and
 * `realms/<realm>/realm-config/saml/COT/<id>.json` for the circles of trust, as the file-set
 * functions of the library give them (a secret of a provider is written as a reference to an ESV).
 * Without a file (`null`) everything is exported: every provider and every circle of trust of
 * the realm that was given, or of every realm of the tenant (the root realm of an Identity Cloud
 * tenant has no SAML configuration and is left out); an entity id or the id of a circle of trust
 * narrows that to the one object, in a single realm. With a file, the file selects what is exported
 * and the realm is not used.
 * In a tree that uses the application layout ([one folder per application](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)) a provider that an
 * application owns is not exported here: `pull apps` writes it into the folder of the
 * application. It is named and skipped, which is not a failure, and the config file is not
 * changed. The circles of trust are shared and are always exported. A realm whose applications
 * cannot be read is one failed operation, and its providers are not exported.
 * @param {string | null} file File that determines what SAML config is exported; null to export everything
 * @param {boolean} allowFailures True to succeed although some providers or circles of trust could not be exported (the failures are still summarised). A named object that cannot be read is one of them; one that is not there, or whose id cannot be the name of a file, fails the command all the same
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @param {string} onlyRealm Without a file: the realm to export; default: every realm
 * @param {string} entityId Without a file: export only the provider with this entity id (needs a single realm)
 * @param {string} cotId Without a file: export only the circle of trust with this id (needs a single realm)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise. A provider or a circle of trust that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. A file that does not exist, or that cannot be read, is a failure.
 */
export async function configManagerExportSaml(
  file: string | null,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision,
  onlyRealm?: string,
  entityId?: string,
  cotId?: string
): Promise<boolean> {
  try {
    if (file !== null && !fs.existsSync(file)) {
      printMessage(`The SAML config file '${file}' does not exist.`, 'error');
      return false;
    }
    const selecting =
      file === null && (entityId !== undefined || cotId !== undefined);
    const run = new OperationRun({ unit: 'item', allowFailures });
    const objects =
      file === null ? undefined : JSON.parse(fs.readFileSync(file, 'utf8'));
    if (file !== null && !objects) return false;
    let realms: string[];
    if (objects) {
      realms = Object.keys(objects);
    } else {
      realms =
        onlyRealm && onlyRealm !== DEFAULT_REALM_KEY
          ? [onlyRealm]
          : await realmList();
    }
    const isCloudRoot = (realm: string) =>
      realm === '/' && state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY;
    const notFound = () => {
      const what =
        entityId !== undefined
          ? `SAML provider '${entityId}'`
          : `Circle of trust '${cotId}'`;
      printMessage(`${what} not found in realm '${realms[0]}'.`, 'error');
      return false;
    };
    if (selecting && realms.length !== 1) {
      printMessage(
        `Error: for a named ${entityId !== undefined ? 'SAML provider' : 'circle of trust'}, specify a single realm`,
        'error'
      );
      return false;
    }
    if (selecting && isCloudRoot(realms[0])) return notFound();
    const owned = skipsOwnedObjects(layout) ? new OwnedObjects() : undefined;
    const pulledPaths = new PulledPaths();
    // what the command line names must exist, and an id that cannot be the name of a file is not a
    // failed read: --allow-failures is for neither
    let missing = false;
    let refused = false;
    let pullThrew = false;
    const write = async (what: string, pull: () => Promise<PullResult>) => {
      const done = await pullIntoFolder(
        async () => {
          const pulled = await pull();
          if (!selecting) return pulled;
          if (pulled.findings.some((f) => NOT_THERE.includes(f.message))) {
            missing = true;
            return { fileSet: { files: [], ownedFolders: [] }, findings: [] };
          }
          refused ||= pulled.findings.some((f) => f.kind === 'refused');
          return pulled;
        },
        what,
        run
      );
      if (done === undefined) pullThrew = true;
    };
    for (const realm of realms) {
      if (isCloudRoot(realm)) continue;
      // the tenant, or the file, names the realm: it is the name of a folder here, never a path
      const realmDir = run.deriveOrFail(
        `realm ${realm}`,
        () => realmFolderOf(realm),
        'Its SAML providers and circles of trust are not pulled.'
      );
      if (realmDir === undefined) {
        // the named object is in no realm that can be read
        missing = selecting;
        continue;
      }
      state.setRealm(realm);
      // what is asked for; a member that is left out means all of the realm
      let wanted: { providers?: ProviderEntry[]; circles?: string[] } = {};
      if (objects) {
        wanted = {
          providers: objects[realm].samlProviders ?? [],
          circles: objects[realm].circlesOfTrust ?? [],
        };
      } else if (selecting) {
        wanted = {
          providers: entityId !== undefined ? [{ entityId }] : [],
          circles: cotId !== undefined ? [cotId] : [],
        };
      }
      const providers = await providersToPull(
        run,
        realm,
        realmDir,
        wanted.providers,
        owned
      );
      // a list that names nothing is not asked of the tenant
      if (providers && (providers.entries ?? providers.ids)?.length !== 0) {
        await write('SAML providers', () =>
          pullProviders(run, realm, providers, pulledPaths)
        );
      }
      if (wanted.circles?.length !== 0) {
        await write('SAML circles of trust', () =>
          pullCircles(run, realm, realmDir, wanted.circles, pulledPaths)
        );
      }
    }
    if (missing) return notFound();
    if (refused) return false;
    return run.finish() && !pullThrew;
  } catch (err) {
    printError(err, `Error exporting SAML`);
  }
  return false;
}

/**
 * Import one SAML provider from the content of a file of config-manager format
 * (`{ config, metadata }`, as `pull saml` and `pull apps` write it).
 * Shared by the commands that push a provider because an application owns it.
 * @param {{ config: Saml2ProviderSkeleton; metadata: string }} file the configuration of the provider and its metadata
 * @param {'hosted' | 'remote'} location where the provider lives
 * @throws {FrodoError} if the provider cannot be imported
 */
export async function importSamlProviderFromFile(
  file: { config: Saml2ProviderSkeleton; metadata: string },
  location: 'hosted' | 'remote'
): Promise<void> {
  const entityId = file.config.entityId;
  const saml: Saml2ExportInterface['saml'] = {
    hosted: {},
    remote: {},
    metadata: { [entityId]: [file.metadata] },
  };
  saml[location][entityId] = file.config;
  await importSaml2Providers({ script: {}, saml }, { deps: false });
}

/**
 * Find the circles of trust in the files of a realm that have one of the given
 * providers as a member.
 * @param {string} realm the realm of the circles of trust (`/` is read from `root`)
 * @param {string[]} entityIds entity ids of SAML providers
 * @returns {string[]} the ids of the circles of trust, sorted; none if the realm has no circle of trust files
 * @throws {FrodoError} if a circle of trust file cannot be read
 */
export function findCirclesOfTrustOfProviders(
  realm: string,
  entityIds: string[]
): string[] {
  const realmDir = realm === '/' ? 'root' : realm;
  const cotDir = `${getWorkingDirectory()}/realms/${realmDir}/realm-config/saml/COT`;
  if (!fs.existsSync(cotDir)) return [];
  const members = new Set(entityIds.map((id) => `${id}|saml2`.toLowerCase()));
  const found: string[] = [];
  for (const file of fs.readdirSync(cotDir).sort()) {
    if (!file.endsWith('.json')) continue;
    const cot = readJsonFile(`${cotDir}/${file}`) as CircleOfTrustSkeleton;
    if (
      (cot.trustedProviders ?? []).some((member) =>
        members.has(String(member).toLowerCase())
      )
    ) {
      found.push(cot._id);
    }
  }
  return found;
}

/**
 * Import one circle of trust from its file,
 * `realms/<realm>/realm-config/saml/COT/<id>.json`. The library adds the members
 * of the file to the circle that exists (it never removes one) and ignores
 * members that are not providers of the tenant, so import the providers first.
 * @param {string} cotId id of the circle of trust
 * @param {string} realm the realm of the circle of trust (`/` is read from `root`); it must be the current realm of the state
 * @throws {FrodoError} if the file cannot be read or the circle of trust cannot be imported
 */
export async function importCircleOfTrustFromFile(
  cotId: string,
  realm: string
): Promise<void> {
  const realmDir = realm === '/' ? 'root' : realm;
  const cot = readJsonFile(
    objectFilePath(
      `${getWorkingDirectory()}/realms/${realmDir}/realm-config/saml/COT`,
      cotId
    )
  ) as CircleOfTrustSkeleton;
  await importCirclesOfTrust({
    script: {},
    saml: { hosted: {}, remote: {}, metadata: {}, cot: { [cot._id]: cot } },
  });
}

/**
 * The reader with one difference: a folder that is named like a file (`x.json`) is listed as a file,
 * so that the library reads it and fails it, where it would leave it out without a word.
 * @param {FileSetReader} reader the reader of the working directory
 * @returns {FileSetReader} the reader
 */
function failingFoldersNamedLikeFiles(reader: FileSetReader): FileSetReader {
  return {
    readFile: (setPath) => reader.readFile(setPath),
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      return entries?.map((entry) =>
        entry.name.endsWith('.json') ? { ...entry, isDirectory: false } : entry
      );
    },
  };
}

/**
 * The reader of a push of providers: of a folder of providers it lists only the files that are
 * pushed. With a name, those that hold it (in the `_id` at their top or in the entity id of their
 * config), which calls `found`; of those, the ones that no application folder of the tree owns, the
 * owned ones being named. A file that is no JSON is listed, so that the library fails it.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} entityName the entity that was named
 * @param {OwnedObjects | undefined} owned who owns what, if the tree keeps what an application owns in its folder
 * @param {() => void} found called when a file holds the named entity
 * @returns {FileSetReader} the reader for the library
 */
function providerFilesReader(
  reader: FileSetReader,
  entityName: string | undefined,
  owned: OwnedObjects | undefined,
  found: () => void
): FileSetReader {
  const { fill } = pushSurroundings();
  // a placeholder without a value does not keep a file from being told apart: the library fails it
  const filledOrAsWritten = (text: string): string => {
    try {
      return fill(text);
    } catch {
      return text;
    }
  };
  const isPushed = async (entry: FileSetEntry, path: string) => {
    const { object } = await scannedEntry(
      reader,
      entry,
      path,
      filledOrAsWritten
    );
    const entityId = asObject(object?.config)?.entityId;
    if (entityName && object) {
      if (object._id !== entityName && entityId !== entityName) return false;
      found();
    }
    if (!owned) return true;
    // a file that names no entity id is known by its own name
    const id =
      typeof entityId === 'string'
        ? entityId
        : entry.name.slice(0, -'.json'.length);
    const owners = owned.ownersInCurrentRealm('saml2Provider', id);
    if (owners.length === 0) return true;
    printMessage(
      ownedObjectMessage('saml2Provider', id, owners, false, 'pushed'),
      'info'
    );
    return false;
  };
  return {
    readFile: (setPath) => reader.readFile(setPath),
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      if (entries === undefined) return entries;
      const pushed: FileSetEntry[] = [];
      for (const entry of entries) {
        const isFile = !entry.isDirectory && entry.name.endsWith('.json');
        if (!isFile || (await isPushed(entry, `${setPath}/${entry.name}`))) {
          pushed.push(entry);
        }
      }
      return pushed;
    },
  };
}

/**
 * Import SAML configuration that was exported in config-manager format, realm by realm: the
 * providers of a realm with the library's file-set function, hosted before remote ones, and then
 * its circles of trust, which take only members that are providers of the realm.
 * In a tree that uses the application layout ([one folder per application](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)) a provider that an application
 * owns is not imported here: `push apps` imports it from the folder of the application. The
 * application folders of the realm tell which providers those are; a provider file that one of them
 * owns is named and skipped, which is not a failure (a named entity that is skipped for that reason
 * counts as found), and no file of the tree is changed. The circles of trust are shared and are
 * always imported. A realm whose application folders cannot be read is one failed operation, and its
 * providers are not imported.
 * @param {string} realm name of realm to import SAML entity
 * @param {string} entityName option parameter to import SAML entity by name
 * @param {boolean} allowFailures True to succeed although some providers or circles of trust could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} true if successful, false otherwise. A provider, a circle of trust or a file that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A named SAML entity that is in no file, a named realm without SAML config, and a config folder without a realms folder fail the command whatever the option says.
 */
export async function configManagerImportSaml(
  realm?: string,
  entityName?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing SAML configuration...'
  );
  try {
    const named = !!realm && realm !== DEFAULT_REALM_KEY;
    const realmsDir = `${getWorkingDirectory()}/realms`;
    let realmsToProcess: string[];
    if (named) {
      realmsToProcess = [realm];
    } else {
      if (!fs.existsSync(realmsDir)) {
        stopProgressIndicator(
          indicatorId,
          `There is no 'realms' folder in '${getWorkingDirectory()}', so there is no SAML configuration to push.`,
          'fail'
        );
        return false;
      }
      realmsToProcess = fs
        .readdirSync(realmsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    }

    if (entityName && realmsToProcess.length !== 1) {
      stopProgressIndicator(
        indicatorId,
        'For a named SAML entity, specify a single realm.',
        'fail'
      );
      return false;
    }

    const run = new OperationRun({ unit: 'item', allowFailures });
    const owned = skipsOwnedObjects() ? new OwnedObjects() : undefined;
    let entityFound = false;
    let missingNamedConfig = false;
    let pushThrew = false;

    for (const currentRealm of realmsToProcess) {
      const isRootRealm = currentRealm === 'root' || currentRealm === '/';
      if (
        isRootRealm &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      )
        continue;
      // the library takes this key for every realm: a folder of that name is no realm
      if (currentRealm === DEFAULT_REALM_KEY) {
        run.recordFailure(
          `realm ${currentRealm}`,
          'it is not the name of a realm'
        );
        continue;
      }
      const realmName = isRootRealm ? '/' : currentRealm;
      state.setRealm(realmName);
      let folder = currentRealm;
      try {
        folder = realmFolderOf(realmName);
      } catch {
        // the library says that it is not the name of a realm
      }
      const samlDir = `${getWorkingDirectory()}/realms/${folder}/realm-config/saml`;
      const hostedDir = `${samlDir}/hosted`;
      const remoteDir = `${samlDir}/remote`;

      if (named && !fs.existsSync(samlDir)) {
        printMessage(
          `There is no SAML config for realm '${currentRealm}': expected the folder '${samlDir}'.`,
          'error'
        );
        missingNamedConfig = true;
        continue;
      }

      let ownershipKnown = true;
      if (owned && (fs.existsSync(hostedDir) || fs.existsSync(remoteDir))) {
        try {
          owned.loadRealmOfTree(getWorkingDirectory(), realmName);
        } catch (error) {
          printError(
            error,
            `Error reading the application folders of realm '${currentRealm}'`
          );
          run.recordFailure(
            `application folders of realm ${currentRealm}`,
            causeOf(error)
          );
          ownershipKnown = false;
        }
      }

      if (
        ownershipKnown &&
        (fs.existsSync(hostedDir) || fs.existsSync(remoteDir))
      ) {
        const done = await pushIntoFolder(
          (reader) =>
            frodo.saml2.entityProvider.pushSaml2ProvidersConfig(
              providerFilesReader(
                failingFoldersNamedLikeFiles(reader),
                entityName,
                owned,
                () => {
                  entityFound = true;
                }
              ),
              realmName
            ),
          'SAML providers',
          run
        );
        if (done === undefined) pushThrew = true;
      }

      // the circles of trust after the providers, which they take as their members
      if (fs.existsSync(`${samlDir}/COT`)) {
        const done = await pushIntoFolder(
          (reader) =>
            frodo.saml2.circlesOfTrust.pushCirclesOfTrustConfig(
              failingFoldersNamedLikeFiles(reader),
              realmName
            ),
          'SAML circles of trust',
          run
        );
        if (done === undefined) pushThrew = true;
      }
    }

    const notFound =
      !!entityName &&
      !entityFound &&
      !missingNamedConfig &&
      !run.hasFailures &&
      !pushThrew;
    if (notFound) {
      printMessage(
        `SAML entity '${entityName}' not found in the SAML config of realm ${realmsToProcess[0]}.`,
        'error'
      );
    }

    const failed =
      run.hasFailures || missingNamedConfig || notFound || pushThrew;
    if (failed) {
      stopProgressIndicator(
        indicatorId,
        'SAML import finished with errors.',
        'fail'
      );
    } else {
      stopProgressIndicator(indicatorId, 'SAML import completed.', 'success');
    }
    // a named realm without SAML config, or a named SAML entity that is in no
    // file, is not an operation that failed among others: it fails the command
    // whatever --allow-failures says
    return run.finish() && !missingNamedConfig && !notFound && !pushThrew;
  } catch (error) {
    stopProgressIndicator(indicatorId, 'SAML import failed.', 'fail');
    printError(error, 'Error importing SAML configuration');
  }
  return false;
}
