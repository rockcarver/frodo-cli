import { describe, expect, it, jest } from '@jest/globals';

/**
 * The narrowing of the commands for a type whose objects each have a folder of their own (src/ops/ObjectFolderNarrowing.ts):
 * the library's pull and push cannot name one object, so a command that names one cuts down what the pull gave
 * (`narrowedObjectPull`: the folder of the object, with the files next to its JSON, and the findings about its id) and what
 * the push may read (`readerOfObjectFolders`: the folders that the command chose, and the folders whose JSON cannot be read,
 * so that a broken file next to the named one still fails the run). Pure but for the reader: files here are in memory.
 */
const {
  narrowedObjectPull,
  readerOfObjectFolders,
  withoutNotOfType,
  nothingSeen,
} = await import('../../src/ops/ObjectFolderNarrowing.ts');

const FOLDER = 'endpoints';

/** The files of the folder of one object: its JSON and a script next to it. */
const objectFiles = (name, object = {}) => [
  {
    path: `${FOLDER}/${name}/${name}.json`,
    content: JSON.stringify({ _id: `endpoint/${name}`, ...object }),
  },
  { path: `${FOLDER}/${name}/${name}.js`, content: `// ${name}\n` },
];

const pullOf = (names, findings = []) => ({
  fileSet: {
    files: names.flatMap((name) => objectFiles(name)),
    ownedFolders: [FOLDER],
  },
  findings,
});

const named = (name) => ({
  matches: (object) => object._id === `endpoint/${name}`,
  findingId: `endpoint/${name}`,
});

