import { frodo } from '@rockcarver/frodo-lib';
import { realmFolderOf, trimRealmSlashes } from '../ConfigTreePath';
import { printable } from '../PlainName';

/**
 * What limits a command of the configuration tree to one realm: the realm of the command line, or of FRODO_REALM, and what
 * of a tree or of a config file belongs to it. A command that is given a realm writes nothing of another one, on the tenant
 * or in the folder; without a realm it covers every realm.
 */

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

/** What the help of a push says about its realm argument. */
export const PUSH_REALM_SENTENCE =
  'A realm argument (or FRODO_REALM) limits the push to that realm; without one every realm folder of the tree is pushed.';

/**
 * The realm that a run is limited to.
 * @param {string} realm the value of the realm argument, which is the default realm key when none was typed
 * @returns {string | undefined} the realm without the slashes around it, or undefined for every realm
 */
export function limitedRealm(realm?: string): string | undefined {
  if (!realm || realm === DEFAULT_REALM_KEY) return undefined;
  return trimRealmSlashes(realm);
}

/**
 * The realm that a push means: the root realm can be typed as `root` too, which is the name of its folder, as the pushes of
 * the authentication settings, the journeys and the scripts read it.
 * @param {string} realm the value of the realm argument
 * @returns {string | undefined} the realm, or undefined for every realm
 */
export function pushedRealm(realm?: string): string | undefined {
  const limited = limitedRealm(realm);
  return limited === 'root' ? '/' : limited;
}

/**
 * The realm folder of a tree that holds the files of a realm, below `realms`.
 * @param {string} realm the realm, as `pushedRealm` gives it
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
  return trimRealmSlashes(name) === realm;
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
 * The realm that an API path of AM belongs to: the path names it below `realms`, after `root` or not
 * (`/am/json/realms/root/realms/alpha/...`, or the root realm itself as `/am/json/realms/root/...`). Every other path, of
 * IDM, of the environment or of the global configuration of AM, belongs to no realm, also when the name of an IDM object
 * starts with a realm (`managed/alpha_user`).
 * @param {string} apiPath the path, with or without its leading slash
 * @returns {string | undefined} the realm, `/` for the root realm, or undefined for a path of no realm
 */
export function realmOfApiPath(apiPath: string): string | undefined {
  const segments = String(apiPath)
    .split('?')[0]
    .split('/')
    .filter((segment) => segment !== '');
  // only AM names a realm in its paths
  if (segments[0]?.toLowerCase() !== 'am') return undefined;
  const first = segments.indexOf('realms');
  if (first === -1) return undefined;
  const names: string[] = [];
  let index = first;
  if (segments[index + 1] === 'root') index += 2;
  while (segments[index] === 'realms' && segments[index + 1] !== undefined) {
    names.push(segments[index + 1]);
    index += 2;
  }
  return names.length === 0 ? '/' : names.join('/');
}

/**
 * Whether an API path belongs to another realm than the one of the run.
 * @param {string} apiPath the path
 * @param {string} realm the realm of the run, or undefined for every realm
 * @returns {boolean} true if the run must leave the path alone
 */
export function isPathOfOtherRealm(apiPath: string, realm?: string): boolean {
  if (realm === undefined) return false;
  const own = realmOfApiPath(apiPath);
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
