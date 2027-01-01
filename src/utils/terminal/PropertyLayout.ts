/**
 * One layout for "a set of properties or an object": what a command that
 * describes one thing prints, as a string. Pure functions: no output, no
 * terminal, no clock. The caller passes the terminal width (and only when
 * stdout is a terminal); `printDocument` in `Console.ts` does that and prints.
 *
 * A document is a list of PARTS:
 *
 * | Part                                        | Looks like                                           |
 * | ------------------------------------------- | ---------------------------------------------------- |
 * | `{ heading }`                               | one line: the identity of the thing                  |
 * | `{ block: rows }`                           | label and value rows                                 |
 * | `{ section: title, rows \| text \| items }` | a blank line, a heading line, then rows, a paragraph |
 * |                                             | or a plain list                                      |
 * |                                             | `rows` may be followed by `lines`, never wrapped     |
 * | `{ section: title, table }`                 | a blank line, a heading line, then a table of        |
 * |                                             | columns in a box, or a list when it does not fit     |
 *
 * `rows` is a plain object or a list of `[label, value]` pairs. Rules:
 *
 * - **One label column for the whole document**: as wide as the longest label
 *   (indent included), at most 40% of the width, so every value starts in the
 *   same column.
 * - **Values wrap without loss, and only when a width is given.** Nothing is
 *   cut and nothing ends in an ellipsis. No width (a pipe, a file) means no
 *   wrapping at all. A line that fits keeps its spaces and its indentation (a
 *   pasted script or an aligned list stays as it is); a line that does not fit
 *   is broken at its spaces, and runs of spaces and leading blanks of THAT line
 *   become single spaces. So a terminal and a pipe print the same text for
 *   every line that fits.
 * - **A table** (`PropertyTable`) has vertical dividers and one rule under its
 *   header. It is drawn when it fits one column short of the terminal; the
 *   cells of the columns that it names wrap at their spaces for that, down to
 *   16 columns or their longest word, which is never cut. When it still does
 *   not fit, or is wider than 500 columns, its list is shown instead. It has
 *   colours only when a width is given (stdout is a terminal).
 * - **A word that cannot be broken is the one exception to the width.** A word
 *   wider than its column (a URL, an id, a sentence in a language written
 *   without spaces) is never cut: a line holds at most `width - 1` columns
 *   except such a word, which takes a line of its own and runs past the edge,
 *   so that it can still be copied. (A label is hard-broken at its column.)
 * - **The columns have floors**, so that a very narrow terminal still shows
 *   everything: the label column is at least 14 (the longest word of a label
 *   that a command has today fits) and the value column at least 10 wide.
 *   Below a width of about 26 a row is therefore wider than the terminal and
 *   the terminal wraps it; nothing is lost, and nothing is printed that is not
 *   in the data. The label column is also capped: a label longer than 80
 *   columns is broken at 80 when there is no width, and at 200 whatever the
 *   width, so that no number a caller gives makes the padding of every row
 *   longer than a string can be.
 * - A text keeps its line breaks (`\n` and `\r\n`; a lone `\r` is written as
 *   `\x0d`). `false` and `0` are shown. `null`,
 *   `undefined` and `''` are an empty cell (no row with `empty: 'omit'`).
 *   A list of scalars is one line per item, the label on the first line.
 *   A nested object is an indented group, an array of objects one group per
 *   element headed `label 1`, `label 2`. An empty object prints nothing, not
 *   even a heading. Anything else is shown as JSON on one line with spaces
 *   after its commas and colons, so that it wraps.
 * - **Nothing a tenant gives can move the cursor or colour the terminal**:
 *   control characters, escape sequences, line and paragraph separators and
 *   invisible format characters (zero width, bidi, byte order mark) are
 *   printed as `\xNN` or `\u{...}`.
 * - **Hostile input never throws.** Only own properties are read; a cycle
 *   prints `[circular]`; a getter that throws or a revoked Proxy prints
 *   `[cannot be shown]`; a structure deeper than `maxDepth` (at most 64, never
 *   more) prints as one JSON value; a part, a block, a text or a list of any
 *   size is drawn with loops, never with a spread of its lines into a call, so
 *   the size of the output is limited by memory, not by the stack. An object
 *   that is reached twice and is no cycle prints twice, as `JSON.stringify`
 *   does (data from a tenant is a tree and cannot share anything).
 * - Widths are DISPLAY widths (wide characters take two columns, combining
 *   marks none). Colours come from `ColorTheme.ts` and are added after the
 *   layout, so colour never changes it. The theme paints the labels, the bar,
 *   the heading and the titles of the sections; a caller that wants a value
 *   coloured (a risk, a URL) passes `paint.value`, which is given one line of a
 *   value, already neutralised and wrapped, the label of its row and the
 *   index of the line.
 */
import c from './ColorTheme';

/** Label and value rows: a plain object, or a list of `[label, value]` pairs (order and repeated labels kept). */
export type PropertyRows =
  Record<string, unknown> | ReadonlyArray<readonly [unknown, unknown]>;

/**
 * A table of columns under a header, drawn in a box with vertical dividers, one rule under the header and none between
 * the rows.
 */
