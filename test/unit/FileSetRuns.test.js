import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';
import { ignoresCase } from './FsFileSetFixtures.js';

/**
 * `pullToFolder` and `pushFromFolder` (src/ops/FileSetRuns.ts), the two functions that carry the pull and the push of
 * a configuration type of the library to and from the working directory. They run with the real library state, the
 * real file-system adapters in a temporary folder and the real printing of errors; only the pull and the push of the
 * type are stubs, so that every sort of finding and of failure can be made (the types that use them today are one
 * config entity each, and can never produce a finding: their pulls return none by construction).
 *
 * - a pull writes the set and says nothing, a finding is printed before anything is written, whatever is written, and
 *   it fails the run unless it is a notice (`not-of-type`);
 * - a type with a list of objects passes the options of a run as a third argument: then each file, each failing finding
 *   and each outcome is one operation, the summary says "N of M", and `--allow-failures` keeps the answer true (the
 *   locales are the first such type); without the argument nothing of this happens;
 * - a push is called with one argument, the reader of the folder, and every failing outcome is printed once;
 * - no value that a placeholder was filled with is printed (the request of a failed call holds it);
 * - the steps of `config pull all`, `pull all-static` and `push all-static` that run a type through them (the table
 *   `STEP_TYPES`) pass the facade function of their own type and the label of the type, and stand where the library's
 *   order puts the type: a recording replays the same whichever place the step has, so only this test sees a step that
 *   moved.
 */

// what the runner prints goes through the real Console, and every call of `printMessage` is told here with its level
const actualConsole = await import('../../src/utils/terminal/Console.ts');
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console.ts', () => ({
  ...actualConsole,
  printMessage: (message, type, newline) => {
    printed.push([message, type ?? 'text']);
    return actualConsole.printMessage(message, type, newline);
  },
}));
// the reader that the runner makes is the real one, and each of its calls is told here
const actualReader = await import('../../src/utils/configtree/FsFileSetReader.ts');
const readers = [];
jest.unstable_mockModule('../../src/utils/configtree/FsFileSetReader.ts', () => ({
  ...actualReader,
  fsFileSetReader: (root) => {
    const real = actualReader.fsFileSetReader(root);
    const told = {
      listDirectory: jest.fn((setPath) => real.listDirectory(setPath)),
      readFile: jest.fn((setPath) => real.readFile(setPath)),
    };
    readers.push(told);
    return told;
  },
}));

const { pullIntoFolder, pullToFolder, pushFromFolder } =
  await import('../../src/ops/FileSetRuns.ts');
const { OperationRun } = await import('../../src/utils/OperationRun.ts');
const { deploymentMapAll, deploymentMapAllStatic } =
  await import('../../src/configManagerOps/FrConfigAllOps.ts');
const { configManagerExportLocales, configManagerImportLocales } =
  await import('../../src/configManagerOps/FrConfigLocalesOps.ts');

const WINDOWS = process.platform === 'win32';
const linkTest = WINDOWS ? test.skip : test;
const caseTest = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-runs-probe-'));
  try {
    return ignoresCase(folder) ? test : test.skip;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
})();

const FILE = 'kba/selfservice.kba.json';
const TEXT = '{\n  "_id": "selfservice.kba"\n}\n';
const SET = { files: [{ path: FILE, content: TEXT }], ownedFolders: ['kba'] };
const pulled = (findings = [], fileSet = SET) => ({ fileSet, findings });

const ANSI = /\x1b\[[0-9;]*m/g; // eslint-disable-line no-control-regex

let base;
let root;
let errorOutput;
let logOutput;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-runs-'));
  root = path.join(base, 'tree');
  state.setDirectory(root);
  printed.length = 0;
  readers.length = 0;
  errorOutput = jest.spyOn(console, 'error').mockImplementation(() => {});
  logOutput = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  state.setDirectory('');
  fs.rmSync(base, { recursive: true, force: true });
});

/** Everything that was printed, one entry for each call, without colours. */
const lines = () => [
  ...errorOutput.mock.calls.map((args) => args.join(' ').replace(ANSI, '')),
  ...logOutput.mock.calls.map((args) => args.join(' ').replace(ANSI, '')),
];
/** The calls of `printMessage` that the runner made itself, as `[text, level]`. */
const messages = () => printed.map(([text, level]) => [text, level]);
const at = (relative) => path.join(root, ...relative.split('/'));
const read = (relative) => fs.readFileSync(at(relative), 'utf8');

