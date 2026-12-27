import { describe, expect, test } from '@jest/globals';
import { memoryFileSetReader } from '../../src/utils/configtree/MemoryFileSetReader.ts';

/**
 * The reader of a file set that holds its files in memory (src/utils/configtree/MemoryFileSetReader.ts). It keeps the contract of
 * the library's `FileSetReader`: every path passes the library gate first, a directory exists when a file lies below it,
 * a listing gives the direct children in ordinal order, and a path that is not there gives `undefined`.
 */
const FILES = {
  'root.json': '{"a":1}',
  'realms/alpha/authn.json': '{"alpha":true}',
  'realms/alpha/zeta.json': 'z',
  'realms/bravo/authn.json': '{"bravo":true}',
  'realms/Alpha/upper.json': 'upper',
  'notes.txt': '',
  'deep/a/b/c/d.json': 'd',
};

const BAD_PATHS = [
  ['an empty path', ''],
  ['a parent part', '..'],
  ['a parent part in the middle', 'realms/../root.json'],
  ['a parent part at the end', 'realms/alpha/..'],
  ['a current directory part', 'realms/./alpha'],
  ['an absolute path', '/realms'],
  ['a drive letter', 'c:/x'],
  ['a backslash', 'realms\\alpha'],
  ['a NUL', 'realms/a\u0000b'],
  ['a control character', 'realms/a\nb'],
  ['an empty part', 'realms//alpha'],
  ['a trailing slash', 'realms/'],
  ['a lone surrogate', 'realms/a\ud800b'],
  ['a part of more than 255 bytes', `realms/${'a'.repeat(256)}`],
];

const rejects = async (promise) => {
  let error;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  return error;
};

describe('the files that the reader serves', () => {
  test.each([
    ['a map', () => new Map(Object.entries(FILES))],
    ['a record', () => FILES],
  ])(
    'reads a file, and answers undefined for one that is not there, from %s',
    async (_name, make) => {
      const reader = memoryFileSetReader(make());
      expect(await reader.readFile('root.json')).toBe('{"a":1}');
      expect(await reader.readFile('realms/alpha/authn.json')).toBe(
        '{"alpha":true}'
      );
      expect(await reader.readFile('notes.txt')).toBe('');
      expect(await reader.readFile('missing.json')).toBeUndefined();
      expect(
        await reader.readFile('realms/alpha/missing.json')
      ).toBeUndefined();
      expect(await reader.readFile('nowhere/at/all.json')).toBeUndefined();
      // a path below a file is not there
      expect(await reader.readFile('root.json/below')).toBeUndefined();
    }
  );

  test('lists a directory from the paths: the direct children, in ordinal order, a child with files below it is a directory', async () => {
    const reader = memoryFileSetReader(FILES);
    expect(await reader.listDirectory('realms')).toEqual([
      { name: 'Alpha', isDirectory: true },
      { name: 'alpha', isDirectory: true },
      { name: 'bravo', isDirectory: true },
    ]);
    expect(await reader.listDirectory('realms/alpha')).toEqual([
      { name: 'authn.json', isDirectory: false },
      { name: 'zeta.json', isDirectory: false },
    ]);
    expect(await reader.listDirectory('deep/a')).toEqual([
      { name: 'b', isDirectory: true },
    ]);
    expect(await reader.listDirectory('deep/a/b/c')).toEqual([
      { name: 'd.json', isDirectory: false },
    ]);
  });

  test('answers undefined for a directory that is not there, whatever its name', async () => {
    const reader = memoryFileSetReader(FILES);
    for (const missing of [
      'nowhere',
      'realms/charlie',
      'realms/alpha/authn.json/x',
      'deep/a/c',
      '__proto__',
      'constructor',
    ]) {
      expect(await reader.listDirectory(missing)).toBeUndefined();
      expect(await reader.readFile(missing)).toBeUndefined();
    }
  });

  test('a path is looked up as it is written: case counts', async () => {
    const reader = memoryFileSetReader(FILES);
    expect(await reader.readFile('realms/Alpha/upper.json')).toBe('upper');
    expect(await reader.readFile('realms/alpha/upper.json')).toBeUndefined();
    expect(await reader.readFile('ROOT.json')).toBeUndefined();
    expect(await reader.listDirectory('REALMS')).toBeUndefined();
  });

  test('a file asked for as a directory and a directory asked for as a file reject', async () => {
    const reader = memoryFileSetReader(FILES);
    await rejects(reader.listDirectory('root.json'));
    await rejects(reader.listDirectory('realms/alpha/authn.json'));
    await rejects(reader.readFile('realms'));
    await rejects(reader.readFile('realms/alpha'));
  });

  test('a message does not echo the path as it was written: a direction control character is written out', async () => {
    // the library gate lets U+202E through, so it can reach a message
    const reader = memoryFileSetReader({ 'a\u202eb/c.json': 'x' });
    for (const [call, shown] of [
      [() => reader.readFile('a\u202eb'), 'a\\u202eb'],
      [() => reader.listDirectory('a\u202eb/c.json'), 'a\\u202eb/c.json'],
    ]) {
      let message = '';
      try {
        await call();
      } catch (error) {
        message = error.message;
      }
      expect(message).toContain(shown);
      expect(message).not.toContain('\u202e');
    }
  });

  test('names that are keys of Object.prototype are names', async () => {
    const reader = memoryFileSetReader(
      new Map([
        ['__proto__/constructor.json', 'one'],
        ['toString', 'two'],
        ['hasOwnProperty/x', 'three'],
      ])
    );
    expect(await reader.readFile('__proto__/constructor.json')).toBe('one');
    expect(await reader.readFile('toString')).toBe('two');
    expect(await reader.listDirectory('__proto__')).toEqual([
      { name: 'constructor.json', isDirectory: false },
    ]);
    expect(await reader.listDirectory('hasOwnProperty')).toEqual([
      { name: 'x', isDirectory: false },
    ]);
    expect(await reader.readFile('constructor')).toBeUndefined();
  });

  test('it serves a copy: a change of the map afterwards changes nothing', async () => {
    const files = new Map(Object.entries(FILES));
    const reader = memoryFileSetReader(files);
    files.set('late.json', 'late');
    files.set('root.json', 'changed');
    files.delete('notes.txt');
    expect(await reader.readFile('late.json')).toBeUndefined();
    expect(await reader.readFile('root.json')).toBe('{"a":1}');
    expect(await reader.readFile('notes.txt')).toBe('');
  });

  test('a polluted Object.prototype adds no file and no directory', async () => {
    Object.prototype['polluted.json'] = 'x';
    Object.prototype.polluted = { x: 1 };
    try {
      const reader = memoryFileSetReader(FILES);
      expect(await reader.readFile('polluted.json')).toBeUndefined();
      expect(await reader.listDirectory('polluted')).toBeUndefined();
      expect((await reader.listDirectory('realms')).map((e) => e.name)).toEqual(
        ['Alpha', 'alpha', 'bravo']
      );
    } finally {
      delete Object.prototype['polluted.json'];
      delete Object.prototype.polluted;
    }
  });
});