export interface PropertyTable {
  /** The names of the columns. */
  head: readonly string[];
  /** The rows, a cell for each column. */
  rows: ReadonlyArray<readonly string[]>;
  /** The columns whose cells may wrap at their spaces to make the table fit, in the order in which they give way. */
  wraps?: readonly number[];
  /** What is shown instead of a table that does not fit: a list, as the `items` of a section. */
  narrow: readonly string[];
}

/**
 * The keys that a part must not have: a part is one shape, never two at once. `undefined` and not `never`: for a list of
 * mixed shapes that is held in a variable or returned from a function, TypeScript infers `{ heading: string; block?:
 * undefined } | ...`, and in a project that compiles with `strictNullChecks: false` (this one) that `undefined` is
 * widened to `any`, which `never` does not take: the list would not compile unless it were annotated `DocumentPart[]`.
 */
type Without<Keys extends string> = { [Key in Keys]?: undefined };

/** One part of a document: exactly one of these shapes (the type rejects a mix, which would silently lose half of it). */
export type DocumentPart =
  | ({ heading: string } & Without<
      'block' | 'section' | 'rows' | 'text' | 'items' | 'table'
    >)
  | ({ block: PropertyRows } & Without<
      'heading' | 'section' | 'rows' | 'text' | 'items' | 'table'
    >)
  | ({
      section: string;
      rows: PropertyRows;
      /** Lines under the rows that are never wrapped, whatever the width: a command that is copied and run. */
      lines?: readonly string[];
    } & Without<'heading' | 'block' | 'text' | 'items' | 'table'>)
  | ({ section: string; text: string } & Without<
      'heading' | 'block' | 'rows' | 'items' | 'table'
    >)
  | ({ section: string; items: readonly unknown[] } & Without<
      'heading' | 'block' | 'rows' | 'text' | 'table'
    >)
  | ({ section: string; table: PropertyTable } & Without<
      'heading' | 'block' | 'rows' | 'text' | 'items'
    >);

/** The two colours of the layout. */
export interface Paint {
  /** Headings, section titles and labels. */
  heading: (text: string) => string;
  /** The bar between a label and its value. */
  muted: (text: string) => string;
  /**
   * One line of a value, after the layout: the text is neutralised and wrapped
   * already, so nothing a tenant gives reaches the terminal as a colour and a
   * colour never spans a line break. It is given the label of the row (the
   * title of the section for the items of a section) and the index of the line
   * within its row or item, 0 for the first. The contract: return the line,
   * with colour codes added if you like and nothing else (more text or a line
   * break breaks the widths and the lines that the layout promises); a result
   * that is no string, and a hook that throws, leave the line as it was. Nothing
   * is painted by default; an empty cell, a group and the text of a section
   * are not given to it.
   */
  value: (line: string, label: string, index: number) => string;
}

export interface LayoutOptions {
  /** The terminal width in columns. Leave it out when stdout is not a terminal: nothing is wrapped then. */
  width?: number;
  /** What to do with a `null`, `undefined` or `''` value: an empty cell (`show`, the default) or no row (`omit`). */
  empty?: 'show' | 'omit';
  /** How many levels of nested objects become groups before the rest is printed as one JSON value. Defaults to 8; more than 64 counts as 64. */
  maxDepth?: number;
  /** Colours. Default: `ColorTheme.ts`. */
  paint?: Partial<Paint>;
}

const BAR = '│';
const INDENT = 2;
const DEFAULT_MAX_DEPTH = 8;
const MAX_DEPTH_LIMIT = 64;
const LABEL_SHARE_OF_WIDTH = 0.4;
/** The label column is never narrower than this (unless its labels are): 14 holds the longest word of a label that a command has today, `Configuration` and `Preconditions`. */
const MIN_LABEL_CAP = 14;
/** The cap of the label column when there is no width: what 40% of a 200 column terminal would be. */
const NO_WIDTH_LABEL_CAP = 80;
/** The cap of the label column whatever the width: what 40% of a 500 column terminal would be, wider than any terminal. */
const MAX_LABEL_CAP = 200;
const MIN_LABEL_TEXT = 8;
const MIN_VALUE_WIDTH = 10;
/** A column of a table that wraps is never narrower than this, or than its longest word. */
const MIN_CELL_WIDTH = 16;
/** The widest table that is drawn, wider than any terminal: the padding of its rows is then never longer than a string can be. */
const MAX_TABLE_WIDTH = 500;
const CANNOT_BE_SHOWN = '[cannot be shown]';
const CIRCULAR = '[circular]';

/** The value of a property that could not be read (a getter that throws). */
const UNREADABLE = Symbol('unreadable');

function attempt<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** Appends every item of `source` to `target`. A loop, never `push(...source)`: a spread of a long list overflows the stack. */
function pushAll<T>(target: T[], source: readonly T[]): void {
  for (const item of source) target.push(item);
}

/** The text without the spaces at its end. A loop: the regular expression ` +$` takes quadratic time on a long run of spaces. */
function trimEndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 32) end -= 1;
  return end === text.length ? text : text.slice(0, end);
}

