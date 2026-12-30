import fs from 'fs';
import { frodo } from '@rockcarver/frodo-lib';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import {
  areOfOtherRealmsOnly,
  isRealm,
  limitedRealm,
  needsTenantRealms,
} from '../../utils/configtree/RealmLimit';
import { trimRealmSlashes } from '../../utils/ConfigTreePath';
import { printable } from '../../utils/PlainName';
import { printMessage } from '../../utils/terminal/Console';

/**
 * The realms that a command cannot be limited to, so that a run that would write nothing fails instead of succeeding: each
 * function says why when it refuses.
 */

/**
 * Whether the run was given the root realm (`/`, or `root`) of an Identity Cloud tenant.
 * @param {string} realm the realm of the run, as the command line has it
 * @returns {boolean} true for the root realm of a Cloud tenant
 */
function isRootRealmOfCloud(realm?: string): boolean {
  return (
    limitedRealm(realm) === '/' &&
    frodo.state.getDeploymentType() ===
      frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY
  );
}

/**
 * Whether the run was given the root realm of an Identity Cloud tenant for a type that the realm has none of.
 * @param {string} realm the realm of the run, as the command line has it
 * @param {string} what the objects of the type, in the plural
 * @returns {boolean} true if the run must stop
 */
export function refusesRootRealmOfCloud(
  realm: string | undefined,
  what: string
): boolean {
  if (!isRootRealmOfCloud(realm)) return false;
  printMessage(
    `The root realm of an Identity Cloud tenant has no ${what}, so nothing would be done. Leave the realm out to cover every realm, or give one of its realms.`,
    'error'
  );
  return true;
}

/**
 * Whether a config file of a pull lists nothing for the realm that is given. A file that cannot be read, or that is not an
 * object of realms, is left to the pull, which says why.
 * @param {string} configFile the path of the config file
 * @param {string} realm the realm of the run, as the command line has it
 * @returns {boolean} true if the run must stop
 */
export function refusesFileWithoutRealm(
  configFile: string,
  realm?: string
): boolean {
  const limit = limitedRealm(realm);
  if (limit === undefined) return false;
  let content: unknown;
  try {
    content = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  } catch {
    return false;
  }
  if (
    typeof content !== 'object' ||
    content === null ||
    Array.isArray(content)
  ) {
    return false;
  }
  const listed = Object.keys(content);
  if (listed.some((name) => isRealm(name, limit))) return false;
  const names = listed.map((name) => `'${printable(name)}'`).join(', ');
  printMessage(
    `The config file lists nothing for realm '${printable(limit)}' (it lists ${names || 'no realm'}), so nothing would be pulled.`,
    'error'
  );
  return true;
}

/**
 * The realms of the tenant as the realm argument names them: `/`, a name, or a path of names for a sub-realm.
 * @returns {Promise<string[]>} the realms
 */
async function tenantRealmPaths(): Promise<string[]> {
  const realms = await frodo.realm.readRealms();
  return realms.map((realm) =>
    realm.name === '/'
      ? '/'
      : trimRealmSlashes(`${realm.parentPath ?? ''}/${realm.name}`)
  );
}

/**
 * Whether a run would leave every path of a realm alone for a realm that the tenant does not have, such as a typed
 * mistake. The tenant is asked for its realms only when the paths of realms are all of other realms than the one given,
 * and the root realm is one of every tenant.
 * @param {string} realm the realm that the run is limited to, or undefined for every realm
 * @param {string[]} apiPaths the paths of the run
 * @param {string[]} tenantRealms the realms of the tenant that are known already (see {@link realmsToTellApart})
 * @returns {Promise<boolean>} true if the run must stop
 */
export async function refusesUnknownRealm(
  realm: string | undefined,
  apiPaths: string[],
  tenantRealms: string[]
): Promise<boolean> {
  if (realm === '/' || !areOfOtherRealmsOnly(apiPaths, realm, tenantRealms)) {
    return false;
  }
  if ((await tenantRealmPaths()).includes(realm as string)) return false;
  printMessage(
    `Realm '${printable(realm)}' is not a realm of the tenant.`,
    'error'
  );
  return true;
}

/**
 * The realms of the tenant, for a run that is limited to a realm and has API paths that only they can tell apart; the
 * tenant is not asked otherwise.
 * @param {string} realm the realm that the run is limited to, or undefined for every realm
 * @param {string[]} apiPaths the paths of the run
 * @returns {Promise<string[]>} the realms of the tenant, or none when none is needed
 */
export async function realmsToTellApart(
  realm: string | undefined,
  apiPaths: string[]
): Promise<string[]> {
  return realm !== undefined && apiPaths.some(needsTenantRealms)
    ? tenantRealmPaths()
    : [];
}

/** Whether a folder of organization privileges may hold the global privilege assignments, which belong to no realm. */
async function mayHoldGlobalAssignments(folder: string): Promise<boolean> {
  const reader = fsFileSetReader(frodo.utils.getWorkingDirectory());
  try {
    const entries = await reader.listDirectory(folder);
    // a folder that is not there is for the push to say
    if (entries === undefined) return true;
    for (const entry of entries) {
      if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
      const content = await reader.readFile(`${folder}/${entry.name}`);
      if (JSON.parse(String(content))?._id === 'privilegeAssignments') {
        return true;
      }
    }
  } catch {
    // a file that cannot be read may be the one: the push reads it and says why it cannot
    return true;
  }
  return false;
}

/**
 * What a push of the organization privileges for the root realm of a Cloud tenant comes to. That realm has no
 * configuration of its own, and the global privilege assignments belong to no realm: they are pushed, and a run that has
 * none to push, or that names the configuration of a realm, is refused.
 * @param {string} realm the realm of the run, as the command line has it
 * @param {string} name the one configuration that is named, if any
 * @returns {Promise<boolean>} true if the run must stop
 */
export async function refusesRootRealmOrgPrivileges(
  realm: string | undefined,
  name?: string
): Promise<boolean> {
  if (name === 'privilegeAssignments' || !isRootRealmOfCloud(realm)) {
    return false;
  }
  if (
    name === undefined &&
    (await mayHoldGlobalAssignments('org-privileges'))
  ) {
    printMessage(
      'The root realm of an Identity Cloud tenant has no organization privileges of its own: only the global privilege assignments are pushed.',
      'info'
    );
    return false;
  }
  return refusesRootRealmOfCloud(realm, 'organization privileges of its own');
}
