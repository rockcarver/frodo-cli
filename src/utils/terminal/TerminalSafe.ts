/**
 * What may reach a terminal. A value that the tenant gave (a name, a description, a message) can hold control
 * sequences, which move the cursor, erase lines, set the title of the window, write the clipboard or hide text. The one
 * sequence that this output keeps is the one that the command line itself uses, for colors and styles; every other
 * control character is written out as `\uXXXX`, so that it shows what it is and does nothing. An escape sequence
 * without its escape character is plain text, so nothing has to be parsed.
 *
 * Imports nothing, so that every module that writes to the terminal can use it.
 */

/**
 * A color or style sequence (SGR), a line break written as two characters, or a control character other than the line
 * break and the tab. The first two are matched so that they can be kept.
 */
const CONTROLS =
  // eslint-disable-next-line no-control-regex
  /\x1b\[([0-9;]*)m|\r\n|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** The parameters of an SGR sequence that only color or style text: nothing that blinks or hides it. */
const COLOR_AND_STYLE: ReadonlySet<number> = new Set([
  0, 1, 2, 3, 4, 7, 9, 22, 23, 24, 27, 29, 30, 31, 32, 33, 34, 35, 36, 37, 39,
  40, 41, 42, 43, 44, 45, 46, 47, 49, 90, 91, 92, 93, 94, 95, 96, 97, 100, 101,
  102, 103, 104, 105, 106, 107,
]);

/**
 * @param {string} parameters what stands between `ESC [` and `m`
 * @returns {boolean} true if the sequence only colors or styles text
 */
function isColorOrStyle(parameters: string): boolean {
  const codes = parameters.split(';').map(Number);
  for (let at = 0; at < codes.length; at++) {
    const code = codes[at];
    if (code === 38 || code === 48) {
      // a color of the extended palette: `5;n` or `2;r;g;b` follow
      const length = codes[at + 1] === 5 ? 2 : codes[at + 1] === 2 ? 4 : 0;
      if (length === 0 || at + length >= codes.length) return false;
      at += length;
    } else if (!COLOR_AND_STYLE.has(code)) {
      return false;
    }
  }
  return true;
}

const writtenOut = (character: string): string =>
  `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;

/**
 * @param {string} text what is about to be written to a terminal
 * @returns {string} the text with its colors, its line breaks and its tabs, and no other control character
 */
export function terminalSafe(text: string): string {
  return String(text).replace(CONTROLS, (found, parameters) => {
    if (found === '\r\n') return found;
    if (parameters !== undefined && isColorOrStyle(parameters)) return found;
    // eslint-disable-next-line no-control-regex
    return found.replace(/[\x00-\x1f\x7f-\x9f]/g, writtenOut);
  });
}

/**
 * {@link terminalSafe} for the content of a table: a cell, a row, or the object that describes a cell or a row. Any
 * other value is returned as it is.
 * @param {T} cell the content
 * @returns {T} the content with its texts made safe
 */
export function terminalSafeCell<T>(cell: T): T {
  if (typeof cell === 'string') {
    // a table breaks a cell into its lines at the line feed: a carriage return
    // of a CRLF would be left alone at the end of a line
    return terminalSafe(cell.replace(/\r\n/g, '\n')) as T;
  }
  if (Array.isArray(cell)) return cell.map(terminalSafeCell) as T;
  if (cell && Object.getPrototypeOf(cell) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(cell).map(([key, value]) => [
        terminalSafe(key),
        terminalSafeCell(value),
      ])
    ) as T;
  }
  return cell;
}
