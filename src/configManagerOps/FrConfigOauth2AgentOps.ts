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
  objectNameInFile,
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ops/ApplicationOwnedObjects';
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
  pullPagesIntoFolder,
  pushIntoFolder,
} from '../ops/FileSetRuns';
import { causeOf } from '../utils/advice/ErrorCause';
import { realmList } from '../utils/configtree/FrConfig';
import {
  fsFileSetReader,
  isLinkThatCannotBeFollowed,
} from '../utils/configtree/FsFileSetReader';
import {
  entriesOfRealm,
  leftAloneRealmsMessage,
  leftOutRealmsMessage,
  limitedRealm,
  realmsLeftAlone,
  realmTreeFolder,
} from '../utils/configtree/RealmLimit';
import {
  folderNamesOf,
  isThere,
  isThereOrBrokenLink,
} from '../utils/configtree/TreeLinks';
import {
  isOneSafeSegment,
  realmFolderOf,
  sameOnAnyFileSystem,
} from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable, shownIdInSingleQuotes } from '../utils/PlainName';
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
 * The ids of the OAuth2 clients of the realm that the state holds, from the pages of the list.
 * @returns {Promise<string[]>} the ids, each once, in order
 */
async function idsOfClients(): Promise<string[]> {
  const ids = new Set<string>();
  for await (const page of frodo.oauth2oidc.client.readOAuth2ClientPages()) {
    for (const client of page) ids.add(String(client._id ?? ''));
  }
  return [...ids].sort();
}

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
 * The entries of a config file, or of the one object that a name stands for: for each realm, for each agent type, the objects
 * (`id`, and the `overrides` of a config file).
 */
type AgentEntries = Record<
  string,
  Record<string, { id: string; overrides?: Record<string, unknown> }[]>
>;

/** What a JSON value is, in the words of a message. */
function describeJsonValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'number') return 'a number';
  return 'a boolean';
}

/**
 * Check that a config file has the shape that a pull reads: `{ "<realm>": { "<agent type>": [ { "id": "<id>", "overrides": { ... } } ] } }`.
 * The entries of an agent type that another command pulls are not looked at, because this command only names them.
 * @param {unknown} content what the file holds
 * @param {string} file the path of the file, for the message (written out, so that no control character of the name reaches the terminal)
 * @param {AgentFamilySelection} family the family that the command pulls
 * @returns {string | undefined} undefined when the file has the shape, otherwise the message that names the file, the realm and the agent type (a realm, an agent type and an id are written out, so that no control character of the file reaches the terminal)
 */