describe('every path passes the library gate before anything else', () => {
  test.each(BAD_PATHS)(
    '%s is refused by readFile and by listDirectory',
    async (_name, bad) => {
      const reader = memoryFileSetReader(FILES);
      await rejects(reader.readFile(bad));
      await rejects(reader.listDirectory(bad));
    }
  );

  test.each(BAD_PATHS.filter(([, bad]) => bad !== ''))(
    '%s is refused as a path of a file, when the reader is made',
    (_name, bad) => {
      expect(() => memoryFileSetReader(new Map([[bad, 'x']]))).toThrow(Error);
      expect(() => memoryFileSetReader({ [bad]: 'x' })).toThrow(Error);
    }
  );

  test('an empty path is refused when the reader is made, and the root cannot be listed', async () => {
    expect(() => memoryFileSetReader(new Map([['', 'x']]))).toThrow(Error);
    await rejects(memoryFileSetReader(FILES).listDirectory(''));
  });

  test('a path that is not text, and a file that is also a directory, are refused when the reader is made', () => {
    expect(() => memoryFileSetReader(new Map([['a.json', 5]]))).toThrow(Error);
    expect(() => memoryFileSetReader(new Map([['a.json', undefined]]))).toThrow(
      Error
    );
    expect(() =>
      memoryFileSetReader(
        new Map([
          ['a', 'x'],
          ['a/b.json', 'y'],
        ])
      )
    ).toThrow(Error);
    expect(() =>
      memoryFileSetReader(
        new Map([
          ['a/b.json', 'y'],
          ['a', 'x'],
        ])
      )
    ).toThrow(Error);
    expect(() =>
      memoryFileSetReader(
        new Map([
          ['a/b', 'x'],
          ['a/b/c.json', 'y'],
        ])
      )
    ).toThrow(Error);
  });

  test('an empty set serves nothing and refuses nothing it should accept', async () => {
    const reader = memoryFileSetReader(new Map());
    expect(await reader.readFile('a.json')).toBeUndefined();
    expect(await reader.listDirectory('a')).toBeUndefined();
  });
});