function readOwn(source: unknown, key: string): unknown {
  return attempt(
    () =>
      Object.prototype.hasOwnProperty.call(source, key)
        ? (source as Record<string, unknown>)[key]
        : undefined,
    undefined
  );
}

// ---- characters: neutralising, display width

const hex = (codePoint: number, digits: number) =>
  codePoint.toString(16).padStart(digits, '0');

/** `\xNN` below 0x100, `\u{...}` above. */
function escapeCodePoint(char: string): string {
  const codePoint = char.codePointAt(0) ?? 0;
  return codePoint < 0x100
    ? `\\x${hex(codePoint, 2)}`
    : `\\u{${hex(codePoint, 1)}}`;
}

// A joiner between two emoji makes one picture (a family, a flag with a
// skin tone) and stays; every other invisible format character is escaped.
const EMOJI_JOINER =
  '(?<=\\p{Extended_Pictographic}(?:\\u{FE0F}|\\p{Emoji_Modifier})?)\\u{200D}(?=\\p{Extended_Pictographic})';
const UNSAFE = new RegExp(
  `(${EMOJI_JOINER})|[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Cs}]`,
  'gu'
);

/**
 * The text as it may be printed: a tab becomes a space; control characters
 * (escape included), C1 controls, line and paragraph separators, format
 * characters (zero width, bidi, byte order mark, tags) and lone surrogates
 * are printed as `\xNN` or `\u{...}`. Line breaks are escaped too: split a
 * text into lines first when it may keep them.
 */
export function neutralise(text: string): string {
  return text
    .replace(/\t/g, ' ')
    .replace(UNSAFE, (match: string, joiner?: string) =>
      joiner === undefined ? escapeCodePoint(match) : match
    );
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}\p{Cc}\p{Zl}\p{Zp}]$/u;
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;
// East Asian Wide and Fullwidth: the ranges that terminals draw in two columns.
const WIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f],
  [0x2e80, 0x303e],
  [0x3041, 0x33ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xa000, 0xa4cf],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1b000, 0x1b2ff],
  [0x1f200, 0x1f2ff],
  [0x20000, 0x3fffd],
];

function codePointWidth(char: string): number {
  const codePoint = char.codePointAt(0) ?? 0;
  if (ZERO_WIDTH.test(char)) return 0;
  if (WIDE_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to)) {
    return 2;
  }
  return EMOJI_PRESENTATION.test(char) ? 2 : 1;
}

function graphemeWidth(grapheme: string): number {
  let width = 0;
  for (const char of grapheme) width = Math.max(width, codePointWidth(char));
  // a text symbol followed by the emoji selector is drawn as a picture
  if (width < 2 && grapheme.includes('\uFE0F') && PICTOGRAPH.test(grapheme)) {
    return 2;
  }
  return width;
}

/**
 * How many terminal columns the text takes: a wide character (CJK, an emoji)
 * two, a combining mark or an invisible character none, a grapheme cluster
 * (a letter and its accent, a family of emoji) as one character.
 */
export function displayWidth(text: string): number {
  if (PRINTABLE_ASCII.test(text)) return text.length;
  let width = 0;
  for (const { segment } of segmenter.segment(text)) {
    width += graphemeWidth(segment);
  }
  return width;
}

// ---- wrapping

/** The pieces of a word, none wider than `limit` columns (a grapheme is never split). */
function splitByWidth(word: string, limit: number): string[] {
  const pieces: string[] = [];
  let piece = '';
  let pieceWidth = 0;
  for (const { segment } of segmenter.segment(word)) {
    const width = graphemeWidth(segment);
    if (piece !== '' && pieceWidth + width > limit) {
      pieces.push(piece);
      piece = '';
      pieceWidth = 0;
    }
    piece += segment;
    pieceWidth += width;
  }
  if (piece !== '') pieces.push(piece);
  return pieces;
}

/**
 * Breaks one line of text into lines of at most `limit` columns. A line that
 * fits is returned as it is, without the spaces at its end. A line that does
 * not fit is broken at its spaces and its runs of spaces and leading blanks
 * become single spaces. A word that is wider than `limit` takes a line of its
 * own: it is cut into pieces only when `breakLongWords` is set (a label has to
 * stay inside its column; a value that someone copies does not).
 */
function wrapLine(
  text: string,
  limit: number,
  breakLongWords: boolean
): string[] {
  const whole = trimEndSpaces(text);
  if (displayWidth(whole) <= limit) return [whole];
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;
  const flush = () => {
    if (line !== '') lines.push(line);
    line = '';
    lineWidth = 0;
  };
  for (const word of text.split(' ')) {
    if (word === '') continue;
    const wordWidth = displayWidth(word);
    if (wordWidth > limit) {
      flush();
      const pieces = breakLongWords ? splitByWidth(word, limit) : [word];
      for (let i = 0; i < pieces.length - 1; i += 1) lines.push(pieces[i]);
      line = pieces[pieces.length - 1];
      lineWidth = displayWidth(line);
      continue;
    }
    if (line !== '' && lineWidth + 1 + wordWidth > limit) flush();
    lineWidth = line === '' ? wordWidth : lineWidth + 1 + wordWidth;
    line = line === '' ? word : `${line} ${word}`;
  }
  flush();
  return lines.length > 0 ? lines : [''];
}