describe('pullToFolder', () => {
  test('writes the file set below the working directory, prints nothing and succeeds', async () => {
    const pull = jest.fn(async () => pulled());

    const outcome = await pullToFolder(pull, 'KBA');

    expect(outcome).toBe(true);
    expect(read(FILE)).toBe(TEXT);
    expect(lines()).toEqual([]);
    // the pull is called with nothing: no callback, no option
    expect(pull.mock.calls).toEqual([[]]);
  });

  test('a file that cannot be written is one header and its error, the other files are written, and it fails', async () => {
    fs.mkdirSync(at(FILE), { recursive: true });
    const set = {
      files: [
        { path: 'kba/other.json', content: '{}\n' },
        { path: FILE, content: TEXT },
      ],
      ownedFolders: ['kba'],
    };

    const outcome = await pullToFolder(async () => pulled([], set), 'KBA');

    expect(outcome).toBe(false);
    expect(read('kba/other.json')).toBe('{}\n');
    expect(fs.statSync(at(FILE)).isDirectory()).toBe(true);
    // one header, then the error as a message with its cause (never as an object), without a folder of the machine
    expect(lines()).toEqual([
      'Error exporting KBA',
      `Error writing ${FILE}\n  The path '${FILE}' is a folder, not a file.`,
    ]);
  });

  // each of the three reasons fails the run on its own (an entry that could not be read or could not be written to a file is
  // a failure), is printed as one line at the level of an error, and does not stop the rest of the file set from being written
  test.each([
    [
      'a collision',
      {
        kind: 'collision',
        id: 'second',
        firstId: 'first',
        message: 'The file name is taken.',
      },
      "KBA 'second': The file name is taken. (the name is kept by 'first')",
    ],
    [
      'a refusal',
      { kind: 'refused', id: '..', message: 'The id is not a plain name.' },
      "KBA '..': The id is not a plain name.",
    ],
    [
      'an entry that cannot be read',
      { kind: 'unreadable', message: 'The entry holds no id.' },
      'KBA: The entry holds no id.',
    ],
  ])(
    '%s alone fails the run, is one error line, and the rest is written',
    async (_reason, finding, line) => {
      const outcome = await pullToFolder(async () => pulled([finding]), 'KBA');

      expect(outcome).toBe(false);
      expect(messages()).toEqual([[line, 'error']]);
      // the file set of everything else is on the disk
      expect(read(FILE)).toBe(TEXT);
    }
  );

  test('every finding is printed in the order that the pull gave it, and one that fails makes the run fail', async () => {
    const findings = [
      { kind: 'unreadable', message: 'The entry holds no id.' },
      { kind: 'collision', id: 'b', firstId: 'a', message: 'Taken.' },
      { kind: 'refused', id: 'c', message: 'Refused.' },
    ];

    const outcome = await pullToFolder(async () => pulled(findings), 'KBA');

    expect(outcome).toBe(false);
    expect(messages()).toEqual([
      ['KBA: The entry holds no id.', 'error'],
      ["KBA 'b': Taken. (the name is kept by 'a')", 'error'],
      ["KBA 'c': Refused.", 'error'],
    ]);
    expect(read(FILE)).toBe(TEXT);
  });

  test('an id that holds a control or a format character is shown written out, and never raw', async () => {
    const findings = [
      {
        kind: 'collision',
        id: 'a\nb‮c',
        firstId: 'first\u0007one',
        message: 'The file name is taken.',
      },
    ];

    await pullToFolder(async () => pulled(findings), 'KBA');

    expect(messages()).toEqual([
      [
        "KBA 'a\\u000ab\\u202ec': The file name is taken. (the name is kept by 'first\\u0007one')",
        'error',
      ],
    ]);
    // no raw control or format character is in what a terminal got
    expect(lines().join(' | ')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  test('a notice is a warning, the run succeeds and the files are written', async () => {
    const findings = [
      {
        kind: 'not-of-type',
        id: 'other/thing',
        message: 'The id does not start with the prefix of the type.',
      },
    ];

    const outcome = await pullToFolder(async () => pulled(findings), 'KBA');

    expect(outcome).toBe(true);
    expect(messages()).toEqual([
      [
        "KBA 'other/thing': The id does not start with the prefix of the type.",
        'warn',
      ],
    ]);
    expect(read(FILE)).toBe(TEXT);
  });

  test('a notice finding is a warning too: the run succeeds, the files are written, and an entry that fails is still a failure next to it', async () => {
    const notice = {
      kind: 'notice',
      id: 'alpha',
      message: 'the realm does not offer this type of object',
    };

    expect(await pullToFolder(async () => pulled([notice]), 'KBA')).toBe(true);
    expect(messages()).toEqual([
      ["KBA 'alpha': the realm does not offer this type of object", 'warn'],
    ]);
    expect(read(FILE)).toBe(TEXT);

    printed.length = 0;
    const refusal = { kind: 'refused', id: 'y', message: 'Refused.' };
    expect(
      await pullToFolder(async () => pulled([notice, refusal]), 'KBA')
    ).toBe(false);
    expect(messages()).toEqual([
      ["KBA 'alpha': the realm does not offer this type of object", 'warn'],
      ["KBA 'y': Refused.", 'error'],
    ]);
  });

  test('a refusal with an empty file set fails the run, prints its message once and nothing else, and writes no file and no folder; a value in a field that no message uses is never printed', async () => {
    const MARKER = 'UNRELATED-FIELD-MARKER-3b7e-0123456789';
    const findings = [
      {
        kind: 'refused',
        id: 'provisioner.openicf.connectorinfoprovider',
        message: 'A key is never written in the clear.',
        // what the runner has no use for: what is printed is the id and the message of a finding
        value: MARKER,
      },
    ];
    const empty = { files: [], ownedFolders: [] };

    const outcome = await pullToFolder(
      async () => ({ fileSet: empty, findings, secret: MARKER }),
      'connector servers'
    );

    expect(outcome).toBe(false);
    expect(messages()).toEqual([
      [
        "connector servers 'provisioner.openicf.connectorinfoprovider': A key is never written in the clear.",
        'error',
      ],
    ]);
    expect(lines()).toHaveLength(1);
    expect(lines().join('\n')).not.toContain(MARKER);
    // nothing was written: the folder is not made, whatever the type owns
    expect(fs.existsSync(at('sync'))).toBe(false);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  test('a notice and a refusal are both printed, in order, and the refusal fails the run', async () => {
    const findings = [
      { kind: 'not-of-type', id: 'x', message: 'Not of the type.' },
      { kind: 'refused', id: 'y', message: 'Refused.' },
    ];

    const outcome = await pullToFolder(async () => pulled(findings), 'KBA');

    expect(outcome).toBe(false);
    expect(messages()).toEqual([
      ["KBA 'x': Not of the type.", 'warn'],
      ["KBA 'y': Refused.", 'error'],
    ]);
  });

  test('a write that throws does not hide a finding: the findings are printed first, then the header and the cause', async () => {
    // the working directory is a file, so the writer throws before it writes anything
    fs.writeFileSync(root, 'a file');
    const findings = [{ kind: 'refused', id: 'y', message: 'Refused.' }];

    const outcome = await pullToFolder(async () => pulled(findings), 'KBA');

    expect(outcome).toBe(false);
    const out = lines();
    const finding = out.indexOf("KBA 'y': Refused.");
    const header = out.indexOf('Error exporting KBA');
    expect(finding).toBeGreaterThanOrEqual(0);
    expect(header).toBeGreaterThan(finding);
    expect(out.length).toBeGreaterThan(header + 1);
    expect(fs.readFileSync(root, 'utf8')).toBe('a file');
  });

  test('a write that throws fails the run when nothing was found, too', async () => {
    fs.writeFileSync(root, 'a file');

    const outcome = await pullToFolder(async () => pulled(), 'KBA');

    expect(outcome).toBe(false);
    expect(lines()[0]).toBe('Error exporting KBA');
    expect(lines()).toHaveLength(2);
  });

  test('a pull that throws is the header and its cause, and nothing is written', async () => {
    const pull = async () => {
      throw new FrodoError(
        'Error reading config entity selfservice.kba',
        new Error('the tenant said no')
      );
    };

    const outcome = await pullToFolder(pull, 'KBA');

    expect(outcome).toBe(false);
    const out = lines().join('\n');
    expect(out).toContain('Error exporting KBA');
    expect(out).toContain('Error reading config entity selfservice.kba');
    expect(out).toContain('the tenant said no');
    expect(fs.existsSync(root)).toBe(false);
  });

  test('nothing that the set does not list is removed', async () => {
    fs.mkdirSync(at('kba'), { recursive: true });
    fs.writeFileSync(at('kba/stray.json'), '{"keep":1}');
    fs.writeFileSync(at(FILE), 'old');
    fs.writeFileSync(path.join(root, 'unrelated.txt'), 'unrelated');

    const outcome = await pullToFolder(async () => pulled(), 'KBA');

    expect(outcome).toBe(true);
    expect(read(FILE)).toBe(TEXT);
    expect(read('kba/stray.json')).toBe('{"keep":1}');
    expect(fs.readFileSync(path.join(root, 'unrelated.txt'), 'utf8')).toBe(
      'unrelated'
    );
  });

  linkTest(
    'a link at the place of a file is replaced, and what it led to is not written',
    async () => {
      const outside = path.join(base, 'outside.json');
      fs.writeFileSync(outside, 'outside');
      fs.mkdirSync(at('kba'), { recursive: true });
      fs.symlinkSync(outside, at(FILE));

      const outcome = await pullToFolder(async () => pulled(), 'KBA');

      expect(outcome).toBe(true);
      expect(fs.lstatSync(at(FILE)).isSymbolicLink()).toBe(false);
      expect(read(FILE)).toBe(TEXT);
      expect(fs.readFileSync(outside, 'utf8')).toBe('outside');
    }
  );

  caseTest(
    'a folder that is there under another spelling fails the file on a disk that ignores case',
    async () => {
      fs.mkdirSync(at('KBA'), { recursive: true });

      const outcome = await pullToFolder(async () => pulled(), 'KBA');

      expect(outcome).toBe(false);
      expect(
        lines().filter((line) => line === 'Error exporting KBA')
      ).toHaveLength(1);
    }
  );

  test('the same holds for a pull that fails', async () => {
    const marker = 'CANARY-8b3c-LONG-SECRET-LOOKING-VALUE-9876543210';
    const request = Object.assign(new Error('Request failed with status 500'), {
      name: 'AxiosError',
      code: 'ERR_BAD_RESPONSE',
      config: { data: marker, headers: { Authorization: `Bearer ${marker}` } },
      response: { status: 500, data: { message: 'Internal Server Error' } },
    });

    const outcome = await pullToFolder(async () => {
      throw new FrodoError(
        'Error reading config entity selfservice.kba',
        request
      );
    }, 'KBA');

    expect(outcome).toBe(false);
    expect(lines().join('\n')).not.toContain(marker);
  });
});

describe('pushFromFolder', () => {
  test('calls the push with the reader of the folder and nothing else, and says nothing when it succeeds', async () => {
    fs.mkdirSync(at('kba'), { recursive: true });
    fs.writeFileSync(at(FILE), TEXT);
    const seen = [];
    const push = jest.fn(async (reader, ...rest) => {
      seen.push(await reader.readFile(FILE));
      return rest.length === 0 ? [{ id: 'selfservice.kba' }] : [];
    });

    const outcome = await pushFromFolder(push, 'KBA');

    expect(outcome).toBe(true);
    // one argument: the reader. No callback, because the outcomes tell the failures.
    expect(push.mock.calls.map((args) => args.length)).toEqual([1]);
    expect(seen).toEqual([TEXT]);
    expect(lines()).toEqual([]);
    // the one file that the push asked for is the only call of the reader: the folder is never listed
    expect(readers).toHaveLength(1);
    expect(readers[0].readFile.mock.calls).toEqual([[FILE]]);
    expect(readers[0].listDirectory).not.toHaveBeenCalled();
  });

  test('an outcome with an error is the header and its error, once, and fails', async () => {
    const error = new FrodoError(
      'Error processing selfservice.kba',
      new Error('the tenant refused it')
    );

    const outcome = await pushFromFolder(
      async () => [{ id: 'selfservice.kba', error }],
      'KBA'
    );

    expect(outcome).toBe(false);
    const out = lines();
    expect(out.filter((line) => line === 'Error importing KBA')).toHaveLength(
      1
    );
    expect(out.join('\n')).toContain('Error processing selfservice.kba');
    expect(out.join('\n').split('the tenant refused it')).toHaveLength(2);
  });

  test('a failing outcome does not hide another one, and the one that succeeded is not an error', async () => {
    const first = new FrodoError('Error processing a', new Error('cause a'));
    const second = new FrodoError('Error processing c', new Error('cause c'));

    const outcome = await pushFromFolder(
      async () => [
        { id: 'a', error: first },
        { id: 'b' },
        { id: 'c', error: second },
      ],
      'KBA'
    );

    expect(outcome).toBe(false);
    const out = lines().join('\n');
    expect(out).toContain('cause a');
    expect(out).toContain('cause c');
    expect(out).not.toContain('Error processing b');
  });

  test('a push that throws is the header and its cause, and fails', async () => {
    const outcome = await pushFromFolder(async () => {
      throw new FrodoError('Error pushing', new Error('a callback threw'));
    }, 'KBA');

    expect(outcome).toBe(false);
    const out = lines().join('\n');
    expect(out).toContain('Error importing KBA');
    expect(out).toContain('a callback threw');
  });

  test('an outcome that was skipped is a warning with the reason that the library gave: no failure, no error header', async () => {
    const outcome = await pushFromFolder(
      async () => [
        {
          id: 'alpha',
          skipped: 'the realm does not offer this type of object',
        },
        { id: 'bravo' },
      ],
      'KBA'
    );

    expect(outcome).toBe(true);
    expect(messages()).toEqual([
      ["KBA 'alpha': the realm does not offer this type of object", 'warn'],
    ]);
    expect(lines().join('\n')).not.toContain('Error importing KBA');
  });

  test('a push with no outcome succeeds', async () => {
    expect(await pushFromFolder(async () => [], 'KBA')).toBe(true);
    expect(lines()).toEqual([]);
  });

  linkTest('a link that leaves the folder is not read', async () => {
    const outside = path.join(base, 'outside.json');
    fs.writeFileSync(outside, 'OUTSIDE-TEXT');
    fs.mkdirSync(at('kba'), { recursive: true });
    fs.symlinkSync(outside, at(FILE));
    const push = async (reader) => {
      try {
        await reader.readFile(FILE);
        return [{ id: 'selfservice.kba' }];
      } catch (error) {
        return [
          {
            id: FILE,
            error: new FrodoError(`Error processing ${FILE}`, error),
          },
        ];
      }
    };

    const outcome = await pushFromFolder(push, 'KBA');

    expect(outcome).toBe(false);
    expect(lines().join('\n')).toContain(`Error processing ${FILE}`);
    expect(lines().join('\n')).not.toContain('OUTSIDE-TEXT');
  });

  test('the value that a placeholder was filled with is in no output, however deep the failed request is', async () => {
    const marker = 'CANARY-5e0a-LONG-SECRET-LOOKING-VALUE-0123456789';
    const request = Object.assign(new Error('Request failed with status 500'), {
      name: 'AxiosError',
      code: 'ERR_BAD_RESPONSE',
      config: {
        url: 'https://openam-matrix.example.com/openidm/config/selfservice.kba',
        data: JSON.stringify({ _id: 'selfservice.kba', other: marker }),
        headers: { Authorization: `Bearer ${marker}` },
      },
      response: { status: 500, data: { message: 'Internal Server Error' } },
    });
    const error = new FrodoError(
      'Error processing selfservice.kba',
      new FrodoError('Error updating config entity selfservice.kba', request)
    );

    const outcome = await pushFromFolder(
      async () => [{ id: 'selfservice.kba', error }],
      'KBA'
    );

    expect(outcome).toBe(false);
    expect(lines().join('\n')).toContain('Status: 500');
    expect(lines().join('\n')).not.toContain(marker);
    expect(JSON.stringify(messages())).not.toContain(marker);
  });
});

/**
 * The options of a run (`unit`, `allowFailures`) as a third argument: the type is a list of objects, so each file, each
 * failing finding and each outcome is one operation of its own, one summary names the failed ones, and `--allow-failures`
 * keeps the answer true for them. A pull or a push that throws, and a set that cannot be written at all, fail whatever
 * the option says.
 */
const OPTIONS = { unit: 'locale', allowFailures: false };
const ALLOWED = { unit: 'locale', allowFailures: true };
const KEPT = 'The exit code stays 0 because --allow-failures was given.';
const listed = (...names) => ({
  files: names.map((name) => ({
    path: `locales/${name}.json`,
    content: `{\n  "_id": "uilocale/${name}"\n}\n`,
  })),
  ownedFolders: ['locales'],
});

describe('pullToFolder with the options of a run', () => {
  test('every file that is written is counted, and a run that fails nothing prints no summary and succeeds', async () => {
    const outcome = await pullToFolder(
      async () => pulled([], listed('fr', 'ko')),
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(true);
    expect(read('locales/fr.json')).toContain('uilocale/fr');
    expect(read('locales/ko.json')).toContain('uilocale/ko');
    expect(lines()).toEqual([]);
  });

  test('a file that cannot be written and a finding that fails are each one failed operation: the header, the errors, one summary of 2 of 4', async () => {
    fs.mkdirSync(at('locales/ko.json'), { recursive: true });
    const finding = {
      kind: 'refused',
      id: 'uilocale/a/b',
      message: 'The id is refused.',
    };

    const outcome = await pullToFolder(
      async () => pulled([finding], listed('fr', 'ko', 'en')),
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(false);
    expect(read('locales/fr.json')).toContain('uilocale/fr');
    expect(messages()).toEqual([
      ["locales 'uilocale/a/b': The id is refused.", 'error'],
      ['Error exporting locales', 'error'],
      [
        "Error writing locales/ko.json\n  The path 'locales/ko.json' is a folder, not a file.",
        'error',
      ],
      [
        [
          '2 of 4 locales failed:',
          '  - uilocale/a/b: The id is refused.',
          "  - locales/ko.json: The path 'locales/ko.json' is a folder, not a file.",
        ].join('\n'),
        'error',
      ],
    ]);
  });

  test('a notice is not an operation that failed: it is printed as a warning and the run has no summary', async () => {
    const notice = {
      kind: 'not-of-type',
      id: 'uilocale',
      message: 'Not of the type.',
    };

    const outcome = await pullToFolder(
      async () => pulled([notice], listed('fr')),
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(true);
    expect(messages()).toEqual([
      ["locales 'uilocale': Not of the type.", 'warn'],
    ]);
  });

  test('a notice finding is not an operation that failed either: a warning, no summary, the run succeeds', async () => {
    const notice = {
      kind: 'notice',
      id: 'alpha/zion',
      message: 'this entry of the overrides matched no object',
    };

    const outcome = await pullToFolder(
      async () => pulled([notice], listed('fr')),
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(true);
    expect(messages()).toEqual([
      [
        "locales 'alpha/zion': this entry of the overrides matched no object",
        'warn',
      ],
    ]);
  });

  // the three reasons each fail the run on their own and are counted as one failed operation
  test.each([
    [
      'a collision',
      { kind: 'collision', id: 'b', firstId: 'a', message: 'Taken.' },
      '  - b: Taken.',
    ],
    [
      'a refusal',
      { kind: 'refused', id: 'c', message: 'Refused.' },
      '  - c: Refused.',
    ],
    [
      'an entry that cannot be read',
      { kind: 'unreadable', message: 'No id.' },
      '  - (no id): No id.',
    ],
  ])(
    '%s alone is one of two operations that failed',
    async (_reason, finding, line) => {
      const outcome = await pullToFolder(
        async () => pulled([finding], listed('fr')),
        'locales',
        OPTIONS
      );

      expect(outcome).toBe(false);
      const summary = messages().at(-1);
      expect(summary).toEqual([`1 of 2 locales failed:\n${line}`, 'error']);
    }
  );

  test('--allow-failures keeps the answer true, still prints the summary, and says why as a warning', async () => {
    fs.mkdirSync(at('locales/ko.json'), { recursive: true });

    const outcome = await pullToFolder(
      async () => pulled([], listed('fr', 'ko')),
      'locales',
      ALLOWED
    );

    expect(outcome).toBe(true);
    expect(read('locales/fr.json')).toContain('uilocale/fr');
    const [summary, level] = messages().at(-1);
    expect(level).toBe('warn');
    expect(summary).toContain('1 of 2 locales failed:');
    expect(summary).toContain(KEPT);
  });

  test('the unit is the one that the type names: one locale is `locale`, and the summary says so', async () => {
    fs.mkdirSync(at('locales/ko.json'), { recursive: true });

    await pullToFolder(
      async () => pulled([], listed('ko')),
      'locales',
      OPTIONS
    );

    expect(messages().at(-1)[0]).toMatch(/^1 of 1 locale failed:\n/);
  });

  test('a pull that throws fails whatever --allow-failures says, with the header and its cause, and no summary', async () => {
    const outcome = await pullToFolder(
      async () => {
        throw new FrodoError('Error reading config entities', new Error('no'));
      },
      'locales',
      ALLOWED
    );

    expect(outcome).toBe(false);
    expect(lines().join('\n')).toContain('Error exporting locales');
    expect(lines().join('\n')).not.toContain('failed:');
    expect(fs.existsSync(root)).toBe(false);
  });

  test('a set that cannot be written at all fails whatever --allow-failures says, after its findings are printed, and has no summary', async () => {
    fs.writeFileSync(root, 'a file');
    const finding = { kind: 'refused', id: 'x', message: 'Refused.' };

    const outcome = await pullToFolder(
      async () => pulled([finding], listed('fr')),
      'locales',
      ALLOWED
    );

    expect(outcome).toBe(false);
    const out = lines();
    expect(out[0]).toBe("locales 'x': Refused.");
    expect(out[1]).toBe('Error exporting locales');
    expect(out.join('\n')).not.toContain('failed:');
  });

  test('a folder that fails is named only when no file below it failed, so the failures never outnumber the operations', async () => {
    // a file where the folder belongs: every file fails, and the folder fails with the same cause
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(at('locales'), 'not a folder');

    await pullToFolder(
      async () => pulled([], listed('fr', 'ko')),
      'locales',
      OPTIONS
    );

    const summary = messages().at(-1)[0].split('\n');
    expect(summary[0]).toBe('2 of 2 locales failed:');
    expect(summary).toHaveLength(3);
    expect(summary[1]).toMatch(/^ {2}- locales\/fr\.json: /);
    expect(summary[2]).toMatch(/^ {2}- locales\/ko\.json: /);
  });

  test('a folder that fails and holds no file is one failed operation of its own', async () => {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(at('locales'), 'not a folder');

    const outcome = await pullToFolder(
      async () => pulled([], { files: [], ownedFolders: ['locales'] }),
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(false);
    expect(messages().at(-1)[0]).toMatch(
      /^1 of 1 locale failed:\n {2}- locales: /
    );
  });

  test('every finding is printed before the write, so a write that fails does not hide one', async () => {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(at('locales'), 'not a folder');
    const finding = { kind: 'refused', id: 'x', message: 'Refused.' };

    await pullToFolder(
      async () => pulled([finding], listed('fr')),
      'locales',
      OPTIONS
    );

    const out = lines();
    expect(out.indexOf("locales 'x': Refused.")).toBe(0);
    expect(out.indexOf('Error exporting locales')).toBeGreaterThan(0);
  });

  test('a path and an id that hold a text direction control are written out in every line, and never raw', async () => {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(at('locales'), 'not a folder');
    const finding = {
      kind: 'refused',
      id: 'uilocale/a‮b',
      message: 'Refused.',
    };

    await pullToFolder(
      async () => pulled([finding], listed('a‮b')),
      'locales',
      OPTIONS
    );

    const everything = [...messages().map(([text]) => text), ...lines()].join(
      '\n'
    );
    expect(everything).toContain('uilocale/a\\u202eb');
    expect(everything).toContain('locales/a\\u202eb.json');
    expect(everything.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  test('a cause that holds the path of the file is written out in the summary too', async () => {
    // a folder where the file belongs: the cause names the path of the file
    fs.mkdirSync(at('locales/a\u202eb.json'), { recursive: true });

    await pullToFolder(
      async () => pulled([], listed('a\u202eb')),
      'locales',
      OPTIONS
    );

    const summary = messages().at(-1)[0];
    expect(summary).toContain(
      "  - locales/a\\u202eb.json: The path 'locales/a\\u202eb.json' is a folder, not a file."
    );
    expect(summary.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  test('without the options no summary is printed and a failed file is the header and its error, as it was', async () => {
    fs.mkdirSync(at('locales/ko.json'), { recursive: true });

    const outcome = await pullToFolder(
      async () => pulled([], listed('fr', 'ko')),
      'locales'
    );

    expect(outcome).toBe(false);
    expect(lines()).toEqual([
      'Error exporting locales',
      "Error writing locales/ko.json\n  The path 'locales/ko.json' is a folder, not a file.",
    ]);
  });
});

/**
 * A type whose objects each have a folder (`objectFolder`): the run counts one operation for each object, however many files
 * the object has, and not one for each file. A file that fails marks its object once, the summary names the object by the
 * name of its folder and tells the first error of its files, a finding that fails is an object of its own, and a folder of
 * the type that cannot be made fails every object that the set holds.
 */
const OBJECTS = {
  unit: 'widget',
  allowFailures: false,
  objectFolder: 'widgets',
};
const widgets = (...names) => ({
  files: names.flatMap((name) => [
    {
      path: `widgets/${name}/${name}.json`,
      content: `{ "_id": "${name}" }\n`,
    },
    { path: `widgets/${name}/${name}.js`, content: `// ${name}\n` },
    { path: `widgets/${name}/${name}.css`, content: `/* ${name} */\n` },
  ]),
  ownedFolders: ['widgets'],
});
const inTheWay = (relative) => {
  fs.mkdirSync(path.dirname(at(relative)), { recursive: true });
  fs.writeFileSync(at(relative), 'in the way\n');
};

describe('pullToFolder with the options of a run and the folder of the objects', () => {
  test('an object with three files is one operation that succeeded: nothing is printed and the run succeeds', async () => {
    const outcome = await pullToFolder(
      async () => pulled([], widgets('a', 'b')),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(true);
    expect(read('widgets/a/a.css')).toContain('a');
    expect(lines()).toEqual([]);
  });

  test('the folder of one object is a file: its three files fail and the object is one failed operation of three, named by its folder', async () => {
    inTheWay('widgets/b');

    const outcome = await pullToFolder(
      async () => pulled([], widgets('a', 'b', 'c')),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(false);
    expect(read('widgets/a/a.json')).toContain('"a"');
    expect(read('widgets/c/c.json')).toContain('"c"');
    expect(messages().at(-1)).toEqual([
      [
        '1 of 3 widgets failed:',
        "  - b: The path 'widgets/b' is a file, not a folder.",
      ].join('\n'),
      'error',
    ]);
  });

  test('every file of the failed object is still printed with its own error, before the one summary', async () => {
    inTheWay('widgets/b');

    await pullToFolder(
      async () => pulled([], widgets('b')),
      'widgets',
      OBJECTS
    );

    const texts = messages().map(([text]) => text);
    expect(texts).toHaveLength(5);
    expect(texts[0]).toBe('Error exporting widgets');
    expect(
      texts
        .slice(1, 4)
        .every((text) => text.startsWith('Error writing widgets/b/b.'))
    ).toBe(true);
    expect(texts[4]).toMatch(/^1 of 1 widget failed:\n  - b: /);
  });

  test('a failing finding is an object of its own next to the objects that were written, and a failed object counts once beside it', async () => {
    inTheWay('widgets/b');
    const finding = {
      kind: 'refused',
      id: 'widget/x/y',
      message: 'The id is refused.',
    };

    const outcome = await pullToFolder(
      async () => pulled([finding], widgets('a', 'b', 'c')),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(false);
    expect(messages().at(-1)).toEqual([
      [
        '2 of 4 widgets failed:',
        '  - widget/x/y: The id is refused.',
        "  - b: The path 'widgets/b' is a file, not a folder.",
      ].join('\n'),
      'error',
    ]);
  });

  test('the folder of the type is a file: every object that the set holds fails, with the error of the folder, and the files are not counted', async () => {
    inTheWay('widgets');

    const outcome = await pullToFolder(
      async () => pulled([], widgets('a', 'b', 'c')),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(false);
    expect(messages().at(-1)).toEqual([
      [
        '3 of 3 widgets failed:',
        "  - a: The path 'widgets' is a file, not a folder.",
        "  - b: The path 'widgets' is a file, not a folder.",
        "  - c: The path 'widgets' is a file, not a folder.",
      ].join('\n'),
      'error',
    ]);
  });

  test('a folder above the folder of the objects that is a file fails every object as well', async () => {
    inTheWay('parent');

    await pullToFolder(
      async () =>
        pulled([], {
          files: widgets('a', 'b').files.map(({ path: file, content }) => ({
            path: `parent/${file}`,
            content,
          })),
          ownedFolders: ['parent/widgets'],
        }),
      'widgets',
      { ...OBJECTS, objectFolder: 'parent/widgets' }
    );

    expect(messages().at(-1)[0]).toMatch(
      /^2 of 2 widgets failed:\n  - a: .*\n  - b: /
    );
  });

  test('a file outside the folder of the objects is an operation of its own, named by its path', async () => {
    fs.mkdirSync(at('widgets/readme.txt'), { recursive: true });
    const set = widgets('a');
    set.files.push({ path: 'widgets/readme.txt', content: 'read me\n' });

    const outcome = await pullToFolder(async () => pulled([], set), 'widgets', {
      ...OBJECTS,
      objectFolder: 'widgets/items',
    });

    expect(outcome).toBe(false);
    expect(messages().at(-1)[0]).toMatch(
      /^1 of 4 widgets failed:\n  - widgets\/readme\.txt: /
    );
  });

  test('a folder that is a file above a file outside the folder of the objects is one failed operation, not two', async () => {
    inTheWay('widgets');
    const set = {
      files: [{ path: 'widgets/readme.txt', content: 'read me\n' }],
      ownedFolders: [],
    };

    await pullToFolder(async () => pulled([], set), 'widgets', {
      ...OBJECTS,
      objectFolder: 'widgets/items',
    });

    expect(messages().at(-1)[0]).toMatch(
      /^1 of 1 widget failed:\n  - widgets\/readme\.txt: /
    );
  });

  test('a file that lies deeper below the folder of an object belongs to that object: one operation, whatever the depth', async () => {
    inTheWay('widgets/a/img');
    const set = widgets('a');
    set.files.push({ path: 'widgets/a/img/x.png', content: 'png\n' });

    const outcome = await pullToFolder(
      async () => pulled([], set),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(false);
    expect(messages().at(-1)[0]).toMatch(/^1 of 1 widget failed:\n {2}- a: /);
  });

  test('a folder that failed is not covered by a failed file of another object whose folder name starts the same way', async () => {
    inTheWay('widgets/b');
    inTheWay('widgets/bb');
    const set = {
      files: [{ path: 'widgets/bb/bb.json', content: '{ "_id": "bb" }\n' }],
      ownedFolders: ['widgets', 'widgets/b'],
    };

    const outcome = await pullToFolder(
      async () => pulled([], set),
      'widgets',
      OBJECTS
    );

    expect(outcome).toBe(false);
    const summary = messages().at(-1)[0];
    expect(summary).toMatch(/^2 of 2 widgets failed:/);
    expect(summary).toContain('  - b: ');
    expect(summary).toContain('  - bb: ');
  });

  test('--allow-failures keeps the answer true for a failed object and still prints the summary of the objects', async () => {
    inTheWay('widgets/b');

    const outcome = await pullToFolder(
      async () => pulled([], widgets('a', 'b')),
      'widgets',
      { ...OBJECTS, allowFailures: true }
    );

    expect(outcome).toBe(true);
    const [summary, level] = messages().at(-1);
    expect(level).toBe('warn');
    expect(summary).toContain('1 of 2 widgets failed:');
    expect(summary).toContain(KEPT);
  });

  test('the name of an object is written out: no control or format character reaches the summary raw', async () => {
    inTheWay('widgets/a‮b');

    await pullToFolder(
      async () => pulled([], widgets('a‮b')),
      'widgets',
      OBJECTS
    );

    const summary = messages().at(-1)[0];
    expect(summary).toContain('  - a\\u202eb: ');
    expect(summary.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});

describe('pushFromFolder with the options of a run', () => {
  const failing = (id, reason) => ({
    id,
    error: new FrodoError(`Error processing ${id}`, new Error(reason)),
  });

  test('every outcome is one operation: the failed one is named by its id in one summary of 1 of 3, after its header and error', async () => {
    const outcome = await pushFromFolder(
      async () => [
        { id: 'uilocale/en-US' },
        { id: 'uilocale/fr' },
        failing('uilocale/ko', 'the tenant refused it'),
      ],
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(false);
    // the header and the error of the outcome come from `printError`, the summary from the run
    expect(lines()).toEqual([
      'Error importing locales',
      'Error processing uilocale/ko\n  the tenant refused it',
      '1 of 3 locales failed:\n  - uilocale/ko: the tenant refused it',
    ]);
    expect(messages()).toEqual([
      [
        '1 of 3 locales failed:\n  - uilocale/ko: the tenant refused it',
        'error',
      ],
    ]);
  });

  test('--allow-failures keeps the answer true and prints the summary as a warning', async () => {
    const outcome = await pushFromFolder(
      async () => [{ id: 'uilocale/fr' }, failing('uilocale/ko', 'no')],
      'locales',
      ALLOWED
    );

    expect(outcome).toBe(true);
    const [summary, level] = messages().at(-1);
    expect(level).toBe('warn');
    expect(summary).toContain('1 of 2 locales failed:');
    expect(summary).toContain(KEPT);
  });

  test('a skipped outcome is no operation of the run: it is not counted as a success, a failure or a total', async () => {
    const error = new FrodoError('Error processing b', new Error('cause b'));

    const outcome = await pushFromFolder(
      async () => [
        {
          id: 'alpha',
          skipped: 'the realm does not offer this type of object',
        },
        { id: 'a' },
        { id: 'b', error },
      ],
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(false);
    expect(messages().at(-1)).toEqual([
      '1 of 2 locales failed:\n  - b: cause b',
      'error',
    ]);
    expect(messages()[0]).toEqual([
      "locales 'alpha': the realm does not offer this type of object",
      'warn',
    ]);
  });

  test('a run in which every outcome succeeded prints nothing', async () => {
    const outcome = await pushFromFolder(
      async () => [{ id: 'uilocale/fr' }, { id: 'uilocale/ko' }],
      'locales',
      OPTIONS
    );

    expect(outcome).toBe(true);
    expect(lines()).toEqual([]);
  });

  test('a push that throws fails whatever --allow-failures says, with the header and its cause, and no summary', async () => {
    const outcome = await pushFromFolder(
      async () => {
        throw new FrodoError(
          'Error pushing',
          new Error('the folder cannot be listed')
        );
      },
      'locales',
      ALLOWED
    );

    expect(outcome).toBe(false);
    const out = lines().join('\n');
    expect(out).toContain('Error importing locales');
    expect(out).toContain('the folder cannot be listed');
    expect(out).not.toContain('failed:');
  });

  test('the id of a file that was refused is written out in the summary, never raw', async () => {
    await pushFromFolder(
      async () => [failing('locales/a‮b.json', 'refused')],
      'locales',
      OPTIONS
    );

    const summary = messages().at(-1)[0];
    expect(summary).toContain('  - locales/a\\u202eb.json: refused');
    expect(summary.replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  test('the cause of a failed outcome is written out in the summary, never raw', async () => {
    await pushFromFolder(
      async () => [failing('uilocale/ko', 'refused a\u202eb')],
      'locales',
      OPTIONS
    );

    const summary = messages().at(-1)[0];
    expect(summary).toBe(
      '1 of 1 locale failed:\n  - uilocale/ko: refused a\\u202eb'
    );
  });

  test('without the options no summary is printed', async () => {
    const outcome = await pushFromFolder(
      async () => [failing('uilocale/ko', 'no')],
      'locales'
    );

    expect(outcome).toBe(false);
    expect(messages()).toEqual(
      expect.not.arrayContaining([
        [expect.stringContaining('failed:'), expect.anything()],
      ])
    );
    expect(lines().join('\n')).not.toContain('failed:');
  });
});

describe('the locales name one locale by narrowing what the library gives', () => {
  const FILE_FR = {
    path: 'locales/fr.json',
    content: '{"_id":"uilocale/fr","a":1}',
  };
  const FILE_KO = {
    path: 'locales/ko.json',
    content: '{"_id":"uilocale/ko","a":2}',
  };
  const FILE_ODD = {
    path: 'locales/odd-name.json',
    content: '{"_id":"uilocale/fr","a":3}',
  };
  let pull;
  let push;

  beforeEach(() => {
    pull = jest.spyOn(frodo.idm.config, 'pullLocalesConfig');
    push = jest.spyOn(frodo.idm.config, 'pushLocalesConfig');
  });

  /** A pull that gives these files and findings. */
  const gives = (files, findings = []) =>
    pull.mockImplementation(async () =>
      pulled(findings, { files, ownedFolders: ['locales'] })
    );

  test('a pull of all keeps every file and every finding, and is called with nothing', async () => {
    const finding = {
      kind: 'refused',
      id: 'uilocale/a/b',
      message: 'Refused.',
    };
    gives([FILE_FR, FILE_KO], [finding]);

    const outcome = await configManagerExportLocales();

    expect(outcome).toBe(false);
    expect(pull.mock.calls).toEqual([[]]);
    expect(read('locales/fr.json')).toBe(FILE_FR.content);
    expect(read('locales/ko.json')).toBe(FILE_KO.content);
    expect(messages()[0]).toEqual([
      "locales 'uilocale/a/b': Refused.",
      'error',
    ]);
  });

  test('a pull of one keeps the file that holds its id, whatever its name is, and no other file', async () => {
    gives([FILE_KO, FILE_ODD]);

    const outcome = await configManagerExportLocales('fr');

    expect(outcome).toBe(true);
    expect(fs.readdirSync(at('locales'))).toEqual(['odd-name.json']);
    expect(lines()).toEqual([]);
  });

  test('a pull of one keeps the findings of its id and drops the findings of every other entry', async () => {
    const mine = { kind: 'refused', id: 'uilocale/fr', message: 'Mine.' };
    const other = { kind: 'refused', id: 'uilocale/ko', message: 'Other.' };
    const none = { kind: 'unreadable', message: 'No id.' };
    gives([FILE_FR], [other, mine, none]);

    const outcome = await configManagerExportLocales('fr');

    expect(outcome).toBe(false);
    expect(messages().map(([text]) => text)).toEqual([
      "locales 'uilocale/fr': Mine.",
      '1 of 2 locales failed:\n  - uilocale/fr: Mine.',
    ]);
    expect(fs.readdirSync(at('locales'))).toEqual(['fr.json']);
  });

  test('a pull of one whose only trace is a finding is not "not found": the finding is the whole answer', async () => {
    const mine = { kind: 'refused', id: 'uilocale/a/b', message: 'Mine.' };
    gives([FILE_FR], [mine]);

    const outcome = await configManagerExportLocales('a/b');

    expect(outcome).toBe(false);
    expect(messages().map(([text]) => text)).toEqual([
      "locales 'uilocale/a/b': Mine.",
      '1 of 1 locale failed:\n  - uilocale/a/b: Mine.',
    ]);
    expect(fs.existsSync(at('locales'))).toBe(false);
  });

  test('a pull of one that the tenant does not have writes nothing, prints one plain line and fails', async () => {
    gives([FILE_FR, FILE_KO]);

    const outcome = await configManagerExportLocales('zzz');

    expect(outcome).toBe(false);
    expect(messages()).toEqual([["Locale 'zzz' not found.", 'error']]);
    // the working directory is made, as for any pull, and nothing is written into it
    expect(fs.readdirSync(root)).toEqual([]);
  });

  test('a pull of one that is a name only as a part of another id does not match it', async () => {
    gives([{ path: 'locales/x.json', content: '{"_id":"uilocale/fr/x"}' }]);

    expect(await configManagerExportLocales('fr')).toBe(false);
    expect(messages()).toEqual([["Locale 'fr' not found.", 'error']]);
  });

  /** A push that lists the folder through the reader it is given, reads what it lists, and answers one outcome for each. */
  const lists = () =>
    push.mockImplementation(async (reader) => {
      const entries = await reader.listDirectory('locales');
      const seen = [];
      for (const entry of entries ?? []) {
        if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
        seen.push(entry.name);
      }
      return seen.map((name) => ({ id: `locales/${name}` }));
    });
  const writeLocale = (name, content) => {
    fs.mkdirSync(at('locales'), { recursive: true });
    fs.writeFileSync(at(`locales/${name}`), content);
  };

  test('a push of all lists every entry of the folder and narrows nothing', async () => {
    lists();
    writeLocale('fr.json', '{"_id":"uilocale/fr"}');
    writeLocale('ko.json', '{"_id":"uilocale/ko"}');
    writeLocale('x.json', '{"_id":"access"}');
    writeLocale('notes.txt', 'notes');

    expect(await configManagerImportLocales()).toBe(true);

    expect(push.mock.calls.map((args) => args.length)).toEqual([1]);
    expect(messages()).toEqual([['Updating locales', 'text']]);
    const listing = await push.mock.calls[0][0].listDirectory('locales');
    expect(listing.map((entry) => entry.name).sort()).toEqual([
      'fr.json',
      'ko.json',
      'notes.txt',
      'x.json',
    ]);
  });

  test('a push of one lists the file that holds its id, whatever the file is called, and no file that holds another id or none', async () => {
    const seen = [];
    push.mockImplementation(async (reader) => {
      const entries = await reader.listDirectory('locales');
      seen.push(...entries.map((entry) => entry.name));
      return [{ id: 'uilocale/fr' }];
    });
    writeLocale('odd-name.json', '{"_id":"uilocale/fr"}');
    writeLocale('ko.json', '{"_id":"uilocale/ko"}');
    writeLocale('x.json', '{"_id":"access"}');
    writeLocale('y.json', '{"a":1}');
    writeLocale('z.json', '{"_id":7}');

    expect(await configManagerImportLocales('fr')).toBe(true);

    expect(seen).toEqual(['odd-name.json']);
    expect(messages()).toEqual([['Updating locale fr', 'text']]);
  });

  test('a push of one still lists a file that cannot be parsed or read, so that the library fails it, and an entry that is no .json file as it is', async () => {
    const seen = [];
    push.mockImplementation(async (reader) => {
      seen.push(
        ...(await reader.listDirectory('locales')).map((entry) => entry.name)
      );
      return [{ id: 'uilocale/fr' }];
    });
    writeLocale('fr.json', '{"_id":"uilocale/fr"}');
    writeLocale('bad.json', 'not json');
    writeLocale('latin1.json', Buffer.from([0x7b, 0xff, 0x7d]));
    writeLocale('notes.txt', 'notes');
    fs.mkdirSync(at('locales/sub'));

    expect(await configManagerImportLocales('fr')).toBe(true);

    expect(seen.sort()).toEqual([
      'bad.json',
      'fr.json',
      'latin1.json',
      'notes.txt',
      'sub',
    ]);
  });

  test('a push of one narrows the folder locales only: another folder is listed as it is', async () => {
    const seen = {};
    push.mockImplementation(async (reader) => {
      seen.other = await reader.listDirectory('other');
      seen.none = await reader.listDirectory('nowhere');
      return [{ id: 'uilocale/fr' }];
    });
    writeLocale('fr.json', '{"_id":"uilocale/fr"}');
    fs.mkdirSync(at('other'));
    fs.writeFileSync(at('other/x.json'), '{"_id":"access"}');

    expect(await configManagerImportLocales('fr')).toBe(false);

    // the reader gave the entry of the other folder as it is (an id that is not the named one does not drop it)
    expect(seen.other.map((entry) => entry.name)).toEqual(['x.json']);
    expect(seen.none).toBeUndefined();
  });

  test('a push of one that only a file of another sort holds is not found: the entry is listed, the library leaves it alone, and the run fails', async () => {
    push.mockImplementation(async (reader) => {
      const entries = await reader.listDirectory('locales');
      return entries
        .filter((entry) => entry.name.endsWith('.json'))
        .map((entry) => ({ id: entry.name }));
    });
    writeLocale('fr.json.bak', '{"_id":"uilocale/fr"}');
    writeLocale('ko.json', '{"_id":"uilocale/ko"}');

    expect(await configManagerImportLocales('fr')).toBe(false);

    expect(messages().at(-1)).toEqual([
      `Locale 'fr' not found in ${root}/locales`,
      'error',
    ]);
  });

  test('a push of one that throws is its own answer: the error is printed and nothing is "not found"', async () => {
    push.mockImplementation(async () => {
      throw new FrodoError('Error listing', new Error('not a directory'));
    });

    expect(await configManagerImportLocales('fr')).toBe(false);

    expect(lines().join('\n')).toContain('Error importing locales');
    expect(messages().map(([text]) => text)).not.toContainEqual(
      expect.stringContaining('not found')
    );
  });

  test('a push of one that no file holds prints the place that it looked in, and fails with nothing sent for it', async () => {
    lists();
    writeLocale('ko.json', '{"_id":"uilocale/ko"}');

    expect(await configManagerImportLocales('zzz')).toBe(false);

    expect(messages().at(-1)).toEqual([
      `Locale 'zzz' not found in ${root}/locales`,
      'error',
    ]);
  });

  test('a push whose folder is not there fails with one plain line, whatever --allow-failures says', async () => {
    lists();

    expect(await configManagerImportLocales(undefined, true)).toBe(false);

    expect(messages().at(-1)).toEqual([
      `Locales folder not found: ${root}/locales`,
      'error',
    ]);
  });

  test.each(['.', '..'])(
    'a push of the name %s is refused before the library is called',
    async (name) => {
      lists();
      writeLocale('fr.json', '{"_id":"uilocale/fr"}');

      expect(await configManagerImportLocales(name)).toBe(false);

      expect(push).not.toHaveBeenCalled();
      expect(lines().join('\n')).toContain('Error importing locales');
      expect(lines().join('\n')).toContain('does not name an object');
    }
  );

  test('a push that names a locale passes the options of a run: one failed outcome is counted and --allow-failures keeps the answer true', async () => {
    push.mockImplementation(async () => [
      { id: 'uilocale/fr' },
      {
        id: 'uilocale/ko',
        error: new FrodoError('Error processing uilocale/ko', new Error('no')),
      },
    ]);
    writeLocale('fr.json', '{"_id":"uilocale/fr"}');

    expect(await configManagerImportLocales(undefined, false)).toBe(false);
    expect(await configManagerImportLocales(undefined, true)).toBe(true);
    expect(
      messages().filter(([text]) => text.includes('1 of 2 locales failed:'))
    ).toHaveLength(2);
  });
});

/**
 * The types that run through the two functions, each with the facade functions that its steps call, the label of its
 * errors, the one file that its pull writes, and the place of its steps in the six lists: `[position, step before, step
 * after]` for `pull all` on Cloud and on ForgeOps, `pull all-static` on Cloud and on ForgeOps, and `push all-static` on
 * Cloud and on ForgeOps, or `null` for a list that does not have the step (and a row of its own says that it does not).
 * `namespace` says where the facade has the two functions: `idm.config` (the default) or `cloud.env`. The push lists
 * count the step that writes the metadata of the tenant, which a pull does not have, so the place of a step is one
 * higher after it. The places are written out here, not read from the lists, so that
 * a step that moved is seen: a recording replays the same whichever place a step has.
 */
const STEP_TYPES = [
  {
    step: 'kba',
    label: 'KBA',
    pull: 'pullKbaConfig',
    push: 'pushKbaConfig',
    id: 'selfservice.kba',
    file: 'kba/selfservice.kba.json',
    folder: 'kba',
    sites: [
      [14, 'journeys', 'locales'],
      [13, 'journeys', 'locales'],
      [12, 'endpoints', 'locales'],
      [11, 'idm-authentication', 'locales'],
      [13, 'endpoints', 'locales'],
      [12, 'idm-authentication', 'locales'],
    ],
  },
  {
    step: 'audit',
    label: 'IDM audit configuration',
    pull: 'pullAuditConfig',
    push: 'pushAuditConfig',
    id: 'audit',
    file: 'audit/audit.json',
    folder: 'audit',
    sites: [
      [2, 'access-config', 'authn'],
      [2, 'access-config', 'authn'],
      [2, 'access-config', 'connectors'],
      [2, 'access-config', 'connectors'],
      [2, 'access-config', 'config-metadata'],
      [2, 'access-config', 'config-metadata'],
    ],
  },
  {
    step: 'email-provider',
    label: 'email provider configuration',
    pull: 'pullEmailProviderConfig',
    push: 'pushEmailProviderConfig',
    id: 'external.email',
    file: 'email-provider/external.email.json',
    folder: 'email-provider',
    sites: [
      [9, 'nodes', 'email-templates'],
      [7, 'nodes', 'email-templates'],
      [9, 'nodes', 'email-templates'],
      [7, 'nodes', 'email-templates'],
      [10, 'nodes', 'email-templates'],
      [8, 'nodes', 'email-templates'],
    ],
  },
  {
    step: 'ui-config',
    label: 'IDM UI configuration',
    pull: 'pullUiConfig',
    push: 'pushUiConfig',
    id: 'ui/configuration',
    file: 'ui/ui-configuration.json',
    folder: 'ui',
    sites: [
      [30, 'themes', 'variables'],
      [26, 'themes', 'oauth-cimd-profiles'],
      [22, 'themes', 'secretstore-mappings'],
      [20, 'themes', 'scripts'],
      [23, 'themes', 'secretstore-mappings'],
      [21, 'themes', 'scripts'],
    ],
  },
  {
    step: 'locales',
    label: 'locales',
    pull: 'pullLocalesConfig',
    push: 'pushLocalesConfig',
    id: 'uilocale/fr',
    file: 'locales/fr.json',
    folder: 'locales',
    sites: [
      [15, 'kba', 'managed-objects'],
      [14, 'kba', 'managed-objects'],
      [13, 'kba', 'managed-objects'],
      [12, 'kba', 'managed-objects'],
      [14, 'kba', 'managed-objects'],
      [13, 'kba', 'managed-objects'],
    ],
  },
  {
    step: 'access-config',
    label: 'IDM access configuration',
    pull: 'pullAccessConfig',
    push: 'pushAccessConfig',
    id: 'access',
    file: 'access-config/access.json',
    folder: 'access-config',
    sites: [
      [1, undefined, 'audit'],
      [1, undefined, 'audit'],
      [1, undefined, 'audit'],
      [1, undefined, 'audit'],
      [1, undefined, 'audit'],
      [1, undefined, 'audit'],
    ],
  },
  {
    step: 'connector-servers',
    label: 'connector servers',
    pull: 'pullConnectorServersConfig',
    push: 'pushConnectorServersConfig',
    id: 'provisioner.openicf.connectorinfoprovider',
    file: 'sync/rcs/provisioner.openicf.connectorinfoprovider.json',
    folder: 'sync/rcs',
    sites: [
      [21, 'remote-proxies', 'schedules'],
      [19, 'raw', 'schedules'],
      [18, 'remote-proxies', 'schedules'],
      [16, 'password-policy', 'schedules'],
      [19, 'remote-proxies', 'schedules'],
      [17, 'password-policy', 'schedules'],
    ],
  },
  {
    step: 'idm-authentication',
    label: 'IDM authentication configuration',
    pull: 'pullIdmAuthenticationConfig',
    push: 'pushIdmAuthenticationConfig',
    id: 'authentication',
    file: 'idm-authentication-config/authentication.json',
    folder: 'idm-authentication-config',
    // on ForgeOps only, in `pull all` and in the two static lists
    sites: [
      null,
      [10, 'endpoints', 'internal-roles'],
      null,
      [10, 'endpoints', 'kba'],
      null,
      [11, 'endpoints', 'kba'],
    ],
  },
  {
    step: 'cookie-domains',
    // the cookie domains of a tenant are an environment setting, so the library has them under `cloud.env`
    namespace: 'cloud.env',
    label: 'cookie domains',
    pull: 'pullCookieDomainsConfig',
    push: 'pushCookieDomainsConfig',
    id: 'cookie-domains',
    file: 'cookie-domains/cookie-domains.json',
    folder: 'cookie-domains',
    // on Cloud only
    sites: [
      [5, 'authz-policies', 'cors'],
      null,
      [5, 'connector-mappings', 'cors'],
      null,
      [6, 'connector-mappings', 'cors'],
      null,
    ],
  },
  {
    step: 'csp',
    // the content security policies of a tenant are an environment setting, so the library has them under `cloud.env`
    namespace: 'cloud.env',
    label: 'content security policy',
    pull: 'pullCspConfig',
    push: 'pushCspConfig',
    // the outcome of a push is a policy, named by its name
    id: 'enforced',
    file: 'csp/csp.json',
    folder: 'csp',
    // on Cloud only
    sites: [
      [7, 'cors', 'nodes'],
      null,
      [7, 'cors', 'nodes'],
      null,
      [8, 'cors', 'nodes'],
      null,
    ],
  },
  {
    step: 'terms-and-conditions',
    label: 'terms and conditions',
    pull: 'pullTermsAndConditionsConfig',
    push: 'pushTermsAndConditionsConfig',
    id: 'selfservice.terms',
    file: 'terms-conditions/terms-conditions.json',
    folder: 'terms-conditions',
    sites: [
      [28, 'services', 'themes'],
      [24, 'services', 'themes'],
      [20, 'schedules', 'themes'],
      [18, 'schedules', 'themes'],
      [21, 'schedules', 'themes'],
      [19, 'schedules', 'themes'],
    ],
  },
  {
    step: 'internal-roles',
    // the internal roles are a role of the tenant's users, so the library has them under `role`
    namespace: 'role',
    label: 'internal roles',
    pull: 'pullInternalRolesConfig',
    push: 'pushInternalRolesConfig',
    id: 'a-role-id',
    file: 'internal-roles/helpdesk.json',
    folder: 'internal-roles',
    // the roles are dynamic: only the two lists of `pull all` have the step, and no list pushes it
    sites: [
      [12, 'endpoints', 'journeys'],
      [11, 'idm-authentication', 'journeys'],
    ],
  },
];
const SITE_NAMES = [
  'pull all, Cloud',
  'pull all, ForgeOps',
  'pull all-static, Cloud',
  'pull all-static, ForgeOps',
  'push all-static, Cloud',
  'push all-static, ForgeOps',
];

describe.each(STEP_TYPES.map((type) => [type.step, type]))(
  'the step `%s` of the lists that run many types',
  (_step, type) => {
    const textOf = (one) => `{\n  "_id": "${one.id}"\n}\n`;
    /** The object of the facade that has the functions of a type. */
    const namespaceOf = (one) =>
      ({ 'cloud.env': frodo.cloud.env, role: frodo.role })[one.namespace] ??
      frodo.idm.config;
    /** The arguments of a call without the ones that were left out (`undefined` at the end): a step may pass an option that it has not got. */
    const given = (args) => {
      const kept = [...args];
      while (kept.length > 0 && kept[kept.length - 1] === undefined) kept.pop();
      return kept;
    };
    let PULLS;
    let PUSHES;

    beforeEach(() => {
      // the facade functions are the ones that the steps call: stubs, so that no tenant is asked; one for each type, so
      // that a step that calls the function of another type is seen
      PULLS = Object.fromEntries(
        STEP_TYPES.map((one) => [
          one.step,
          jest.spyOn(namespaceOf(one), one.pull).mockImplementation(async () =>
            pulled([], {
              files: [{ path: one.file, content: textOf(one) }],
              ownedFolders: [one.folder],
            })
          ),
        ])
      );
      PUSHES = Object.fromEntries(
        STEP_TYPES.map((one) => [
          one.step,
          jest
            .spyOn(namespaceOf(one), one.push)
            .mockImplementation(async () => [{ id: one.id }]),
        ])
      );
    });

    /** The sites: the name, the steps of the list, the operation the list runs and the place that the step has. */
    const siteRows = () => {
      const lists = [
        [deploymentMapAll.cloud, 'export'],
        [deploymentMapAll.forgeops, 'export'],
        [deploymentMapAllStatic.cloud, 'export'],
        [deploymentMapAllStatic.forgeops, 'export'],
        [deploymentMapAllStatic.cloud, 'import'],
        [deploymentMapAllStatic.forgeops, 'import'],
      ];
      return lists.map(([steps, operation], index) => [
        SITE_NAMES[index],
        steps,
        operation,
        ...(type.sites[index] ?? []),
      ]);
    };
    /** The rows of the lists that have the step, and the rows of the lists that do not. */
    const presentRows = () =>
      siteRows().filter(([, , , position]) => position !== undefined);
    const absentRows = () =>
      siteRows().filter(([, , , position]) => position === undefined);
    /** The names of the steps that have the operation, in order: what the aggregate runs. */
    const namesOf = (steps, operation) =>
      steps.filter((one) => one[operation]).map((one) => one.name);

    test.each(presentRows())(
      '%s: the step stands at place %i, after %s and before %s',
      (_site, steps, operation, position, before, after) => {
        const names = namesOf(steps, operation);
        const index = names.indexOf(type.step);

        expect(index + 1).toBe(position);
        expect([names[index - 1], names[index], names[index + 1]]).toEqual([
          before,
          type.step,
          after,
        ]);
      }
    );

    test.each(
      presentRows().filter(([, , operation]) => operation === 'export')
    )(
      '%s: the step pulls through the library and writes the file, and a pull that fails fails the step under the header of the type',
      async (_site, steps) => {
        const step = steps.find((one) => one.name === type.step);

        const outcome = await step.export({});

        expect(outcome).toBe(true);
        // its own function, called with nothing; no other function of the library was called
        expect(PULLS[type.step].mock.calls.map(given)).toEqual([[]]);
        for (const [name, spy] of Object.entries(PULLS)) {
          if (name !== type.step) expect(spy).not.toHaveBeenCalled();
        }
        for (const spy of Object.values(PUSHES)) {
          expect(spy).not.toHaveBeenCalled();
        }
        expect(read(type.file)).toBe(textOf(type));
        expect(lines()).toEqual([]);

        // the label of the step is the name of the type in the header of its error
        PULLS[type.step].mockImplementation(async () => {
          throw new FrodoError(`Error reading config entity ${type.id}`);
        });
        expect(await step.export({})).toBe(false);
        expect(lines()).toContain(`Error exporting ${type.label}`);
      }
    );

    // a type that no list pushes (the dynamic ones) has no such row: `test.each` needs at least one
    const pushRows = presentRows().filter(
      ([, , operation]) => operation === 'import'
    );
    if (pushRows.length > 0) {
      test.each(pushRows)(
        '%s: the step pushes through the library with the reader, and a failed outcome fails the step under the header of the type',
        async (_site, steps) => {
          const step = steps.find((one) => one.name === type.step);

          expect(await step.import({})).toBe(true);
          // its own function, called with one argument: the reader of the folder
          expect(
            PUSHES[type.step].mock.calls.map((args) => given(args).length)
          ).toEqual([1]);
          expect(typeof PUSHES[type.step].mock.calls[0][0].readFile).toBe(
            'function'
          );
          for (const [name, spy] of Object.entries(PUSHES)) {
            if (name !== type.step) expect(spy).not.toHaveBeenCalled();
          }
          for (const spy of Object.values(PULLS)) {
            expect(spy).not.toHaveBeenCalled();
          }

          PUSHES[type.step].mockImplementation(async () => [
            { id: type.id, error: new FrodoError('Error processing it') },
          ]);
          expect(await step.import({})).toBe(false);
          expect(lines().join('\n')).toContain(`Error importing ${type.label}`);
        }
      );
    }
    // the lists that do not have the step: it is in none of them, so that a list does not run it by accident
    if (absentRows().length > 0) {
      test.each(absentRows())(
        '%s: the list does not have this step',
        (_site, steps, operation) => {
          expect(namesOf(steps, operation)).not.toContain(type.step);
          expect(steps.map((one) => one.name)).not.toContain(type.step);
        }
      );
    }
  }
);

/**
 * A type whose objects are not all below one folder (`objectFolder` as a rule, `ObjectsOfPaths`: the journeys of a realm are
 * below `realms/<realm folder>/journeys/<name>/`, and a realm folder may be a path of names): the rule is made once for the paths
 * of the whole set, names the object of each path, and `othersCountWhenFailed` keeps the files that belong to no object (the
 * scripts that a journey needs) out of the count unless one of them failed.
 */
describe('pullIntoFolder with a rule that names the object of a path', () => {
  // the object of a path is the folder `gadgets/<name>` of a file `gadgets/<name>/<name>.json`, or what is below that folder
  const byTreeFile = {
    objectsOf: (paths) => {
      const folders = paths
        .map((one) => /^(gadgets\/([^/]+))\/\2\.json$/.exec(one)?.[1])
        .filter((folder) => folder !== undefined)
        .sort((a, b) => b.length - a.length);
      return (one) => {
        const folder = folders.find((name) => one.startsWith(`${name}/`));
        return folder?.slice('gadgets/'.length);
      };
    },
  };
  const gadgetSet = (...names) => ({
    files: [
      ...names.flatMap((name) => [
        {
          path: `gadgets/${name}/${name}.json`,
          content: `{ "_id": "${name}" }\n`,
        },
        { path: `gadgets/${name}/parts/${name}.part.json`, content: '{}\n' },
      ]),
      { path: 'helpers/h1.json', content: '{}\n' },
    ],
    ownedFolders: [],
  });
  const runOf = () =>
    new OperationRun({ unit: 'gadget', allowFailures: false });

  test('each object is one operation whatever the depth of its files, and a path of no object is one operation of its own', async () => {
    const run = runOf();

    const outcome = await pullIntoFolder(
      async () => pulled([], gadgetSet('a', 'b')),
      'gadgets',
      run,
      byTreeFile
    );

    expect(outcome).toBe(true);
    // two gadgets and the helper: three operations, none failed
    expect(run.finish()).toBe(true);
    expect(messages()).toEqual([]);
  });

  test('a failed file of a deep folder marks its object once and names it, not the file', async () => {
    inTheWay('gadgets/b/parts');
    const run = runOf();

    const outcome = await pullIntoFolder(
      async () => pulled([], gadgetSet('a', 'b', 'c')),
      'gadgets',
      run,
      byTreeFile
    );

    expect(outcome).toBe(false);
    expect(run.finish()).toBe(false);
    const summary = messages().at(-1)[0];
    expect(summary).toMatch(/^1 of 4 gadgets failed:\n {2}- b: /);
  });

  test('with othersCountWhenFailed a path of no object that was written is no operation, and one that failed is named by its path', async () => {
    const counted = runOf();
    await pullIntoFolder(
      async () => pulled([], gadgetSet('a', 'b')),
      'gadgets',
      counted,
      { ...byTreeFile, othersCountWhenFailed: true }
    );
    // two gadgets are two operations: a third failure makes "1 of 3"
    counted.recordFailure('x', 'it failed');
    counted.finish();
    expect(messages().at(-1)[0]).toMatch(/^1 of 3 gadgets failed:/);

    printed.length = 0;
    fs.rmSync(root, { recursive: true, force: true });
    inTheWay('helpers');
    const failedOther = runOf();
    const outcome = await pullIntoFolder(
      async () => pulled([], gadgetSet('a', 'b')),
      'gadgets',
      failedOther,
      { ...byTreeFile, othersCountWhenFailed: true }
    );
    expect(outcome).toBe(false);
    failedOther.finish();
    expect(messages().at(-1)[0]).toMatch(
      /^1 of 3 gadgets failed:\n {2}- helpers\/h1\.json: /
    );
  });

  test('a folder that failed (not a file of the set) belongs to the object whose folder starts it, and is named by that object', async () => {
    const set = {
      files: [{ path: 'gadgets/a/a.json', content: '{}\n' }],
      ownedFolders: ['gadgets/a/nodes'],
    };
    inTheWay('gadgets/a/nodes');
    const run = runOf();

    const outcome = await pullIntoFolder(
      async () => pulled([], set),
      'gadgets',
      run,
      byTreeFile
    );

    expect(outcome).toBe(false);
    expect(run.finish()).toBe(false);
    expect(messages().at(-1)[0]).toMatch(/^1 of 1 gadget failed:\n {2}- a: /);
  });

  test('the rule is made once with every path of the set', async () => {
    const objectsOf = jest.fn(byTreeFile.objectsOf);

    await pullIntoFolder(
      async () => pulled([], gadgetSet('a', 'b')),
      'gadgets',
      runOf(),
      { objectsOf }
    );

    expect(objectsOf).toHaveBeenCalledTimes(1);
    expect(objectsOf.mock.calls[0][0].sort()).toEqual(
      gadgetSet('a', 'b')
        .files.map((file) => file.path)
        .sort()
    );
  });
});

describe('pullIntoFolder with clean', () => {
  const stale = 'tree/stale.json';
  const SET_WITH_FOLDER = {
    files: [{ path: 'tree/fresh.json', content: '{}\n' }],
    ownedFolders: ['tree'],
  };
  const put = (relative, text = 'old\n') => {
    fs.mkdirSync(path.dirname(at(relative)), { recursive: true });
    fs.writeFileSync(at(relative), text);
  };

  test('without the option nothing is removed: the file that the set does not list stays', async () => {
    put(stale);

    const outcome = await pullIntoFolder(
      async () => pulled([], SET_WITH_FOLDER),
      'trees'
    );

    expect(outcome).toBe(true);
    expect(fs.existsSync(at(stale))).toBe(true);
    expect(read('tree/fresh.json')).toBe('{}\n');
  });

  test('clean false is the same as no option', async () => {
    put(stale);

    await pullIntoFolder(
      async () => pulled([], SET_WITH_FOLDER),
      'trees',
      undefined,
      undefined,
      { clean: false }
    );

    expect(fs.existsSync(at(stale))).toBe(true);
  });

  test('with clean the file that the set does not list goes, the file of the set is written, and a file outside the owned folder stays', async () => {
    put(stale);
    put('outside/sentinel.json');

    const outcome = await pullIntoFolder(
      async () => pulled([], SET_WITH_FOLDER),
      'trees',
      undefined,
      undefined,
      { clean: true }
    );

    expect(outcome).toBe(true);
    expect(fs.existsSync(at(stale))).toBe(false);
    expect(read('tree/fresh.json')).toBe('{}\n');
    expect(read('outside/sentinel.json')).toBe('old\n');
  });

  test('with clean and a file that cannot be written nothing is removed, and the failure is the failure of the run', async () => {
    put(stale);
    // a folder where the file of the set belongs
    fs.mkdirSync(at('tree/fresh.json'), { recursive: true });
    const run = new OperationRun({ unit: 'tree' });

    const outcome = await pullIntoFolder(
      async () => pulled([], SET_WITH_FOLDER),
      'trees',
      run,
      undefined,
      { clean: true }
    );

    expect(outcome).toBe(false);
    expect(fs.existsSync(at(stale))).toBe(true);
    expect(run.finish()).toBe(false);
  });

  test('a clean that is not asked for with the value true is not done (a value that is not a boolean does nothing)', async () => {
    put(stale);

    await pullIntoFolder(
      async () => pulled([], SET_WITH_FOLDER),
      'trees',
      undefined,
      undefined,
      { clean: 'yes' }
    );

    expect(fs.existsSync(at(stale))).toBe(true);
  });
});
