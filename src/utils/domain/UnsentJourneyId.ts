/**
 * Which listed journey ids the delete of all journeys sends no request for. The library says nothing about an id before
 * it deletes, so these are its two rules written again here, for the dry run to say what the run says
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md):
 *
 * - `deleteJourneys` refuses an id that is not text, is blank, or holds `?` or `;`
 *   (`assertAddressableListedId` of frodo-lib);
 * - its request guard refuses a URL whose path leaves what was meant (`checkRequestPath` of frodo-lib,
 *   `src/utils/RequestPathGuard.ts`), and the id is the end of the path: a `#`, a space or a control character at the end,
 *   and in each part between slashes, as it is and after each of at most three rounds of decoding its escapes, a
 *   backslash, a control character (the C0 block and DEL, not the C1 block), an escaped slash, or `.` or `..` (also before
 *   a `;` and with blanks around it).
 *
 * The routes of the guard that bound how deep a path goes are not written here: no id of a journey spells one.
 * `test/unit/JourneyDeleteDryRunParityFakeTenant.test.js` runs a dry run and a run against the library and compares them.
 * A rule that the library adds needs a row there.
 */

/** An escape of a character of the ASCII range: the only ones that the guard decodes. */
const ASCII_ESCAPE = /%([0-7][0-9A-Fa-f])/g;

/** A blank or a control character, which the guard trims from a name before it asks whether it is `.` or `..`. */
const BLANK = /^[\p{Z}\p{Cc}]$/u;

/** How many times an escape inside an escape is decoded. */
const MAX_DECODE_ROUNDS = 3;

/** Whether a text holds a character of the C0 block or DEL. By code, so that no pattern holds a control character. */
function holdsControl(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Whether a part between slashes is `.` or `..`, without what follows a `;` and the blanks at both ends. */
function isDotName(part: string): boolean {
  const name = part.split(';')[0];
  let from = 0;
  let to = name.length;
  while (from < to && BLANK.test(name[from])) from++;
  while (to > from && BLANK.test(name[to - 1])) to--;
  const trimmed = name.slice(from, to);
  return trimmed === '.' || trimmed === '..';
}

/** Whether one part of the path is refused, as it is or once its escapes are decoded. */
function isRefusedSegment(segment: string): boolean {
  let text = segment;
  for (let round = 0; round <= MAX_DECODE_ROUNDS; round++) {
    if (
      text.includes('\\') ||
      holdsControl(text) ||
      // a slash can only be there because an escape was decoded
      text.includes('/') ||
      text.split('/').some(isDotName)
    ) {
      return true;
    }
    const decoded = text.replace(ASCII_ESCAPE, (_escape, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    if (decoded === text) return false;
    text = decoded;
  }
  return false;
}

/**
 * Whether the delete of all journeys of the library sends no request for a listed journey id.
 * @param {unknown} id the id as the tenant lists it
 * @returns {boolean} true if the run fails that journey without a request
 */
export function isUnsentJourneyId(id: unknown): boolean {
  if (typeof id !== 'string' || id.trim() === '' || /[?;]/.test(id)) {
    return true;
  }
  if (id.includes('#') || id.charCodeAt(id.length - 1) <= 0x20) return true;
  return id.split('/').some(isRefusedSegment);
}