/** The lines of a text that may hold line breaks: kept, each line wrapped when a limit is given. */
function wrapText(lines: string[], limit: number | undefined): string[] {
  const wrapped: string[] = [];
  for (const line of lines) {
    if (limit === undefined) wrapped.push(trimEndSpaces(line));
    else pushAll(wrapped, wrapLine(line, limit, false));
  }
  return wrapped;
}

// ---- reading the values

type Sort = 'scalar' | 'date' | 'list' | 'object' | 'opaque';

function classify(value: unknown): Sort {
  if (value === null || typeof value !== 'object') return 'scalar';
  try {
    if (Array.isArray(value)) return 'list';
    if (Object.prototype.toString.call(value) === '[object Date]')
      return 'date';
    return 'object';
  } catch {
    return 'opaque'; // a revoked Proxy
  }
}

/** A line of text of a value or a label, neutralised. */
function labelText(label: unknown): string {
  const text =
    typeof label === 'string'
      ? label
      : attempt(() => String(label as string), '');
  return neutralise(text);
}

/**
 * The logical lines of a text: line breaks kept (`\r\n` and `\n`), every line neutralised. A lone `\r` is no line
 * break: it is written as `\x0d`, as it is in a heading or a label.
 */
const linesOfText = (text: string): string[] =>
  text.split(/\r\n|\n/).map(neutralise);

/**
 * Compact JSON with a space after each comma and colon that is outside a
 * string, so that it can wrap at them. One pass: the nesting is not followed.
 */
function spaceJson(json: string): string {
  const parts: string[] = [];
  let from = 0;
  let inString = false;
  for (let i = 0; i < json.length; i += 1) {
    const code = json.charCodeAt(i);
    if (inString) {
      // a backslash escapes the next character, a quote ends the string
      if (code === 92) i += 1;
      else if (code === 34) inString = false;
    } else if (code === 34) {
      inString = true;
    } else if (code === 44 || code === 58) {
      parts.push(json.slice(from, i + 1), ' ');
      from = i + 1;
    }
  }
  parts.push(json.slice(from));
  return parts.join('');
}

function jsonLines(value: unknown): string[] {
  const json = attempt(
    () => JSON.stringify(value) as string | undefined,
    undefined
  );
  return [json === undefined ? CANNOT_BE_SHOWN : neutralise(spaceJson(json))];
}

/** The lines without the blank lines at their end (one line stays). */
function withoutTrailingBlankLines(lines: string[]): string[] {
  let end = lines.length;
  while (end > 1 && lines[end - 1].trim() === '') end -= 1;
  return end === lines.length ? lines : lines.slice(0, end);
}

/** The lines without the blank lines at their start and at their end. */
function withoutOuterBlankLines(lines: string[]): string[] {
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') start += 1;
  let end = lines.length;
  while (end > start && lines[end - 1].trim() === '') end -= 1;
  return lines.slice(start, end);
}

/** The logical lines of one value that is not a group of rows. */
function valueLines(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [''];
  switch (typeof value) {
    case 'string':
      return withoutTrailingBlankLines(linesOfText(value));
    case 'number':
    case 'boolean':
    case 'bigint':
      return [String(value)];
    case 'symbol':
      return [neutralise(String(value))];
    case 'function':
      return ['[function]'];
    default:
      break;
  }
  const sort = classify(value);
  if (sort === 'date') {
    return [
      attempt(() => Date.prototype.toISOString.call(value), 'Invalid Date'),
    ];
  }
  if (sort === 'opaque') return [CANNOT_BE_SHOWN];
  return jsonLines(value);
}

const isEmptyValue = (value: unknown) =>
  value === undefined || value === null || value === '';

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/;

/** The items that an array holds, with their index: holes are skipped. */
function itemsOf(list: unknown): Array<[number, unknown]> {
  const keys = attempt(() => Object.keys(list as object), []);
  return keys
    .filter((key) => ARRAY_INDEX.test(key))
    .map((key) => [
      Number(key),
      attempt(() => (list as Record<string, unknown>)[key], UNREADABLE),
    ]);
}

interface Entry {
  label: string;
  value: unknown;
}

/** The own enumerable properties of an object, as entries. Nothing inherited is read. */
function entriesOfObject(object: unknown): Entry[] {
  return attempt(() => Object.keys(object as object), [] as string[]).map(
    (key) => ({
      label: labelText(key),
      value: attempt(
        () => (object as Record<string, unknown>)[key],
        UNREADABLE
      ),
    })
  );
}

/** The entries of a rows value: a plain object, or a list of `[label, value]` pairs. */
function entriesOfRows(rows: unknown): Entry[] {
  const sort = classify(rows);
  if (sort === 'object') return entriesOfObject(rows);
  if (sort !== 'list') return [];
  const entries: Entry[] = [];
  for (const [, pair] of itemsOf(rows)) {
    if (pair === UNREADABLE || classify(pair) !== 'list') continue;
    const [label, value] = attempt(
      () => [(pair as unknown[])[0], (pair as unknown[])[1]],
      [undefined, UNREADABLE]
    );
    entries.push({ label: labelText(label), value });
  }
  return entries;
}

