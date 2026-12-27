/**
 * The config-manager kind `oauth-cimd-profiles`: CIMD profiles (the agent type `CIMDProfile`, the
 * allow-list of `https://` client ID URL patterns for OAuth 2.0 clients that identify themselves
 * with a Client ID Metadata Document) as files of the fr-config-manager tree,
 * `realms/<realm>/realm-config/agents/CIMDProfile/<id>.json`.
 *
 * The pull and the push are the library's file-set functions (`pullCimdProfilesConfig`, `pushCimdProfilesConfig`),
 * run through the runners for one agent type of {@link ./ConfigManagerAgentKind}, which hold what every command of the family
 * does with a command line (the realm, a name, the root realm of a Cloud tenant, `--allow-failures`). What is specific to CIMD
 * profiles is here, and in the library:
 * - the type exists on Cloud today and on self-hosted deployments with PingAM 9.0, so a realm without it is a notice of
 *   the pull and a skipped outcome of the push, not a failure;
 * - a profile holds no secret: the file is the profile in the plain shape (a property that is set on the object as its
 *   value; nothing for one that is unset, inherited or null), without `_rev`, like every file under
 *   `realms/<realm>/realm-config/agents/**`: the one list request of a realm is all a pull needs;
 * - the server accepts a space, a bracket and a pipe character in an id although the documentation calls them
 *   invalid, so the push warns about such an id.
 */
import { frodo } from '@rockcarver/frodo-lib';
import { shownIdInSingleQuotes } from '../utils/PlainName';
import { printMessage } from '../utils/terminal/Console';
import {
  agentKindFilePath,
  pullAgentKindFileSet,
  pushAgentKindFileSet,
  showAgentKindDeletePlan,
  type AgentKindSpec,
  type DeleteHooks,
} from './ConfigManagerAgentKind';

const { cimd } = frodo.oauth2oidc;

/** The agent type of a CIMD profile, which names the folder of its files. */
export const CIMD_PROFILE_AGENT_TYPE = 'CIMDProfile';

/** The name of the kind, which is the name of its commands. */
export const OAUTH_CIMD_PROFILES_KIND = 'oauth-cimd-profiles';

/** What the kind is called in its messages. */
export const CIMD_PROFILE_KIND: AgentKindSpec = {
  agentType: CIMD_PROFILE_AGENT_TYPE,
  label: 'CIMD profile',
  plural: 'CIMD profiles',
};

/**
 * The path of the file of a CIMD profile, relative to the working directory.
 * @param {string} realm the realm, as the state names it
 * @param {string} fileName the file name without the extension
 * @returns {string} `realms/<realm or root>/realm-config/agents/CIMDProfile/<fileName>.json`
 */
export const cimdProfileFilePath = (realm: string, fileName: string): string =>
  agentKindFilePath(CIMD_PROFILE_AGENT_TYPE, realm, fileName);

/**
 * Export the CIMD profiles of every realm (or one realm, or one profile) as one file per profile.
 * The library lists the profiles once per realm, also for a named one, so that a pull with and without
 * `-i` writes the same bytes and an id the server holds ignoring case (or with a character outside
 * the basic multilingual plane) is found; the stored id names the file. The list item is the
 * profile: one request per realm, and no request by id.
 *
 * A realm or a deployment that does not offer CIMD profiles has nothing to export: it is
 * success, no profile is requested, and (unless `quiet`) the library says so. With a name it fails.
 * Every profile is one operation of an {@link OperationRun}: a profile whose file cannot be
 * written, and a realm whose profiles cannot be read, are named in one summary and the others are
 * still pulled. A named profile that does not exist, a name without a single realm and an
 * overrides file that cannot be read fail the command whatever `--allow-failures` says.
 * @param {string} name optional name: pull only that profile (matched ignoring case; needs a single realm)
 * @param {string} realm optional realm: pull only from that realm. Default: every realm (the root realm of a Cloud tenant has no CIMD profiles)
 * @param {boolean} quiet true for the step of `pull all`: say nothing when there is nothing to export
 * @param {boolean} allowFailures true to report profiles that could not be pulled but still succeed. Default: false
 * @param {string | null} overridesFile optional JSON file with `{ "<realm>": [ { "id": "<profile>", "overrides": { ... } } ] }`, for values that differ between environments
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportCIMDProfiles(
  name?: string,
  realm?: string,
  quiet: boolean = false,
  allowFailures: boolean = false,
  overridesFile?: string | null
): Promise<boolean> {
  return pullAgentKindFileSet(
    CIMD_PROFILE_KIND,
    ({ realm: one, select, overrides }) =>
      cimd.pullCimdProfilesConfig(one, select, overrides),
    { name, realm, quiet, allowFailures, overridesFile }
  );
}

/** Characters in an id that the server accepts although the documentation calls them invalid. */
const UNUSUAL_ID_CHARACTERS = /[ [\]|]/;

