/**
 * The config-manager kind `oauth-software-publishers`: OAuth2 software publishers (the agent type
 * `SoftwarePublisher`: the publishers whose signed software statements an OAuth 2.0 provider
 * accepts when a client registers itself dynamically, a trust anchor) as files of the
 * fr-config-manager tree, `realms/<realm>/realm-config/agents/SoftwarePublisher/<id>.json`.
 *
 * The pull and the push are the library's file-set functions (`pullSoftwarePublishersConfig`,
 * `pushSoftwarePublishersConfig`), run through the runners for one agent type of {@link ./ConfigManagerAgentKind}, which hold
 * what every command of the family does with a command line (the realm, a name, the root realm of a Cloud tenant,
 * `--allow-failures`). What is specific to software publishers is here, and in the library:
 * - a realm offers the type when its list of agent types names it; a realm that does not has nothing to pull or push,
 *   which is not a failure (with a name it is). The library asks for that and for the publishers of the realm with one
 *   request each: the list of the type, and no longer the list of every agent type of the realm;
 * - the file is the single read of the publisher in the plain shape (a property that is set on the object as its value;
 *   nothing for one that is unset or inherited), the same shape of file that `pull agents` writes for the types it handles;
 * - a publisher holds no secret property, but its `jwkSet` is a key set: one that holds private or secret key material is
 *   not written: the file has `${<ID>_JWKSET}` in its place, a notice says so and never prints the key, and a push fills
 *   the variable and never deletes.
 *
 * The delete of the publishers below is not a file-set function: it reads the agents of the realm and deletes by id.
 */
import { frodo } from '@rockcarver/frodo-lib';
import type { KeepRule } from '../utils/operation/KeptItems';
import {
  agentKindFilePath,
  deleteAgentKind,
  pullAgentKindFileSet,
  pushAgentKindFileSet,
  showAgentKindDeletePlan,
  type AgentKindSpec,
  type DeleteHooks,
} from './ConfigManagerAgentKind';

/** The agent type of a software publisher, which names the folder of its files. */
export const SOFTWARE_PUBLISHER_AGENT_TYPE = 'SoftwarePublisher';

/** The name of the kind, which is the name of its commands. */
export const OAUTH_SOFTWARE_PUBLISHERS_KIND = 'oauth-software-publishers';

/** What the kind is called in its messages. */
export const SOFTWARE_PUBLISHER_KIND: AgentKindSpec = {
  agentType: SOFTWARE_PUBLISHER_AGENT_TYPE,
  label: 'software publisher',
  plural: 'software publishers',
};

/**
 * The path of the file of a software publisher, relative to the working directory.
 * @param {string} realm the realm, as the state names it
 * @param {string} fileName the file name without the extension
 * @returns {string} `realms/<realm or root>/realm-config/agents/SoftwarePublisher/<fileName>.json`
 */
export const softwarePublisherFilePath = (
  realm: string,
  fileName: string
): string => agentKindFilePath(SOFTWARE_PUBLISHER_AGENT_TYPE, realm, fileName);

/**
 * Whether the current realm offers the agent type: its list of agent types names it. Used by the delete.
 * @returns {Promise<boolean>} true if software publishers can be read and written in the realm
 */
async function isSoftwarePublisherAvailable(): Promise<boolean> {
  return (await frodo.agent.readAgentTypes()).includes(
    SOFTWARE_PUBLISHER_AGENT_TYPE
  );
}

/**
 * The software publishers of the current realm: the agents of the realm whose type is
 * `SoftwarePublisher`. Used by the delete.
 * @returns {Promise<{ _id: string }[]>} the publishers (the list read: ids and the plain shape)
 */
async function listSoftwarePublishers(): Promise<{ _id: string }[]> {
  return (await frodo.agent.readAgents(false)).filter(
    (agent) => agent._type?._id === SOFTWARE_PUBLISHER_AGENT_TYPE
  ) as { _id: string }[];
}

