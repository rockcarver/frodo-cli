/**
 * The rule for a name that is put into the path of a request as it is, and the text of such a name in a
 * message. The library puts the id of an object into the path of a request as it is given, so an id with a
 * slash, a `..` segment, a `?` or a `#` in it names another object than the one that was listed, whatever
 * the tenant lists; so does an id with a `;`, because a server may read what follows a `;` as a path
 * parameter and not as part of the name (`a;b` may address `a`). A command that deletes by an id that the
 * tenant listed never sends one that is not a plain name, and a selector that is an id is one too
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path).
 */

/** What a plain name is, in the words of a message about an id that is not one. */
export const PLAIN_NAME_RULE =
  'a plain name is not blank, does not start or end with a blank, is not just a dot, and has no /, \\, ?, #, %, ;, .., control character, lone surrogate, text direction control or invisible separator';

/**
 * The format characters that make a name look like another one or hide in it, which no name holds: the text
 * direction controls (U+202A to U+202E, U+2066 to U+2069) reorder what a terminal shows, so that one name reads
 * as another ("Trojan Source"), and the zero width space (U+200B), the word joiner (U+2060) and the byte order
 * mark (U+FEFF) are invisible separators. Every other format character (a zero width joiner or non-joiner, a
 * left-to-right or right-to-left mark, a tag character, a soft hyphen) is part of the spelling of a language or
 * of an emoji sequence, so a name may hold it.
 */
const SPOOFING_CHARACTER = /[\u202A-\u202E\u2066-\u2069\u200B\u2060\uFEFF]/u;

/**
 * What shows nothing: the blanks (`\s`), the format characters (`\p{Cf}`), the Unicode default-ignorable code
 * points that are neither (the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0, the combining grapheme joiner
 * U+034F, the Khmer inherent vowels U+17B4 and U+17B5, the variation selectors) and the braille pattern blank
 * (U+2800), a symbol that draws no dot.
 */
const SHOWS_NOTHING = /[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * Whether a text shows nothing: it is empty, or made only of characters that show nothing (blanks, line and
 * paragraph separators, a zero width space, a word joiner, a byte order mark, a joiner, a Hangul filler, a braille
 * blank). A name that is made of those looks like no name at all, so it is blank in the sense of a selector, and
 * `trim()` alone does not see it (it does not strip a zero width space or a word joiner). A name that merely holds
 * one of them among other characters is not blank.
 * @param {string} text the text
 * @returns {boolean} true if nothing of the text can be seen
 */
export function isBlankText(text: string): boolean {
  return text.replace(SHOWS_NOTHING, '') === '';
}

/**
 * Whether a text holds a control character: one of the C0 and C1 controls, or the line separator (U+2028) or the
 * paragraph separator (U+2029), which end a line in a log or a terminal as a line feed does and are no control
 * character of Unicode, so that `\p{Cc}` alone does not see them.
 * @param {string} text the text
 * @returns {boolean} true if the text holds a control character
 */
export function holdsControlCharacter(text: string): boolean {
  return /[\p{Cc}\u2028\u2029]/u.test(text);
}

/**
 * Whether an id is a plain name. The library puts the id into the path of the request as it is given,
 * so an id with a slash, a `..` segment, a `?`, a `#` or a `;` in it would name another object than the one that
 * was listed or typed, whatever the tenant lists. A command never puts such an id into its request. An id with a
 * text direction control or an invisible separator is not sent either: what is shown for it would not be what it
 * is. A blank at the start or the end is trimmed by a server, so the id would name another object, and a lone
 * surrogate is no text a request can carry; the library refused both per function before its request layer did
 * one check for every request.
 * @param {string} name the id, without any type prefix
 * @returns {boolean} true if the name is safe to put into a path and to show
 */
export function isPlainName(name: string): boolean {
  return (
    !isBlankText(name) &&
    name === name.trim() &&
    name !== '.' &&
    !name.includes('..') &&
    !/[/\\?#%;\p{Cs}]/u.test(name) &&
    !holdsControlCharacter(name) &&
    !SPOOFING_CHARACTER.test(name)
  );
}

/**
 * Text that the tenant gave, as a message shows it: every control character (the line separator U+2028 and the
 * paragraph separator U+2029 are two, as in {@link holdsControlCharacter}) and every format character (a
 * right-to-left override and the other text direction controls, a zero width space, a joiner, a mark, a tag
 * character) written out as `\uXXXX` (`\u{XXXXX}` beyond U+FFFF), so that it cannot change what the terminal
 * shows or hide in a name. This is for the display only: a name that holds a joiner is a plain name and is sent
 * as it is. The text of a value that is not text, which a listing can hold, is written out the same way instead
 * of failing.
 * @param {string} text the text
 * @returns {string} the text without a raw control or format character
 */
export function printable(text: string): string {
  return String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (character) => {
    const code = character.codePointAt(0) as number;
    const hex = code.toString(16);
    return code > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
  });
}

/**
 * A listed id as a message shows it: quoted, and every control or format character written out as
 * `\uXXXX`, so that it cannot change what the terminal shows. `JSON.stringify` writes out the characters
 * below U+0020 only; DEL, the controls of U+0080 to U+009F and the format characters are written out here.
 * @param {string} id the listed id
 * @returns {string} the id as a quoted text without a raw control or format character
 */
export function shownId(id: string): string {
  return printable(JSON.stringify(id));
}

/**
 * A listed id as a message shows it in single quotes, the way the rest of the message names an object
 * (`Service 'email' ...`), with every control or format character written out. Unlike {@link shownId} it does not
 * escape a quote or a backslash in the id.
 * @param {string} id the listed id
 * @returns {string} the id in single quotes without a raw control or format character
 */
export function shownIdInSingleQuotes(id: string): string {
  return `'${printable(id)}'`;
}

/** How many characters of a name a line of a plan, a run or a refusal of `frodo config delete` shows before it is cut. */
export const SHOWN_NAME_LENGTH = 128;

/**
 * A name that a tenant gave, as one line of a plan, a run or a refusal shows it: written out as {@link printable} does,
 * and cut after {@link SHOWN_NAME_LENGTH} characters with `...`, so that one hostile name cannot fill the screen. The cut is
 * for the display only: what a request carries is the name as it was listed. The length is the one of a string
 * in JavaScript; a character that is written out (`\u202e`) is kept whole or left out, never cut in two, and a character
 * beyond U+FFFF is never split.
 * @param {string} text the name
 * @param {number} [length=SHOWN_NAME_LENGTH] how many characters of the written-out name to show
 * @returns {string} the name, without a raw control or format character and at most `length` characters long, and `...`
 */
export function shownName(
  text: string,
  length: number = SHOWN_NAME_LENGTH
): string {
  let shown = '';
  for (const character of String(text)) {
    const piece = printable(character);
    if (shown.length + piece.length > length) return `${shown}...`;
    shown += piece;
  }
  return shown;
}
