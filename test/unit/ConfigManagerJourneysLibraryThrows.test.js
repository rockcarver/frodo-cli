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

class FrodoError extends Error {
  constructor(message, originalErrors, code) {
    super(message);
    this.originalErrors = originalErrors;
    this.code = code;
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
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...Object.fromEntries(consoleNames.map((name) => [name, () => {}])),
  printMessage: (message, type) =>
    printed.push({ text: String(message), type }),
  printError: (error, message) =>
    printed.push({
      text: `${message ?? ''} ${error?.message ?? error}`.trim(),
      type: 'error',
    }),
}));

jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  realmList: async () => ['alpha'],
  safeFileName: (name) => name,
}));

const journeys =
  await import('../../src/configManagerOps/FrConfigJourneysOps.ts');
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

  test('a journey that needs a file that no folder holds gets the advice, unless the dependencies are off', async () => {
    const needs = {
      id: 'alpha/Login',
      error: new FrodoError(
        'The journey requires the script abc, but no usable file of the scripts of its realm holds it.',
        undefined,
        'MISSING'
      ),
    };
    pushJourneys.mockResolvedValue([needs]);

    expect(await journeys.configManagerImportJourneys('Login', 'alpha')).toBe(
      false
    );
    expect(words()).toContain(
      'Pull the dependency too, or push with --no-deps.'
    );
    expect(words()).toMatch(/1 of 1 journey failed/);

    printed = [];
    pushJourneys.mockResolvedValue([needs]);
    expect(
      await journeys.configManagerImportJourneys('Login', 'alpha', false)
    ).toBe(false);
    expect(words()).not.toContain('Pull the dependency too');
  });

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
