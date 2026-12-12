import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';

/**
 * The narrowing of the commands for a type whose objects each have a folder of their own (src/ops/ObjectFolderNarrowing.ts):
 * the library's pull and push cannot name one object, so a command that names one cuts down what the pull gave
 * (`narrowedObjectPull`: the folder of the object, with the files next to its JSON, and the findings about its id) and what
 * the push may read (`readerOfObjectFolders`: the folders that the command chose, and the folders whose JSON cannot be read,
 * so that a broken file next to the named one still fails the run). Pure but for the reader: files here are in memory.
 */
const {
  filledText,
  narrowedObjectPull,
  readerOfObjectFolders,
  unescapedText,
  withoutNotOfType,
  nothingSeen,
} = await import('../../src/ops/ObjectFolderNarrowing.ts');
const { nothingSeenOfFiles, readerOfFiles } = await import(
  '../../src/ops/FlatFileNarrowing.ts'
);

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

/**
 * What the reader of a push is given besides the files: the values of the placeholders (`values`, by name; the process
 * environment is used for a name only when `useProcessEnvironment` is true, as the state of the library does) and the paths
 * that are links that cannot be followed.
 */
const surroundings = ({
  values = {},
  useProcessEnvironment = false,
  links = [],
} = {}) => ({
  values: {
    getEnv: (name) => values[name],
    getUseProcessEnvironmentForPlaceholders: () => useProcessEnvironment,
  },
  isLinkThatCannotBeFollowed: async (setPath) => links.includes(setPath),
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
      seen,
      surroundings()
    );
    expect(await reader.listDirectory(FOLDER)).toEqual([
      { name: 'zion-echo', isDirectory: true },
    ]);
    expect(seen).toEqual({
      folderMissing: false,
      found: true,
      leftOut: [],
    });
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
      seen,
      surroundings()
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
      seen,
      // the neighbour holds a placeholder that a value fills: it is the text that the library will push
      surroundings({ values: { Y: 'filled' } })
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
      nothingSeen(),
      surroundings()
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
      nothingSeen(),
      surroundings()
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
      seen,
      surroundings()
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
      seen,
      surroundings()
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
      seen,
      surroundings()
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
      nothingSeen(),
      surroundings()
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
    const reader = readerOfObjectFolders(
      inner,
      FOLDER,
      undefined,
      seen,
      surroundings()
    );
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
      nothingSeen(),
      surroundings()
    );
    expect(await reader.readFile('endpoints/zion-ping/zion-ping.js')).toBe(
      '// zion-ping\n'
    );
  });

  describe('the text that a folder holds is filled before it is read, as the library fills it', () => {
    /** The text of an object file whose `"zz"` holds a placeholder where a number stands: it is no JSON until a value fills it. */
    const unquoted = (name, placeholder = '${X}') =>
      `{ "_id": "endpoint/${name}", "zz": ${placeholder} }`;

    it('leaves out a neighbour whose JSON is JSON only once -E has filled an unquoted placeholder, and finds the named object', async () => {
      const seen = nothingSeen();
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo']),
          [`${FOLDER}/nb/nb.json`]: unquoted('neighbour'),
        }),
        FOLDER,
        chooseNamed('zion-echo'),
        seen,
        surroundings({ values: { X: '1' } })
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['zion-echo']);
      expect(seen.found).toBe(true);
    });

    it('finds the named object although its JSON is JSON only once the placeholder is filled', async () => {
      const seen = nothingSeen();
      const reader = readerOfObjectFolders(
        memoryReader({
          [`${FOLDER}/nb/nb.json`]: unquoted('zion-echo'),
          ...treeOf(['zion-ping']),
        }),
        FOLDER,
        chooseNamed('zion-echo'),
        seen,
        surroundings({ values: { X: '1' } })
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['nb']);
      expect(seen.found).toBe(true);
    });

    it('says nothing was found, and lists no folder, when the only folder that holds the placeholder is not the named object', async () => {
      const seen = nothingSeen();
      const reader = readerOfObjectFolders(
        memoryReader({ [`${FOLDER}/nb/nb.json`]: unquoted('neighbour') }),
        FOLDER,
        chooseNamed('absent'),
        seen,
        surroundings({ values: { X: '1' } })
      );
      expect(await reader.listDirectory(FOLDER)).toEqual([]);
      expect(seen.found).toBe(false);
    });

    it('keeps a folder whose placeholder has no value, so that the library fails it with the name of the placeholder', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo']),
          [`${FOLDER}/nb/nb.json`]: unquoted('neighbour'),
        }),
        FOLDER,
        chooseNamed('zion-echo'),
        nothingSeen(),
        surroundings()
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['nb', 'zion-echo']);
    });

    it('keeps a folder whose JSON is no JSON even when its placeholder is filled', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo']),
          [`${FOLDER}/nb/nb.json`]: '{ "zz": ${X}, ',
        }),
        FOLDER,
        chooseNamed('zion-echo'),
        nothingSeen(),
        surroundings({ values: { X: '1' } })
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['nb', 'zion-echo']);
    });

    it('fills from the process environment only when the switch of the state is on', async () => {
      process.env.OBJECT_FOLDER_NARROWING_X = '1';
      try {
        const files = {
          ...treeOf(['zion-echo']),
          [`${FOLDER}/nb/nb.json`]: unquoted(
            'neighbour',
            '${OBJECT_FOLDER_NARROWING_X}'
          ),
        };
        const names = async (around) =>
          (
            await readerOfObjectFolders(
              memoryReader(files),
              FOLDER,
              chooseNamed('zion-echo'),
              nothingSeen(),
              around
            ).listDirectory(FOLDER)
          ).map(({ name }) => name);

        expect(
          await names(surroundings({ useProcessEnvironment: true }))
        ).toEqual(['zion-echo']);
        expect(await names(surroundings())).toEqual(['nb', 'zion-echo']);
      } finally {
        delete process.env.OBJECT_FOLDER_NARROWING_X;
      }
    });

    it('fills from the state first: the value of -E wins over the value of the process environment, with the switch on', async () => {
      process.env.OBJECT_FOLDER_NARROWING_X = 'nonsense';
      try {
        const reader = readerOfObjectFolders(
          memoryReader({
            ...treeOf(['zion-echo']),
            [`${FOLDER}/nb/nb.json`]: unquoted(
              'neighbour',
              '${OBJECT_FOLDER_NARROWING_X}'
            ),
          }),
          FOLDER,
          chooseNamed('zion-echo'),
          nothingSeen(),
          surroundings({
            values: { OBJECT_FOLDER_NARROWING_X: '1' },
            useProcessEnvironment: true,
          })
        );
        // filled with 1 the neighbour is JSON and is left out; filled with `nonsense` it would be no JSON and be kept
        expect(
          (await reader.listDirectory(FOLDER)).map(({ name }) => name)
        ).toEqual(['zion-echo']);
      } finally {
        delete process.env.OBJECT_FOLDER_NARROWING_X;
      }
    });

    it('decodes a BASE64 placeholder, and does not fill an escaped one', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({
          [`${FOLDER}/nb/nb.json`]:
            '{ "_id": "endpoint/${BASE64:ID}", "note": "\\\\${X}" }',
        }),
        FOLDER,
        (object) => ({
          keep: object._id === 'endpoint/decoded' && object.note === '${X}',
          found: true,
        }),
        nothingSeen(),
        surroundings({
          values: { ID: Buffer.from('decoded').toString('base64') },
        })
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['nb']);
    });
  });

  describe('a link that cannot be followed', () => {
    it('is listed as a folder, so that the library lists it and fails it, when nothing narrows the push', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo']),
          [`${FOLDER}/linked`]: 'a link that leaves the folder',
          [`${FOLDER}/stray.txt`]: 'a file',
        }),
        FOLDER,
        undefined,
        nothingSeen(),
        surroundings({ links: [`${FOLDER}/linked`] })
      );
      // the memory reader lists a file of the folder of the type as a name that is not a directory
      expect(await reader.listDirectory(FOLDER)).toEqual([
        { name: 'linked', isDirectory: true },
        { name: 'stray.txt', isDirectory: false },
        { name: 'zion-echo', isDirectory: true },
      ]);
    });

    it('is kept when an object is named, because it cannot be read to tell which object it is', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo', 'zion-ping']),
          [`${FOLDER}/linked`]: new Error('the link leaves the folder'),
        }),
        FOLDER,
        chooseNamed('zion-echo'),
        nothingSeen(),
        surroundings({ links: [`${FOLDER}/linked`] })
      );
      expect(
        (await reader.listDirectory(FOLDER)).map(({ name }) => name)
      ).toEqual(['linked', 'zion-echo']);
    });

    it('is left as a name that is not a directory when the test for it fails', async () => {
      const reader = readerOfObjectFolders(
        memoryReader({ [`${FOLDER}/linked`]: 'x' }),
        FOLDER,
        undefined,
        nothingSeen(),
        {
          ...surroundings(),
          isLinkThatCannotBeFollowed: async () => {
            throw new Error('cannot look');
          },
        }
      );
      expect(await reader.listDirectory(FOLDER)).toEqual([
        { name: 'linked', isDirectory: false },
      ]);
    });

    it('is asked about nothing else than an entry of the folder of the type that is not a directory', async () => {
      const asked = [];
      const reader = readerOfObjectFolders(
        memoryReader({
          ...treeOf(['zion-echo']),
          [`${FOLDER}/stray.txt`]: 'a file',
          'elsewhere/x.txt': 'x',
        }),
        FOLDER,
        undefined,
        nothingSeen(),
        {
          ...surroundings(),
          isLinkThatCannotBeFollowed: async (setPath) => {
            asked.push(setPath);
            return false;
          },
        }
      );
      await reader.listDirectory(FOLDER);
      await reader.listDirectory('elsewhere');
      expect(asked).toEqual([`${FOLDER}/stray.txt`]);
    });
  });
});

