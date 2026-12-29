import { frodo } from '@rockcarver/frodo-lib';
import { realmFolderOf, trimRealmSlashes } from '../ConfigTreePath';
import { printable } from '../PlainName';
import { folderNamesOf } from './TreeLinks';

/**
 * What limits a command of the configuration tree to one realm: the realm of the command line, or of FRODO_REALM, and what
 * of a tree or of a config file belongs to it. A command that is given a realm writes nothing of another one, on the tenant
 * or in the folder; without a realm it covers every realm.
 */

/** What the help of a push says about its realm argument. */
export const PUSH_REALM_SENTENCE =
  'A realm argument (or FRODO_REALM) limits the push to that realm; without one every realm folder of the tree is pushed.';

/**
 * A realm as a path of names without the slashes around it; the root realm can be written as `root` too, which is the name
 * of its folder.
 * @param {string} realm the realm, as it is typed or as a file names it
 * @returns {string} the realm
 */
export function asRealm(realm: string): string {
  const trimmed = trimRealmSlashes(realm);
  return trimmed === 'root' ? '/' : trimmed;
}

/**
 * The realm that a run is limited to.
 * @param {string} realm the value of the realm argument, which is the default realm key when none was typed
 * @returns {string | undefined} the realm, or undefined for every realm
 */
export function limitedRealm(realm?: string): string | undefined {
  if (!realm || realm === frodo.utils.constants.DEFAULT_REALM_KEY) {
    return undefined;
  }
  return asRealm(realm);
}

/**
 * The realm folder of a tree that holds the files of a realm, below `realms`.
 * @param {string} realm the realm, as `limitedRealm` gives it
 * @returns {string} the folder below the tree, for example `realms/alpha`
 */
export function realmTreeFolder(realm: string): string {
  return `realms/${realmFolderOf(realm)}`;
}

/**
 * Whether a key of a config file or a realm that a tree names is the realm that the run is limited to.
 * @param {string} name the realm as a file or a tree names it
 * @param {string} realm the realm of the run
 * @returns {boolean} true if they are the same realm
 */
export function isRealm(name: string, realm: string): boolean {
  return asRealm(name) === realm;
}

/**
 * The entries of a config file that are of the realm of the run; the entries of every other realm are left out.
 * @param {Record<string, T>} entries the content of the file, by realm
 * @param {string} realm the realm of the run, or undefined for every realm
 * @returns the entries to use and the realms of the file that are left out
 */
export function entriesOfRealm<T>(
  entries: Record<string, T>,
  realm?: string
): { kept: Record<string, T>; leftOut: string[] } {
  if (realm === undefined) return { kept: entries, leftOut: [] };
  const kept: Record<string, T> = {};
  const leftOut: string[] = [];
  for (const [name, value] of Object.entries(entries)) {
    if (isRealm(name, realm)) kept[name] = value;
    else leftOut.push(name);
  }
  return { kept, leftOut };
}

/**
 * The realm that an API path of AM belongs to. The path names it in its query (`?realm=`), below `realms`, after `root` or
 * not (`/am/json/realms/root/realms/alpha/...`, or the root realm itself as `/am/json/realms/root/...`), or, in the older
 * form, right after the service (`/am/json/alpha/...`, and `/am/json/realm-config/...` for the root realm). Every other
 * path, of IDM, of the environment or of the global configuration of AM, belongs to no realm, also when the name of an IDM
 * object starts with a realm (`managed/alpha_user`).
 * @param {string} apiPath the path, with or without its leading slash
 * @param {string[]} tenantRealms the realms of the tenant, which tell a realm of the older form from anything else
 * @returns {string | undefined} the realm, `/` for the root realm, or undefined for a path of no realm
 */
export function realmOfApiPath(
  apiPath: string,
  tenantRealms: string[] = []
): string | undefined {
  const text = String(apiPath);
  const query = text.indexOf('?');
  const named =
    query === -1
      ? undefined
      : new URLSearchParams(text.slice(query + 1)).get('realm');
  if (named) return asRealm(named);
  const segments = (query === -1 ? text : text.slice(0, query))
    .split('/')
    .filter((segment) => segment !== '');
  // only AM names a realm in its paths
  if (segments[0]?.toLowerCase() !== 'am') return undefined;
  const first = segments.indexOf('realms');
  if (first !== -1) {
    const names: string[] = [];
    let index = first;
    if (segments[index + 1] === 'root') index += 2;
    while (segments[index] === 'realms' && segments[index + 1] !== undefined) {
      names.push(segments[index + 1]);
      index += 2;
    }
    return names.length === 0 ? '/' : names.join('/');
  }
  // the older form: the segments after the service name the realm
  const rest = segments.slice(2).map((segment) => segment.toLowerCase());
  if (rest[0] === 'realm-config') return '/';
  return [...tenantRealms]
    .sort((a, b) => b.length - a.length)
    .find(
      (realm) =>
        realm !== '/' &&
        realm
          .toLowerCase()
          .split('/')
          .every((name, position) => rest[position] === name)
    );
}