// ---- rows

type Row =
  | { type: 'value'; label: string; indent: number; lines: string[] }
  | { type: 'group'; label: string; indent: number }
  | { type: 'spacer' };

interface Context {
  empty: 'show' | 'omit';
  maxDepth: number;
}

/** A value that fits on its row: a scalar, a date, or a list that holds no object or list. */
function isSimple(value: unknown): boolean {
  if (value === UNREADABLE) return true;
  const sort = classify(value);
  if (sort === 'scalar' || sort === 'date' || sort === 'opaque') return true;
  if (sort !== 'list') return false;
  return itemsOf(value).every(([, item]) => {
    const itemSort = item === UNREADABLE ? 'scalar' : classify(item);
    return (
      itemSort === 'scalar' || itemSort === 'date' || itemSort === 'opaque'
    );
  });
}

/** The rows of one value of the entries of `label`. */
function rowsOfValue(
  label: string,
  value: unknown,
  context: Context,
  indent: number,
  depth: number,
  ancestors: readonly unknown[],
  into: Row[]
): void {
  if (value === UNREADABLE) {
    into.push({ type: 'value', label, indent, lines: [CANNOT_BE_SHOWN] });
    return;
  }
  const sort = classify(value);
  if (sort === 'object') {
    if (ancestors.includes(value)) {
      into.push({ type: 'value', label, indent, lines: [CIRCULAR] });
      return;
    }
    if (depth >= context.maxDepth) {
      into.push({ type: 'value', label, indent, lines: jsonLines(value) });
      return;
    }
    const kids = rowsOfEntries(
      entriesOfObject(value),
      context,
      indent + INDENT,
      depth + 1,
      [...ancestors, value]
    );
    if (kids.length === 0) return;
    if (indent === 0 && into.length > 0) into.push({ type: 'spacer' });
    into.push({ type: 'group', label, indent });
    pushAll(into, kids);
    return;
  }
  if (sort === 'list') {
    const items = itemsOf(value);
    if (items.length === 0) {
      if (context.empty !== 'omit') {
        into.push({ type: 'value', label, indent, lines: [''] });
      }
      return;
    }
    if (isSimple(value)) {
      into.push({
        type: 'value',
        label,
        indent,
        lines: items.flatMap(([, item]) =>
          item === UNREADABLE ? [CANNOT_BE_SHOWN] : valueLines(item)
        ),
      });
      return;
    }
    // a list that holds objects or lists: one row or group for each element
    if (ancestors.includes(value)) {
      into.push({ type: 'value', label, indent, lines: [CIRCULAR] });
      return;
    }
    if (depth >= context.maxDepth) {
      into.push({ type: 'value', label, indent, lines: jsonLines(value) });
      return;
    }
    for (const [index, item] of items) {
      rowsOfValue(
        `${label} ${index + 1}`,
        item,
        context,
        indent,
        classify(item) === 'list' ? depth + 1 : depth,
        [...ancestors, value],
        into
      );
    }
    return;
  }
  if (isEmptyValue(value) && context.empty === 'omit') return;
  into.push({ type: 'value', label, indent, lines: valueLines(value) });
}

/** Scalars and lists of scalars first, groups after, as the old object table did. */
function rowsOfEntries(
  entries: Entry[],
  context: Context,
  indent: number,
  depth: number,
  ancestors: readonly unknown[]
): Row[] {
  const rows: Row[] = [];
  const ordered = [
    ...entries.filter((entry) => isSimple(entry.value)),
    ...entries.filter((entry) => !isSimple(entry.value)),
  ];
  for (const entry of ordered) {
    rowsOfValue(
      entry.label,
      entry.value,
      context,
      indent,
      depth,
      ancestors,
      rows
    );
  }
  return rows;
}

function rowsOfPart(rows: unknown, context: Context): Row[] {
  const source = classify(rows) === 'object' ? [rows] : [];
  return rowsOfEntries(entriesOfRows(rows), context, 0, 0, source);
}

// ---- tables

/** A table as it is drawn: every cell written out, one for each column. */
interface Table {
  head: string[];
  rows: string[][];
  wraps: number[];
}

/** The table of a part, or nothing when it has no column or no row. Only own properties are read. */
function tableOf(table: unknown): Table | undefined {
  const head = itemsOf(readOwn(table, 'head')).map(([, name]) =>
    name === UNREADABLE ? CANNOT_BE_SHOWN : labelText(name)
  );
  const rows: string[][] = [];
  for (const [, row] of itemsOf(readOwn(table, 'rows'))) {
    if (row === UNREADABLE || classify(row) !== 'list') continue;
    rows.push(
      head.map((_name, column) => {
        const cell = readOwn(row, String(column));
        return isEmptyValue(cell) ? '' : labelText(cell);
      })
    );
  }
  if (head.length === 0 || rows.length === 0) return undefined;
  const wraps: number[] = [];
  for (const [, column] of itemsOf(readOwn(table, 'wraps'))) {
    if (head.some((_name, index) => index === column))
      wraps.push(column as number);
  }
  return { head, rows, wraps };
}

