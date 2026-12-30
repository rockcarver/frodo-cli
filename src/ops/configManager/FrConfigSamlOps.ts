import fs from 'fs';
import {
  frodo,
  state,
  type FileSetEntry,
  type FileSetReader,
  type PullFinding,
  type PullResult,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { realmList, replaceAllInJson } from '../../utils/configtree/FrConfig';
import {
  entriesOfRealm,
  leftOutRealmsMessage,
  limitedRealm,
} from '../../utils/configtree/RealmLimit';
import {
  folderNamesOf,
  isThere,
  isThereOrBrokenLink,
} from '../../utils/configtree/TreeLinks';
import {
  isOneSafeSegment,
  nameInFolder,
  pulledFilePath,
  PulledPaths,
  realmFolderOf,
} from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import type { ApplicationLayoutDecision } from '../../utils/settings/TreeLayout';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import {
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ApplicationOwnedObjects';
import {
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../FileSetRuns';
import { asObject, scannedEntry } from '../ObjectFolderNarrowing';

const { getWorkingDirectory } = frodo.utils;
const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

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
 * functions of the library give them (a secret of a provider is written as a variable: AM substitutes no reference to an
 * ESV in a SAML provider).
 * Without a file (`null`) everything is exported: every provider and every circle of trust of
 * the realm that was given, or of every realm of the tenant (the root realm of an Identity Cloud
 * tenant has no SAML configuration and is left out); an entity id or the id of a circle of trust
 * narrows that to the one object, in a single realm. With a file, the file selects what is exported,
 * and a realm that is given limits it to that realm.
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
    // one provider or one circle of trust that is asked for is not forgiven
    const run = new OperationRun({
      unit: 'item',
      allowFailures: allowFailures && !selecting,
    });
    const objects =
      file === null ? undefined : JSON.parse(fs.readFileSync(file, 'utf8'));
    if (file !== null && !objects) return false;
    let realms: string[];
    if (objects) {
      // a realm that is given limits the providers and circles of trust of the file, which lists them for each realm
      const limit = limitedRealm(onlyRealm);
      const { kept, leftOut } = entriesOfRealm(
        objects as Record<string, unknown>,
        limit
      );
      if (leftOut.length > 0) {
        printMessage(leftOutRealmsMessage(leftOut, limit), 'info');
      }
      realms = Object.keys(kept);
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
        await write('SAML provider', () =>
          pullProviders(run, realm, providers, pulledPaths)
        );
      }
      if (wanted.circles?.length !== 0) {
        await write('SAML circle of trust', () =>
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
 * The text of a file of a push with its placeholders filled, as the push fills them, or as it is written when one has no
 * value: that does not keep a file from being told apart, the library fails it.
 * @param {string} text the text of the file
 * @returns {string} the filled text
 */
function filledOrAsWritten(text: string): string {
  try {
    return pushSurroundings().fill(text);
  } catch {
    return text;
  }
}

/**
 * The reader of a push that lists, of a folder, only the files that `isPushed` keeps. Every other entry is listed as it
 * is, and so is what is not a `.json` file, which the library does not read.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {(entry: FileSetEntry, path: string) => Promise<boolean>} isPushed whether a `.json` file is pushed
 * @returns {FileSetReader} the reader for the library
 */
function readerOfPushedFiles(
  reader: FileSetReader,
  isPushed: (entry: FileSetEntry, path: string) => Promise<boolean>
): FileSetReader {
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
 * The reader of a push of providers: of a folder of providers it lists only the files that are
 * pushed. With a name, those that hold it (in the `_id` at their top or in the entity id of their
 * config), which calls `found` with that entity id; of those, the ones that no application folder of
 * the tree owns, the owned ones being named. A file that is no JSON is listed, so that the library
 * fails it.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} entityName the entity that was named
 * @param {OwnedObjects | undefined} owned who owns what, if the tree keeps what an application owns in its folder
 * @param {(entityId: unknown) => void} found called when a file holds the named entity
 * @returns {FileSetReader} the reader for the library
 */
function providerFilesReader(
  reader: FileSetReader,
  entityName: string | undefined,
  owned: OwnedObjects | undefined,
  found: (entityId: unknown) => void
): FileSetReader {
  return readerOfPushedFiles(reader, async (entry, path) => {
    const { object } = await scannedEntry(
      reader,
      entry,
      path,
      filledOrAsWritten
    );
    const entityId = asObject(object?.config)?.entityId;
    if (entityName && object) {
      if (object._id !== entityName && entityId !== entityName) return false;
      found(entityId);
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
  });
}

/**
 * The reader of a push of the circles of trust of a push that names one provider
 * (https://github.com/rockcarver/frodo-cli/issues/1776): of the folder of the circles of trust it
 * lists the files that have one of these providers as a member, and those whose members cannot be
 * told (a file that is no JSON or has a placeholder without a value, or whose `trustedProviders` is
 * not a list of texts), so that the library fails them, as it does in a push of every provider. A
 * member is compared as the library does, as `<entity id>|saml2`, letter for letter.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {ReadonlySet<string>} entityIds the entity ids of the providers that are pushed
 * @returns {FileSetReader} the reader for the library
 */
function circleFilesReader(
  reader: FileSetReader,
  entityIds: ReadonlySet<string>
): FileSetReader {
  const members = new Set([...entityIds].map((id) => `${id}|saml2`));
  return readerOfPushedFiles(reader, async (entry, path) => {
    // the fill as the push makes it: a file that it cannot fill has no members that can be told
    const { object } = await scannedEntry(
      reader,
      entry,
      path,
      pushSurroundings().fill
    );
    if (!object) return true;
    const trusted = object.trustedProviders;
    if (trusted === undefined) return false;
    const isListOfTexts =
      Array.isArray(trusted) && trusted.every((id) => typeof id === 'string');
    return !isListOfTexts || trusted.some((id) => members.has(id as string));
  });
}

/**
 * Import SAML configuration that was exported in config-manager format, realm by realm: the
 * providers of a realm with the library's file-set function, hosted before remote ones, and then
 * its circles of trust, which take only members that are providers of the realm. With a named
 * entity only the circles of trust that have it as a member are imported, and none when no provider
 * file holds it.
 * In a tree that uses the application layout ([one folder per application](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)) a provider that an application
 * owns is not imported here: `push apps` imports it from the folder of the application. The
 * application folders of the realm tell which providers those are; a provider file that one of them
 * owns is named and skipped, which is not a failure (a named entity that is skipped for that reason
 * counts as found), and no file of the tree is changed. The circles of trust are shared, and an
 * application does not own them. A realm whose application folders cannot be read is one failed
 * operation, and its providers are not imported.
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
      if (!isThere(realmsDir)) {
        stopProgressIndicator(
          indicatorId,
          `There is no 'realms' folder in '${getWorkingDirectory()}', so there is no SAML configuration to push.`,
          'fail'
        );
        return false;
      }
      realmsToProcess = folderNamesOf(realmsDir);
    }

    if (entityName && realmsToProcess.length !== 1) {
      stopProgressIndicator(
        indicatorId,
        'For a named SAML entity, specify a single realm.',
        'fail'
      );
      return false;
    }

    const run = new OperationRun({
      unit: 'item',
      allowFailures: allowFailures && !entityName,
    });
    const owned = skipsOwnedObjects() ? new OwnedObjects() : undefined;
    let entityFound = false;
    // the entity ids of the named provider, which its circles of trust are matched with
    const namedIds = new Set<string>();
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

      // a link that cannot be followed is there: the push below reads it and says why it cannot
      if (named && !isThereOrBrokenLink(samlDir)) {
        printMessage(
          `There is no SAML config for realm '${currentRealm}': expected the folder '${samlDir}'.`,
          'error'
        );
        missingNamedConfig = true;
        continue;
      }

      const holdsProviders =
        isThereOrBrokenLink(hostedDir) || isThereOrBrokenLink(remoteDir);
      let ownershipKnown = true;
      if (owned && holdsProviders) {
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

      if (ownershipKnown && holdsProviders) {
        const done = await pushIntoFolder(
          (reader) =>
            frodo.saml2.entityProvider.pushSaml2ProvidersConfig(
              providerFilesReader(
                failingFoldersNamedLikeFiles(reader),
                entityName,
                owned,
                (entityId) => {
                  entityFound = true;
                  if (typeof entityId === 'string') namedIds.add(entityId);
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
      if (
        (!entityName || namedIds.size > 0) &&
        isThereOrBrokenLink(`${samlDir}/COT`)
      ) {
        const done = await pushIntoFolder(
          (reader) => {
            const files = failingFoldersNamedLikeFiles(reader);
            return frodo.saml2.circlesOfTrust.pushCirclesOfTrustConfig(
              entityName ? circleFilesReader(files, namedIds) : files,
              realmName
            );
          },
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
