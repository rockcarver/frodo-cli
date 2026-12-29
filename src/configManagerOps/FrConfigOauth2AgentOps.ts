import fs from 'fs';
import path from 'path';
import { frodo, state, type FileSetReader } from '@rockcarver/frodo-lib';
import {
  handlesAgentType,
  OAUTH2_CLIENT_AGENT_TYPE,
  skippedForOtherFamily,
  skippedOtherFamilyEntriesMessage,
  type AgentFamilySelection,
} from '../ops/AgentFamilies';
import {
  OwnedObjects,
  skipsOwnedObjects,
} from '../ops/ApplicationOwnedObjects';
import {
  configFileProblem,
  type AgentEntries,
} from '../ops/configManager/AgentConfigFile';
import {
  configManagerExportOAuth2Clients,
  configManagerImportOAuth2Clients,
  idsOfClients,
  oauth2ClientPulls,
  pushedRealmFolders,
  pushOAuth2ClientFiles,
  type ClientEntry,
} from '../ops/configManager/FrConfigOAuth2ClientOps';
import { type KindOverrides } from '../ops/ConfigManagerAgentKind';
import {
  DEDICATED_AGENT_KINDS,
  skippedEntriesMessage,
  skippedFilesMessage,
  skippedForDedicatedKind,
} from '../ops/DedicatedAgentKinds';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
} from '../ops/FileSetRuns';
import { realmList } from '../utils/configtree/FrConfig';
import { isLinkThatCannotBeFollowed } from '../utils/configtree/FsFileSetReader';
import {
  entriesOfRealm,
  leftAloneRealmsMessage,
  leftOutRealmsMessage,
  limitedRealm,
  realmsLeftAlone,
} from '../utils/configtree/RealmLimit';
import { isThere } from '../utils/configtree/TreeLinks';
import { isOneSafeSegment, realmFolderOf } from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import type { ApplicationLayoutDecision } from '../utils/settings/TreeLayout';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;
const { getFilePath, getWorkingDirectory, readJsonFile } = frodo.utils;
const { readAgents } = frodo.agent;

export { configFileProblem };

/**
 * The words of the messages of a command. `both` keeps the words that the old `oauth2-agents`
 * command used, so that its output does not change.
 */
interface FamilyWords {
  /** One named object, in a sentence: `a named agent or OAuth2 client`. */
  one: string;
  /** One named object, at the start of a sentence. */
  oneCapital: string;
  /** The objects, in the plural, in a sentence about reading a realm. */
  many: string;
  /** What the run counts: `3 of 5 agents failed`. */
  unit: string;
  /** What an export that cannot go on is called: `Error exporting OAuth2 agents`. */
  exporting: string;
  /** What an import is called in the progress indicator: `Importing OAuth2 Agents...`. */
  importing: string;
  /** What the outcome of an import is called: `Oauth2 Agents import completed.`. */
  importLabel: string;
}

const FAMILY_WORDS: Record<AgentFamilySelection, FamilyWords> = {
  both: {
    one: 'agent or OAuth2 client',
    oneCapital: 'Agent or OAuth2 client',
    many: 'agents',
    unit: 'agent',
    exporting: 'OAuth2 agents',
    importing: 'OAuth2 Agents',
    importLabel: 'Oauth2 Agents',
  },
  'oauth-clients': {
    one: 'OAuth2 client',
    oneCapital: 'OAuth2 client',
    many: 'OAuth2 clients',
    unit: 'OAuth2 client',
    exporting: 'OAuth2 clients',
    importing: 'OAuth2 clients',
    importLabel: 'OAuth2 clients',
  },
  agents: {
    one: 'agent',
    oneCapital: 'Agent',
    many: 'agents',
    unit: 'agent',
    exporting: 'agents',
    importing: 'agents',
    importLabel: 'Agents',
  },
};