describe('narrowedObjectPull', () => {
  it('keeps the JSON and the files next to it of the named object, and drops the folders of the others', () => {
    const narrowed = narrowedObjectPull(
      pullOf(['zion-ping', 'zion-echo', 'matrix-groovy']),
      FOLDER,
      named('zion-echo')
    );
    expect(narrowed.fileSet.files.map(({ path }) => path)).toEqual([
      'endpoints/zion-echo/zion-echo.json',
      'endpoints/zion-echo/zion-echo.js',
    ]);
    expect(narrowed.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('asks the JSON of an object, and not the name of its folder, whose object it is', () => {
    const pulled = {
      fileSet: {
        files: [
          // a folder named after something else than the id that its JSON holds (a shortened name)
          ...objectFiles('cut-name-1a2b', { _id: 'endpoint/a-very-long-name' }),
          ...objectFiles('other'),
        ],
        ownedFolders: [FOLDER],
      },
      findings: [],
    };
    const narrowed = narrowedObjectPull(pulled, FOLDER, {
      matches: (object) => object._id === 'endpoint/a-very-long-name',
    });
    expect(narrowed.fileSet.files.map(({ path }) => path)).toEqual([
      'endpoints/cut-name-1a2b/cut-name-1a2b.json',
      'endpoints/cut-name-1a2b/cut-name-1a2b.js',
    ]);
  });

  it('is not misled by a JSON file that is a file of an object and not its object file', () => {
    const pulled = {
      fileSet: {
        files: [
          ...objectFiles('zion-ping'),
          // a text file of the object that happens to be JSON and happens to match
          {
            path: `${FOLDER}/zion-ping/notes.json`,
            content: JSON.stringify({ _id: 'endpoint/zion-echo' }),
          },
        ],
        ownedFolders: [FOLDER],
      },
      findings: [],
    };
    const narrowed = narrowedObjectPull(pulled, FOLDER, named('zion-echo'));
    expect(narrowed.fileSet.files).toEqual([]);
  });

  it('keeps only the findings about the id that was named', () => {
    const findings = [
      { kind: 'refused', id: 'endpoint/zion-echo', message: 'one' },
      { kind: 'refused', id: 'endpoint/matrix-groovy', message: 'two' },
      { kind: 'unreadable', message: 'three' },
    ];
    const narrowed = narrowedObjectPull(
      pullOf(['zion-ping']),
      FOLDER,
      named('zion-echo')
    );
    expect(narrowed.findings).toEqual([]);
    expect(
      narrowedObjectPull(
        pullOf(['zion-ping'], findings),
        FOLDER,
        named('zion-echo')
      ).findings
    ).toEqual([findings[0]]);
  });

  it('keeps the finding of the named id although no file is left, so that the run can say what is wrong with it', () => {
    const finding = {
      kind: 'refused',
      id: 'endpoint/zion-echo',
      message: 'bad',
    };
    const narrowed = narrowedObjectPull(
      { fileSet: { files: [], ownedFolders: [] }, findings: [finding] },
      FOLDER,
      named('zion-echo')
    );
    expect(narrowed.findings).toEqual([finding]);
  });

  it('keeps no finding when the name cannot tell an id (a display name), not even a finding that has no id either', () => {
    const narrowed = narrowedObjectPull(
      pullOf(
        ['zion-ping'],
        [
          { kind: 'refused', id: 'endpoint/x', message: 'bad' },
          { kind: 'unreadable', message: 'an entry with no id' },
        ]
      ),
      FOLDER,
      { matches: (object) => object._id === 'endpoint/zion-ping' }
    );
    expect(narrowed.findings).toEqual([]);
    expect(narrowed.fileSet.files).toHaveLength(2);
  });

  it('compares a name that holds `${` as the library reads it: the text on disk holds it as `\\\\${`', () => {
    const pulled = {
      fileSet: {
        files: [
          {
            path: `${FOLDER}/escaped/escaped.json`,
            content: '{ "displayName": "a\\\\${X}b" }',
          },
          {
            path: `${FOLDER}/other/other.json`,
            content: '{ "displayName": "a\\\\${Y}b" }',
          },
        ],
        ownedFolders: [FOLDER],
      },
      findings: [],
    };
    const narrowed = narrowedObjectPull(pulled, FOLDER, {
      matches: (object) => object.displayName === 'a${X}b',
    });
    expect(narrowed.fileSet.files.map(({ path }) => path)).toEqual([
      `${FOLDER}/escaped/escaped.json`,
    ]);
  });

  it('owns no folder when nothing is left, so that nothing is made for an object that is not there', () => {
    const narrowed = narrowedObjectPull(
      pullOf(['zion-ping']),
      FOLDER,
      named('no-such-object')
    );
    expect(narrowed.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('leaves out a file that is not below the folder of the type, and a file that is not JSON in the place of an object file', () => {
    const pulled = {
      fileSet: {
        files: [
          ...objectFiles('zion-ping'),
          { path: 'other/zion-ping/zion-ping.json', content: '{}' },
          // a path whose first names are as long as the folder of the type, so that cutting them off leaves an object folder
          { path: 'xxxxxxxxx/zion-ping/zion-ping.json', content: '{}' },
          { path: 'xxxxxxxxx/zion-ping/zion-ping.js', content: '// x\n' },
          { path: `${FOLDER}/broken/broken.json`, content: '{ broken' },
        ],
        ownedFolders: [FOLDER],
      },
      findings: [],
    };
    const narrowed = narrowedObjectPull(pulled, FOLDER, named('zion-ping'));
    expect(narrowed.fileSet.files.map(({ path }) => path)).toEqual([
      'endpoints/zion-ping/zion-ping.json',
      'endpoints/zion-ping/zion-ping.js',
    ]);
  });
});

describe('withoutNotOfType', () => {
  it('drops the findings that say an entry is not an object of the type, and keeps every other', () => {
    const findings = [
      { kind: 'not-of-type', id: 'scheduler', message: 'a' },
      { kind: 'notice', id: 'x', message: 'b' },
      { kind: 'refused', id: 'y', message: 'c' },
      { kind: 'collision', id: 'z', firstId: 'Z', message: 'd' },
      { kind: 'unreadable', message: 'e' },
    ];
    const pulled = pullOf(['zion-ping'], findings);
    const result = withoutNotOfType(pulled);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'notice',
      'refused',
      'collision',
      'unreadable',
    ]);
    expect(result.fileSet).toBe(pulled.fileSet);
  });
});

/** A reader over files in memory: the folders are the first names of the paths. */
function memoryReader(files) {
  const reader = {
    readFile: jest.fn(async (path) => {
      const content = files[path];
      if (content instanceof Error) throw content;
      return content;
    }),
    listDirectory: jest.fn(async (path) => {
      const below = Object.keys(files)
        .filter((file) => file.startsWith(`${path}/`))
        .map((file) => file.slice(path.length + 1).split('/'));
      if (below.length === 0) return undefined;
      const entries = new Map();
      for (const [name, ...rest] of below) {
        entries.set(name, entries.get(name) || rest.length > 0);
      }
      return [...entries]
        .map(([name, isDirectory]) => ({ name, isDirectory }))
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    }),
  };
  return reader;
}

const treeOf = (names) =>
  Object.fromEntries(
    names.flatMap((name) =>
      objectFiles(name).map(({ path, content }) => [path, content])
    )
  );

/** What a push of the named object chooses: the folders whose JSON holds the id, found when one does. */
const chooseNamed = (name) => (object) => ({
  keep: object._id === `endpoint/${name}`,
  found: object._id === `endpoint/${name}`,
});

describe('readerOfObjectFolders', () => {
  it('lists the folders that the command chose and no other', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader(treeOf(['zion-ping', 'zion-echo', 'matrix-groovy'])),
      FOLDER,
      chooseNamed('zion-echo'),
      seen
    );
    expect(await reader.listDirectory(FOLDER)).toEqual([
      { name: 'zion-echo', isDirectory: true },
    ]);
    expect(seen).toEqual({ folderMissing: false, found: true });
  });

  it('keeps a folder whose JSON is not JSON, is not an object, or cannot be read, so that the library fails it', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader({
        ...treeOf(['zion-ping', 'zion-echo']),
        [`${FOLDER}/broken/broken.json`]: '{ broken',
        [`${FOLDER}/list/list.json`]: '[1]',
        [`${FOLDER}/locked/locked.json`]: new Error('EACCES'),
      }),
      FOLDER,
      chooseNamed('zion-echo'),
      seen
    );
    expect(
      (await reader.listDirectory(FOLDER)).map(({ name }) => name)
    ).toEqual(['broken', 'list', 'locked', 'zion-echo']);
  });

  it('compares a name that holds `${` as the library reads it, and finds the folder whose JSON holds it escaped', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader({
        [`${FOLDER}/escaped/escaped.json`]: '{ "displayName": "a\\\\${X}b" }',
        [`${FOLDER}/other/other.json`]: '{ "displayName": "a${Y}b" }',
      }),
      FOLDER,
      (object) => ({
        keep: object.displayName === 'a${X}b',
        found: object.displayName === 'a${X}b',
      }),
      seen
    );
    expect(
      (await reader.listDirectory(FOLDER)).map(({ name }) => name)
    ).toEqual(['escaped']);
    expect(seen.found).toBe(true);
  });

  it('keeps a folder that holds no JSON, which the library leaves alone or fails as the type says', async () => {
    const reader = readerOfObjectFolders(
      memoryReader({
        ...treeOf(['zion-ping']),
        [`${FOLDER}/empty/readme.txt`]: 'none',
      }),
      FOLDER,
      chooseNamed('no-such-object'),
      nothingSeen()
    );
    expect(
      (await reader.listDirectory(FOLDER)).map(({ name }) => name)
    ).toEqual(['empty']);
  });

  it('passes an entry that is not a directory', async () => {
    const reader = readerOfObjectFolders(
      memoryReader({ ...treeOf(['zion-ping']), [`${FOLDER}/stray.txt`]: 'x' }),
      FOLDER,
      chooseNamed('no-such-object'),
      nothingSeen()
    );
    expect(await reader.listDirectory(FOLDER)).toEqual([
      { name: 'stray.txt', isDirectory: false },
    ]);
  });

  it('says the folder is missing, and only for the folder of the type', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader({}),
      FOLDER,
      chooseNamed('zion-echo'),
      seen
    );
    expect(await reader.listDirectory('other-folder')).toBeUndefined();
    expect(seen.folderMissing).toBe(false);
    expect(await reader.listDirectory(FOLDER)).toBeUndefined();
    expect(seen.folderMissing).toBe(true);
    expect(seen.found).toBe(false);
  });

  it('says what was found even when the filter leaves the object out', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader(treeOf(['zion-ping', 'zion-echo'])),
      FOLDER,
      (object) => ({ keep: false, found: object._id === 'endpoint/zion-echo' }),
      seen
    );
    expect(await reader.listDirectory(FOLDER)).toEqual([]);
    expect(seen.found).toBe(true);
  });

  it('says nothing was found when no folder holds the named object', async () => {
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(
      memoryReader(treeOf(['zion-ping'])),
      FOLDER,
      chooseNamed('zion-echo'),
      seen
    );
    expect(await reader.listDirectory(FOLDER)).toEqual([]);
    expect(seen.found).toBe(false);
  });

  it('reads the JSON of a folder by its own name and nothing else of it', async () => {
    const inner = memoryReader(treeOf(['zion-ping', 'zion-echo']));
    const reader = readerOfObjectFolders(
      inner,
      FOLDER,
      chooseNamed('zion-echo'),
      nothingSeen()
    );
    await reader.listDirectory(FOLDER);
    expect(inner.readFile.mock.calls.map(([path]) => path)).toEqual([
      'endpoints/zion-echo/zion-echo.json',
      'endpoints/zion-ping/zion-ping.json',
    ]);
  });

  it('lists everything and reads no file when nothing narrows the push', async () => {
    const inner = memoryReader(treeOf(['zion-ping', 'zion-echo']));
    const seen = nothingSeen();
    const reader = readerOfObjectFolders(inner, FOLDER, undefined, seen);
    expect(
      (await reader.listDirectory(FOLDER)).map(({ name }) => name)
    ).toEqual(['zion-echo', 'zion-ping']);
    expect(inner.readFile).not.toHaveBeenCalled();
    expect(seen.found).toBe(false);
  });

  it('hands every file read to the reader that it wraps', async () => {
    const inner = memoryReader(treeOf(['zion-ping']));
    const reader = readerOfObjectFolders(
      inner,
      FOLDER,
      chooseNamed('zion-ping'),
      nothingSeen()
    );
    expect(await reader.readFile('endpoints/zion-ping/zion-ping.js')).toBe(
      '// zion-ping\n'
    );
  });
});
