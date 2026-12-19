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
 *
 * `rows` is a plain object or a list of `[label, value]` pairs. Rules:
 *
 * - **One label column for the whole document**: as wide as the longest label
 *   (indent included), at most 40% of the width, so every value starts in the
 *   same column.
 * - **Values wrap without loss, and only when a width is given.** Nothing is
 *   cut and nothing ends in an ellipsis. A word wider than the column (a URL,
 *   an id) is never broken: it takes a line of its own and may run past the
 *   edge, so that it can still be copied. No width (a pipe, a file) means no
 *   wrapping at all.
 * - A text keeps its line breaks. `false` and `0` are shown. `null`,
 *   `undefined` and `''` are an empty cell (no row with `empty: 'omit'`).
 *   A list of scalars is one line per item, the label on the first line.
 *   A nested object is an indented group, an array of objects one group per
 *   element headed `label 1`, `label 2`. An empty object prints nothing, not
 *   even a heading. Anything else is shown as JSON, wrapped.
 * - **Nothing a tenant gives can move the cursor or colour the terminal**:
 *   control characters, escape sequences, line and paragraph separators and
 *   invisible format characters (zero width, bidi, byte order mark) are
 *   printed as `\xNN` or `\u{...}`.
 * - Hostile input never throws: only own properties are read, a cycle prints
 *   `[circular]`, a getter that throws or a revoked Proxy prints
 *   `[cannot be shown]`, and a structure deeper than `maxDepth` prints as one
 *   wrapped JSON value.
 * - Widths are DISPLAY widths (wide characters take two columns, combining
 *   marks none). Colours come from `ColorTheme.ts` and are added after the
 *   layout, so colour never changes it.
 */
import c from './ColorTheme';

/** Label and value rows: a plain object, or a list of `[label, value]` pairs (order and repeated labels kept). */
export type PropertyRows =
  Record<string, unknown> | ReadonlyArray<readonly [unknown, unknown]>;

/** One part of a document. */
export type DocumentPart =
  | { heading: string }
  | { block: PropertyRows }
  | { section: string; rows: PropertyRows }
  | { section: string; text: string }
  | { section: string; items: readonly unknown[] };

/** The two colours of the layout. */
export interface Paint {
  /** Headings, section titles and labels. */
  heading: (text: string) => string;
  /** The bar between a label and its value. */
  muted: (text: string) => string;
}

export interface LayoutOptions {
  /** The terminal width in columns. Leave it out when stdout is not a terminal: nothing is wrapped then. */
  width?: number;
  /** What to do with a `null`, `undefined` or `''` value: an empty cell (`show`, the default) or no row (`omit`). */
  empty?: 'show' | 'omit';
  /** How many levels of nested objects become groups before the rest is printed as one JSON value. Defaults to 8. */
  maxDepth?: number;
  /** Colours. Default: `ColorTheme.ts`. */
  paint?: Partial<Paint>;
}

const BAR = '│';
const INDENT = 2;
const DEFAULT_MAX_DEPTH = 8;
const LABEL_SHARE_OF_WIDTH = 0.4;
const MIN_LABEL_CAP = 12;
const MIN_LABEL_TEXT = 8;
const MIN_VALUE_WIDTH = 10;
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
 * Breaks one line of text at its spaces into lines of at most `limit`
 * columns; nothing is lost but the extra spaces at a break. A word that is
 * wider than `limit` takes a line of its own: it is cut into pieces only when
 * `breakLongWords` is set (a label has to stay inside its column; a value
 * that someone copies does not).
 */
function wrapLine(
  text: string,
  limit: number,
  breakLongWords: boolean
): string[] {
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
      lines.push(...pieces.slice(0, -1));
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
  return lines.flatMap((line) =>
    limit === undefined
      ? [line.replace(/ +$/, '')]
      : wrapLine(line, limit, false)
  );
}

// ---- reading the values

type Kind = 'scalar' | 'date' | 'list' | 'object' | 'opaque';