/**
 * What a config file for `configManagerExportOAuth2Agents` would hold if it listed the one agent or OAuth2 client with an
 * id: the realm, the agent type and the id. The lists of the realm tell which type holds the id. The realm is the one that
 * was given, or the only realm of the tenant; the root realm of an Identity Cloud tenant has no agents. The agent types
 * that have a config-manager command of their own are not listed. A realm whose name is not a name or a path of names is
 * skipped with a warning that names it, which is one failed operation of the run.
 *
 * The listed type and id are used, never the selector itself. An id that the lists do not hold, an id that more than one
 * object holds (they are named, and nothing is guessed), an object whose type or id is not one name that a file can have
 * (empty, `.`, `..`, or a name with `/`, `\` or a control character: it exists, but is not skipped quietly), lists that
 * cannot be read and a name that needs a single realm fail the command: there is nothing for `--allow-failures` to allow.
 * @param {OperationRun} run the run of the command, which records a realm that cannot be named
 * @param {string} onlyRealm the realm to read; default: every realm
 * @param {string} agentId the id of the agent or OAuth2 client
 * @param {AgentFamilySelection} family what the command handles; the list of the other family is not asked for
 * @returns {Promise<AgentEntries | undefined>} the content of the file; undefined when the command cannot go on (the reason is printed)
 */
async function entriesOfNamedObject(
  run: OperationRun,
  onlyRealm: string | undefined,
  agentId: string,
  family: AgentFamilySelection
): Promise<AgentEntries | undefined> {
  const words = FAMILY_WORDS[family];
  const realms =
    onlyRealm && onlyRealm !== DEFAULT_REALM_KEY
      ? [onlyRealm]
      : await realmList();
  if (realms.length !== 1) {
    printMessage(
      `Error: for a named ${words.one}, specify a single realm`,
      'error'
    );
    return undefined;
  }
  const [realm] = realms;
  // the types of the objects whose listed id is the one that was asked for
  const holders = new Set<string>();
  // an object that was asked for exists but has no type or id that a file can have
  let refused = false;
  const add = (agentType: string, id: string): void => {
    if (!handlesAgentType(family, agentType) || id !== agentId) return;
    holders.add(agentType);
    if (!isOneSafeSegment(agentType) || !isOneSafeSegment(id)) {
      // the one object that was asked for: nothing for the flag to allow
      printMessage(
        `Agent '${id}' of type '${agentType}' of realm '${realm}' cannot be pulled: its type or its id is not one name that a file can have.`,
        'error'
      );
      refused = true;
    }
  };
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
        if (family !== 'oauth-clients') {
          for (const agent of await readAgents(false)) {
            add(String(agent._type?._id ?? ''), String(agent._id ?? ''));
          }
        }
        if (family !== 'agents') {
          for (const id of await idsOfClients()) {
            add(OAUTH2_CLIENT_AGENT_TYPE, id);
          }
        }
      } catch (error) {
        printError(
          error,
          `Error reading the ${words.many} of realm '${realm}'`
        );
        return undefined;
      }
    }
  }
  if (refused) return undefined;
  if (holders.size === 0) {
    printMessage(
      `${words.oneCapital} '${agentId}' not found in realm '${realm}'.` +
        (family === 'oauth-clients'
          ? ''
          : ` The agent types that have a command of their own (${Object.values(
              DEDICATED_AGENT_KINDS
            )
              .map((entry) => entry.kind)
              .join(', ')}) are not looked up here.`),
      'error'
    );
    return undefined;
  }
  if (holders.size > 1) {
    printMessage(
      `More than one object of realm '${realm}' has the id '${agentId}': ${[
        ...holders,
      ]
        .sort()
        .join(
          ', '
        )}. None is pulled; name the one you mean, with its type, in a config file.`,
      'error'
    );
    return undefined;
  }
  return { [realm]: { [[...holders][0]]: [{ id: agentId }] } };
}

