/**
 * No control sequence of a value that the tenant gave reaches the terminal: not
 * through a message, an error, a table, a progress line or a framed prompt.
 * Colors of the command line stay. Data that goes into a pipe or a file is not
 * changed. All values are made up.
 */
import { jest } from '@jest/globals';
import { FrodoError, state } from '@rockcarver/frodo-lib';
import {
  descriptionPanelLines,
  renderFramedBox,
} from '../../src/utils/interactive/NavigationMenu.ts';
import {
  createKeyValueTable,
  createObjectTable,
  createProgressIndicator,
  createTable,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../src/utils/terminal/Console.ts';
import { terminalSafe } from '../../src/utils/terminal/TerminalSafe.ts';

const ESC = '\x1b';
const BEL = '\x07';
/** Cursor up, erase line, window title, clipboard, C1 introducer, conceal. */
const HOSTILE =
  `name${ESC}[1A${ESC}[2K${ESC}]0;title${BEL}${ESC}]52;c;bWFkZQ==${BEL}` +
  `\u009b2J${ESC}[8mhidden\rover`;
/** What no output may hold: a control character that does something. */
// eslint-disable-next-line no-control-regex
const ACTS = /\x1b(?!\[[0-9;]*m)|\x1b\[8m|\x07|[\x80-\x9f]|\r(?!\n)/;

describe('terminalSafe', () => {
  it('writes every control character out as text', () => {
    const shown = terminalSafe(HOSTILE);

    expect(shown).not.toMatch(ACTS);
    expect(shown).toContain('\\u001b[1A');
    expect(shown).toContain('\\u001b]52;c;bWFkZQ==\\u0007');
    expect(shown).toContain('\\u009b2J');
    expect(shown).toContain('\\u001b[8mhidden\\u000dover');
  });

  it.each([
    ['a color', `${ESC}[31mred${ESC}[39m`],
    ['bold and dim', `${ESC}[1m${ESC}[2mx${ESC}[22m`],
    ['the bright colors', `${ESC}[1;93mx${ESC}[0m${ESC}[96my${ESC}[39m`],
    ['an extended color', `${ESC}[38;5;208mx${ESC}[48;2;1;2;3my${ESC}[m`],
    ['line breaks and tabs', 'a\nb\r\nc\td'],
    ['text of other languages', 'Zoë – 日本語 — ✔'],
  ])('keeps %s', (_name, text) => {
    expect(terminalSafe(text)).toBe(text);
  });

  it.each([
    ['blinking', `${ESC}[5mx`],
    ['hidden text', `${ESC}[31;8mx`],
    ['a broken extended color', `${ESC}[38;5mx`],
    ['a delete character', 'a\x7fb'],
    ['a backspace', 'a\bb'],
  ])('writes out %s', (_name, text) => {
    expect(terminalSafe(text)).not.toBe(text);
    expect(terminalSafe(text)).not.toMatch(ACTS);
  });
});

describe('the printers', () => {
  let written;
  const isTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  const setTTY = (value) =>
    Object.defineProperty(process.stdout, 'isTTY', {
      configurable: true,
      value,
    });

  beforeEach(() => {
    written = [];
    const keep = (text) => {
      written.push(String(text));
      return true;
    };
    jest.spyOn(console, 'log').mockImplementation(keep);
    jest.spyOn(console, 'error').mockImplementation(keep);
    jest.spyOn(process.stdout, 'write').mockImplementation(keep);
    jest.spyOn(process.stderr, 'write').mockImplementation(keep);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    state.setOutputFile(undefined);
    if (isTTY) Object.defineProperty(process.stdout, 'isTTY', isTTY);
    else delete process.stdout.isTTY;
  });

  const output = () => written.join('');

  it.each(['text', 'info', 'warn', 'error', 'success'])(
    'make a %s message safe, with a line break or without',
    (type) => {
      setTTY(false);
      printMessage(HOSTILE, type);
      printMessage(HOSTILE, type, false);

      expect(written).toHaveLength(2);
      expect(output()).not.toMatch(ACTS);
      expect(output()).toContain('\\u001b[1A');
    }
  );

  it('make data safe that goes to a terminal', () => {
    setTTY(true);
    printMessage(HOSTILE, 'data');
    printMessage(HOSTILE, 'data', false);

    expect(output()).not.toMatch(ACTS);
  });

  it('leave data that goes into a pipe as it is', () => {
    setTTY(false);
    printMessage(HOSTILE, 'data', false);

    expect(output()).toBe(HOSTILE);
  });

  it('make the error of the tenant safe', () => {
    printError(new FrodoError(`Error reading ${HOSTILE}`), HOSTILE);

    expect(output()).not.toMatch(ACTS);
  });

  it('make a progress line safe', () => {
    const id = createProgressIndicator('determinate', 1, HOSTILE);
    stopProgressIndicator(id, `Done with ${HOSTILE}`, 'success');

    expect(output()).toContain('Done with name');
    expect(output()).not.toMatch(ACTS);
  });

  it.each([
    [
      'a table',
      () => {
        const table = createTable(['Name', HOSTILE]);
        table.push([HOSTILE, { content: HOSTILE, hAlign: 'right' }]);
        return table;
      },
    ],
    [
      'a key and value table',
      () => {
        const table = createKeyValueTable();
        table.push({ [HOSTILE]: HOSTILE });
        return table;
      },
    ],
    [
      'an object table',
      () => createObjectTable({ [HOSTILE]: HOSTILE, nested: { a: HOSTILE } }),
    ],
  ])('make %s safe, wherever it is written', (_name, make) => {
    const table = make();
    const rows = table.length;

    const drawn = table.toString();

    expect(drawn).not.toMatch(ACTS);
    expect(drawn).toContain('\\u001b[1A');
    // the table still holds what was put into it
    expect(table).toHaveLength(rows);
    expect(table.toString()).toBe(drawn);
  });

  it('leave no trace of the line ends of a CRLF text in a table or a box', () => {
    const table = createTable(['Name']);
    table.push(['first\r\nsecond']);
    const box = renderFramedBox({
      title: 'question',
      lines: descriptionPanelLines('first\r\nsecond', 80),
      width: 80,
    });

    for (const drawn of [table.toString(), box]) {
      expect(drawn).toContain('second');
      expect(drawn).not.toContain('\\u000d');
      expect(drawn).not.toContain('\r');
    }
  });

  it('make a framed prompt safe, and keep its colors and its walls', () => {
    const frame = renderFramedBox({
      title: `${ESC}[36m?${ESC}[39m ${HOSTILE}`,
      lines: [{ text: `${ESC}[32m${HOSTILE}${ESC}[39m`, plain: HOSTILE }],
      width: 200,
    });

    expect(frame).not.toMatch(ACTS);
    expect(frame).toContain(`${ESC}[32mname`);
    // eslint-disable-next-line no-control-regex
    const rows = frame.split('\n').map((row) => row.replace(/\x1b\[\d+m/g, ''));
    expect(new Set(rows.map((row) => row.length)).size).toBe(1);
  });
});
