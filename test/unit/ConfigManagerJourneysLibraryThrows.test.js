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

/**
 * `config pull journeys` and `config push journeys` run the library's `pullJourneys` and `pushJourneys` through
 * `pullIntoFolder` and `pushIntoFolder`, and read a few words of what the library answers (a finding that says that a realm has
 * no journey with the id, a notice of a validation, an outcome that says that no file holds the journey, the start of the
 * message of a journey that needs a file). The fake tenant of ConfigManagerJourneysFakeTenant.test.js runs the real library, which
 * never answers with anything but well-formed findings, outcomes and files, and it turns every answer of the tenant into a finding,
 * so a throw never reaches the commands there. Here the library is a stub, and what the two commands do when it answers badly is
 * pinned:
 *
 * - a library that throws, in a pull or in a push, ends the command with false (exit code 1), whatever `--allow-failures` says,
 *   and nothing is written;
 * - a finding, an outcome or a file that is hostile (a revoked proxy, a getter that throws, a member that only the prototype
 *   holds, a hole in a list, an id like `__proto__`, a name with a control character) never ends the command with an exception,
 *   and never makes it think that a journey was found, or that a realm could be read;
 * - what the command asks of the library is the same for every spelling of the arguments: the realm, `{ id }` and nothing else for
 *   `-i`, the dependencies as a list, the realm `root` of a push as `/`.
 *
 * The library is a deep stub (the bundled ESM of frodo-lib cannot load under jest's ESM runtime); everything of the CLI is real,
 * and the files are real, in a temporary folder that the working directory points to.
 */

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

/**
 * The error of the library as its constructor makes it: `originalErrors` is a list that is empty when nothing is wrapped, the
 * constructor reads the first error that it wraps and so refuses an empty list, and `code` is there only when it is given.
 */
class FrodoError extends Error {
  constructor(message, originalErrors = null, code) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = [];
    if (code) this.code = code;
    if (originalErrors) {
      this.originalErrors = Array.isArray(originalErrors)
        ? originalErrors
        : [originalErrors];
      // a TypeError for an empty list, as in the library
      this.isHttpError = this.originalErrors[0].name === 'AxiosError';
    }
  }
}
const frodo = deepStub();
const state = deepStub();
// read when the modules under test are loaded
frodo.utils.constants.DEFAULT_REALM_KEY = '__default__realm__';
frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY = 'cloud';
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state,
  FrodoError,
}));

/** What the commands printed, one text for each call, with the level of a message. */
let printed = [];
const consoleNames = [
  ...fs
    .readFileSync(
      new URL('../../src/utils/terminal/Console.ts', import.meta.url),
      'utf8'
    )
    .matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),
].map((match) => match[1]);
/** The messages of an error and of every error that it wraps, one on each line, as the real printing shows the chain. */
function messagesOf(error, depth = 0) {
  try {
    const lines = [String(error?.message ?? error)];
    if (depth < 10 && Array.isArray(error?.originalErrors)) {
      for (const inner of error.originalErrors) {
        lines.push(messagesOf(inner, depth + 1));
      }
    }
    return lines.join('\n');
  } catch {
    return '(unreadable)';
  }
}

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...Object.fromEntries(consoleNames.map((name) => [name, () => {}])),
  printMessage: (message, type) =>
    printed.push({ text: String(message), type }),
  printError: (error, message) =>
    printed.push({
      text: `${message ?? ''} ${messagesOf(error)}`.trim(),
      type: 'error',
    }),
}));

jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  realmList: async () => ['alpha'],
  safeFileName: (name) => name,
}));

const journeys =
  await import('../../src/ops/configManager/FrConfigJourneysOps.ts');
const { pullJourneys, pushJourneys } = frodo.authn.journey;

const words = () => printed.map((entry) => entry.text).join('\n');
const SUMMARY = /^\d+ of \d+ journeys? failed/m;

let tmp;
const exists = (relative) => fs.existsSync(path.join(tmp, relative));

