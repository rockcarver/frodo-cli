/**
 * The config-manager command `aiagents`: AI agents (the agent type `AIAgent`) as files of the config tree,
 * `realms/<realm>/realm-config/agents/AIAgent/<id>.json`. An AI agent is an object of Access Management and, on Cloud and
 * ForgeOps, an identity with its owners and its privileges in IDM; one file holds both.
 *
 * The pull and the push are the library's file-set functions (`pullAiAgentsConfig`, `pushAiAgentsConfig`), run through the
 * runners for one agent type of {@link ./ConfigManagerAgentKind}, which hold what every command of the family does with a command line (the
 * realm, a name, the root realm of a Cloud tenant, `--allow-failures`). What is specific to AI agents is in the library: which
 * realms offer the type, what a file holds, how a push writes it and what it names when a link of an agent (an application, a
 * group, a user) is missing on the target tenant.
 *
 * The folder `AIAgent` belongs to this command alone: the commands of the agent supertype, `agents` and the old `oauth2-agents`,
 * leave the type to it (see {@link ./DedicatedAgentKinds}).
 */
import { frodo } from '@rockcarver/frodo-lib';
import {
  agentKindFilePath,
  pullAgentKindFileSet,
  pushAgentKindFileSet,
  type AgentKindSpec,
} from './ConfigManagerAgentKind';

/** The agent type of an AI agent, which names the folder of its files. */
export const AI_AGENT_AGENT_TYPE = 'AIAgent';

/** The name of the command, which is also the name of its `pull` and `push` commands. */
export const AI_AGENTS_KIND = 'aiagents';

/** What the type is called in its messages. */
export const AI_AGENT_KIND: AgentKindSpec = {
  agentType: AI_AGENT_AGENT_TYPE,
  label: 'AI agent',
  plural: 'AI agents',
};

/**
 * The path of the file of an AI agent, relative to the working directory.
 * @param {string} realm the realm, as the state names it
 * @param {string} fileName the file name without the extension
 * @returns {string} `realms/<realm or root>/realm-config/agents/AIAgent/<fileName>.json`
 */
export const aiAgentFilePath = (realm: string, fileName: string): string =>
  agentKindFilePath(AI_AGENT_AGENT_TYPE, realm, fileName);

/**
 * Export the AI agents of every realm (or one realm, or one AI agent) as one file per AI agent. The library asks each realm
 * for its agent types and lists the AI agents of the realm; with a name the list is not read: the AI agent is read by its
 * name, and one that does not exist fails.
 *
 * Every AI agent is one operation of an {@link OperationRun}: an AI agent that cannot be read or written, and a realm whose AI
 * agents cannot be listed, are named in one summary and the others are still pulled. A named AI agent that does not exist, a
 * name without a single realm and an overrides file that cannot be read fail the command whatever `--allow-failures` says. A
 * realm that does not offer the type has nothing to export, which is not a failure (the library says so as a notice, and the
 * step of `pull all` says nothing).
 * @param {string} name optional name: pull only that AI agent (needs a single realm)
 * @param {string} realm optional realm: pull only from that realm. Default: every realm (the root realm of a Cloud tenant has no AI agents)
 * @param {boolean} quiet true for the step of `pull all`: say nothing when there is nothing to export
 * @param {boolean} allowFailures true to report AI agents that could not be pulled but still succeed. Default: false
 * @param {string | null} overridesFile optional JSON file with `{ "<realm>": [ { "id": "<AI agent>", "overrides": { ... } } ] }`, for values that differ between environments
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportAiAgents(
  name?: string,
  realm?: string,
  quiet: boolean = false,
  allowFailures: boolean = false,
  overridesFile?: string | null
): Promise<boolean> {
  return pullAgentKindFileSet(
    AI_AGENT_KIND,
    ({ realm: one, select, overrides }) =>
      frodo.agent.pullAiAgentsConfig(one, select, overrides),
    { name, realm, quiet, allowFailures, overridesFile }
  );
}

/**
 * Import the AI agents of the files `realms/<realm>/realm-config/agents/AIAgent/<name>.json` (what `pull aiagents` writes)
 * into the realms they are in: an AI agent that does not exist is created and one that does is replaced by the file. Nothing is
 * ever deleted. The id is the `_id` of the file (a file without one fails: an id is never read from the name of a file); `${NAME}`
 * is filled from `-E/--env`, else from `--env-file`, else from the environment variable of the process (see
 * `src/utils/domain/PlaceholderValues.ts`); a file of another `_type` is refused before anything is sent for it. A realm that does not
 * offer the type is skipped with a warning. See {@link pushAgentKindFileSet} for how files, failures and the name work.
 * @param {string} name optional name: push only the file of that AI agent (needs a single realm)
 * @param {string} realm optional realm: push only that realm. Default: every realm folder of the tree (the root realm of a Cloud tenant has no AI agents)
 * @param {boolean} allowFailures true to report AI agents that could not be pushed but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportAiAgents(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pushAgentKindFileSet(
    AI_AGENT_KIND,
    (reader, one) => frodo.agent.pushAiAgentsConfig(reader, one),
    { name, realm, allowFailures }
  );
}
