import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  filesBelow,
  folderNamesOf,
  isThere,
  isThereOrBrokenLink,
  refuseBrokenLinksBelow,
  refuseLinkOut,
  refuseLinksOutBelow,
} from '../../src/utils/configtree/TreeLinks.ts';

/**
 * The questions that a push asks of its tree (src/utils/configtree/TreeLinks.ts): a link that leads nowhere or round in
 * a loop is never taken for a name that is not there. What a command does with each answer is in
 * ConfigPushLinksFakeTenant.test.js.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

suite('the questions that a push asks of its tree', () => {
  let base;
  let tree;
  let before;

  const at = (relative) => path.join(tree, relative);
  const link = (target, relative) => fs.symlinkSync(target, at(relative));

  beforeAll(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'tree-links-'))
    );
    tree = path.join(base, 'tree');
    fs.mkdirSync(at('folder/inner'), { recursive: true });
    fs.mkdirSync(path.join(base, 'outside'));
    fs.writeFileSync(path.join(base, 'outside/o.json'), '{}');
    fs.writeFileSync(at('folder/a.json'), '{}');
    fs.writeFileSync(at('folder/inner/b.json'), '{}');
    fs.writeFileSync(at('file'), '');
    link('nowhere', 'dangling');
    link('loop', 'loop');
    link('round-b', 'round-a');
    link('round-a', 'round-b');
    link('dangling', 'to-dangling');
    link('file/below', 'through-a-file');
    link('folder', 'to-folder');
    link('file', 'to-file');
    link(path.join(base, 'outside'), 'to-outside');
    before = state.getDirectory();
    state.setDirectory(tree);
    // the words name a link by its path in the working directory
    expect(frodo.utils.getWorkingDirectory()).toBe(tree);
  });

  afterAll(() => {
    state.setDirectory(before);
    fs.rmSync(base, { recursive: true, force: true });
  });

  test.each([
    ['folder', true],
    ['folder/a.json', true],
    ['to-folder', true],
    ['to-folder/inner/b.json', true],
    ['to-file', true],
    ['to-outside/o.json', true],
    ['absent', false],
    ['folder/absent/x.json', false],
    ['file/x.json', false],
    ['to-folder/absent', false],
  ])('%s is there: %s', (relative, expected) => {
    expect(isThere(at(relative))).toBe(expected);
    expect(isThereOrBrokenLink(at(relative))).toBe(expected);
  });

  test.each([
    ['dangling', "The link 'dangling' leads nowhere."],
    // the link is a part of the path, not its end: the error under it is the error of a name that is not there
    ['dangling/OAuth2Client', "The link 'dangling' leads nowhere."],
    ['to-dangling/x', "The link 'to-dangling' leads nowhere."],
    ['through-a-file', "The link 'through-a-file' leads nowhere."],
    ['loop', "The link 'loop' leads round in a loop."],
    ['loop/OAuth2Client', "The link 'loop' leads round in a loop."],
    ['round-a/x.json', "The link 'round-a' leads round in a loop."],
  ])('%s is not taken for absent', (relative, words) => {
    expect(() => isThere(at(relative))).toThrow(words);
    expect(isThereOrBrokenLink(at(relative))).toBe(true);
  });

  test('a link is named by its whole path outside the working directory, with no control character raw', () => {
    const odd = path.join(base, 'odd\u001bname');
    fs.symlinkSync('nowhere', odd);
    expect(() => isThere(odd)).toThrow(
      `The link '${path.join(base, 'odd')}\\u001bname' leads nowhere.`
    );
    fs.rmSync(odd);
  });

  test('the folders of a folder are the folders, the links to folders and the links that cannot be followed', () => {
    expect(folderNamesOf(tree).sort()).toEqual([
      'dangling',
      'folder',
      'loop',
      'round-a',
      'round-b',
      'through-a-file',
      'to-dangling',
      'to-folder',
      'to-outside',
    ]);
  });

  test('a link below a folder that cannot be followed is refused, and a link to a folder is not walked', () => {
    expect(() => refuseBrokenLinksBelow(at('folder'))).not.toThrow();
    link('nowhere', 'folder/inner/gone');
    try {
      expect(() => refuseBrokenLinksBelow(at('folder'))).toThrow(
        "The link 'folder/inner/gone' leads nowhere."
      );
    } finally {
      fs.rmSync(at('folder/inner/gone'));
    }
  });

  test('the files below a folder follow the links that stay in the tree and end at a link back', () => {
    fs.mkdirSync(at('walk/sub'), { recursive: true });
    fs.writeFileSync(at('walk/sub/c.json'), '{}');
    fs.writeFileSync(at('walk/skipped.txt'), '');
    link('../folder', 'walk/again');
    link('../folder/a.json', 'walk/file.json');
    link('nowhere', 'walk/gone');
    link('..', 'walk/sub/up');
    link(path.join(base, 'outside'), 'walk/away');
    // a file link that leads out is refused like a folder link; one that is not wanted is not read, so not named
    link(path.join(base, 'outside/o.json'), 'walk/leaves.json');
    link(path.join(base, 'outside/o.json'), 'walk/leaves.txt');
    try {
      const found = filesBelow(at('walk'), (name) => name.endsWith('.json'))
        .map(({ path: file, refusal }) =>
          [path.relative(tree, file), refusal].filter(Boolean).join(' | ')
        )
        .sort();
      expect(found).toEqual([
        'walk/again/a.json',
        'walk/again/inner/b.json',
        "walk/away | The link 'walk/away' leads out of the folder of the file set.",
        'walk/file.json',
        'walk/gone',
        "walk/leaves.json | The link 'walk/leaves.json' leads out of the folder of the file set.",
        'walk/sub/c.json',
        "walk/sub/up | The link 'walk/sub/up' leads round in a loop.",
      ]);
    } finally {
      fs.rmSync(at('walk'), { recursive: true, force: true });
    }
  });

  test('the files below a folder that is itself a link out of the tree are not listed', () => {
    expect(() => filesBelow(at('to-outside'), () => true)).toThrow(
      "The link 'to-outside' leads out of the folder of the file set."
    );
  });

  test.each([
    'folder/a.json',
    'to-folder/inner/b.json',
    'to-file',
    'folder/inner',
    '',
  ])("'%s' is read: no link on it leads out", (relative) => {
    expect(() => refuseLinkOut(tree, at(relative))).not.toThrow();
  });

  test.each([
    ['to-outside', 'to-outside'],
    ['to-outside/o.json', 'to-outside'],
    ['folder/inner/away.json', 'folder/inner/away.json'],
  ])('%s is not read: the link %s leads out', (relative, named) => {
    link(path.join(base, 'outside/o.json'), 'folder/inner/away.json');
    try {
      expect(() => refuseLinkOut(tree, at(relative))).toThrow(
        `The link '${named}' leads out of the folder of the file set.`
      );
    } finally {
      fs.rmSync(at('folder/inner/away.json'));
    }
  });

  test('the folder of a tree may be a link: what it leads to is the tree', () => {
    const named = path.join(base, 'named');
    fs.symlinkSync(tree, named);
    try {
      expect(() =>
        refuseLinkOut(named, path.join(named, 'folder/a.json'))
      ).not.toThrow();
      expect(() =>
        refuseLinksOutBelow(named, path.join(named, 'folder'))
      ).not.toThrow();
    } finally {
      fs.rmSync(named);
    }
  });

  test('a link below a folder that leads out of the tree is refused, and so is the folder', () => {
    expect(() => refuseLinksOutBelow(tree, at('folder'))).not.toThrow();
    expect(() => refuseLinksOutBelow(tree, at('absent'))).not.toThrow();
    expect(() => refuseLinksOutBelow(tree, at('to-outside'))).toThrow(
      "The link 'to-outside' leads out of the folder of the file set."
    );
    link(path.join(base, 'outside/o.json'), 'folder/inner/away.json');
    try {
      expect(() => refuseLinksOutBelow(tree, at('folder'))).toThrow(
        "The link 'folder/inner/away.json' leads out of the folder of the file set."
      );
    } finally {
      fs.rmSync(at('folder/inner/away.json'));
    }
  });

  // on a disk that ignores case, a link may spell the folders of the tree otherwise than the disk does
  const ignoresCase = (() => {
    const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-links-Case-'));
    const answer = fs.existsSync(probe.toLowerCase());
    fs.rmdirSync(probe);
    return answer;
  })();

  (ignoresCase ? test.each : test.skip.each)([
    ['the link spells a folder of the tree otherwise', false],
    ['the tree is named otherwise than the disk spells it', true],
  ])('an absolute link into the tree stays in it when %s', (_name, named) => {
    const otherwise = path.join(base, 'TREE');
    const target = named ? tree : otherwise;
    fs.symlinkSync(path.join(target, 'folder/a.json'), at('folder/abs.json'));
    const root = named ? otherwise : tree;
    try {
      expect(() =>
        refuseLinkOut(root, path.join(root, 'folder/abs.json'))
      ).not.toThrow();
      expect(
        filesBelow(at('folder'), (file) => file === 'abs.json').map(
          (found) => found.refusal
        )
      ).toEqual([undefined]);
    } finally {
      fs.rmSync(at('folder/abs.json'));
    }
  });

  test('two folders that link to each other end', () => {
    fs.mkdirSync(at('pair/a'), { recursive: true });
    fs.mkdirSync(at('pair/b'));
    link('../b', 'pair/a/to-b');
    link('../a', 'pair/b/to-a');
    try {
      const refused = filesBelow(at('pair'), () => true)
        .map(({ path: file }) => path.relative(tree, file))
        .sort();
      expect(refused).toEqual(['pair/a/to-b/to-a', 'pair/b/to-a/to-b']);
    } finally {
      fs.rmSync(at('pair'), { recursive: true, force: true });
    }
  });
});
