import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  entriesOf,
  leftoverFolders,
  makeLayout,
  makeTemporaryFolder,
  outsideIsUntouched,
  removeTemporaryFolder,
  temporaryFilesIn,
} from './FsFileSetFixtures.js';

/**
 * The second line of the file-system writer: two paths of a set that end on one file of the DISK although the key of the set
 * (`sameOnAnyFileSystem`) says they are two. The key folds case in full now, so no pair of a disk that this test can run on is
 * left that the key does not fold (the sharp s and `ss`, the ligatures and the final sigma were the pairs that these rows were
 * made with: FsFileSetWriter.test.js has them as pairs that the check before the write refuses). The second line stays, for a disk
 * that folds something that the key does not know (another file system, a later version of Unicode), and these rows keep it shown:
 * the writer is given the key that it had before the full case folding (the name in NFC, lower case, in NFC again), a stand-in for
 * a key that lacks a fold, and the pairs that this disk takes for one file are written with it. The rows are those that
 * FsFileSetWriter.test.js held on origin/main (045ae2154) for the three rules of the second line, unchanged but for the key.
 */
const actual = await import('../../src/utils/ConfigTreePath.ts');
jest.unstable_mockModule('../../src/utils/ConfigTreePath', () => ({
  ...actual,
  sameOnAnyFileSystem: (name) => name.toWellFormed().normalize('NFC').toLowerCase().normalize('NFC'),
}));
const { fsFileSetWriter } = await import('../../src/utils/configtree/FsFileSetWriter.ts');

let layout;
let root;
let writer;

/** A file of a set. */
const file = (filePath, content = 'x\n') => ({ path: filePath, content });
/** A set. */
const set = (files, ownedFolders = []) => ({ files, ownedFolders });
/** The text of a file of the root. */
const text = (relative) => fs.readFileSync(path.join(root, ...relative.split('/')), 'utf8');
/** Puts a file in the root, with its folders. */
const put = (relative, content = 'old\n') => {
  const target = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
};

beforeEach(() => {
  layout = makeLayout();
  root = layout.root;
  writer = fsFileSetWriter(root);
});

afterEach(() => {
  try {
    expect(outsideIsUntouched(layout)).toBe(true);
    expect(fs.existsSync(root) ? temporaryFilesIn(root) : []).toEqual([]);
  } finally {
    removeTemporaryFolder(layout.base);
  }
});

afterAll(() => {
  expect(leftoverFolders()).toEqual([]);
});

describe('two paths that the disk takes for one file and the key of the set does not fold', () => {
  const PAIRS = [
    ['\u00df', 'ss'],
    ['\ufb01', 'fi'],
    ['\ufb03', 'ffi'],
    ['\u0149', '\u02bcn'],
    ['\u03c2', '\u03c3'],
  ];

  /** Whether the disk of the temporary folder takes the two names for one file. */
  const takenForOne = (first, second) => {
    const folder = makeTemporaryFolder();
    try {
      fs.writeFileSync(path.join(folder, `${first}.json`), '');
      return fs.existsSync(path.join(folder, `${second}.json`));
    } finally {
      removeTemporaryFolder(folder);
    }
  };

  /** The invariant of the writer: a file that is reported as written is there, under its own spelling, with its own text. */
  const expectWrittenAreThere = (result, folder) => {
    for (const written of result.written) {
      expect(fs.readdirSync(path.join(root, folder))).toContain(written.split('/').pop());
      expect(text(written)).toBe(`text of ${written}`);
    }
  };

  test.each(PAIRS)('%j and %j: the later file fails, the first is not lost, and nothing that is reported as written is missing', async (first, second) => {
    const together = takenForOne(first, second);
    for (const [index, [one, other]] of [[first, second], [second, first]].entries()) {
      const folder = `d${index}`;
      const result = await writer.write(
        set([file(`${folder}/${one}.json`, `text of ${folder}/${one}.json`), file(`${folder}/${other}.json`, `text of ${folder}/${other}.json`)])
      );

      expectWrittenAreThere(result, folder);
      expect(result.written.length + result.failed.length).toBe(2);
      if (together) {
        expect(result.written).toEqual([`${folder}/${one}.json`]);
        expect(result.failed.map((one) => one.path)).toEqual([`${folder}/${other}.json`]);
        expect(result.failed[0].error.getCombinedMessage()).toMatch(/is the same file as/);
      } else {
        expect(result.failed).toEqual([]);
      }
    }
  });

  test.each(PAIRS)('%j and %j: a file of the set that is already there is not removed to make room for another of the set', async (first, second) => {
    const together = takenForOne(first, second);
    put(`d/${first}.json`, 'old first');

    const result = await writer.write(set([file(`d/${second}.json`, 'new second'), file(`d/${first}.json`, 'new first')]));

    expect(result.written.length + result.failed.length).toBe(2);
    for (const written of result.written) {
      expect(fs.readdirSync(path.join(root, 'd'))).toContain(written.split('/').pop());
    }
    if (together) {
      // the first file of the set that meets the entry under the name of the other fails, the other is written
      expect(result.failed.map((one) => one.path)).toEqual([`d/${second}.json`]);
      expect(text(`d/${first}.json`)).toBe('new first');
    } else {
      expect(result.failed).toEqual([]);
    }
  });
});