describe('the escape of a name that holds `${`', () => {
  it('is undone once, not twice: a literal backslash before the placeholder stays', () => {
    const text = '{ "displayName": "a\\\\\\\\${X}b" }';
    const narrowed = narrowedObjectPull(
      {
        fileSet: {
          files: [{ path: `${FOLDER}/a/a.json`, content: text }],
          ownedFolders: [FOLDER],
        },
        findings: [],
      },
      FOLDER,
      { matches: (object) => object.displayName === 'a\\${X}b' }
    );
    expect(narrowed.fileSet.files).toHaveLength(1);
    // four backslashes on disk: two are the escape, two stay
    expect(unescapedText('a\\\\\\\\${X}b')).toBe('a\\\\${X}b');
    expect(filledText('a\\\\\\\\${X}b', surroundings().values)).toBe(
      'a\\\\${X}b'
    );
  });

  it('is undone in the push as well: a literal backslash before the placeholder is found by the name that holds it', async () => {
    const reader = readerOfObjectFolders(
      memoryReader({
        [`${FOLDER}/a/a.json`]: '{ "displayName": "a\\\\\\\\${X}b" }',
      }),
      FOLDER,
      (object) => ({
        keep: object.displayName === 'a\\${X}b',
        found: object.displayName === 'a\\${X}b',
      }),
      nothingSeen(),
      surroundings()
    );
    expect(
      (await reader.listDirectory(FOLDER)).map(({ name }) => name)
    ).toEqual(['a']);
  });
});

