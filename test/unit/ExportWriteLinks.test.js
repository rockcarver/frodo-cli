/**
 * An export writes no file through a link. Every file that the command line writes with a writer of
 * the library goes through `src/utils/configtree/ExportFiles.ts`, which looks at the place first. The
 * real CLI against a fake tenant is in LegacyExportImportFolderFakeTenant.test.js. The file of
 * `journey describe --output-file` is appended to, so the command looks at it before it writes: it is
 * run here with a journey file, which needs no tenant.
 */
import cp from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import {
  assertNoLinkAtOutput,
  saveJsonToFile,
  saveTextToFile,
  saveToFile,
} from '../../src/utils/configtree/ExportFiles.ts';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

const JOURNEY_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../e2e/exports/all-separate/classic/realm/root-first-second/journey/Agent.journey.json'
);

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

suite('journey describe --output-file (the real CLI, a journey file)', () => {
  let work;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-describe-'));
    fs.copyFileSync(JOURNEY_FILE, path.join(work, 'journey.json'));
  });

  afterEach(() => {
    fs.rmSync(work, { recursive: true, force: true });
  });

  const describeInto = (file, markdown) =>
    cp.spawnSync(
      binaryPath,
      [
        'journey',
        'describe',
        '-f',
        'journey.json',
        '-o',
        '7.0.0',
        '--output-file',
        file,
        ...(markdown ? ['--markdown'] : []),
      ],
      {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: work,
          USERPROFILE: work,
          FRODO_HOST: '',
          FRODO_NO_PROMPT: '1',
          NODE_OPTIONS: '',
          NO_COLOR: '1',
        },
      }
    );

  it.each([
    ['as text', false],
    ['as markdown', true],
  ])(
    'writes the description %s to a plain file',
    (_how, markdown) => {
      const result = describeInto('out.txt', markdown);

      expect(result.status).toBe(0);
      expect(fs.readFileSync(path.join(work, 'out.txt'), 'utf8')).toContain(
        'Agent'
      );
    },
    60000
  );

  it.each([
    ['as text', false],
    ['as markdown', true],
  ])(
    'writes nothing %s through a link, also not one that leads to nothing',
    (_how, markdown) => {
      fs.writeFileSync(path.join(work, 'theirs.txt'), 'theirs');
      fs.symlinkSync('theirs.txt', path.join(work, 'link.txt'));
      fs.symlinkSync('not-there.txt', path.join(work, 'dangling.txt'));

      for (const file of ['link.txt', 'dangling.txt']) {
        const result = describeInto(file, markdown);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain('is a link');
      }
      expect(fs.readFileSync(path.join(work, 'theirs.txt'), 'utf8')).toBe(
        'theirs'
      );
      expect(fs.existsSync(path.join(work, 'not-there.txt'))).toBe(false);
    },
    60000
  );
});