/**
 * Export the agents and the OAuth2 clients that are asked for.
 *
 * What is asked for is one of three things. Without a config file and without an id, every agent and every OAuth2 client of
 * the realm that was given or of every realm of the tenant. With an id, the one agent or OAuth2 client that holds it, in a
 * single realm: the lists of the realm tell which type holds it (see {@link entriesOfNamedObject}), then it is read by its
 * type and its id. With a config file, the file selects what is exported, and a realm that is given limits it to that realm.
 *
 * Both families are the library's. The agents (every agent type that no other command pulls) are pulled by
 * `pullAgentsConfig`: it asks the realm for its agent types, lists each type that it pulls and reads each agent, or, when it
 * is given the types and the ids, reads exactly those. The OAuth2 clients are pulled by `pullOAuth2ClientsConfig`, page by
 * page: it reads the list of the clients a page at a time (or the ids that it is given), and each page of files is written as
 * it arrives. It puts a variable in the place of each secret (the client secret of a confidential client, a key set with
 * private or secret key material), which its notices name. A page of the list that cannot be read ends the pull of the
 * realm, which the summary names, and fails the command whatever `allowFailures` says.
 *
 * In a tree that uses the application layout (one folder per application, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md) an OAuth2 client that an application owns is not exported here, `pull apps` writes it into the
 * folder of the application. It is named and skipped, which is not a failure, and the config file is not changed: the ids of
 * the realm are listed first, and only the clients that no application owns are read. A realm whose applications cannot be
 * read is one failed operation, and its OAuth2 clients are not exported (the other agents of the realm are).
 *
 * An agent type that has a config-manager command of its own (`CIMDProfile`: `oauth-cimd-profiles`, `TrustedJwtIssuer`:
 * `oauth-issuers`, `SoftwarePublisher`: `oauth-software-publishers`, `AIAgent`: `aiagents`) is not exported here either: its
 * entries in a config file are named in one warning per realm and type that names the command, and nothing is read or written for
 * them. With a family (`oauth-clients` or `agents`) the function handles that family only; an entry of the other family in a config
 * file is named in one warning per realm and type that names the command that pulls it. A skip is not an operation, so it changes
 * neither the result nor what `allowFailures` does, and the config file is never changed. Without a family (`both`) it handles
 * both, as the old `oauth2-agents` command did: the agents of what is asked for first, then its OAuth2 clients, in one run that
 * counts both.
 *
 * The OAuth2 clients are pulled by `configManagerExportOAuth2Clients` and its parts
 * (`src/ops/configManager/FrConfigOAuth2ClientOps.ts`): the family `oauth-clients` is handed to it as a whole.
 * @param {string | null} configFile The path to the file; null to export every agent
 * @param {boolean} allowFailures True to succeed although some agents could not be exported (the failures are still summarised)
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @param {string} onlyRealm Without a file: the realm to export; default: every realm
 * @param {string} agentId Without a file: export only the agent or OAuth2 client with this id (needs a single realm)
 * @param {AgentFamilySelection} family What to export: the OAuth2 clients (`oauth-clients`), the other agents (`agents`) or both. Default: both
 * @param {boolean} quietOtherTypes True when the entries of the other family in the file belong to another step of the same run (`pull all`)
 * @returns False if the config file cannot be read or an agent cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportOAuth2Agents(
  configFile: string | null,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision,
  onlyRealm?: string,
  agentId?: string,
  family: AgentFamilySelection = 'both',
  quietOtherTypes: boolean = false
): Promise<boolean> {
  if (family === 'oauth-clients') {
    return configManagerExportOAuth2Clients(
      configFile,
      allowFailures,
      layout,
      onlyRealm,
      agentId,
      quietOtherTypes
    );
  }
  const words = FAMILY_WORDS[family];
  try {
    // one agent or client that is asked for is not forgiven
    const run = new OperationRun({
      unit: words.unit,
      allowFailures: allowFailures && agentId === undefined,
    });
    // only an OAuth2 client can be owned by an application, so the other family never asks
    const clients = oauth2ClientPulls(
      run,
      family !== 'agents' && skipsOwnedObjects(layout)
        ? new OwnedObjects()
        : undefined
    );
    // a pull of the library that threw: what it did not pull is not counted, so the command fails whatever the run says
    let pullThrew = false;
    /**
     * The library's pull of the agents, counted in the run.
     * @param {string} realm the one realm to pull, or undefined for the realms that the selection names
     * @param {Record<string, Record<string, string[]>>} select the ids of the agents to read, for each realm and agent type
     * @param {KindOverrides} overrides the overrides of the agents, for each realm
     * @returns {Promise<boolean>} false when the pull threw or its files could not be written at all (it is printed): the command fails whatever the run says
     */
    const pullAgents = async (
      realm: string | undefined,
      select?: Record<string, Record<string, string[]>>,
      overrides?: KindOverrides
    ): Promise<void> => {
      const done = await pullIntoFolder(
        () => frodo.agent.pullAgentsConfig(realm, select, overrides),
        'agents',
        run
      );
      // a pull that threw is printed already, and fails the command whatever --allow-failures says
      if (done === undefined) pullThrew = true;
    };

    if (configFile !== null || agentId !== undefined) {
      // a config file, or the one object that a name stands for: the entries say what to pull
      const entries: AgentEntries | undefined =
        configFile === null
          ? await entriesOfNamedObject(run, onlyRealm, agentId, family)
          : (readJsonFile(configFile, false) as AgentEntries | undefined);
      if (!entries) return false;
      // a file of the wrong shape is refused before anything is asked of the tenant, and the message names the file
      const problem =
        configFile === null
          ? undefined
          : configFileProblem(entries, configFile, family);
      if (problem) {
        printMessage(problem, 'error');
        return false;
      }
      // a realm that is given limits the entries of a file, which lists what to pull for each realm
      const limit = limitedRealm(onlyRealm);
      const { kept, leftOut } =
        configFile === null
          ? { kept: entries, leftOut: [] as string[] }
          : entriesOfRealm(entries, limit);
      if (leftOut.length > 0) {
        printMessage(leftOutRealmsMessage(leftOut, limit), 'info');
      }
      // the agents of the library, one group for each realm and agent type of the file, in the order of the file: the library
      // matches an override to an agent by its id alone, so an id that two types hold in one realm gets the overrides of its own type
      const groups: {
        realm: string;
        agentType: string;
        ids: string[];
        overrides: KindOverrides[string];
      }[] = [];
      const clientEntries: Record<string, ClientEntry[]> = {};
      for (const realm of Object.keys(kept)) {
        if (
          realm === '/' &&
          state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        )
          continue;
        for (const agentType of Object.keys(kept[realm])) {
          if (skippedForDedicatedKind(agentType)) {
            const skipped = kept[realm][agentType];
            if (Array.isArray(skipped) && skipped.length > 0) {
              printMessage(
                skippedEntriesMessage(realm, agentType, skipped),
                'warn'
              );
            }
            continue;
          }
          if (skippedForOtherFamily(family, agentType)) {
            const skipped = kept[realm][agentType];
            if (
              !quietOtherTypes &&
              Array.isArray(skipped) &&
              skipped.length > 0
            ) {
              printMessage(
                skippedOtherFamilyEntriesMessage(realm, agentType, skipped),
                'warn'
              );
            }
            continue;
          }
          if (agentType === OAUTH2_CLIENT_AGENT_TYPE) {
            clientEntries[realm] = [
              ...(clientEntries[realm] ?? []),
              ...kept[realm][agentType],
            ];
            continue;
          }
          // an agent that the library pulls: by its type and its id, with the overrides of the file
          const group = {
            realm,
            agentType,
            ids: [] as string[],
            overrides: [] as KindOverrides[string],
          };
          for (const agent of kept[realm][agentType]) {
            group.ids.push(agent.id);
            if (agent.overrides) {
              // the library reads an overrides file written for the wrapped files of the first 5.0.0 prereleases
              group.overrides.push({
                id: agent.id,
                overrides: agent.overrides,
              });
            }
          }
          if (group.ids.length > 0) groups.push(group);
        }
      }
      for (const { realm, agentType, ids, overrides } of groups) {
        await pullAgents(
          undefined,
          { [realm]: { [agentType]: ids } },
          overrides.length > 0 ? { [realm]: overrides } : undefined
        );
      }
      await clients.pullListed(clientEntries);
    } else if (family === 'agents') {
      // every agent of the realm that was given or of every realm: the library asks the tenant for the realms
      if (!(
        onlyRealm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      )) {
        await pullAgents(
          onlyRealm && onlyRealm !== DEFAULT_REALM_KEY ? onlyRealm : undefined
        );
      }
    } else {
      // every agent and every OAuth2 client of the realm that was given or of every realm, one realm after the other, so that a
      // realm that cannot be read does not end the pull of the others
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
        state.setRealm(realm);
        await pullAgents(realm);
        await clients.pullRealm(realm);
      }
    }
    // the run says what it counted; a pull of the library that threw was printed and counted nothing
    return run.finish() && !pullThrew && !clients.threw;
  } catch (error) {
    printError(error, `Error exporting ${words.exporting}`);
    return false;
  }
}

