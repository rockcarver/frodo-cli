import fs from 'fs';
import { frodo } from '@rockcarver/frodo-lib';
import {
  isRealm,
  limitedRealm,
  needsTenantRealms,
} from '../../utils/configtree/RealmLimit';
import { trimRealmSlashes } from '../../utils/ConfigTreePath';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';

/**
 * The realms that a command cannot be limited to, so that a run that would write nothing fails instead of succeeding: each
 * function says why when it refuses.
 */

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
  if (limitedRealm(realm) !== '/') return false;
  if (
    frodo.state.getDeploymentType() !==
    frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY
  )
    return false;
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
 * Whether the realm of the run is no realm of the tenant, such as a typed mistake. The root realm is one of every tenant,
 * and a run that names no realm has none to check.
 * @param {string} realm the realm of the run, as the command line has it
 * @returns {Promise<boolean>} true if the run must stop
 */
export async function refusesUnknownRealm(realm?: string): Promise<boolean> {
  const limit = limitedRealm(realm);
  if (limit === undefined || limit === '/') return false;
  try {
    if ((await tenantRealmPaths()).includes(limit)) return false;
  } catch (error) {
    printError(error, 'Error reading the realms');
    return true;
  }
  printMessage(
    `Realm '${printable(limit)}' is not a realm of the tenant.`,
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