/**
 * Whether only the realms of the tenant tell which realm an API path belongs to: a path of AM in the older form, whose
 * segment after the service may be the name of a realm.
 * @param {string} apiPath the path, with or without its leading slash
 * @returns {boolean} true for such a path
 */
export function needsTenantRealms(apiPath: string): boolean {
  const [path, query] = String(apiPath).split('?');
  if (query && new URLSearchParams(query).get('realm')) return false;
  const segments = path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => segment.toLowerCase());
  return (
    segments[0] === 'am' &&
    segments.length > 2 &&
    !segments.includes('realms') &&
    segments[2] !== 'realm-config' &&
    segments[2] !== 'global-config'
  );
}

/**
 * Whether the realm of a run would leave every path of a realm alone: there are paths of realms, and none is of this one.
 * @param {string[]} apiPaths the paths of the run
 * @param {string} realm the realm of the run, or undefined for every realm
 * @param {string[]} tenantRealms the realms of the tenant
 * @returns {boolean} true if the paths of realms are all of other realms
 */
export function areOfOtherRealmsOnly(
  apiPaths: string[],
  realm?: string,
  tenantRealms: string[] = []
): boolean {
  if (realm === undefined) return false;
  const realms = apiPaths.map((path) => realmOfApiPath(path, tenantRealms));
  return !realms.includes(realm) && realms.some((own) => own !== undefined);
}

/**
 * Whether an API path belongs to another realm than the one of the run.
 * @param {string} apiPath the path
 * @param {string} realm the realm of the run, or undefined for every realm
 * @param {string[]} tenantRealms the realms of the tenant
 * @returns {boolean} true if the run must leave the path alone
 */
export function isPathOfOtherRealm(
  apiPath: string,
  realm?: string,
  tenantRealms: string[] = []
): boolean {
  if (realm === undefined) return false;
  const own = realmOfApiPath(apiPath, tenantRealms);
  return own !== undefined && own !== realm;
}

/**
 * What is said about the entries of a config file that are of other realms than the one of the run.
 * @param {string[]} leftOut the realms of the file that are not used
 * @param {string} realm the realm of the run
 * @returns {string} the message
 */
export function leftOutRealmsMessage(leftOut: string[], realm: string): string {
  const names = leftOut.map((name) => `'${printable(name)}'`).join(', ');
  return `Only realm '${printable(realm)}' was asked for: the entries of the config file for the realm ${names} are not used.`;
}

/** The names of the folders below a folder, none when it cannot be listed. */
function foldersBelow(folder: string): string[] {
  try {
    return folderNamesOf(folder);
  } catch {
    return [];
  }
}

/**
 * The realms, other than the one of the run, whose folder below `realms` holds files of what is pushed: a push for one realm
 * leaves them alone, and says so. Sub-realm folders are looked for where a deployment may have sub-realms.
 * @param {string} realmsDir the folder `realms` of the tree
 * @param {string} realm the realm of the run, as `limitedRealm` gives it
 * @param {(folder: string) => boolean} holds whether a realm folder holds files of what is pushed
 * @param {boolean} sendsToCloudRoot whether a push without a realm sends to the root realm of a Cloud tenant; default: no,
 * so that realm is then not one that a given realm leaves alone
 * @returns {string[]} the realms that are left alone, in the order of their names
 */
export function realmsLeftAlone(
  realmsDir: string,
  realm: string,
  holds: (folder: string) => boolean,
  sendsToCloudRoot = false
): string[] {
  const cloud =
    frodo.state.getDeploymentType() ===
    frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY;
  const found: string[] = [];
  const visit = (folder: string, depth: number): void => {
    const name = folder === 'root' ? '/' : folder;
    if (
      name !== realm &&
      !(cloud && name === '/' && !sendsToCloudRoot) &&
      holds(`${realmsDir}/${folder}`)
    ) {
      found.push(name);
    }
    // the realms below the root realm are beside its folder, and a Cloud tenant has no sub-realms
    if (cloud || folder === 'root' || depth === 3) return;
    for (const child of foldersBelow(`${realmsDir}/${folder}`)) {
      visit(`${folder}/${child}`, depth + 1);
    }
  };
  for (const folder of folderNamesOf(realmsDir)) visit(folder, 0);
  return found.sort();
}

/**
 * What is said about the files of other realms that a push for one realm does not send.
 * @param {string[]} leftAlone the realms whose files are not sent
 * @param {string} realm the realm of the run
 * @param {string} what what the files hold, in the plural
 * @returns {string} the sentence
 */
export function leftAloneRealmsMessage(
  leftAlone: string[],
  realm: string,
  what: string
): string {
  const names = leftAlone.map((name) => `'${printable(name)}'`).join(', ');
  return `Only realm '${printable(realm)}' was asked for: the ${what} of the realm ${names} are not pushed.`;
}