function classify(value: unknown): Kind {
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

/** The logical lines of a text: line breaks kept (`\r\n`, `\r` and `\n`), every line neutralised. */
const linesOfText = (text: string): string[] =>
  text.split(/\r\n|\r|\n/).map(neutralise);

function jsonLines(value: unknown): string[] {
  const json = attempt(
    () => JSON.stringify(value) as string | undefined,
    undefined
  );
  return [json === undefined ? CANNOT_BE_SHOWN : neutralise(json)];
}

/** The logical lines of one value that is not a group of rows. */
function valueLines(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [''];
  switch (typeof value) {
    case 'string':
      return linesOfText(value);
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
  const kind = classify(value);
  if (kind === 'date') {
    return [
      attempt(() => Date.prototype.toISOString.call(value), 'Invalid Date'),
    ];
  }
  if (kind === 'opaque') return [CANNOT_BE_SHOWN];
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
  const kind = classify(rows);
  if (kind === 'object') return entriesOfObject(rows);
  if (kind !== 'list') return [];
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
  const kind = classify(value);
  if (kind === 'scalar' || kind === 'date' || kind === 'opaque') return true;
  if (kind !== 'list') return false;
  return itemsOf(value).every(([, item]) => {
    const itemKind = item === UNREADABLE ? 'scalar' : classify(item);
    return (
      itemKind === 'scalar' || itemKind === 'date' || itemKind === 'opaque'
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
  const kind = classify(value);
  if (kind === 'object') {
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
    into.push({ type: 'group', label, indent }, ...kids);
    return;
  }
  if (kind === 'list') {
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

// ---- the document

interface Prepared {
  kind: 'heading' | 'block' | 'section';
  title?: string;
  rows?: Row[];
  text?: string[];
  items?: string[][];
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
      if (title !== '') prepared.push({ kind: 'heading', title });
    } else if (block !== undefined) {
      const rows = rowsOfPart(block, context);
      if (rows.length > 0) prepared.push({ kind: 'block', rows });
    } else if (typeof section === 'string') {
      const title = labelText(section);
      const rows = readOwn(part, 'rows');
      const text = readOwn(part, 'text');
      const items = readOwn(part, 'items');
      if (rows !== undefined) {
        const found = rowsOfPart(rows, context);
        if (found.length > 0)
          prepared.push({ kind: 'section', title, rows: found });
      } else if (typeof text === 'string') {
        const lines = linesOfText(text);
        if (lines.some((line) => line.trim() !== '')) {
          prepared.push({ kind: 'section', title, text: lines });
        }
      } else if (items !== undefined && classify(items) === 'list') {
        const found = itemsOf(items)
          .filter(([, item]) => !isEmptyValue(item))
          .map(([, item]) =>
            item === UNREADABLE ? [CANNOT_BE_SHOWN] : valueLines(item)
          );
        if (found.length > 0)
          prepared.push({ kind: 'section', title, items: found });
      }
    }
  }
  return prepared;
}

/** A colour function of the caller, or the theme's; one that throws prints the text as it is. */
function resolvePaint(paint: Partial<Paint> | undefined): Paint {
  const colour = (
    name: keyof Paint,
    theme: (text: string) => string
  ): ((text: string) => string) => {
    const given = attempt(() => paint?.[name], undefined);
    const use = typeof given === 'function' ? given : theme;
    return (text) => attempt(() => String(use(text)), text);
  };
  return {
    heading: colour('heading', (text) => c.heading(text)),
    muted: colour('muted', (text) => c.muted(text)),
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
    const labelLines =
      width === undefined
        ? [row.label]
        : wrapLine(row.label, Math.max(1, labelWidth - row.indent), true);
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
      out.push(`${shown}${bar}${i < valueLines.length ? valueLines[i] : ''}`);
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
        ? Math.floor(depth)
        : DEFAULT_MAX_DEPTH;
    })(),
  };
  const width = validWidth(attempt(() => options.width, undefined));
  const paint = resolvePaint(attempt(() => options.paint, undefined));
  const prepared = prepare(parts, context);
  const needed = Math.max(
    0,
    ...prepared
      .flatMap((part) => part.rows ?? [])
      .map((row) =>
        row.type === 'spacer' ? 0 : row.indent + displayWidth(row.label)
      )
  );
  const deepest = Math.max(
    0,
    ...prepared
      .flatMap((part) => part.rows ?? [])
      .map((row) => (row.type === 'spacer' ? 0 : row.indent))
  );
  const labelWidth =
    width === undefined
      ? needed
      : Math.min(
          needed,
          Math.max(
            MIN_LABEL_CAP,
            Math.floor(width * LABEL_SHARE_OF_WIDTH),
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
      !(previous.kind === 'heading' && part.kind === 'block')
    ) {
      out.push('');
    }
    previous = part;
    if (part.kind === 'heading') {
      out.push(...titleLines(part.title ?? ''));
      continue;
    }
    if (part.kind === 'section') out.push(...titleLines(part.title ?? ''));
    if (part.rows) out.push(...drawRows(part.rows, labelWidth, width, paint));
    const room =
      usable === undefined ? undefined : Math.max(1, usable - INDENT);
    if (part.text) out.push(...indented(wrapText(part.text, room)));
    for (const item of part.items ?? []) {
      const lines = wrapText(item, room);
      out.push(...indented(lines.slice(0, 1)), ...indented(lines.slice(1), 2));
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

function isPartShaped(part: unknown): boolean {
  if (classify(part) !== 'object') return false;
  if (typeof readOwn(part, 'heading') === 'string') return true;
  if (classify(readOwn(part, 'block')) !== 'scalar') return true;
  return (
    typeof readOwn(part, 'section') === 'string' &&
    ['rows', 'text', 'items'].some((key) => readOwn(part, key) !== undefined)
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
  const kind = classify(object);
  if (
    kind === 'list' &&
    itemsOf(object).length > 0 &&
    itemsOf(object).every(([, part]) => isPartShaped(part))
  ) {
    return object as DocumentPart[];
  }
  const entries: Entry[] =
    kind === 'object'
      ? entriesOfObject(object)
      : kind === 'list'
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
