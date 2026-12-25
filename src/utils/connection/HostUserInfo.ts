/**
 * The user information of a host (`https://user:password@host/am`): a password
 * that is typed into a host would be printed by every message that names the
 * host, so the command line refuses such a host, and what was saved with one by
 * an earlier version is printed without it.
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md
 */
import type { Command } from 'commander';

/**
 * What stands in front of the user information, and the user information with
 * its at sign, in the forms that are read:
 *
 * - `http`, `https`, `ws`, `wss` and `ftp` with any number of slashes and
 *   backslashes after the colon, as a URL parser reads them (`https:/u:p@host`);
 * - any other scheme with its two slashes, and `//host`;
 * - `user:password@host` without a scheme. Without a colon it is no user
 *   information: an alias or a part of a host such as `admin@prod` is what
 *   names a connection profile.
 *
 * The user information ends at the last at sign of the authority.
 */
const FORMS = [
  /^([\0-\x20]*(?:https?|wss?|ftp):[/\\]*)([^/\\?#]*@)/i,
  /^([\0-\x20]*(?:[a-z][a-z0-9+.-]*:)?\/\/)([^/?#]*@)/i,
  /^([\0-\x20]*)([^/\\?#@:\s]*:[^/?#]*@)/,
];

/**
 * A host without its user information. A host that holds none comes back as it
 * went in.
 * @param {string} host a host URL, an alias or a part of a host
 * @returns {string} the same text without user information
 */
export function withoutUserInfo(host: string): string {
  if (typeof host !== 'string' || !host.includes('@')) return host;
  // a URL parser drops tabs and line breaks wherever they stand
  const text = host.replace(/[\t\n\r]+/g, '');
  for (const form of FORMS) {
    const match = form.exec(text);
    if (match) return match[1] + text.slice(match[0].length);
  }
  return host;
}

/**
 * Whether a host carries user information.
 * @param {string} host a host URL, an alias or a part of a host
 * @returns {boolean} true if it does
 */
export function hasUserInfo(host: string): boolean {
  return withoutUserInfo(host) !== host;
}

/**
 * Ends the command when a host holds user information. The message names where
 * the host was given and never the host itself: it holds a password.
 * @param {Command} command the command that is running
 * @param {string | undefined} host the host, if one was given
 * @param {string} where what holds it, for example `argument 'host'`
 */
export function refuseUserInfo(
  command: Command,
  host: string | undefined,
  where: string
): void {
  if (!hasUserInfo(host)) return;
  command.error(
    `error: the host in ${where} holds user information (https://user:password@host). Give the host without it, and log in with the username and password arguments or with a connection profile.`,
    { exitCode: 1, code: 'commander.invalidArgument' }
  );
}