/**
 * The widths of the columns of a table in `room` columns, or nothing when it cannot be drawn there: each column as wide
 * as its widest cell and, when that is too wide, the columns of `wraps` narrower in that order, down to their floor.
 */
function columnWidths(
  table: Table,
  wraps: readonly number[],
  room: number
): number[] | undefined {
  const lines = [table.head, ...table.rows];
  const widths = table.head.map(() => 0);
  for (const cells of lines) {
    for (let i = 0; i < widths.length; i += 1) {
      widths[i] = Math.max(widths[i], displayWidth(cells[i]));
    }
  }
  // a column is its text, a space on each side of it and the line before it, and one line closes the table
  let total = 3 * widths.length + 1;
  for (const width of widths) total += width;
  for (const column of wraps) {
    if (total <= room) break;
    let floor = MIN_CELL_WIDTH;
    for (const cells of lines) {
      for (const word of cells[column].split(' ')) {
        floor = Math.max(floor, displayWidth(word));
      }
    }
    const narrower = Math.max(
      Math.min(floor, widths[column]),
      widths[column] - (total - room)
    );
    total -= widths[column] - narrower;
    widths[column] = narrower;
  }
  return total <= room ? widths : undefined;
}

/**
 * The lines of a table, or nothing when it does not fit. Without a width (stdout is no terminal) no cell is wrapped and
 * nothing is painted.
 */
function drawTable(
  table: Table,
  width: number | undefined,
  paint: Paint
): string[] | undefined {
  const widths = columnWidths(
    table,
    width === undefined ? [] : table.wraps,
    width === undefined
      ? MAX_TABLE_WIDTH
      : Math.min(MAX_TABLE_WIDTH, width - 1 - INDENT)
  );
  if (widths === undefined) return undefined;
  const plain = (text: string) => text;
  const border = width === undefined ? plain : paint.muted;
  const bar = border('│');
  const rule = (left: string, middle: string, right: string) =>
    border(
      `${left}${widths.map((cells) => '─'.repeat(cells + 2)).join(middle)}${right}`
    );
  const out = [rule('┌', '┬', '┐')];
  const draw = (cells: string[], colour: (text: string) => string) => {
    const wrapped = cells.map((cell, i) => wrapLine(cell, widths[i], false));
    let height = 1;
    for (const lines of wrapped) height = Math.max(height, lines.length);
    for (let at = 0; at < height; at += 1) {
      let line = bar;
      for (let i = 0; i < widths.length; i += 1) {
        const text = wrapped[i][at] ?? '';
        const padding = ' '.repeat(widths[i] - displayWidth(text));
        line += ` ${text === '' ? text : colour(text)}${padding} ${bar}`;
      }
      out.push(line);
    }
  };
  draw(table.head, width === undefined ? plain : paint.heading);
  out.push(rule('├', '┼', '┤'));
  for (const row of table.rows) draw(row, plain);
  out.push(rule('└', '┴', '┘'));
  return out;
}

// ---- the document

interface Prepared {
  sort: 'heading' | 'block' | 'section';
  title?: string;
  rows?: Row[];
  text?: string[];
  items?: string[][];
  table?: Table;
  /** Printed under the rows as they are, never wrapped. */
  lines?: string[];
}

/** The lines of each item of a list; an item of nothing but blanks is left out. */
function linesOfItems(items: unknown): string[][] {
  return itemsOf(items)
    .map(([, item]) =>
      item === UNREADABLE ? [CANNOT_BE_SHOWN] : valueLines(item)
    )
    .filter((lines) => lines.some((line) => line.trim() !== ''));
}

function prepare(parts: unknown, context: Context): Prepared[] {
  const prepared: Prepared[] = [];
  const list = attempt(
    () => (Array.isArray(parts) ? (parts as unknown[]) : []),
    [] as unknown[]
  );
  for (const [, part] of itemsOf(list)) {
    if (part === UNREADABLE || classify(part) !== 'object') continue;
    const heading = readOwn(part, 'heading');
    const block = readOwn(part, 'block');
    const section = readOwn(part, 'section');
    if (typeof heading === 'string') {
      const title = labelText(heading);
      if (title.trim() !== '') prepared.push({ sort: 'heading', title });
    } else if (block !== undefined) {
      const rows = rowsOfPart(block, context);
      if (rows.length > 0) prepared.push({ sort: 'block', rows });
    } else if (typeof section === 'string') {
      const title = labelText(section);
      const rows = readOwn(part, 'rows');
      const text = readOwn(part, 'text');
      const items = readOwn(part, 'items');
      const table = readOwn(part, 'table');
      if (rows !== undefined) {
        const found = rowsOfPart(rows, context);
        const given = readOwn(part, 'lines');
        const lines =
          classify(given) === 'list' ? linesOfItems(given).flat() : [];
        if (found.length > 0)
          prepared.push({ sort: 'section', title, rows: found, lines });
      } else if (typeof text === 'string') {
        const lines = withoutOuterBlankLines(linesOfText(text));
        if (lines.length > 0) {
          prepared.push({ sort: 'section', title, text: lines });
        }
      } else if (items !== undefined && classify(items) === 'list') {
        const found = linesOfItems(items);
        if (found.length > 0)
          prepared.push({ sort: 'section', title, items: found });
      } else if (table !== undefined) {
        const found = tableOf(table);
        if (found)
          prepared.push({
            sort: 'section',
            title,
            table: found,
            items: linesOfItems(readOwn(table, 'narrow')),
          });
      }
    }
  }
  return prepared;
}

