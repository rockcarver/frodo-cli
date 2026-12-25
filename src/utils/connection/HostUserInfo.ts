/**
 * The user information of a host (`https://user:password@host/am`): a password
 * that is typed into a host would be printed by every message that names the
 * host, so the command line refuses such a host, and what was saved with one by
 * an earlier version is printed without it.
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md
 *
 * `removeUserInfo` is the function of the same name of frodo-lib
 * (`src/utils/SensitiveDataUtils.ts`), copied because the library does not put
 * it on its facade. `test/unit/HostUserInfo.test.js` holds the two together:
 * change nothing here that does not change there.
 */

/**
 * The start of a URL of a special scheme (`http`, `https`, `ws`, `wss`, `ftp`) up to the last at sign of its
 * authority. A URL parser reads these schemes with any number of slashes and backslashes after the colon.
 */
const USER_INFO_OF_SPECIAL_URL =
  /^([\0-\x20]*(?:https?|wss?|ftp):[/\\]*)[^/\\?#]*@/i;

/**
 * The start of a host or a URL of any other scheme up to the last at sign of its authority: an optional scheme with
 * its two slashes (or only the two slashes), then the user info.
 */
const USER_INFO_OF_URL =
  /^((?![\0-\x20]*(?:https?|wss?|ftp):)[\0-\x20]*(?![\0-\x20])(?:[a-z][a-z0-9+.-]*:\/\/|\/\/)?)[^/?#]*@/i;

/** Tab, line feed and carriage return: a URL parser drops them wherever they stand. */
const SKIPPED_BY_A_URL_PARSER = /[\t\n\r]/;
const SKIPPED_BY_A_URL_PARSER_EVERYWHERE = /[\t\n\r]+/g;

/**
 * Removes the user info of a host or a URL whole, user name and password. A host without user info is returned as the
 * same text, and so is a value that is not text.
 * @param {string} url the host or URL
 * @returns {string} the same text without its user info
 */
export function removeUserInfo(url: string): string {
  // no at sign, no user info
  if (typeof url !== 'string' || !url.includes('@')) return url;
  const skipped = SKIPPED_BY_A_URL_PARSER.test(url);
  const text = skipped
    ? url.replace(SKIPPED_BY_A_URL_PARSER_EVERYWHERE, '')
    : url;
  const match =
    USER_INFO_OF_SPECIAL_URL.exec(text) ?? USER_INFO_OF_URL.exec(text);
  if (match === null) return url;
  // the characters to keep in front of the user info, and up to its at sign
  const keep = match[1].length;
  const end = match[0].length;
  if (!skipped) return url.slice(0, keep) + url.slice(end);
  // the same two counts in the text with its tabs and line breaks
  let seen = 0;
  let from = keep === 0 ? 0 : -1;
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) continue;
    seen++;
    if (seen === keep) from = i + 1;
    if (seen === end) return url.slice(0, from) + url.slice(i + 1);
  }
  return url;
}

/**
 * Whether a host carries user information.
 * @param {string} host a host URL, or a part of a host
 * @returns {boolean} true if it does
 */
export function hasUserInfo(host: string): boolean {
  return removeUserInfo(host) !== host;
}