/** What a pull of the library gives: the files, the folders that it owns and the findings. */
const pulled = (files = [], findings = [], ownedFolders = []) => ({
  fileSet: {
    files: files.map(([file, content]) => ({ path: file, content })),
    ownedFolders,
  },
  findings,
});
const TREE = (name, realm = 'alpha') => [
  `realms/${realm}/journeys/${name}/${name}.json`,
  `${JSON.stringify({ _id: name })}\n`,
];
/** The words of the library that the command reads. */
const NOT_THERE = 'the realm has no object with this id';
const notThere = (realm, id) => ({
  kind: 'unreadable',
  id: `${realm}/${id}`,
  message: NOT_THERE,
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-journeys-throws-'));
  printed = [];
  jest.clearAllMocks();
  frodo.utils.getWorkingDirectory.mockReset().mockReturnValue(tmp);
  state.getDeploymentType.mockReset().mockReturnValue('forgeops');
  state.getVerbose.mockReset().mockReturnValue(false);
  pullJourneys.mockReset();
  pushJourneys.mockReset();
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('a library that throws', () => {
  test.each([[false], [true]])(
    'a pull that threw ends with false and writes nothing, with --allow-failures %s',
    async (allowFailures) => {
      pullJourneys.mockRejectedValue(new Error('the library broke'));

      expect(
        await journeys.configManagerExportJourneys(
          undefined,
          'alpha',
          true,
          false,
          allowFailures
        )
      ).toBe(false);

      expect(words()).toContain('Error exporting journeys');
      expect(words()).toContain('the library broke');
      expect(exists('realms')).toBe(false);
    }
  );

  test.each([[false], [true]])(
    'a pull that threw something that is no error ends with false, with --allow-failures %s',
    async (allowFailures) => {
      pullJourneys.mockImplementation(() => {
        throw undefined;
      });

      expect(
        await journeys.configManagerExportJourneys(
          'Login',
          'alpha',
          true,
          true,
          allowFailures
        )
      ).toBe(false);
      expect(exists('realms')).toBe(false);
    }
  );

  test.each([[false], [true]])(
    'a push that threw ends with false, whatever --allow-failures says (%s), and no summary is made up',
    async (allowFailures) => {
      pushJourneys.mockRejectedValue(new Error('the library broke'));

      expect(
        await journeys.configManagerImportJourneys(
          undefined,
          'alpha',
          true,
          true,
          allowFailures
        )
      ).toBe(false);

      expect(words()).toContain('Error importing journeys');
      expect(words()).toContain('the library broke');
      expect(words()).not.toMatch(SUMMARY);
    }
  );

  test('a push that threw before it answered is not "No journey files found to import."', async () => {
    pushJourneys.mockImplementation(() => {
      throw new Error('boom');
    });

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );
    expect(words()).not.toContain('No journey files found to import.');
  });
});

describe('what the command asks of the library', () => {
  test('a pull of everything: no realm for the default realm, no selection, both dependencies', async () => {
    pullJourneys.mockResolvedValue(pulled());

    await journeys.configManagerExportJourneys(
      undefined,
      '__default__realm__'
    );

    expect(pullJourneys.mock.calls).toEqual([
      [undefined, undefined, ['journeys', 'scripts']],
    ]);
  });

  test.each([
    ['Login'],
    ['__proto__'],
    ['constructor'],
    ['a/b'],
    ['journeys'],
    ['\u001b[31mred'],
  ])(
    'a pull of the journey %j selects { id } and nothing else; --no-deps asks for no dependencies',
    async (name) => {
      pullJourneys.mockResolvedValue(pulled());

      await journeys.configManagerExportJourneys(name, 'alpha', false);

      const [realm, select, dependencies] = pullJourneys.mock.calls[0];
      expect(realm).toBe('alpha');
      expect(Object.keys(select)).toEqual(['id']);
      expect(Object.getPrototypeOf(select)).toBe(Object.prototype);
      expect(select.id).toBe(name);
      expect(dependencies).toEqual([]);
    }
  );

  test.each([
    ['alpha', 'alpha'],
    ['alpha/', 'alpha'],
    ['alpha//', 'alpha'],
    ['/alpha/', '/alpha'],
    ['parent/realms/child/', 'parent/realms/child'],
    ['/', '/'],
    ['//', '/'],
    ['///', '/'],
  ])(
    'the realm %j is asked of the library as %j, in a pull and in a push: a slash at the end is no part of the name',
    async (given, asked) => {
      pullJourneys.mockResolvedValue(pulled());
      pushJourneys.mockResolvedValue([]);

      await journeys.configManagerExportJourneys(undefined, given);
      await journeys.configManagerImportJourneys(undefined, given);

      expect(pullJourneys.mock.calls[0][0]).toBe(asked);
      expect(pushJourneys.mock.calls[0][1]).toBe(asked);
    }
  );

  test('a realm of a very long run of slashes is cut in one pass', async () => {
    pullJourneys.mockResolvedValue(pulled());
    const started = Date.now();

    await journeys.configManagerExportJourneys(
      undefined,
      `alpha${'/'.repeat(200000)}`
    );

    expect(pullJourneys.mock.calls[0][0]).toBe('alpha');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test('a push: the realm `root` is the root realm, the default realm is no realm, the dependencies are a list, the switch of the validation is passed on', async () => {
    pushJourneys.mockResolvedValue([]);

    await journeys.configManagerImportJourneys(undefined, 'root');
    await journeys.configManagerImportJourneys(
      'Login',
      '__default__realm__',
      false,
      false
    );

    const [first, second] = pushJourneys.mock.calls;
    expect(first.slice(1)).toEqual([
      '/',
      undefined,
      ['journeys', 'scripts'],
      true,
    ]);
    expect(second.slice(1)).toEqual([undefined, { id: 'Login' }, [], false]);
    expect(typeof first[0].listDirectory).toBe('function');
  });
});

describe('what a pull does with the findings that it is given', () => {
  test('a name that no realm has is said once, and a realm that has it makes it no finding at all', async () => {
    pullJourneys.mockResolvedValue(
      pulled([], [notThere('alpha', 'Login'), notThere('bravo', 'Login')])
    );

    expect(await journeys.configManagerExportJourneys('Login')).toBe(false);

    expect(
      printed.filter((entry) => entry.text === "Journey 'Login' not found.")
    ).toHaveLength(1);
    expect(words()).not.toMatch(SUMMARY);

    printed = [];
    pullJourneys.mockResolvedValue(
      pulled([TREE('Login', 'bravo')], [notThere('alpha', 'Login')])
    );

    expect(await journeys.configManagerExportJourneys('Login')).toBe(true);

    expect(words()).not.toContain('not found');
    expect(exists('realms/bravo/journeys/Login/Login.json')).toBe(true);
  });

  test.each([
    ['__proto__'],
    ['constructor'],
    ['toString'],
    ['journeys'],
    ['nodes'],
  ])(
    'a journey named %s is looked for by its id, not by a member of an object',
    async (name) => {
      pullJourneys.mockResolvedValue(pulled([], [notThere('alpha', name)]));

      expect(await journeys.configManagerExportJourneys(name, 'alpha')).toBe(
        false
      );

      expect(words()).toContain(`Journey '${name}' not found.`);
    }
  );

  test('the name in the line "not found" is written out: a control character is not sent to the terminal', async () => {
    const name = 'a\u001b[31mb';
    pullJourneys.mockResolvedValue(pulled([], [notThere('alpha', name)]));

    expect(await journeys.configManagerExportJourneys(name, 'alpha')).toBe(
      false
    );

    expect(words()).not.toContain('\u001b');
    expect(words()).toContain('not found');
  });

  test('a finding of another realm that ends with the name but is no journey of it is no "not found"', async () => {
    pullJourneys.mockResolvedValue(
      pulled(
        [],
        [
          {
            kind: 'unreadable',
            id: 'alpha/other-Login',
            message: NOT_THERE,
          },
        ]
      )
    );

    expect(await journeys.configManagerExportJourneys('Login', 'alpha')).toBe(
      false
    );
    // the finding is printed as a failure (the line `Journey 'Login' not found.` is for a finding of that name)
    expect(words()).toMatch(SUMMARY);
  });

  test.each([[false], [true]])(
    'a realm that could not be read is a failure that --allow-failures (%s) does not forgive, and the other realms are written',
    async (allowFailures) => {
      pullJourneys.mockResolvedValue(
        pulled(
          [TREE('Login', 'bravo')],
          [
            {
              kind: 'unreadable',
              id: 'alpha',
              message: 'the realm could not be read (HTTP 500)',
            },
          ]
        )
      );

      expect(
        await journeys.configManagerExportJourneys(
          undefined,
          undefined,
          true,
          false,
          allowFailures
        )
      ).toBe(false);

      expect(exists('realms/bravo/journeys/Login/Login.json')).toBe(true);
      expect(words()).toContain('the realm could not be read (HTTP 500)');
    }
  );

  test('the list of realms that could not be read is a failure that --allow-failures does not forgive', async () => {
    pullJourneys.mockResolvedValue(
      pulled(
        [],
        [
          {
            kind: 'unreadable',
            id: 'realms',
            message: 'the list of realms could not be read (HTTP 403)',
          },
        ]
      )
    );

    expect(
      await journeys.configManagerExportJourneys(
        undefined,
        undefined,
        true,
        false,
        true
      )
    ).toBe(false);
  });

  test('a journey that could not be read is forgiven by --allow-failures, and is named in the summary', async () => {
    const findings = [
      {
        kind: 'unreadable',
        id: 'alpha/Broken',
        message: 'the journey could not be read (HTTP 500)',
      },
    ];
    pullJourneys.mockResolvedValue(pulled([TREE('Fine')], findings));

    expect(await journeys.configManagerExportJourneys('', 'alpha')).toBe(false);
    expect(words()).toMatch(/1 of 2 journeys failed/);
    expect(words()).toContain('alpha/Broken');

    printed = [];
    expect(
      await journeys.configManagerExportJourneys(
        undefined,
        'alpha',
        true,
        false,
        true
      )
    ).toBe(true);
    expect(words()).toMatch(/1 of 2 journeys failed/);
  });

  test('a journey that could not be read is reported as that, and the line "not found" is not added for the realm that lacks it', async () => {
    pullJourneys.mockResolvedValue(
      pulled(
        [],
        [
          {
            kind: 'unreadable',
            id: 'alpha/Login',
            message: 'the journey could not be read (HTTP 500)',
          },
          notThere('bravo', 'Login'),
        ]
      )
    );

    expect(await journeys.configManagerExportJourneys('Login')).toBe(false);

    expect(words()).toMatch(/1 of 1 journey failed/);
    expect(words()).not.toContain("Journey 'Login' not found.");
  });

  const NOT_READ = (realm, id) => ({
    kind: 'unreadable',
    id: `${realm}/${id}`,
    message: 'the journey could not be read (HTTP 500)',
  });
  const cleanedLines = () =>
    printed.filter((entry) => entry.text.includes('--clean removed nothing'));

  test('--clean in a realm in which a journey could not be read says so in one line for the realm, however many journeys failed', async () => {
    // the library owns no folder of journeys for alpha (a journey failed), and owns the one of bravo
    pullJourneys.mockResolvedValue(
      pulled(
        [TREE('Fine'), TREE('Fine', 'bravo')],
        [NOT_READ('alpha', 'One'), NOT_READ('alpha', 'Two')],
        ['realms/bravo/journeys']
      )
    );

    expect(
      await journeys.configManagerExportJourneys(
        undefined,
        undefined,
        true,
        true
      )
    ).toBe(false);

    expect(cleanedLines()).toEqual([
      {
        text: "journeys 'alpha': --clean removed nothing from the realm, because a journey of the realm could not be read.",
        type: 'warn',
      },
    ]);
  });

  test('a realm that has no journey that could be read, only failed ones, is said too; a realm in a path of names is named by its path', async () => {
    pullJourneys.mockResolvedValue(
      pulled([], [NOT_READ('parent/realms/child', 'One')], [])
    );

    await journeys.configManagerExportJourneys(undefined, undefined, true, true);

    expect(cleanedLines().map((entry) => entry.text)).toEqual([
      "journeys 'parent/realms/child': --clean removed nothing from the realm, because a journey of the realm could not be read.",
    ]);
  });

  test.each([
    ['no --clean', [undefined, undefined, true, false]],
    ['a named journey', ['Login', undefined, true, true]],
  ])(
    'there is no such line with %s',
    async (_what, [name, realm, deps, clean]) => {
      pullJourneys.mockResolvedValue(
        pulled([TREE('Fine')], [NOT_READ('alpha', 'One')], [])
      );

      await journeys.configManagerExportJourneys(name, realm, deps, clean);

      expect(cleanedLines()).toEqual([]);
    }
  );

  test('there is no such line when the realm could not be read at all, which is its own failure, or when every journey was read', async () => {
    pullJourneys.mockResolvedValue(
      pulled(
        [TREE('Fine', 'bravo')],
        [
          {
            kind: 'unreadable',
            id: 'alpha',
            message: 'the realm could not be read (HTTP 500)',
          },
          // a realm below another one has a slash in its id: the realm is no journey of the realm above it
          {
            kind: 'unreadable',
            id: 'parent/realms/child',
            message: 'the realm could not be read (HTTP 500)',
          },
          {
            kind: 'unreadable',
            id: 'realms',
            message: 'the list of realms could not be read (HTTP 403)',
          },
        ],
        ['realms/bravo/journeys']
      )
    );

    await journeys.configManagerExportJourneys(undefined, undefined, true, true);

    expect(cleanedLines()).toEqual([]);
  });

  test('two realms that --clean leaves alone: each line names its own realm, in the order of the names of the realms, not the order of the findings', async () => {
    // bravo has a journey that was written, alpha has none; the library gave the findings of bravo first
    pullJourneys.mockResolvedValue(
      pulled(
        [TREE('Fine', 'bravo')],
        [NOT_READ('bravo', 'Two'), NOT_READ('alpha', 'One')],
        []
      )
    );

    await journeys.configManagerExportJourneys(undefined, undefined, true, true);

    expect(cleanedLines().map((entry) => entry.text)).toEqual([
      "journeys 'alpha': --clean removed nothing from the realm, because a journey of the realm could not be read.",
      "journeys 'bravo': --clean removed nothing from the realm, because a journey of the realm could not be read.",
    ]);
  });

  test('the name of the realm in that line is written out: no control character reaches the terminal', async () => {
    pullJourneys.mockResolvedValue(
      pulled([], [NOT_READ('al\u001b[31mpha', 'One')], [])
    );

    await journeys.configManagerExportJourneys(undefined, undefined, true, true);

    expect(cleanedLines()).toHaveLength(1);
    expect(cleanedLines()[0].text).not.toContain('\u001b');
  });

  test('the notices of a validation are not printed as lines, and the hint at --verbose is printed once, not when the output is verbose', async () => {
    const notices = ['One', 'Two', 'Three'].map((id) => ({
      kind: 'notice',
      id: `alpha/${id}`,
      message: 'its validation found 1 error',
    }));
    pullJourneys.mockResolvedValue(
      pulled(
        notices.map((entry) => TREE(entry.id.slice(6))),
        notices
      )
    );

    expect(await journeys.configManagerExportJourneys(undefined, 'alpha')).toBe(
      true
    );

    expect(words()).not.toContain('its validation');
    expect(words()).not.toMatch(SUMMARY);
    const hints = printed.filter((entry) => entry.text.includes('--verbose'));
    expect(hints).toHaveLength(1);

    printed = [];
    state.getVerbose.mockReturnValue(true);

    expect(await journeys.configManagerExportJourneys(undefined, 'alpha')).toBe(
      true
    );
    expect(words()).not.toContain('--verbose');
  });
});

describe('a library that answers with hostile objects', () => {
  /** A finding that throws when anything asks it anything. */
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const throwing = () =>
    new Proxy(
      {},
      {
        get() {
          throw new Error('get');
        },
        getOwnPropertyDescriptor() {
          throw new Error('descriptor');
        },
        ownKeys() {
          throw new Error('keys');
        },
        has() {
          throw new Error('has');
        },
      }
    );
  const getters = () => ({
    get kind() {
      throw new Error('kind');
    },
    get id() {
      throw new Error('id');
    },
    get message() {
      throw new Error('message');
    },
  });
  const inherited = () =>
    Object.create({
      kind: 'unreadable',
      id: 'alpha/Login',
      message: NOT_THERE,
    });

  test.each([
    ['a revoked proxy', revoked],
    ['an object that throws at every question', throwing],
    ['an object with getters that throw', getters],
    ['an object that holds its members only in its prototype', inherited],
    ['undefined', () => undefined],
    ['null', () => null],
    ['a number', () => 7],
    ['a text', () => 'unreadable'],
  ])(
    'a finding that is %s ends the pull without an exception, and does not make a missing journey look found',
    async (_what, make) => {
      pullJourneys.mockResolvedValue(pulled([TREE('Fine')], [make()]));

      let result;
      await expect(
        (async () => {
          result = await journeys.configManagerExportJourneys('Login', 'alpha');
        })()
      ).resolves.toBeUndefined();

      expect(typeof result).toBe('boolean');
      // a name that no file holds is never a success, and no file of another journey is taken for it
      expect(result).toBe(false);
      expect(exists('realms/alpha/journeys/Fine/Fine.json')).toBe(true);
    }
  );

  test.each([
    ['a kind and no message', { kind: 'unreadable', id: 'alpha/Login' }],
    ['a message and no kind', { id: 'alpha/Login', message: NOT_THERE }],
    ['a kind that is no text', { kind: 7, id: 'alpha/Login', message: NOT_THERE }],
    ['a message that is no text', { kind: 'unreadable', id: 'alpha/Login', message: 7 }],
  ])(
    'a finding with %s is one failed finding that says so, and never the text "undefined"',
    async (_what, finding) => {
      pullJourneys.mockResolvedValue(pulled([TREE('Fine')], [finding]));

      expect(
        await journeys.configManagerExportJourneys(undefined, 'alpha')
      ).toBe(false);

      expect(words()).toContain(
        'the library gave a finding that cannot be read'
      );
      expect(words()).not.toContain('undefined');
      expect(words()).toMatch(SUMMARY);
      expect(exists('realms/alpha/journeys/Fine/Fine.json')).toBe(true);
    }
  );

  test('a list of findings with a hole in it is walked to its end: the hole is one failed finding, and the others are still read', async () => {
    const findings = [notThere('alpha', 'Login'), , notThere('bravo', 'Login')];
    pullJourneys.mockResolvedValue(pulled([TREE('Fine')], findings));

    await expect(
      journeys.configManagerExportJourneys('Login')
    ).resolves.toBe(false);

    expect(words()).toContain('1 of 2 journeys failed');
    expect(words()).toContain('the library gave a finding that cannot be read');
    expect(exists('realms/alpha/journeys/Fine/Fine.json')).toBe(true);
  });

  test.each([
    ['a file path that is no text', { path: 7, content: '{}' }],
    ['a file with no path', { content: '{}' }],
    ['a file that is null', null],
    ['a file that is a text', 'realms/alpha/journeys/x/x.json'],
  ])(
    'a file set with %s is refused by the command and does not end it with an exception',
    async (_what, file) => {
      pullJourneys.mockResolvedValue({
        fileSet: { files: [file], ownedFolders: [] },
        findings: [],
      });

      let result;
      await expect(
        (async () => {
          result = await journeys.configManagerExportJourneys(
            undefined,
            'alpha'
          );
        })()
      ).resolves.toBeUndefined();

      expect(result).toBe(false);
      expect(exists('realms')).toBe(false);
    }
  );

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['a text', 'nothing'],
    ['an object with no list', {}],
  ])(
    'a push that answers %s ends without an exception and is no success',
    async (_what, answer) => {
      pushJourneys.mockResolvedValue(answer);

      let result;
      await expect(
        (async () => {
          result = await journeys.configManagerImportJourneys(
            undefined,
            'alpha'
          );
        })()
      ).resolves.toBeUndefined();

      expect(result).toBe(false);
    }
  );

  test.each([
    ['a revoked proxy', () => Proxy.revocable({}, {}).proxy],
    ['null', () => null],
    ['a number', () => 7],
    [
      'an outcome whose error throws when it is read',
      () => ({
        id: 'alpha/x',
        get error() {
          throw new Error('error');
        },
      }),
    ],
  ])(
    'an outcome that is %s ends the push without an exception, and not with true',
    async (_what, make) => {
      pushJourneys.mockResolvedValue([make()]);

      let result;
      await expect(
        (async () => {
          result = await journeys.configManagerImportJourneys(
            undefined,
            'alpha'
          );
        })()
      ).resolves.toBeUndefined();

      expect(result).toBe(false);
    }
  );
});

describe('what a push does with the outcomes that it is given', () => {
  const noFile = (realm) => ({
    id: `${realm}/Login`,
    error: new FrodoError(
      'No file of the realm holds the object that was selected.'
    ),
  });
  const pushedOk = (realm, id) => ({ id: `${realm}/${id}` });

  test('a realm that holds no file of the named journey is no failure when another realm pushed it', async () => {
    pushJourneys.mockResolvedValue([
      noFile('alpha'),
      pushedOk('bravo', 'Login'),
      noFile('charlie'),
    ]);

    expect(await journeys.configManagerImportJourneys('Login')).toBe(true);

    expect(words()).not.toContain('No file of the realm');
    expect(words()).not.toContain('No journey files found to import.');
    expect(words()).not.toMatch(SUMMARY);
  });

  test.each([[false], [true]])(
    'no realm holds the journey: "No journey files found to import.", false, with --allow-failures %s',
    async (allowFailures) => {
      pushJourneys.mockResolvedValue([noFile('alpha'), noFile('bravo')]);

      expect(
        await journeys.configManagerImportJourneys(
          'Login',
          undefined,
          true,
          true,
          allowFailures
        )
      ).toBe(false);

      expect(words()).toContain('No journey files found to import.');
    }
  );

  test('an answer with no outcome at all is "No journey files found to import." too', async () => {
    pushJourneys.mockResolvedValue([]);

    expect(await journeys.configManagerImportJourneys()).toBe(false);
    expect(words()).toContain('No journey files found to import.');
  });

  // a push that names a journey and no realm looks in every realm folder: what cannot be used in a realm that does not hold it
  const fileOf = (realm, folder) =>
    `realms/${realm}/journeys/${folder}/${folder}.json`;
  const unusable = (realm, folder) => ({
    id: fileOf(realm, folder),
    error: new FrodoError(`Error processing ${fileOf(realm, folder)}`, [
      new FrodoError('The text is not valid JSON at position 2'),
    ]),
  });
  const warnings = () =>
    printed.filter((entry) => entry.type === 'warn').map((entry) => entry.text);
  const LEFT_ALONE =
    'the file cannot be used, and the journey that was named is in another realm, so this one is left alone';

  test('a file that cannot be used in a realm that does not hold the named journey is a warning once another realm pushed it', async () => {
    pushJourneys.mockResolvedValue([
      unusable('alpha', 'Broken'),
      pushedOk('bravo', 'Login'),
      noFile('charlie'),
    ]);

    expect(await journeys.configManagerImportJourneys('Login')).toBe(true);

    expect(warnings()).toEqual([
      `journeys '${fileOf('alpha', 'Broken')}': ${LEFT_ALONE}`,
    ]);
    expect(words()).not.toMatch(SUMMARY);
    expect(words()).not.toContain('not valid JSON');
  });

  test('the journey that was named fails in its realm: the run fails for it, and the file of another realm is still only a warning', async () => {
    pushJourneys.mockResolvedValue([
      unusable('alpha', 'Broken'),
      {
        id: 'bravo/Login',
        error: new FrodoError('Error processing bravo/Login', [
          new FrodoError('the tenant refused it'),
        ]),
      },
    ]);

    expect(await journeys.configManagerImportJourneys('Login')).toBe(false);

    expect(warnings()).toHaveLength(1);
    expect(words()).toContain('1 of 1 journey failed');
    expect(words()).toContain('bravo/Login');
  });

  test.each([
    ['no realm holds the journey', [unusable('alpha', 'Broken'), noFile('bravo')]],
    [
      'the journey is not named',
      [unusable('alpha', 'Broken'), pushedOk('bravo', 'Login')],
      null,
    ],
    [
      'the file is in the realm that holds the journey',
      [unusable('bravo', 'Broken'), pushedOk('bravo', 'Login')],
    ],
    [
      'the folder is the folder of the journey that was named (the copy in another realm cannot be pushed)',
      [unusable('alpha', 'Login'), pushedOk('bravo', 'Login')],
    ],
    [
      'the folder has a name that a pull cut and gave a checksum, which could be any journey',
      [unusable('alpha', `${'a'.repeat(100)}~0123abcd`), pushedOk('bravo', 'Login')],
    ],
    [
      'the failure is the failure of a whole realm, not the file of a folder',
      [
        {
          id: 'alpha',
          error: new FrodoError('Error reading the files of the realm alpha'),
        },
        pushedOk('bravo', 'Login'),
      ],
    ],
    [
      'the id of the failure only looks like a file (it is not below realms, or is no tree file)',
      [
        {
          id: 'alpha/journeys/Broken/Broken.json',
          error: new FrodoError('broken'),
        },
        {
          id: 'realms/alpha/journeys/Broken/notes.txt',
          error: new FrodoError('broken too'),
        },
        pushedOk('bravo', 'Login'),
      ],
    ],
  ])(
    'the failure of the file stays a failure: %s',
    async (_what, outcomes, name = 'Login') => {
      pushJourneys.mockResolvedValue(outcomes);
      // `null` is the push of every journey

      expect(await journeys.configManagerImportJourneys(name)).toBe(false);

      expect(warnings()).toEqual([]);
      expect(words()).toMatch(SUMMARY);
    }
  );

  test('a realm below another realm: the folder of the realm that holds the journey is the folder that it names, nothing else', async () => {
    pushJourneys.mockResolvedValue([
      unusable('parent/realms/child', 'Broken'),
      unusable('parent', 'Broken'),
      pushedOk('parent/realms/child', 'Login'),
    ]);

    expect(await journeys.configManagerImportJourneys('Login')).toBe(false);

    // the file of the realm that holds the journey fails; the file of the realm above it, which does not, is left alone
    expect(warnings()).toEqual([
      `journeys '${fileOf('parent', 'Broken')}': ${LEFT_ALONE}`,
    ]);
    expect(words()).toContain('1 of 2 journeys failed');
  });

  test.each([
    ['a realm whose name starts with the name of the realm that holds it', 'alphabeta', 'alpha'],
    ['a realm whose name ends the same, below a numbered one', 'parent2', 'parent'],
    ['a realm below the realm that holds the journey', 'parent/realms/child', 'parent'],
    ['a realm whose name is the other one and a dot', 'alpha.b', 'alpha'],
  ])(
    '%s is another realm: the realm of a file is the whole name of a realm folder, never the start of one',
    async (_what, other, holder) => {
      pushJourneys.mockResolvedValue([
        unusable(other, 'Broken'),
        pushedOk(holder, 'Login'),
      ]);

      expect(await journeys.configManagerImportJourneys('Login')).toBe(true);

      expect(warnings()).toEqual([
        `journeys '${fileOf(other, 'Broken')}': ${LEFT_ALONE}`,
      ]);
      expect(words()).not.toMatch(SUMMARY);
    }
  );

  test('a journey whose id ends with .json: the file of another journey that cannot be used is not taken for the journey that holds it', async () => {
    // the tree file `realms/alpha/journeys/x/x.json` ends with the id `x.json`, but it is the file of a folder and no journey was pushed
    pushJourneys.mockResolvedValue([unusable('alpha', 'x'), noFile('bravo')]);

    expect(await journeys.configManagerImportJourneys('x.json')).toBe(false);

    expect(warnings()).toEqual([]);
    expect(words()).toMatch(SUMMARY);
  });

  test('a push that names a journey and no realm holds it: the file that cannot be used is the failure, and --allow-failures does not forgive it', async () => {
    pushJourneys.mockResolvedValue([
      unusable('alpha', 'Broken'),
      noFile('bravo'),
    ]);

    expect(await journeys.configManagerImportJourneys('Login')).toBe(false);
    expect(words()).not.toContain('No journey files found to import.');
    expect(words()).toContain(fileOf('alpha', 'Broken'));

    printed = [];
    pushJourneys.mockResolvedValue([
      unusable('alpha', 'Broken'),
      noFile('bravo'),
    ]);

    expect(
      await journeys.configManagerImportJourneys('Login', undefined, true, true, true)
    ).toBe(false);
    expect(words()).toMatch(SUMMARY);
    expect(words()).not.toContain('The exit code stays 0');
  });

  test.each([
    ['a name with the characters of a pattern', 'a.b(c)+', 'aXbcc'],
    ['a name with a colon', 'Login:SSO', 'Login'],
    ['a name that leaves no file name', '..', 'x'],
  ])(
    '%s is looked for as it is: the files of other journeys are left alone',
    async (_what, name, other) => {
      pushJourneys.mockResolvedValue([
        unusable('alpha', 'Broken'),
        unusable('alpha', other),
        pushedOk('bravo', name),
      ]);

      expect(await journeys.configManagerImportJourneys(name)).toBe(true);

      expect(warnings()).toHaveLength(2);
      expect(words()).not.toMatch(SUMMARY);
    }
  );

  test('the folder that a pull gives the named journey is its folder, also when the name is written for a file system', async () => {
    pushJourneys.mockResolvedValue([
      unusable('alpha', 'a%3Fb'),
      pushedOk('bravo', 'a?b'),
    ]);

    expect(await journeys.configManagerImportJourneys('a?b')).toBe(false);

    expect(warnings()).toEqual([]);
    expect(words()).toMatch(SUMMARY);
  });

  const REQUIRES =
    'The journey requires the script abc, but no usable file of the scripts of its realm holds it.';
  // the library wraps the error of every journey that fails in a push: `Error processing <realm>/<id>` holds the cause
  const wrapped = (id, cause) => ({
    id,
    error: new FrodoError(`Error processing ${id}`, [cause]),
  });

  test('a journey that needs a file that no folder holds gets the advice after the cause, unless the dependencies are off: the error of a journey is wrapped by the library', async () => {
    const needs = () =>
      wrapped('alpha/Login', new FrodoError(REQUIRES, undefined, 'MISSING'));
    pushJourneys.mockResolvedValue([needs()]);

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );
    expect(printed.map((entry) => entry.text)).toContain(
      `Error importing journeys Error processing alpha/Login\n${REQUIRES}\nPull the dependency too, or push with --no-deps.`
    );
    expect(words()).toMatch(/1 of 1 journey failed/);
    // the summary names the cause, and the advice is no part of it
    expect(words()).toContain(`  - alpha/Login: ${REQUIRES}\n`.trimEnd());
    expect(words().split('Pull the dependency too').length - 1).toBe(1);

    printed = [];
    pushJourneys.mockResolvedValue([needs()]);
    expect(
      await journeys.configManagerImportJourneys('Login', 'alpha', false)
    ).toBe(false);
    expect(words()).toContain(REQUIRES);
    expect(words()).not.toContain('Pull the dependency too');
  });

  test('an error that is not wrapped gets the advice too, and the causes that it holds stay', async () => {
    const cause = new Error('below');
    pushJourneys.mockResolvedValue([
      {
        id: 'alpha/Login',
        error: new FrodoError(REQUIRES, [cause], 'MISSING'),
      },
    ]);

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );

    expect(words()).toContain(
      `${REQUIRES}\nPull the dependency too, or push with --no-deps.`
    );
    expect(words()).toContain('below');
  });

  test('a cause that is deep in the chain, or one of several causes, gets the advice; the other causes stay', async () => {
    const deep = new FrodoError('Error processing alpha/Login', [
      new FrodoError('Error importing the alpha realm journey Login', [
        new FrodoError('first'),
        new FrodoError(REQUIRES),
      ]),
    ]);
    pushJourneys.mockResolvedValue([{ id: 'alpha/Login', error: deep }]);

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );

    expect(words()).toContain('Pull the dependency too');
    expect(deep.originalErrors[0].originalErrors).toHaveLength(2);
  });

  test('a cause that a journey fails with for another reason gets no advice', async () => {
    pushJourneys.mockResolvedValue([
      wrapped(
        'alpha/Login',
        new FrodoError('the tenant refused it, and the journey requires care')
      ),
    ]);

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );
    expect(words()).not.toContain('Pull the dependency too');
  });

  test.each([
    [
      'a cause that is a revoked proxy',
      () => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        const error = new FrodoError('Error processing alpha/Login');
        error.originalErrors = [proxy];
        return error;
      },
    ],
    [
      'a list of causes whose getter throws',
      () => {
        const error = new FrodoError('Error processing alpha/Login');
        Object.defineProperty(error, 'originalErrors', {
          get() {
            throw new Error('get');
          },
        });
        return error;
      },
    ],
    [
      'a cause whose message only the prototype holds',
      () =>
        new FrodoError('Error processing alpha/Login', [
          Object.create({ message: REQUIRES }),
        ]),
    ],
    [
      'a chain that is deeper than the search goes',
      () => {
        let error = new FrodoError(REQUIRES);
        for (let level = 0; level < 8; level++) {
          error = new FrodoError(`level ${level}`, [error]);
        }
        return error;
      },
    ],
  ])(
    '%s is printed as it is, with no advice and no exception',
    async (_what, make) => {
      pushJourneys.mockResolvedValue([{ id: 'alpha/Login', error: make() }]);

      let result;
      await expect(
        (async () => {
          result = await journeys.configManagerImportJourneys('Login', 'alpha');
        })()
      ).resolves.toBeUndefined();

      expect(result).toBe(false);
      expect(words()).not.toContain('Pull the dependency too');
    }
  );

  test('an error whose message only the prototype holds, or that is no text, gets no advice and no exception', async () => {
    const odd = [
      { id: 'alpha/a', error: Object.create({ message: 'The journey requires the x' }) },
      { id: 'alpha/b', error: { message: 7 } },
      { id: 'alpha/c', error: 'The journey requires the script' },
    ];
    pushJourneys.mockResolvedValue(odd);

    let result;
    await expect(
      (async () => {
        result = await journeys.configManagerImportJourneys('x', 'alpha');
      })()
    ).resolves.toBeUndefined();

    expect(result).toBe(false);
    expect(words()).not.toContain('Pull the dependency too');
  });

  test('a failed journey does not hide the ones that were pushed, and --allow-failures keeps the summary and the true', async () => {
    pushJourneys.mockResolvedValue([
      pushedOk('alpha', 'One'),
      { id: 'alpha/Two', error: new FrodoError('the tenant refused it') },
      pushedOk('alpha', 'Three'),
    ]);

    expect(await journeys.configManagerImportJourneys(undefined, 'alpha')).toBe(
      false
    );
    expect(words()).toMatch(/1 of 3 journeys failed/);
    expect(words()).toContain('alpha/Two: the tenant refused it');

    printed = [];
    expect(
      await journeys.configManagerImportJourneys(
        undefined,
        'alpha',
        true,
        true,
        true
      )
    ).toBe(true);
    expect(words()).toMatch(/1 of 3 journeys failed/);
  });

  test('an id with a control character is written out in the summary', async () => {
    pushJourneys.mockResolvedValue([
      { id: 'alpha/a\u001b[31mb', error: new FrodoError('refused') },
    ]);

    expect(await journeys.configManagerImportJourneys(undefined, 'alpha')).toBe(
      false
    );

    const summary = printed.find((entry) => SUMMARY.test(entry.text));
    expect(summary.text).not.toContain('\u001b');
  });
});