/** A colour function of the caller, or the theme's; one that throws prints the text as it is. */
function resolvePaint(paint: Partial<Paint> | undefined): Paint {
  const colour = (
    name: 'heading' | 'muted',
    theme: (text: string) => string
  ): ((text: string) => string) => {
    const given = attempt(() => paint?.[name], undefined);
    const use = typeof given === 'function' ? given : theme;
    return (text) => attempt(() => String(use(text)), text);
  };
  const givenValue = attempt(() => paint?.value, undefined);
  return {
    heading: colour('heading', (text) => c.heading(text)),
    muted: colour('muted', (text) => c.muted(text)),
    // nothing is painted unless the caller says how; only a string replaces the line
    value:
      typeof givenValue === 'function'
        ? (line, label, index) => {
            const painted: unknown = attempt(
              () => givenValue(line, label, index),
              line
            );
            return typeof painted === 'string' ? painted : line;
          }
        : (line) => line,
  };
}

const validWidth = (width: unknown): number | undefined =>
  typeof width === 'number' && Number.isFinite(width) && width >= 1
    ? Math.floor(width)
    : undefined;

function drawRows(
  rows: Row[],
  labelWidth: number,
  width: number | undefined,
  paint: Paint
): string[] {
  const usable = width === undefined ? undefined : width - 1;
  const valueWidth =
    usable === undefined
      ? undefined
      : Math.max(MIN_VALUE_WIDTH, usable - labelWidth - 1);
  const bar = paint.muted(BAR);
  const out: string[] = [];
  for (const row of rows) {
    if (row.type === 'spacer') {
      out.push('');
      continue;
    }
    const labelLines = wrapLine(
      row.label,
      Math.max(1, labelWidth - row.indent),
      true
    );
    const valueLines =
      row.type === 'group' ? [''] : wrapText(row.lines, valueWidth);
    const count = Math.max(labelLines.length, valueLines.length);
    for (let i = 0; i < count; i += 1) {
      const label = i < labelLines.length ? labelLines[i] : '';
      const shown =
        label === ''
          ? ' '.repeat(labelWidth)
          : ' '.repeat(row.indent) +
            paint.heading(label) +
            ' '.repeat(
              Math.max(0, labelWidth - row.indent - displayWidth(label))
            );
      const line = i < valueLines.length ? valueLines[i] : '';
      // a group has no value and an empty cell has nothing to paint
      const painted = line === '' ? line : paint.value(line, row.label, i);
      out.push(`${shown}${bar}${painted}`);
    }
  }
  return out;
}

/**
 * Lays out a document of parts as text, without a trailing line break. See the
 * top of this file for the parts and the rules. A part of the wrong shape is
 * skipped; a part with nothing to show prints nothing, not even its heading.
 * A blank line separates the parts, except that a block follows the heading
 * of the document directly.
 *
 * @param parts the document
 * @param options the width of the terminal (leave it out for no wrapping), what to do with empty values, the depth, colours
 * @returns the lines, joined with `\n`; an empty string when there is nothing to show
 */
