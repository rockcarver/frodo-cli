import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import { printDocument } from '../../src/utils/terminal/Console';
import { findingParts } from './PropertyLayoutSamples.js';

/**
 * `printDocument` of Console.ts is the one wrapper that a command calls: it
 * gives `renderDocument` the width of the terminal, and only when stdout is a
 * terminal, and prints the text through `printMessage(..., 'data')`.
 */

const words = 'one two three four five six seven eight nine ten eleven twelve';
const parts = [{ block: { text: words } }];

describe('printDocument', () => {
  let logged;
  let errors;
  let saved;

  const setTerminal = (isTTY, columns) => {
    process.stdout.isTTY = isTTY;
    if (columns === undefined) delete process.stdout.columns;
    else process.stdout.columns = columns;
  };

  beforeEach(() => {
    logged = [];
    errors = [];
    saved = {
      isTTY: Object.getOwnPropertyDescriptor(process.stdout, 'isTTY'),
      columns: Object.getOwnPropertyDescriptor(process.stdout, 'columns'),
      outputFile: state.getOutputFile(),
    };
    jest.spyOn(console, 'log').mockImplementation((text) => {
      logged.push(text);
    });
    jest.spyOn(console, 'error').mockImplementation((text) => {
      errors.push(text);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    // Put each flag back as it was, or take it away again when stdout had none:
    // assigning the old value would leave an own property behind for every later
    // test file in the same Jest worker.
    for (const key of ['isTTY', 'columns']) {
      if (saved[key]) Object.defineProperty(process.stdout, key, saved[key]);
      else delete process.stdout[key];
    }
    state.setOutputFile(saved.outputFile);
  });

  it('prints the document as data, on stdout, in one piece', () => {
    setTerminal(false, undefined);
    printDocument(findingParts());
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(
      'SEC-JRN-1CDA7C61: A journey ends without gating a session'
    );
    expect(errors).toEqual([]);
  });

  it('wraps at the columns of the terminal when stdout is a terminal', () => {
    setTerminal(true, 40);
    printDocument(parts);
    expect(logged[0].split('\n')).toEqual([
      'text│one two three four five six seven',
      '    │eight nine ten eleven twelve',
    ]);
  });

  it('does not wrap when stdout is not a terminal, whatever the columns say', () => {
    setTerminal(false, 40);
    printDocument(parts);
    expect(logged).toEqual([`text│${words}`]);
    setTerminal(true, undefined);
    logged.length = 0;
    printDocument(parts);
    expect(logged).toEqual([`text│${words}`]);
    setTerminal(true, 0);
    logged.length = 0;
    printDocument(parts);
    expect(logged).toEqual([`text│${words}`]);
  });

  it('does not wrap what goes to an output file, even on a terminal', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'print-document-'));
    const file = path.join(folder, 'out.txt');
    try {
      setTerminal(true, 40);
      state.setOutputFile(file);
      printDocument(parts);
      expect(fs.readFileSync(file, 'utf8')).toBe(`text│${words}\n`);
      expect(logged).toEqual([]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('lets the caller give the width, or none', () => {
    setTerminal(true, 40);
    printDocument(parts, { width: 60 });
    expect(logged[0].split('\n')).toHaveLength(2);
    expect(logged[0].split('\n')[0]).toBe(
      'text│one two three four five six seven eight nine ten'
    );
    logged.length = 0;
    printDocument(parts, { width: undefined });
    expect(logged).toEqual([`text│${words}`]);
  });

  it('passes the options on: empty values and the depth', () => {
    setTerminal(false, undefined);
    printDocument([{ block: { a: 1, b: null, c: { d: { e: 1 } } } }], {
      empty: 'omit',
      maxDepth: 0,
    });
    expect(logged).toEqual(['a│1\nc│{"d": {"e": 1}}']);
  });

  it('prints nothing for a document with nothing in it', () => {
    setTerminal(false, undefined);
    printDocument([]);
    printDocument([{ block: {} }]);
    expect(logged).toEqual([]);
    expect(errors).toEqual([]);
  });
});