/**
 * The number of `.json` files in a folder, for the message about a folder that is skipped.
 * @param {string} folder the folder of an agent type
 * @returns {number} the number of files, 0 when the path is not a readable directory (a stray file
 * where a type folder would be is not a new failure here)
 */
function countJsonFiles(folder: string): number {
  try {
    return fs.readdirSync(folder).filter((f) => path.extname(f) === '.json')
      .length;
  } catch {
    return 0;
  }
}

/** What the files of each family hold, for the sentence about the realms that a push leaves alone. */
const FAMILY_PLURALS: Record<AgentFamilySelection, string> = {
  both: 'agents and OAuth2 clients',
  'oauth-clients': 'OAuth2 clients',
  agents: 'agents',
};

/**
 * Whether the folder of a realm holds files that a push of the family would send.
 * @param {string} folder the folder of the realm
 * @param {AgentFamilySelection} family the family of the push
 * @returns {boolean} true if a folder of one of its agent types holds a file
 */
function holdsFilesOfFamily(
  folder: string,
  family: AgentFamilySelection
): boolean {
  const agents = `${folder}/realm-config/agents`;
  let types: string[];
  try {
    types = fs.readdirSync(agents);
  } catch {
    return false;
  }
  return types.some(
    (type) =>
      handlesAgentType(family, type) &&
      countJsonFiles(path.join(agents, type)) > 0
  );
}