export function renderDocument(
  parts: readonly DocumentPart[],
  options: LayoutOptions = {}
): string {
  const context: Context = {
    empty: attempt(() => options.empty, undefined) === 'omit' ? 'omit' : 'show',
    maxDepth: (() => {
      const depth = attempt(() => options.maxDepth, undefined);
      return typeof depth === 'number' && depth >= 0
        ? Math.min(Math.floor(depth), MAX_DEPTH_LIMIT)
        : DEFAULT_MAX_DEPTH;
    })(),
  };
  const width = validWidth(attempt(() => options.width, undefined));
  const paint = resolvePaint(attempt(() => options.paint, undefined));
  const prepared = prepare(parts, context);
  let needed = 0;
  let deepest = 0;
  for (const part of prepared) {
    for (const row of part.rows ?? []) {
      if (row.type === 'spacer') continue;
      needed = Math.max(needed, row.indent + displayWidth(row.label));
      deepest = Math.max(deepest, row.indent);
    }
  }
  const labelWidth = Math.min(
    needed,
    Math.max(
      width === undefined
        ? NO_WIDTH_LABEL_CAP
        : Math.min(
            MAX_LABEL_CAP,
            Math.max(MIN_LABEL_CAP, Math.floor(width * LABEL_SHARE_OF_WIDTH))
          ),
      deepest + MIN_LABEL_TEXT
    )
  );
  const usable = width === undefined ? undefined : width - 1;
  const titleLines = (title: string) =>
    wrapLine(title, usable ?? Infinity, false)
      .filter((line) => line !== '')
      .map((line) => paint.heading(line));
  const indented = (lines: string[], levels = 1) =>
    lines.map((line) =>
      line === '' ? '' : `${' '.repeat(INDENT * levels)}${line}`
    );

  const out: string[] = [];
  let previous: Prepared | undefined;
  for (const part of prepared) {
    if (
      previous !== undefined &&
      !(previous.sort === 'heading' && part.sort === 'block')
    ) {
      out.push('');
    }
    previous = part;
    if (part.sort === 'heading') {
      pushAll(out, titleLines(part.title ?? ''));
      continue;
    }
    if (part.sort === 'section') pushAll(out, titleLines(part.title ?? ''));
    if (part.rows) pushAll(out, drawRows(part.rows, labelWidth, width, paint));
    if (part.lines) pushAll(out, indented(part.lines));
    const room =
      usable === undefined ? undefined : Math.max(1, usable - INDENT);
    if (part.text) pushAll(out, indented(wrapText(part.text, room)));
    const drawn = part.table && drawTable(part.table, width, paint);
    if (drawn) pushAll(out, indented(drawn));
    // an item is indented by one level, its continuation lines by two
    const itemRoom =
      room === undefined ? undefined : Math.max(1, room - INDENT);
    // the items of a table are what is shown when it is not drawn
    for (const item of drawn ? [] : (part.items ?? [])) {
      const lines = wrapText(item, itemRoom).map((line, index) =>
        line === '' ? line : paint.value(line, part.title ?? '', index)
      );
      pushAll(out, indented(lines.slice(0, 1)));
      pushAll(out, indented(lines.slice(1), 2));
    }
  }
  return out.join('\n');
}

/**
 * Lays out one block of label and value rows: a document of one block.
 *
 * @param properties a plain object, or a list of `[label, value]` pairs
 * @param options see {@link LayoutOptions}
 */
export function renderProperties(
  properties: PropertyRows,
  options: LayoutOptions = {}
): string {
  return renderDocument([{ block: properties }], options);
}

/**
 * Breaks a text the way the layout breaks a value, for the few lines that are no part of a document but must read like
 * one (a warning on stderr): at its spaces, never inside a word (a URL runs past the edge), no line wider than `width -
 * 1` columns except such a word, and the line breaks of the text kept. No width, or one that is no positive finite
 * number, leaves every line as it is. The text is written out as the layout writes it (`neutralise`). A value that is
 * no string is read as the layout reads the value of a row (`[cannot be shown]` for one that cannot be read), so
 * nothing that is given here throws.
 *
 * @param text the text, which may hold line breaks
 * @param width the width of the terminal, or nothing when it is not one
 * @returns the lines
 */
export function wrapToWidth(text: string, width?: number): string[] {
  const usable = validWidth(width);
  return wrapText(
    typeof text === 'string' ? linesOfText(text) : valueLines(text),
    usable === undefined ? undefined : Math.max(1, usable - 1)
  );
}

function isPartShaped(part: unknown): boolean {
  if (classify(part) !== 'object') return false;
  if (typeof readOwn(part, 'heading') === 'string') return true;
  if (classify(readOwn(part, 'block')) !== 'scalar') return true;
  return (
    typeof readOwn(part, 'section') === 'string' &&
    ['rows', 'text', 'items', 'table'].some(
      (key) => readOwn(part, key) !== undefined
    )
  );
}

/**
 * Any plain object as the parts of a document: the scalars and the lists of
 * scalars become one block, each nested object a section headed with its key,
 * each element of an array of objects a section headed `key 1`, `key 2`. An
 * empty object gives no part. Input that already is a document (a list of
 * parts) is returned as it is, never wrapped again; anything that is no object
 * gives no parts.
 *
 * @param object the object to show
 */
export function partsOfObject(object: unknown): DocumentPart[] {
  const sort = classify(object);
  if (
    sort === 'list' &&
    itemsOf(object).length > 0 &&
    itemsOf(object).every(([, part]) => isPartShaped(part))
  ) {
    return object as DocumentPart[];
  }
  const entries: Entry[] =
    sort === 'object'
      ? entriesOfObject(object)
      : sort === 'list'
        ? itemsOf(object).map(([index, value]) => ({
            label: String(index + 1),
            value,
          }))
        : [];
  const rows: Array<[string, unknown]> = [];
  const sections: DocumentPart[] = [];
  const addSection = (title: string, value: unknown) => {
    if (classify(value) !== 'object') {
      rows.push([title, value]);
    } else if (attempt(() => Object.keys(value as object).length > 0, false)) {
      sections.push({ section: title, rows: value as Record<string, unknown> });
    }
  };
  for (const { label, value } of entries) {
    if (isSimple(value)) {
      rows.push([label, value]);
    } else if (classify(value) === 'object') {
      addSection(label, value);
    } else {
      // a list that holds objects: one section per element
      for (const [index, item] of itemsOf(value)) {
        addSection(
          `${label} ${index + 1}`,
          item === UNREADABLE ? undefined : item
        );
      }
    }
  }
  return [...(rows.length > 0 ? [{ block: rows }] : []), ...sections];
}