export function configFileProblem(
  content: unknown,
  file: string,
  family: AgentFamilySelection
): string | undefined {
  const expected =
    'Expected: { "<realm>": { "<agent type>": [ { "id": "<id>", "overrides": { ... } } ] } }';
  const wrong = (reason: string) =>
    `The config file ${printable(file)} ${reason}. ${expected}`;
  if (
    typeof content !== 'object' ||
    content === null ||
    Array.isArray(content)
  ) {
    return wrong(`is ${describeJsonValue(content)}, not a JSON object`);
  }
  for (const [realm, types] of Object.entries(content)) {
    if (typeof types !== 'object' || types === null || Array.isArray(types)) {
      return wrong(
        `holds ${describeJsonValue(types)} for the realm ${shownIdInSingleQuotes(realm)}, not an object of agent types`
      );
    }
    for (const [agentType, entries] of Object.entries(types)) {
      if (
        skippedForDedicatedKind(agentType) ||
        skippedForOtherFamily(family, agentType)
      ) {
        continue;
      }
      if (!Array.isArray(entries)) {
        return wrong(
          `holds ${describeJsonValue(entries)} for the agent type ${shownIdInSingleQuotes(agentType)} of the realm ${shownIdInSingleQuotes(realm)}, not a list`
        );
      }
      for (const entry of entries) {
        if (
          typeof entry !== 'object' ||
          entry === null ||
          Array.isArray(entry) ||
          typeof entry.id !== 'string'
        ) {
          return wrong(
            `has an entry of the agent type ${shownIdInSingleQuotes(agentType)} in the realm ${shownIdInSingleQuotes(realm)} without an id`
          );
        }
        if (
          entry.overrides !== undefined &&
          (typeof entry.overrides !== 'object' ||
            entry.overrides === null ||
            Array.isArray(entry.overrides))
        ) {
          return wrong(
            `has an entry ${shownIdInSingleQuotes(entry.id)} of the agent type ${shownIdInSingleQuotes(agentType)} in the realm ${shownIdInSingleQuotes(realm)} whose overrides are not an object`
          );
        }
      }
    }
  }
  return undefined;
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
 * @param {string | null} configFile The path to the file; null to export every agent
 * @param {boolean} allowFailures True to succeed although some agents could not be exported (the failures are still summarised)
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @param {string} onlyRealm Without a file: the realm to export; default: every realm
 * @param {string} agentId Without a file: export only the agent or OAuth2 client with this id (needs a single realm)
 * @param {AgentFamilySelection} family What to export: the OAuth2 clients (`oauth-clients`), the other agents (`agents`) or both. Default: both
 * @returns False if the config file cannot be read or an agent cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportOAuth2Agents(
  configFile: string | null,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision,
  onlyRealm?: string,
  agentId?: string,
  family: AgentFamilySelection = 'both'
): Promise<boolean> {
  const words = FAMILY_WORDS[family];
  try {
    // one agent or client that is asked for is not forgiven
    const run = new OperationRun({
      unit: words.unit,
      allowFailures: allowFailures && agentId === undefined,
    });
    // only an OAuth2 client can be owned by an application, so the other family never asks
    const owned =
      family !== 'agents' && skipsOwnedObjects(layout)
        ? new OwnedObjects()
        : undefined;
    // a pull of the library that threw: what it did not pull is not counted, so the command fails whatever the run says
    let pullThrew = false;
    // the realms whose OAuth2 clients were pulled, by their folder as a file system that ignores case or Unicode form takes it
    const clientRealms = new Map<string, string>();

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

    /**
     * A realm whose OAuth2 clients were not all pulled, because its list could not be read to its end or nothing could be
     * written: it is named in the summary, and the command fails whatever --allow-failures says, because nobody counted
     * what is missing. The error is printed already.
     * @param {string} realm the realm, as the state names it
     */
    const clientsNotAllPulled = (realm: string): void => {
      pullThrew = true;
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
    const pullClients = async (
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
      if (done === undefined) clientsNotAllPulled(realm);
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
    const clientsOfNoApplication = (ids: string[]): string[] =>
      ids.filter((id) => {
        const owners = owned?.ownersInCurrentRealm('oauth2Client', id) ?? [];
        if (owners.length === 0) return true;
        printMessage(ownedObjectMessage('oauth2Client', id, owners), 'info');
        return false;
      });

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
      const clients: Record<
        string,
        { id: string; overrides?: Record<string, unknown> }[]
      > = {};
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
            if (Array.isArray(skipped) && skipped.length > 0) {
              printMessage(
                skippedOtherFamilyEntriesMessage(realm, agentType, skipped),
                'warn'
              );
            }
            continue;
          }
          if (agentType === OAUTH2_CLIENT_AGENT_TYPE) {
            clients[realm] = [
              ...(clients[realm] ?? []),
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
      for (const realm of Object.keys(clients)) {
        state.setRealm(realm);
        if (!(await knowsOwnership(realm))) continue;
        const ids = clientsOfNoApplication(clients[realm].map(({ id }) => id));
        await pullClients(
          realm,
          ids,
          clients[realm].flatMap(({ id, overrides }) =>
            overrides && ids.includes(id) ? [{ id, overrides }] : []
          )
        );
      }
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
      // every OAuth2 client of the realm that was given or of every realm, one realm after the other, so that a realm that
      // cannot be read does not end the pull of the others; with them, every agent of each realm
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
        if (family === 'both') await pullAgents(realm);
        if (!owned) {
          await pullClients(realm);
          continue;
        }
        state.setRealm(realm);
        let listed: string[];
        try {
          listed = await idsOfClients();
        } catch (error) {
          printError(
            error,
            `Error reading the OAuth2 clients of realm '${realm}'`
          );
          clientsNotAllPulled(realm);
          continue;
        }
        if (listed.length === 0 || !(await knowsOwnership(realm))) continue;
        await pullClients(realm, clientsOfNoApplication(listed));
      }
    }
    // the run says what it counted; a pull of the library that threw was printed and counted nothing
    return run.finish() && !pullThrew;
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
 * What a push of the OAuth2 clients leaves to `push apps`, as paths of the file set: the file of every client that an
 * application folder of its realm owns, each named, and the whole folder of the clients of a realm whose application folders
 * cannot be read, which is one failed operation of the run. The files are listed through the reader of the file set, so a
 * folder that cannot be listed (a link that cannot be followed, for one) is left to the push, which reports it.
 * @param {OwnedObjects} owned the ownership of the realms, which is read here from the application folders
 * @param {OperationRun} run the run of the push
 * @param {string[]} realmDirs the realm folders of the tree
 * @returns {Promise<Set<string>>} the paths that the push does not list
 */
async function leftToApplications(
  owned: OwnedObjects,
  run: OperationRun,
  realmDirs: string[]
): Promise<Set<string>> {
  const left = new Set<string>();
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
      const clientId = objectNameInFile(
        path.join(getFilePath(folder), name),
        (content) => content?._id,
        ''
      );
      const owners =
        clientId === ''
          ? []
          : owned.ownersInCurrentRealm('oauth2Client', clientId);
      if (owners.length === 0) continue;
      printMessage(
        ownedObjectMessage('oauth2Client', clientId, owners, false, 'pushed'),
        'info'
      );
      left.add(`${folder}/${name}`);
    }
  }
  return left;
}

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
 * With a family (`oauth-clients` or `agents`) only the folders of that family are imported; the folders of the other family are not
 * this command's business and are neither read nor named. Without a family (`both`) the folders of both are imported, as the old
 * `oauth2-agents` command did: the agents first, then the OAuth2 clients, in one run that counts both.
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
    let realms: string[];
    if (onlyRealm === undefined) {
      realms = folderNamesOf(realmsDir);
    } else {
      const folder = realmTreeFolder(onlyRealm);
      // a folder that is a link that cannot be followed is there: the library says why it cannot be read
      if (!isThereOrBrokenLink(`${getWorkingDirectory()}/${folder}`)) {
        stopProgressIndicator(
          indicatorId,
          `${words.importLabel} import failed.`,
          'fail'
        );
        printMessage(
          `No folder of realm '${printable(onlyRealm)}' found to import ${words.exporting} from: ${getWorkingDirectory()}/${folder}`,
          'error'
        );
        return false;
      }
      realms = [folder.slice('realms/'.length)];
    }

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
      family !== 'agents' && skipsOwnedObjects()
        ? new OwnedObjects()
        : undefined;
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
    if (family !== 'oauth-clients') {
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
    }

    if (family !== 'agents') {
      const left = owned
        ? await leftToApplications(owned, run, realms)
        : new Set<string>();
      const done = await pushIntoFolder(
        (reader) =>
          frodo.oauth2oidc.client.pushOAuth2ClientsConfig(
            withoutPaths(
              // the folder of a realm that is a link that cannot be followed is one failed realm, and the others are pushed
              namingLinkedFolders(reader, 'realms'),
              left
            ),
            onlyRealm
          ),
        'OAuth2 clients',
        run
      );
      if (done === undefined) pushThrew = true;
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