/** The folder of the agent types of a realm in a file set. */
const AGENTS_FOLDER = /^realms\/[^/]+\/realm-config\/agents$/;

/**
 * The reader of a push of the agents, with one difference: in the folder of the agent types of a realm, a link that cannot be
 * followed (it leaves the folder of the file set, leads nowhere or loops) is listed as a folder. The reader lists such a link as
 * a name that is not a directory, and the library takes a name that is not a directory for a file that is not its own and leaves
 * it alone, so a type folder that is a link out would be skipped, with exit code 0 and nothing pushed. Listed as a folder, the
 * library lists it, the reader rejects with the words of the link, and the folder is one failed result that names it, as it is for
 * the types that have a command of their own.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} root the folder that holds the file set
 * @returns {FileSetReader} the reader to hand to the library
 */
function namingLinkedTypeFolders(
  reader: FileSetReader,
  root: string
): FileSetReader {
  return {
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      if (entries === undefined || !AGENTS_FOLDER.test(setPath)) return entries;
      return Promise.all(
        entries.map(async (entry) =>
          !entry.isDirectory &&
          (await isLinkThatCannotBeFollowed(root, `${setPath}/${entry.name}`))
            ? { ...entry, isDirectory: true }
            : entry
        )
      );
    },
    readFile: (setPath) => reader.readFile(setPath),
  };
}

