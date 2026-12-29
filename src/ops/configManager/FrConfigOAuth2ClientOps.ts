import fs from 'fs';
import path from 'path';
import { frodo, state, type FileSetReader } from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { realmList } from '../../utils/configtree/FrConfig';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import {
  entriesOfRealm,
  leftAloneRealmsMessage,
  leftOutRealmsMessage,
  limitedRealm,
  realmsLeftAlone,
  realmTreeFolder,
} from '../../utils/configtree/RealmLimit';
import {
  folderNamesOf,
  isThere,
  isThereOrBrokenLink,
} from '../../utils/configtree/TreeLinks';
import {
  fileNameOf,
  isOneSafeSegment,
  realmFolderOf,
  sameOnAnyFileSystem,
} from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printable, shownIdInSingleQuotes } from '../../utils/PlainName';
import type { ApplicationLayoutDecision } from '../../utils/settings/TreeLayout';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import {
  OAUTH2_CLIENT_AGENT_TYPE,
  skippedForOtherFamily,
  skippedOtherFamilyEntriesMessage,
} from '../AgentFamilies';
import {
  objectNameInFile,
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ApplicationOwnedObjects';
import { realmOfDir, type KindOverrides } from '../ConfigManagerAgentKind';
import {
  skippedEntriesMessage,
  skippedForDedicatedKind,
} from '../DedicatedAgentKinds';
import {
  namingLinkedFolders,
  pullPagesIntoFolder,
  pushIntoFolder,
} from '../FileSetRuns';
import { configFileProblem, type AgentEntries } from './AgentConfigFile';

/**
 * The OAuth2 clients of the configuration tree, `realms/<realm>/realm-config/agents/OAuth2Client/<id>.json`: what
 * `config pull oauth-clients` and `config push oauth-clients` do, and the parts that the deprecated `oauth2-agents` and
 * the pull of the agents use too. The clients are pulled and pushed by the library (`pullOAuth2ClientsConfig`,
 * `pushOAuth2ClientsConfig`); what is here is the command's: which clients, which realms, the clients that an application
 * owns, the run and its words.
 */

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;
const { getFilePath, getWorkingDirectory, readJsonFile } = frodo.utils;

/** The folder of the OAuth2 clients of a realm in a file set; the folder of a sub-realm has a slash. */
const CLIENTS_FOLDER = /^realms\/.+\/realm-config\/agents\/OAuth2Client$/;

/** A client of a config file, or the one that a name stands for. */
export type ClientEntry = { id: string; overrides?: Record<string, unknown> };

/**
 * The ids of the OAuth2 clients of the realm that the state holds, from the pages of the list.
 * @returns {Promise<string[]>} the ids, each once, in order
 */
export async function idsOfClients(): Promise<string[]> {
  const ids = new Set<string>();
  for await (const page of frodo.oauth2oidc.client.readOAuth2ClientPages()) {
    for (const client of page) ids.add(String(client._id ?? ''));
  }
  return [...ids].sort();
}

/**
 * The pulls of the OAuth2 clients of one run, one realm after the other. In a tree that uses the application layout (one
 * folder per application,
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)
 * a client that an application owns is not pulled here, `pull apps` writes it into the folder of the application: the ids
 * of the realm are listed first, each owned one is named and skipped, which is not a failure, and only the others are read.
 * @param {OperationRun} run the run that counts the clients
 * @param {OwnedObjects} owned the ownership of the applications, in a tree that uses the application layout
 * @returns {object} `pullRealm` (every client of a realm), `pullListed` (the clients of each realm that are listed) and
 * `threw` (whether a pull threw, or could not read all of a realm: the command fails whatever the run says)
 */
export function oauth2ClientPulls(run: OperationRun, owned?: OwnedObjects) {
  let threw = false;
  // the realms whose OAuth2 clients were pulled, by their folder as a file system that ignores case or Unicode form takes it
  const clientRealms = new Map<string, string>();

  /**
   * A realm whose OAuth2 clients were not all pulled, because its list could not be read to its end or nothing could be
   * written: it is named in the summary, and the command fails whatever --allow-failures says, because nobody counted
   * what is missing. The error is printed already.
   * @param {string} realm the realm, as the state names it
   */
  const notAllPulled = (realm: string): void => {
    threw = true;
    run.recordFailure(
      `realm ${realm === '/' ? 'root' : realm}`,
      'not all of its OAuth2 clients were pulled'
    );
  };

  /**
   * The library's pull of the OAuth2 clients of one realm, page by page, counted in the run.
   * @param {string} realm the realm, as the state names it
   * @param {string[]} ids the ids of the clients to read; default: every client of the realm
   * @param {KindOverrides[string]} overrides the overrides of the clients that are read
   */
  const pull = async (
    realm: string,
    ids?: string[],
    overrides?: KindOverrides[string]
  ): Promise<void> => {
    if (ids?.length === 0) return;
    // the pages of each realm are written on their own, so nothing else tells that two realms would share a folder
    const first = clientRealms.get(sameOnAnyFileSystem(realm));
    if (first !== undefined && first !== realm) {
      const reason = `its folder is the same as that of realm ${shownIdInSingleQuotes(first)} on a file system that ignores case`;
      printMessage(
        `The OAuth2 clients of realm ${shownIdInSingleQuotes(realm)} are not pulled: ${reason}.`,
        'error'
      );
      run.recordFailure(`realm ${printable(realm)}`, reason);
      return;
    }
    clientRealms.set(sameOnAnyFileSystem(realm), realm);
    const done = await pullPagesIntoFolder(
      () =>
        frodo.oauth2oidc.client.pullOAuth2ClientsConfig(
          realm,
          ids && { [realm]: ids },
          overrides?.length ? { [realm]: overrides } : undefined
        ),
      'OAuth2 clients',
      `Error exporting the OAuth2 clients of realm '${realm}'`,
      run
    );
    if (done === undefined) notAllPulled(realm);
  };

  /**
   * Read which applications own objects of the realm that the state holds, in a tree that uses the application layout.
   * @param {string} realm the realm, as the state names it
   * @returns {Promise<boolean>} false when it cannot be read, which is one failed operation of the run
   */
  const knowsOwnership = async (realm: string): Promise<boolean> => {
    if (!owned) return true;
    try {
      await owned.loadCurrentRealm();
      return true;
    } catch (error) {
      printError(error, `Error reading the applications of realm '${realm}'`);
      run.recordFailure(
        `ownership of realm ${realm === '/' ? 'root' : realm}`,
        causeOf(error)
      );
      return false;
    }
  };

  /**
   * The clients that no application owns, of the realm that the state holds; each one that an application owns is named.
   * @param {string[]} ids the ids of clients of the realm
   * @returns {string[]} the ids that are pulled here
   */
  const ofNoApplication = (ids: string[]): string[] =>
    ids.filter((id) => {
      const owners = owned?.ownersInCurrentRealm('oauth2Client', id) ?? [];
      if (owners.length === 0) return true;
      printMessage(ownedObjectMessage('oauth2Client', id, owners), 'info');
      return false;
    });

  return {
    /**
     * Pull every client of a realm that no application owns.
     * @param {string} realm the realm, as the tenant names it
     */
    async pullRealm(realm: string): Promise<void> {
      state.setRealm(realm);
      if (!owned) {
        await pull(realm);
        return;
      }
      let listed: string[];
      try {
        listed = await idsOfClients();
      } catch (error) {
        printError(
          error,
          `Error reading the OAuth2 clients of realm '${realm}'`
        );
        notAllPulled(realm);
        return;
      }
      if (listed.length === 0 || !(await knowsOwnership(realm))) return;
      await pull(realm, ofNoApplication(listed));
    },

    /**
     * Pull the clients that are listed for each realm, with their overrides.
     * @param {Record<string, ClientEntry[]>} clients the clients of each realm
     */
    async pullListed(clients: Record<string, ClientEntry[]>): Promise<void> {
      for (const realm of Object.keys(clients)) {
        state.setRealm(realm);
        if (!(await knowsOwnership(realm))) continue;
        const ids = ofNoApplication(clients[realm].map(({ id }) => id));
        await pull(
          realm,
          ids,
          clients[realm].flatMap(({ id, overrides }) =>
            overrides && ids.includes(id) ? [{ id, overrides }] : []
          )
        );
      }
    },

    /** Whether a pull threw, or a realm was not all pulled. */
    get threw(): boolean {
      return threw;
    },
  };
}

/**
 * The OAuth2 clients of each realm that the entries of a config file list, with their overrides. The entries of other agent
 * types are named in a warning, which says which command pulls them, unless the run is told not to.
 * @param {AgentEntries} entries the entries of the file, by realm
 * @param {boolean} quietOtherTypes True when the entries of other types belong to another step of the same run
 * @returns {Record<string, ClientEntry[]>} the clients of each realm
 */
function clientsOfEntries(
  entries: AgentEntries,
  quietOtherTypes: boolean
): Record<string, ClientEntry[]> {
  const clients: Record<string, ClientEntry[]> = {};
  for (const realm of Object.keys(entries)) {
    if (
      realm === '/' &&
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
    )
      continue;
    for (const [agentType, list] of Object.entries(entries[realm])) {
      if (agentType === OAUTH2_CLIENT_AGENT_TYPE) {
        clients[realm] = [...(clients[realm] ?? []), ...list];
        continue;
      }
      if (quietOtherTypes || !Array.isArray(list) || list.length === 0) {
        continue;
      }
      if (skippedForDedicatedKind(agentType)) {
        printMessage(skippedEntriesMessage(realm, agentType, list), 'warn');
      } else if (skippedForOtherFamily('oauth-clients', agentType)) {
        printMessage(
          skippedOtherFamilyEntriesMessage(realm, agentType, list),
          'warn'
        );
      }
    }
  }
  return clients;
}

/**
 * The entry of the one OAuth2 client with an id, in a single realm: the realm that was given, or the only realm of the
 * tenant. The listed id is used, never the selector itself.
 * @param {OperationRun} run the run of the command, which records a realm that cannot be named
 * @param {string} onlyRealm the realm to read; default: every realm
 * @param {string} clientId the id of the client
 * @returns {Promise<Record<string, ClientEntry[]> | undefined>} the entry; undefined when the command cannot go on (the reason is printed)
 */
async function entryOfNamedClient(
  run: OperationRun,
  onlyRealm: string | undefined,
  clientId: string
): Promise<Record<string, ClientEntry[]> | undefined> {
  const realms =
    onlyRealm && onlyRealm !== DEFAULT_REALM_KEY
      ? [onlyRealm]
      : await realmList();
  if (realms.length !== 1) {
    printMessage(
      'Error: for a named OAuth2 client, specify a single realm',
      'error'
    );
    return undefined;
  }
  const [realm] = realms;
  let found = false;
  // the client that was asked for exists but has no id that a file can have
  let refused = false;
  if (!(
    realm === '/' && state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
  )) {
    // the tenant names the realm: it is the name of a folder here, never a path
    const realmDir = run.deriveOrFail(
      `realm ${realm}`,
      () => realmFolderOf(realm),
      'Its agents are not pulled.'
    );
    if (realmDir !== undefined) {
      state.setRealm(realm);
      try {
        for (const id of await idsOfClients()) {
          if (id !== clientId) continue;
          found = true;
          if (!isOneSafeSegment(id)) {
            // the one object that was asked for: nothing for the flag to allow
            printMessage(
              `Agent '${id}' of type '${OAUTH2_CLIENT_AGENT_TYPE}' of realm '${realm}' cannot be pulled: its type or its id is not one name that a file can have.`,
              'error'
            );
            refused = true;
          }
        }
      } catch (error) {
        printError(
          error,
          `Error reading the OAuth2 clients of realm '${realm}'`
        );
        return undefined;
      }
    }
  }
  if (refused) return undefined;
  if (!found) {
    printMessage(
      `OAuth2 client '${clientId}' not found in realm '${realm}'.`,
      'error'
    );
    return undefined;
  }
  return { [realm]: [{ id: clientId }] };
}

/**
 * Export the OAuth2 clients that are asked for: without a config file and without an id, every client of the realm that
 * was given or of every realm of the tenant; with an id, the one client in a single realm; with a config file, the clients
 * that the file lists (a realm that is given limits them), with their overrides.
 * @param {string | null} configFile The path of the config file; null for every client
 * @param {boolean} allowFailures True to succeed although some clients could not be exported (the failures are still summarised)
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @param {string} onlyRealm The realm that was given: without a file, the one realm to export; with one, the one realm of its entries that is used
 * @param {string} clientId Without a file: export only the client with this id (needs a single realm)
 * @param {boolean} quietOtherTypes True when the entries of other agent types in the file belong to another step of the same run (`pull all`)
 * @returns False if the config file cannot be read or a client cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportOAuth2Clients(
  configFile: string | null,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision,
  onlyRealm?: string,
  clientId?: string,
  quietOtherTypes: boolean = false
): Promise<boolean> {
  try {
    // one client that is asked for is not forgiven
    const run = new OperationRun({
      unit: 'OAuth2 client',
      allowFailures: allowFailures && clientId === undefined,
    });
    const pulls = oauth2ClientPulls(
      run,
      skipsOwnedObjects(layout) ? new OwnedObjects() : undefined
    );
    if (clientId !== undefined && configFile === null) {
      const entry = await entryOfNamedClient(run, onlyRealm, clientId);
      if (!entry) return false;
      await pulls.pullListed(entry);
    } else if (configFile !== null) {
      const content = readJsonFile(configFile, false) as
        AgentEntries | undefined;
      if (!content) return false;
      // a file of the wrong shape is refused before anything is asked of the tenant, and the message names the file
      const problem = configFileProblem(content, configFile, 'oauth-clients');
      if (problem) {
        printMessage(problem, 'error');
        return false;
      }
      // a realm that is given limits the entries of a file, which lists what to pull for each realm
      const limit = limitedRealm(onlyRealm);
      const { kept, leftOut } = entriesOfRealm(content, limit);
      if (leftOut.length > 0 && !quietOtherTypes) {
        printMessage(leftOutRealmsMessage(leftOut, limit), 'info');
      }
      await pulls.pullListed(clientsOfEntries(kept, quietOtherTypes));
    } else {
      // every client of the realm that was given or of every realm, one realm after the other, so that a realm that cannot
      // be read does not end the pull of the others
      const realms =
        onlyRealm && onlyRealm !== DEFAULT_REALM_KEY
          ? [onlyRealm]
          : await realmList();
      for (const realm of realms) {
        if (
          realm === '/' &&
          state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        )
          continue;
        // the tenant names the realm: it is the name of a folder here, never a path
        const realmDir = run.deriveOrFail(
          `realm ${realm}`,
          () => realmFolderOf(realm),
          'Its agents are not pulled.'
        );
        if (realmDir === undefined) continue;
        await pulls.pullRealm(realm);
      }
    }
    // the run says what it counted; a pull of the library that threw was printed and counted nothing
    return run.finish() && !pulls.threw;
  } catch (error) {
    printError(error, 'Error exporting OAuth2 clients');
    return false;
  }
}

/** What the push of the client files of a tree did. */
export interface PushedClientFiles {
  /** A push of the library threw: it was printed and nothing was counted for it, so the command fails whatever the run says. */
  threw: boolean;
  /** A file of the named client was met (pushed, failed or left to `push apps`); true for a push of every client. */
  matched: boolean;
}

/**
 * What a push of the OAuth2 clients leaves to `push apps`, as paths of the file set: the file of every client that an
 * application folder of its realm owns, each named, and the whole folder of the clients of a realm whose application folders
 * cannot be read, which is one failed operation of the run. The files are listed through the reader of the file set, so a
 * folder that cannot be listed (a link that cannot be followed, for one) is left to the push, which reports it.
 * @param {OwnedObjects} owned the ownership of the realms, which is read here from the application folders
 * @param {OperationRun} run the run of the push
 * @param {string[]} realmDirs the realm folders of the tree
 * @param {string} clientId the one client of a push of a named client; only its file is looked at
 * @returns the paths that the push does not list, and whether the named client is one of them
 */
async function leftToApplications(
  owned: OwnedObjects,
  run: OperationRun,
  realmDirs: string[],
  clientId?: string
): Promise<{ left: Set<string>; named: boolean }> {
  const left = new Set<string>();
  let named = false;
  const reader = fsFileSetReader(getWorkingDirectory());
  for (const realmDir of realmDirs) {
    const realm = realmDir === 'root' ? '/' : realmDir;
    if (
      realm === '/' &&
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
    )
      continue;
    const folder = `realms/${realmDir}/realm-config/agents/${OAUTH2_CLIENT_AGENT_TYPE}`;
    const entries = await reader.listDirectory(folder).catch(() => undefined);
    if (entries === undefined) continue;
    state.setRealm(realm);
    try {
      owned.loadRealmOfTree(getWorkingDirectory(), realm);
    } catch (error) {
      printError(
        error,
        `Error reading the application folders of realm '${realm}'`
      );
      run.recordFailure(
        `application folders of realm ${realmDir}`,
        causeOf(error)
      );
      left.add(folder);
      continue;
    }
    for (const { name } of entries) {
      if (path.extname(name) !== '.json') continue;
      // the id of a client is the id that its file holds: a file that holds none (or cannot be read) names no
      // client, whatever its own name is, so no application can own it, and the push reports the file
      const id = idInFile(folder, name);
      if (id === '' || (clientId !== undefined && id !== clientId)) continue;
      const owners = owned.ownersInCurrentRealm('oauth2Client', id);
      if (owners.length === 0) continue;
      printMessage(
        ownedObjectMessage('oauth2Client', id, owners, false, 'pushed'),
        'info'
      );
      left.add(`${folder}/${name}`);
      named = true;
    }
  }
  return { left, named };
}

/**
 * The id that a client file holds, which is the id of the client.
 * @param {string} folder the folder of the clients in the file set
 * @param {string} name the name of the file
 * @returns {string} the id, or an empty text when the file holds none or cannot be read
 */
const idInFile = (folder: string, name: string): string =>
  objectNameInFile(
    path.join(getFilePath(folder), name),
    (content) => content?._id,
    ''
  );

/**
 * The reader of a push, which does not list some paths of the file set: a file that is not listed is not read, and a folder
 * that is not listed lists as empty.
 * @param {FileSetReader} reader the reader of the file set
 * @param {Set<string>} left the paths that are not listed
 * @returns {FileSetReader} the reader to hand to the library
 */
function withoutPaths(reader: FileSetReader, left: Set<string>): FileSetReader {
  return {
    async listDirectory(setPath) {
      if (left.has(setPath)) return [];
      const entries = await reader.listDirectory(setPath);
      return entries?.filter(({ name }) => !left.has(`${setPath}/${name}`));
    },
    readFile: (setPath) => reader.readFile(setPath),
  };
}

/**
 * The id that the reader of the file set reads in a client file: a file that it refuses (a link out of the folder of the
 * file set, one that leads nowhere) has none, and nothing outside the folder is read.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} setPath the file in the file set
 * @returns {Promise<string>} the id, or an empty text when the file holds none or cannot be read
 */
async function idReadFrom(
  reader: FileSetReader,
  setPath: string
): Promise<string> {
  try {
    const id = JSON.parse((await reader.readFile(setPath)) ?? '')?._id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/**
 * The reader of a push of one client: in the folders of the clients, only the file that holds its id is listed, or, when
 * a file cannot be read or holds no id, the file that a pull names after the id, so that the push reports what is wrong
 * with it.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} clientId the id of the client
 * @param {{ found: boolean }} met set when a file of the client is listed
 * @returns {FileSetReader} the reader to hand to the library
 */
function onlyClient(
  reader: FileSetReader,
  clientId: string,
  met: { found: boolean }
): FileSetReader {
  const named = `${fileNameOf(clientId)}.json`;
  return {
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      if (entries === undefined || !CLIENTS_FOLDER.test(setPath)) {
        return entries;
      }
      const listed: typeof entries = [];
      for (const entry of entries) {
        if (entry.isDirectory || path.extname(entry.name) !== '.json') {
          continue;
        }
        const id = await idReadFrom(reader, `${setPath}/${entry.name}`);
        if (id !== clientId && !(id === '' && entry.name === named)) continue;
        met.found = true;
        listed.push(entry);
      }
      return listed;
    },
    readFile: (setPath) => reader.readFile(setPath),
  };
}

/**
 * Push the client files of realm folders of the tree, counted in a run, with the clients that applications own left to
 * `push apps`.
 * @param {OperationRun} run the run of the push
 * @param {string[]} realmDirs the realm folders that the push covers
 * @param {OwnedObjects} owned the ownership of the applications, in a tree that uses the application layout
 * @param {string} onlyRealm the realm that was given, if any
 * @param {string} clientId the one client to push, if any
 * @returns {Promise<PushedClientFiles>} what the push did
 */
export async function pushOAuth2ClientFiles(
  run: OperationRun,
  realmDirs: string[],
  owned?: OwnedObjects,
  onlyRealm?: string,
  clientId?: string
): Promise<PushedClientFiles> {
  const applications = owned
    ? await leftToApplications(owned, run, realmDirs, clientId)
    : { left: new Set<string>(), named: false };
  const met = { found: applications.named };
  const done = await pushIntoFolder(
    (reader) => {
      const files = withoutPaths(
        // the folder of a realm that is a link that cannot be followed is one failed realm, and the others are pushed
        namingLinkedFolders(reader, 'realms'),
        applications.left
      );
      return frodo.oauth2oidc.client.pushOAuth2ClientsConfig(
        clientId === undefined ? files : onlyClient(files, clientId, met),
        onlyRealm
      );
    },
    'OAuth2 clients',
    run
  );
  return {
    threw: done === undefined,
    matched: clientId === undefined || met.found,
  };
}

/**
 * The realm folders of the tree that a push covers: every folder below `realms`, or the folder of the one realm that is
 * given.
 * @param {string} onlyRealm the realm that was given, if any
 * @returns the folders below `realms`, or the folder of the realm that is not there
 */
export function pushedRealmFolders(
  onlyRealm?: string
): { folders: string[] } | { missing: string } {
  if (onlyRealm === undefined) {
    return { folders: folderNamesOf(`${getWorkingDirectory()}/realms`) };
  }
  const folder = realmTreeFolder(onlyRealm);
  // a folder that is a link that cannot be followed is there: the library says why it cannot be read
  return isThereOrBrokenLink(`${getWorkingDirectory()}/${folder}`)
    ? { folders: [folder.slice('realms/'.length)] }
    : { missing: `${getWorkingDirectory()}/${folder}` };
}

/**
 * Whether the folder of a realm holds files of OAuth2 clients.
 * @param {string} folder the folder of the realm
 * @returns {boolean} true if the folder of the clients holds a file
 */
function holdsClientFiles(folder: string): boolean {
  try {
    return fs
      .readdirSync(`${folder}/realm-config/agents/${OAUTH2_CLIENT_AGENT_TYPE}`)
      .some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

/**
 * Import the OAuth2 clients of the files of the tree, or the one client that is named: see
 * `pushOAuth2ClientsConfig` for what is sent and refused. A client that an application owns is left to `push apps`, which
 * is not a failure. Nothing else of the folders of the other agent types is read.
 * @param {boolean} allowFailures True to succeed although some clients could not be imported (the failures are still summarised)
 * @param {string} realm The one realm to import; default: every realm folder of the tree
 * @param {string} clientId The one client to import (needs a single realm); default: every client
 * @returns {Promise<boolean>} False if the realms folder is missing, the named client has no file, or a client cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportOAuth2Clients(
  allowFailures: boolean = false,
  realm?: string,
  clientId?: string
): Promise<boolean> {
  const onlyRealm = limitedRealm(realm);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing OAuth2 clients...'
  );
  const failed = (message: string): boolean => {
    stopProgressIndicator(indicatorId, 'OAuth2 clients import failed.', 'fail');
    printMessage(message, 'error');
    return false;
  };
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    if (!isThere(realmsDir)) {
      return failed(
        `No realms folder found to import OAuth2 clients from: ${realmsDir}`
      );
    }
    const selected = pushedRealmFolders(onlyRealm);
    if ('missing' in selected) {
      return failed(
        `No folder of realm '${printable(onlyRealm)}' found to import OAuth2 clients from: ${selected.missing}`
      );
    }
    let realms = selected.folders;
    if (clientId !== undefined) {
      // the root realm of a Cloud tenant has no clients
      realms = realms.filter(
        (folder) =>
          folder !== 'root' ||
          state.getDeploymentType() !== CLOUD_DEPLOYMENT_TYPE_KEY
      );
      if (realms.length !== 1) {
        return failed(
          'Error: for a named OAuth2 client, specify a single realm'
        );
      }
    }
    // a realm that is given leaves the folders of the other realms alone: say which of them hold files of clients
    if (onlyRealm !== undefined && clientId === undefined) {
      const leftAlone = realmsLeftAlone(realmsDir, onlyRealm, holdsClientFiles);
      if (leftAlone.length > 0) {
        printMessage(
          leftAloneRealmsMessage(leftAlone, onlyRealm, 'OAuth2 clients'),
          'info'
        );
      }
    }
    // the one client that was asked for is not forgiven
    const run = new OperationRun({
      unit: 'OAuth2 client',
      allowFailures: allowFailures && clientId === undefined,
    });
    // a marker that cannot be read stops the command before anything is pushed
    const owned = skipsOwnedObjects() ? new OwnedObjects() : undefined;
    const { threw, matched } = await pushOAuth2ClientFiles(
      run,
      realms,
      owned,
      clientId === undefined ? onlyRealm : realmOfDir(realms[0]),
      clientId
    );
    if (!matched && !run.hasFailures && !threw) {
      return failed(
        `OAuth2 client '${printable(clientId)}' not found in the OAuth2 client files of realm '${printable(realms[0])}'.`
      );
    }
    const unsuccessful = run.hasFailures || threw;
    stopProgressIndicator(
      indicatorId,
      unsuccessful
        ? 'OAuth2 clients import completed with errors.'
        : 'OAuth2 clients import completed.',
      unsuccessful ? 'fail' : 'success'
    );
    return run.finish() && !threw;
  } catch (error) {
    stopProgressIndicator(indicatorId, 'OAuth2 clients import failed.', 'fail');
    printError(error, 'OAuth2 clients import failed');
    return false;
  }
}
