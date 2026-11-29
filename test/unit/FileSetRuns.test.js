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
 * - a push is called with one argument, the reader of the folder, and every failing outcome is printed once;
 * - no value that a placeholder was filled with is printed (the request of a failed call holds it);
 * - the steps of `config pull all`, `pull all-static` and `push all-static` that run a type through them (the table
 *   `STEP_TYPES`) pass the facade function of their own type and the label of the type, and stand where the library's
 *   order puts the type: a recording replays the same whichever place the step has, so only this test sees a step that
 *   moved.
 */

// what the runner prints goes through the real Console, and every call of `printMessage` is told here with its level
const actualConsole = await import('../../src/utils/Console.ts');
const printed = [];
jest.unstable_mockModule('../../src/utils/Console.ts', () => ({
  ...actualConsole,
  printMessage: (message, type, newline) => {
    printed.push([message, type ?? 'text']);
    return actualConsole.printMessage(message, type, newline);
  },
}));
// the reader that the runner makes is the real one, and each of its calls is told here
const actualReader = await import('../../src/utils/FsFileSetReader.ts');
const readers = [];
jest.unstable_mockModule('../../src/utils/FsFileSetReader.ts', () => ({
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

const { pullToFolder, pushFromFolder } =
  await import('../../src/ops/FileSetRuns.ts');
const { deploymentMapAll, deploymentMapAllStatic } =
  await import('../../src/configManagerOps/FrConfigAllOps.ts');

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
 * The types that run through the two functions, each with the facade functions that its steps call, the label of its
 * errors, the one file that its pull writes, and the place of its steps in the six lists: `[position, step before, step
 * after]` for `pull all` on Cloud and on ForgeOps, `pull all-static` on Cloud and on ForgeOps, and `push all-static` on
 * Cloud and on ForgeOps. The push lists count the step that writes the metadata of the tenant, which a pull does not
 * have, so the place of a step is one higher after it. The places are written out here, not read from the lists, so that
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
      [12, 'journeys', 'locales'],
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
      [25, 'themes', 'oauth-cimd-profiles'],
      [22, 'themes', 'secretstore-mappings'],
      [20, 'themes', 'scripts'],
      [23, 'themes', 'secretstore-mappings'],
      [21, 'themes', 'scripts'],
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
    let PULLS;
    let PUSHES;

    beforeEach(() => {
      // the facade functions are the ones that the steps call: stubs, so that no tenant is asked; one for each type, so
      // that a step that calls the function of another type is seen
      PULLS = Object.fromEntries(
        STEP_TYPES.map((one) => [
          one.step,
          jest.spyOn(frodo.idm.config, one.pull).mockImplementation(async () =>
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
            .spyOn(frodo.idm.config, one.push)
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
        ...type.sites[index],
      ]);
    };
    /** The names of the steps that have the operation, in order: what the aggregate runs. */
    const namesOf = (steps, operation) =>
      steps.filter((one) => one[operation]).map((one) => one.name);

    test.each(siteRows())(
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

    test.each(siteRows().filter(([, , operation]) => operation === 'export'))(
      '%s: the step pulls through the library and writes the file, and a pull that fails fails the step under the header of the type',
      async (_site, steps) => {
        const step = steps.find((one) => one.name === type.step);

        const outcome = await step.export({});

        expect(outcome).toBe(true);
        // its own function, called with nothing; no other function of the library was called
        expect(PULLS[type.step].mock.calls).toEqual([[]]);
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

    test.each(siteRows().filter(([, , operation]) => operation === 'import'))(
      '%s: the step pushes through the library with the reader, and a failed outcome fails the step under the header of the type',
      async (_site, steps) => {
        const step = steps.find((one) => one.name === type.step);

        expect(await step.import({})).toBe(true);
        // its own function, called with one argument: the reader of the folder
        expect(PUSHES[type.step].mock.calls.map((args) => args.length)).toEqual(
          [1]
        );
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
);