/**
 * Import all agent configurations.
 *
 * Both families are the library's. The agents (every agent type that no other command pushes) are pushed by `pushAgentsConfig`:
 * it lists the folders of the agent types below `realms/<realm>/realm-config/agents` and writes each file as an agent of the type
 * of its folder (a file whose `_type` names another type is refused and nothing is sent for it; the id is the `_id` of the file).
 * The OAuth2 clients are pushed by `pushOAuth2ClientsConfig`, which reads their files a hundred at a time, fills the
 * placeholders, refuses a confidential client whose file holds no secret, and writes each client. In a tree
 * that uses the application layout (one folder per application, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md) an OAuth2 client that an application owns is not imported here,
 * `push apps` imports it from the folder of the application. The application folders of the realm tell which clients those are;
 * an OAuth2 client file that one of them owns is named and skipped, which is not a failure, and no file of the tree is changed. A
 * realm whose application folders cannot be read is one failed operation, and its OAuth2 clients are not imported (the other
 * agents of the realm are).
 * The folder of an agent type that has a config-manager command of its own (`CIMDProfile`: `oauth-cimd-profiles`, `TrustedJwtIssuer`:
 * `oauth-issuers`, `SoftwarePublisher`: `oauth-software-publishers`, `AIAgent`: `aiagents`) is not imported here either: it is named
 * in one warning per realm and type that counts its files and names the command, and nothing in it is read or imported (the folder
 * is only listed to count the files). A skip is not an operation, so it changes neither the result nor what `allowFailures` does; a
 * folder that is not a directory counts no file.
 * With the family `agents` only the folders of the agents are imported; the folder of the OAuth2 clients is not this command's
 * business and is neither read nor named. The family `oauth-clients` is handed to `configManagerImportOAuth2Clients`
 * (`src/ops/configManager/FrConfigOAuth2ClientOps.ts`), which pushes the client files. Without a family (`both`) the folders of
 * both are imported, as the old `oauth2-agents` command did: the agents first, then the OAuth2 clients, in one run that counts
 * both.
 * @param {boolean} allowFailures True to succeed although some agents could not be imported (the failures are still summarised)
 * @param {AgentFamilySelection} family What to import: the OAuth2 clients (`oauth-clients`), the other agents (`agents`) or both. Default: both
 * @param {string} realm The one realm to import; default: every realm folder of the tree
 * @returns {Promise<boolean>} False if the realms folder is missing or an agent cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportAgents(
  allowFailures: boolean = false,
  family: AgentFamilySelection = 'both',
  realm?: string
): Promise<boolean> {
  if (family === 'oauth-clients') {
    return configManagerImportOAuth2Clients(allowFailures, realm);
  }
  const words = FAMILY_WORDS[family];
  const onlyRealm = limitedRealm(realm);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing ${words.importing}...`
  );
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    if (!isThere(realmsDir)) {
      stopProgressIndicator(
        indicatorId,
        `${words.importLabel} import failed.`,
        'fail'
      );
      printMessage(
        `No realms folder found to import ${words.exporting} from: ${realmsDir}`,
        'error'
      );
      return false;
    }
    const selected = pushedRealmFolders(onlyRealm);
    if ('missing' in selected) {
      stopProgressIndicator(
        indicatorId,
        `${words.importLabel} import failed.`,
        'fail'
      );
      printMessage(
        `No folder of realm '${printable(onlyRealm)}' found to import ${words.exporting} from: ${selected.missing}`,
        'error'
      );
      return false;
    }
    const realms = selected.folders;

    // a realm that is given leaves the folders of the other realms alone: say which of them hold files of the family
    const leftAlone =
      onlyRealm === undefined
        ? []
        : realmsLeftAlone(realmsDir, onlyRealm, (folder) =>
            holdsFilesOfFamily(folder, family)
          );
    if (leftAlone.length > 0) {
      printMessage(
        leftAloneRealmsMessage(
          leftAlone,
          onlyRealm as string,
          FAMILY_PLURALS[family]
        ),
        'info'
      );
    }

    const run = new OperationRun({ unit: words.unit, allowFailures });
    // only an OAuth2 client can be owned by an application; a marker that cannot be read stops the command before anything is pushed
    const owned =
      family === 'both' && skipsOwnedObjects() ? new OwnedObjects() : undefined;
    // the folders that are left to a command of their own are named first, realm by realm: the order of a directory
    // listing depends on the file system and the output of a run must not, so the types come in the order of their names
    for (const realmDir of realms) {
      const realm = realmDir === 'root' ? '/' : realmDir;
      if (
        realm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      )
        continue;
      const agentDir = getFilePath(`realms/${realmDir}/realm-config/agents`);
      try {
        if (!isThere(agentDir)) continue;
      } catch {
        // a link that cannot be followed is reported by what reads below it, further down
        continue;
      }
      for (const agentType of fs
        .readdirSync(agentDir)
        .filter((type) => skippedForDedicatedKind(type))
        .sort()) {
        const count = countJsonFiles(path.join(agentDir, agentType));
        if (count > 0) {
          printMessage(skippedFilesMessage(realm, agentType, count), 'warn');
        }
      }
    }

    // a push of the library that threw: it is printed and nothing was counted for it, so the run cannot say it failed
    let pushThrew = false;
    const done = await pushIntoFolder(
      (reader) =>
        frodo.agent.pushAgentsConfig(
          namingLinkedTypeFolders(
            // the folder of a realm that is a link that cannot be followed is one failed realm, and the others are pushed
            namingLinkedFolders(reader, 'realms'),
            getWorkingDirectory()
          ),
          onlyRealm
        ),
      'agents',
      run
    );
    if (done === undefined) pushThrew = true;

    if (family === 'both') {
      const { threw } = await pushOAuth2ClientFiles(
        run,
        realms,
        owned,
        onlyRealm
      );
      if (threw) pushThrew = true;
    }
    const failed = run.hasFailures || pushThrew;
    stopProgressIndicator(
      indicatorId,
      failed
        ? `${words.importLabel} import completed with errors.`
        : `${words.importLabel} import completed.`,
      failed ? 'fail' : 'success'
    );
    return run.finish() && !pushThrew;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `${words.importLabel} import failed.`,
      'fail'
    );
    printError(error, `${words.importLabel} import failed`);
    return false;
  }
}