/**
 * Warns about the id of a file that the push reads: the server accepts a space, a bracket or a pipe character in an id,
 * but the console may not manage the profile.
 * @param {string} realm the realm of the file
 * @param {string} file the file name with its extension
 * @param {string} text the text of the file
 */
function warnAboutUnusualId(realm: string, file: string, text: string): void {
  let id: unknown;
  try {
    id = (JSON.parse(text) as { _id?: unknown } | null)?._id;
  } catch {
    // a file that is not JSON is the library's to fail
    return;
  }
  if (typeof id === 'string' && UNUSUAL_ID_CHARACTERS.test(id)) {
    printMessage(
      `CIMD profile ${shownIdInSingleQuotes(id)} (${file}) of realm '${realm}' has a space, a bracket or a pipe character in its id. The server accepts it, but the console may not manage the profile.`,
      'warn'
    );
  }
}

/**
 * Import the CIMD profiles of the files `realms/<realm>/realm-config/agents/CIMDProfile/<name>.json`
 * (what `pull oauth-cimd-profiles` writes) into the realms they are in: a profile that does not exist is
 * created and one that does is replaced by exactly what the file holds (what the file leaves out is
 * removed). A profile is never deleted. The id is the `_id` of the file (a file without one fails:
 * an id is never read from the name of a file); `${NAME}` is filled from `-E/--env`, else from `--env-file`, else from the environment variable of
 * the process (see `src/utils/domain/PlaceholderValues.ts`); plain and wrapped values are sent as they are. The
 * library refuses an id the server cannot hold and a file of another `_type`, and writes a created
 * profile a second time when the server completed it with its defaults, so that it equals the file.
 *
 * A realm or a deployment that does not offer CIMD profiles is skipped with one warning, which is not a failure. The
 * scripts and journeys that a profile names must exist already: push them first. See {@link pushAgentKindFileSet} for
 * how files, failures and the name work.
 * @param {string} name optional name: push only the file of that profile (needs a single realm)
 * @param {string} realm optional realm: push only that realm. Default: every realm folder of the tree (the root realm of a Cloud tenant has no CIMD profiles)
 * @param {boolean} allowFailures true to report profiles that could not be pushed but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportCIMDProfiles(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pushAgentKindFileSet(
    CIMD_PROFILE_KIND,
    (reader, one) => cimd.pushCimdProfilesConfig(reader, one),
    { name, realm, allowFailures, inspectFile: warnAboutUnusualId }
  );
}

/** What the delete of CIMD profiles reads and deletes. */
const deleteHooks: DeleteHooks = {
  isAvailable: () => cimd.isCIMDProfileAvailable(),
  list: () => cimd.readCIMDProfiles(),
  remove: (id) => cimd.deleteCIMDProfile(id),
  effect:
    'A client that identifies itself with a Client ID Metadata Document that only these profiles allow is rejected (invalid_client) until a profile for it exists again.',
};

/**
 * Show which CIMD profiles a delete would delete and what that does to the clients that only
 * they allow, without deleting anything.
 * @param {string} name optional name: only that profile
 * @param {string} realm optional realm: only that realm
 * @returns {Promise<boolean>} false, after printing why, if the profiles cannot be read
 */
export async function showCIMDProfileDeletePlan(
  name?: string,
  realm?: string
): Promise<boolean> {
  return showAgentKindDeletePlan(CIMD_PROFILE_KIND, deleteHooks, name, realm);
}