/**
 * Export the software publishers of every realm (or one realm, or one publisher) as one file per
 * publisher. The content is the single read of the publisher, the object that `pull oauth2-agents`
 * wrote, so that a tree that has publishers does not change; the library lists the publishers of a realm once
 * and reads them one by one (there are few). With a name the list is not read: the publisher is
 * read by its name, and a publisher that does not exist fails.
 *
 * Every publisher is one operation of an {@link OperationRun}: a publisher that cannot be read or
 * written, and a realm whose publishers cannot be listed, are named in one summary and the others
 * are still pulled. A named publisher that does not exist, a name without a single realm and an
 * overrides file that cannot be read fail the command whatever `--allow-failures` says. A realm
 * that does not offer the type has nothing to export, which is not a failure. A `jwkSet` with
 * private or secret key material is replaced by a placeholder and a notice, not a failure, and
 * the key is never printed.
 * @param {string} name optional name: pull only that publisher (needs a single realm)
 * @param {string} realm optional realm: pull only from that realm. Default: every realm
 * @param {boolean} quiet true for the step of `pull all`: say nothing when there is nothing to export
 * @param {boolean} allowFailures true to report publishers that could not be pulled but still succeed. Default: false
 * @param {string | null} overridesFile optional JSON file with `{ "<realm>": [ { "id": "<publisher>", "overrides": { ... } } ] }`, for values that differ between environments
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportSoftwarePublishers(
  name?: string,
  realm?: string,
  quiet: boolean = false,
  allowFailures: boolean = false,
  overridesFile?: string | null
): Promise<boolean> {
  return pullAgentKindFileSet(
    SOFTWARE_PUBLISHER_KIND,
    ({ realm: one, select, overrides }) =>
      frodo.agent.pullSoftwarePublishersConfig(one, select, overrides),
    { name, realm, quiet, allowFailures, overridesFile }
  );
}

/**
 * Import the software publishers of the files `realms/<realm>/realm-config/agents/SoftwarePublisher/<name>.json`
 * (what `pull oauth-software-publishers` writes) into the realms they are
 * in: a publisher that does not exist is created and one that does is replaced by the file. A
 * publisher is a trust anchor (a software statement it signs is accepted when a client registers),
 * so a pull request that changes a file changes who may register clients after the next push: read
 * the files before pushing them. Nothing is ever deleted. The id is the `_id` of the file (a file
 * without one fails: an id is never read from the name of a file); `${NAME}` is filled from `-E/--env`, else from `--env-file`, else from the
 * environment variable of the process (see `src/utils/domain/PlaceholderValues.ts`); a file of another
 * `_type` is refused before anything is sent for it, and a file without `_type` is accepted.
 *
 * The server may complete an object it creates with its defaults, so a publisher that did not
 * exist is written a second time to make the tenant equal to the file (the same as the issuer
 * kind does; a write that replaces an object is harmless when the server added nothing). If that
 * second write fails the publisher is a failure that says it was created. A realm that does not
 * offer the type is skipped with a warning. See {@link pushAgentKindFileSet} for how files, failures and
 * the name work.
 * @param {string} name optional name: push only the file of that publisher (needs a single realm)
 * @param {string} realm optional realm: push only that realm. Default: every realm folder of the tree
 * @param {boolean} allowFailures true to report publishers that could not be pushed but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportSoftwarePublishers(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pushAgentKindFileSet(
    SOFTWARE_PUBLISHER_KIND,
    (reader, one) => frodo.agent.pushSoftwarePublishersConfig(reader, one),
    { name, realm, allowFailures }
  );
}

/** What the delete of software publishers reads and deletes. */
const deleteHooks: DeleteHooks = {
  isAvailable: isSoftwarePublisherAvailable,
  list: listSoftwarePublishers,
  // The library deletes by id, whatever the type: an agent id is unique in a realm (every agent
  // is an identity of the realm), and the id here is one that the list of publishers returned.
  remove: (id) => frodo.agent.deleteAgent(id),
  effect:
    'Dynamic client registrations that present a software statement signed by one of these publishers are rejected until a software publisher for them exists again.',
};

/**
 * Delete the software publishers of every realm (or one realm, or one publisher) from the tenant.
 * A publisher is a trust anchor: deleting it makes the software statements it signed useless, with
 * no undo (a tree in version control holds the files to push back). The publishers are read first,
 * so that the dry run and the answer for a name that does not exist are the same as what a
 * deletion does; a name matches exactly, or ignoring case when that is one publisher. Every
 * deletion is one operation of an {@link OperationRun}: see {@link deleteAgentKind}; whatever a
 * deletion rejects with (the library gives a raw HTTP error for some failures) is a named failure.
 * The guard that asks before a bulk delete is the command's (cli record 0037).
 * @param {string} name optional name: delete only that publisher (needs a single realm)
 * @param {string} realm optional realm: delete only in that realm. Default: every realm
 * @param {boolean} dryRun true to say what would be deleted without deleting it. Default: false
 * @param {boolean} allowFailures true to report publishers that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerDeleteSoftwarePublishers(
  name?: string,
  realm?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  keep?: KeepRule
): Promise<boolean> {
  return deleteAgentKind(SOFTWARE_PUBLISHER_KIND, deleteHooks, {
    name,
    realm,
    dryRun,
    allowFailures,
    keep,
  });
}

/**
 * Show which software publishers a delete would delete and what that does to the registrations
 * they allow, without deleting anything.
 * @param {string} name optional name: only that publisher
 * @param {string} realm optional realm: only that realm
 * @returns {Promise<boolean>} false, after printing why, if the publishers cannot be read
 */
export async function showSoftwarePublisherDeletePlan(
  name?: string,
  realm?: string
): Promise<boolean> {
  return showAgentKindDeletePlan(
    SOFTWARE_PUBLISHER_KIND,
    deleteHooks,
    name,
    realm
  );
}