/**
 * The copies of two functions of the library that this module keeps (it takes only the types of the library) are held to
 * the library's own behaviour here, on the spellings of the table of ConfigManagerObjectFoldersFakeTenant.test.js: a `${`, an
 * escaped one, a literal backslash before one, a placeholder that stands for a number, a Base64 value, a name with no value, a
 * placeholder that is never closed. The real library is used, so a change of the escape or of the fill in the library turns
 * a case red.
 */
describe('the copies of the library against the library', () => {
  const SPELLINGS = [
    'a${X}b',
    'a\\${X}b',
    'a\\\\${X}b',
    'a\\\\\\${X}b',
    'a\\\\\\\\${X}b',
    '${X}',
    '\\${X}',
    '\\\\${X}',
    '${X}${Y}',
    '${X} \\${Y} ${Z}',
    '${BASE64:B}',
    '\\${BASE64:B}',
    '${MISSING}',
    '${X',
    '${}',
    '$ {X}',
    '\\\\',
    'plain',
    'line\n${X}\n\\${X}',
    // an escaped opener that is never closed on its line: at the end of the text, and before a placeholder of a later line
    '\\\\${X',
    '\\\\${a\n${Y}',
  ];

  it('unescapes as frodo.utils.unescapePlaceholders does', async () => {
    const { frodo } = await import('@rockcarver/frodo-lib');
    for (const spelling of SPELLINGS) {
      expect(unescapedText(spelling)).toBe(
        frodo.utils.unescapePlaceholders(spelling)
      );
    }
  });

  it('fills a text as the library fills the text of a file that it reads, or fails where the library fails', async () => {
    const { frodo, state } = await import('@rockcarver/frodo-lib');
    const folder = fs.mkdtempSync(
      path.join(os.tmpdir(), 'frodo-narrowing-pin-')
    );
    const before = { ...state.getEnvs() };
    const values = {
      X: 'one',
      Y: '2',
      Z: 'a "quoted" \\ value',
      B: Buffer.from('decoded').toString('base64'),
    };
    try {
      state.setEnvs(values, true);
      for (const spelling of SPELLINGS) {
        for (const wrap of [
          (text) => `"${text}"`,
          (text) => `{ "k": "${text}" }`,
          (text) => `[${text.replace(/"/g, '')}]`,
          (text) => text,
        ]) {
          const text = wrap(spelling);
          const file = path.join(folder, 'pin.json');
          fs.writeFileSync(file, text);
          let fromLibrary;
          try {
            fromLibrary = { value: frodo.utils.readJsonFile(file) };
          } catch (error) {
            fromLibrary = { failed: true };
          }
          let fromCopy;
          try {
            fromCopy = { value: JSON.parse(filledText(text, state)) };
          } catch (error) {
            fromCopy = { failed: true };
          }
          expect({ text, ...fromCopy }).toEqual({ text, ...fromLibrary });
        }
      }
    } finally {
      state.setEnvs(before, true);
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('unescapes an opener that is never closed on its line, between two placeholders and after the last, as the library does', async () => {
    const { frodo, state } = await import('@rockcarver/frodo-lib');
    const folder = fs.mkdtempSync(
      path.join(os.tmpdir(), 'frodo-narrowing-pin-')
    );
    const before = { ...state.getEnvs() };
    // a JSON whose strings hold `\\${...` (the text that a pull writes for a name that holds `${`) with no `}` on their line
    const texts = [
      // after the last placeholder, and with no placeholder at all
      '{\n  "a": "\\\\${a",\n  "b": ${Y}\n}\n',
      '{\n  "b": ${Y},\n  "a": "\\\\${a"\n}\n',
      '{\n  "a": "\\\\${a"\n}\n',
      // between two placeholders
      '{\n  "b": ${Y},\n  "a": "\\\\${a",\n  "c": ${Y}\n}\n',
    ];
    try {
      state.setEnvs({ Y: '2' }, true);
      for (const text of texts) {
        const file = path.join(folder, 'pin.json');
        fs.writeFileSync(file, text);
        const fromLibrary = frodo.utils.readJsonFile(file);
        expect(fromLibrary.a).toBe('${a');
        expect(JSON.parse(filledText(text, state))).toEqual(fromLibrary);
      }
    } finally {
      state.setEnvs(before, true);
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('finds the display name `a${X}b` in the text that the library writes for it in a pull', async () => {
    const { frodo } = await import('@rockcarver/frodo-lib');
    const written = JSON.stringify(
      frodo.utils.escapePlaceholders({ _id: 'x', displayName: 'a${X}b' })
    );
    const narrowed = narrowedObjectPull(
      {
        fileSet: {
          files: [{ path: `${FOLDER}/a/a.json`, content: written }],
          ownedFolders: [FOLDER],
        },
        findings: [],
      },
      FOLDER,
      { matches: (object) => object.displayName === 'a${X}b' }
    );
    expect(written).not.toBe('{"_id":"x","displayName":"a${X}b"}');
    expect(narrowed.fileSet.files).toHaveLength(1);
  });
});

describe('readerOfFiles (a type with one file for each object)', () => {
  const FILES = 'remote-proxies';
  const proxyFile = (name) => ({
    [`${FILES}/${name}.json`]: JSON.stringify({ _id: `external.idm/${name}` }),
  });
  const tree = () => ({
    ...proxyFile('a'),
    [`${FILES}/b.json`]: '{ half written',
    ...proxyFile('c'),
    [`${FILES}/x.txt`]: 'a note',
  });
  const namesOf = async (reader) =>
    (await reader.listDirectory(FILES)).map(({ name }) => name);

  it('gives the library the entries in the order of the listing: the files that cannot be read are not moved to the end, and the entries that are no JSON are not moved to the front', async () => {
    const reader = readerOfFiles(
      memoryReader(tree()),
      FILES,
      undefined,
      nothingSeenOfFiles(),
      surroundings().values
    );
    expect(await namesOf(reader)).toEqual(['a.json', 'b.json', 'c.json', 'x.txt']);
  });

  it('keeps that order when the push names an object: the other objects are not listed, a file that cannot be read is left alone after the named one was found', async () => {
    const seen = nothingSeenOfFiles();
    const reader = readerOfFiles(
      memoryReader(tree()),
      FILES,
      (object) => ({
        keep: object._id === 'external.idm/c',
        found: object._id === 'external.idm/c',
      }),
      seen,
      surroundings().values,
      { named: true }
    );
    expect(await namesOf(reader)).toEqual(['c.json', 'x.txt']);
    expect(seen.leftOut).toEqual([`${FILES}/b.json`]);
  });

  it('keeps a file that cannot be read in its place when the named object is not found', async () => {
    const reader = readerOfFiles(
      memoryReader(tree()),
      FILES,
      (object) => ({
        keep: object._id === 'external.idm/nope',
        found: object._id === 'external.idm/nope',
      }),
      nothingSeenOfFiles(),
      surroundings().values,
      { named: true }
    );
    expect(await namesOf(reader)).toEqual(['b.json', 'x.txt']);
  });

  describe('an id that is a path of members (a service holds it in `_type._id`, and its `_id` is empty)', () => {
    const SERVICES = 'realms/alpha/services';
    const serviceFile = (name, type, extra = {}) => ({
      [`${SERVICES}/${name}.json`]: JSON.stringify({
        _id: '',
        _type: { _id: type },
        ...extra,
      }),
    });
    const readerOf = (files) =>
      readerOfFiles(
        memoryReader(files),
        SERVICES,
        undefined,
        nothingSeenOfFiles(),
        surroundings().values,
        { idProperty: '_type._id' }
      );

    it('refuses two files that hold one id, with the words of the path, in both files', async () => {
      const reader = readerOf({
        ...serviceFile('a', 'email'),
        ...serviceFile('b', 'email'),
      });
      expect(await namesOf2(reader, SERVICES)).toEqual(['a.json', 'b.json']);
      await expect(reader.readFile(`${SERVICES}/a.json`)).rejects.toThrow(
        `The file ${SERVICES}/a.json holds the same _type._id as the file ${SERVICES}/b.json.`
      );
      await expect(reader.readFile(`${SERVICES}/b.json`)).rejects.toThrow(
        `The file ${SERVICES}/b.json holds the same _type._id as the file ${SERVICES}/a.json.`
      );
    });

    it('does not refuse two files that hold one `_id` and two types, or a file that holds no type', async () => {
      const reader = readerOf({
        ...serviceFile('a', 'email', { _id: 'same' }),
        ...serviceFile('b', 'session', { _id: 'same' }),
        [`${SERVICES}/c.json`]: JSON.stringify({ _id: 'same' }),
      });
      expect(await namesOf2(reader, SERVICES)).toEqual([
        'a.json',
        'b.json',
        'c.json',
      ]);
      for (const name of ['a', 'b', 'c']) {
        await expect(
          reader.readFile(`${SERVICES}/${name}.json`)
        ).resolves.toContain('same');
      }
    });
  });
});

const namesOf2 = async (reader, folder) =>
  (await reader.listDirectory(folder)).map(({ name }) => name);
