/**
 * An export writes no file through a link. Every file that the command line writes with a writer of
 * the library goes through `src/utils/configtree/ExportFiles.ts`, which looks at the place first. The
 * real CLI against a fake tenant is in LegacyExportImportFolderFakeTenant.test.js.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import {
  assertNoLinkAtOutput,
  saveJsonToFile,
  saveTextToFile,
  saveToFile,
} from '../../src/utils/configtree/ExportFiles.ts';

const SRC = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src'
);
const MODULE = path.join(SRC, 'utils/configtree/ExportFiles.ts');
const WRITERS = /\b(saveJsonToFile|saveToFile|saveTextToFile)\b/;

/** The writers of the library that a source takes itself, past the module that looks at the place. */
const takenFromTheLibrary = (text) =>
  [...text.matchAll(/(?:const|let)\s*\{([^{}]*)\}\s*=\s*frodo\.utils\b/g)]
    .filter(([, names]) => WRITERS.test(names))
    .map(([found]) => found)
    .concat(
      [...text.matchAll(/frodo\.utils\s*\.\s*(\w+)/g)]
        .filter(([, name]) => WRITERS.test(name))
        .map(([found]) => found)
    );

const sources = (folder) =>
  fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)
      ? [full]
      : [];
  });

describe('the writers of the library', () => {
  it('are taken by the module that looks at the place, and by no other source', () => {
    const found = sources(SRC)
      .filter((file) => file !== MODULE)
      .flatMap((file) =>
        takenFromTheLibrary(fs.readFileSync(file, 'utf8')).map(
          (text) => `${path.relative(SRC, file)}: ${text}`
        )
      );
    expect(found).toEqual([]);
  });

  it.each([
    'const { saveJsonToFile, getFilePath } = frodo.utils;',
    'const {\n  getFilePath,\n  saveToFile,\n} = frodo.utils;',
    'frodo.utils.saveTextToFile(text, file);',
  ])('are seen when a source takes one: %j', (text) => {
    expect(takenFromTheLibrary(text)).toHaveLength(1);
  });
});

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('the place of a file that is written', () => {
  let outer;
  let folder;
  let directoryBefore;

  beforeEach(() => {
    outer = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-link-'))
    );
    folder = path.join(outer, 'export');
    fs.mkdirSync(folder);
    directoryBefore = state.getDirectory();
    state.setDirectory(folder);
  });

  afterEach(() => {
    state.setDirectory(directoryBefore);
    fs.rmSync(outer, { recursive: true, force: true });
  });

  const at = (...parts) => path.join(folder, ...parts);
  const theirs = () => {
    const file = path.join(outer, 'theirs.json');
    fs.writeFileSync(file, 'theirs');
    return file;
  };

  it.each([
    ['saveJsonToFile', (file) => saveJsonToFile({ a: 1 }, file, false)],
    ['saveTextToFile', (file) => saveTextToFile('text', file)],
    [
      'saveToFile',
      (file) => saveToFile('script', [{ _id: 'a' }], '_id', file, false),
    ],
  ])('%s writes a file and refuses a link', (_name, write) => {
    write(at('plain.json'));
    expect(fs.existsSync(at('plain.json'))).toBe(true);
    const target = theirs();
    fs.symlinkSync(target, at('link.json'));
    expect(() => write(at('link.json'))).toThrow('is a link');
    expect(fs.readFileSync(target, 'utf8')).toBe('theirs');
  });

  it.each([
    ['a file in the export folder', () => 'other.json'],
    ['a file that is not there', () => path.join(outer, 'not-there.json')],
    ['a file outside', () => theirs()],
  ])('refuses a link to %s', (_what, target) => {
    fs.writeFileSync(at('other.json'), '{}');
    fs.symlinkSync(target(), at('link.json'));
    expect(() => assertNoLinkAtOutput(at('link.json'))).toThrow('is a link');
  });

  it('refuses a folder that is a link out of the export folder, and takes one that stays in it', () => {
    fs.mkdirSync(path.join(outer, 'elsewhere'));
    fs.symlinkSync(path.join(outer, 'elsewhere'), at('out'));
    expect(() => assertNoLinkAtOutput(at('out', 'a.json'))).toThrow(
      'leads out of the export folder'
    );
    expect(() => assertNoLinkAtOutput(at('out', 'b', 'a.json'))).toThrow(
      'leads out of the export folder'
    );
    fs.mkdirSync(at('real'));
    fs.symlinkSync('real', at('in'));
    expect(() => assertNoLinkAtOutput(at('in', 'a.json'))).not.toThrow();
  });

  it('takes an export folder that is itself a link, a file outside of it, and a new file in a new folder', () => {
    fs.symlinkSync(folder, path.join(outer, 'shortcut'));
    state.setDirectory(path.join(outer, 'shortcut'));
    expect(() =>
      assertNoLinkAtOutput(path.join(outer, 'shortcut', 'a.json'))
    ).not.toThrow();
    expect(() =>
      assertNoLinkAtOutput(path.join(outer, 'a.json'))
    ).not.toThrow();
    expect(() =>
      assertNoLinkAtOutput(at('new', 'folder', 'a.json'))
    ).not.toThrow();
  });

  it('takes the links that the system makes', () => {
    expect(() => assertNoLinkAtOutput('/dev/stdout')).not.toThrow();
  });
});
