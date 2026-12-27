import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';
import { Command } from 'commander';

/**
 * The action of `frodo config delete` (src/cli/config/config-delete.ts) with the
 * login, the guard, the runner and the library replaced by mocks: the order of
 * what is refused before the login and what after it, what a run that cannot name
 * the identity it logs in as does, that the plan before the question is made from
 * the same request as the run, that the footer of the question names the scope
 * of this run, and the exit code. What a run sends to a tenant is in
 * ConfigDeleteFakeTenant.test.js, and the terminal in ConfigDeleteGuard.pty.test.js.
 */
const getTokens = jest.fn();
const printMessage = jest.fn();
const checkBulkDelete = jest.fn();
const confirmBulkDelete = jest.fn();
const runConfigDelete = jest.fn();
const resolveSelf = jest.fn();
const realmList = jest.fn();
const setRealm = jest.fn();
const login = {
  deployment: 'cloud',
  host: 'https://openam-matrix.example.com/am',
  realm: 'alpha',
  /** What the login found about Identity Governance; undefined is not found out. */
  isIGA: undefined,
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    utils: {
      constants: {
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
        DEFAULT_REALM_KEY: '__default__realm__',
      },
    },
  },
  state: {
    getDeploymentType: () => login.deployment,
    getIsIGA: () => login.isIGA,
    getHost: () => login.host,
    getRealm: () => login.realm,
    setRealm,
    getServiceAccountId: () => '',
    getAdminClientId: () => '',
    getUsername: () => '',
  },
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  debugMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));
jest.unstable_mockModule('../../src/utils/interactive/NavigationMenu', () => ({
  renderFramedBox: () => '',
}));
jest.unstable_mockModule('../../src/utils/interactive/TerminalWidth', () => ({
  terminalFrameWidth: () => 80,
}));

// the pure functions of the runner module stay real, the run itself is a mock
const realOps = await import('../../src/ops/ConfigDeleteOps.ts');
jest.unstable_mockModule('../../src/ops/ConfigDeleteOps', () => ({
  ...realOps,
  runConfigDelete,
}));
const realSelf = await import('../../src/ops/ConfigDeleteSelf.ts');
jest.unstable_mockModule('../../src/ops/ConfigDeleteSelf', () => ({
  ...realSelf,
  resolveSelf,
}));
jest.unstable_mockModule('../../src/ops/ConfigDeleteStepRuns', () => ({
  STEP_RUNS: {},
  PRESET_CHECKS: {},
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({ realmList }));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(name) {
      super(name);
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    realmPickerOnlyWith() {
      return this;
    }
    withStability() {
      return this;
    }
    multiOp() {
      return this.option('--allow-failures');
    }
  },
}));

const { INCLUDE_NAMES } = await import('../../src/ops/ConfigDeleteInclude.ts');
/** The sentence that a refusal of a name ends with: the names, in the order of the list. */
const TAKES = `The names it takes: ${INCLUDE_NAMES.join(', ')}.`;

const messages = () =>
  printMessage.mock.calls.map(([text]) => String(text)).join('\n');

/** An option value that commander has not set: the options of the action do not have the property at all. */
const ABSENT = Symbol('absent');

/** Runs the action with these option values and operands; resolves to the exit code. */
async function run(options, [host, realm] = ['matrix', undefined]) {
  process.exitCode = 0;
  const program = (
    await import('../../src/cli/config/config-delete.ts')
  ).default();
  for (const [key, value] of Object.entries(options)) {
    if (value === ABSENT) delete program._optionValues[key];
    else program.setOptionValue(key, value);
  }
  await program._actionHandler.call(program, [
    host,
    realm,
    undefined,
    undefined,
  ]);
  const exitCode = process.exitCode;
  process.exitCode = 0;
  return exitCode;
}

const order = (mock) => mock.mock.invocationCallOrder[0];

beforeEach(() => {
  jest.resetAllMocks();
  login.deployment = 'cloud';
  login.realm = 'alpha';
  login.isIGA = undefined;
  getTokens.mockResolvedValue(true);
  checkBulkDelete.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  runConfigDelete.mockResolvedValue({ ok: true, steps: 22 });
  resolveSelf.mockReturnValue([{ category: 'service account', id: 'sa-1' }]);
  realmList.mockResolvedValue(['/', 'alpha', 'bravo']);
});

describe('what is refused before the login', () => {
  test('a word of a removed command in the place of the host names the command that replaces it, and says what to do for a host of that name', async () => {
    expect(await run({ all: true }, ['journeys'])).toBe(1);

    expect(messages()).toContain("'journeys' is the name of a removed command");
    expect(messages()).toContain('frodo journey delete');
    expect(messages()).toContain('give its full URL');
    expect(getTokens).not.toHaveBeenCalled();
  });

  test('a realm after the host without --realm-only is refused: it would delete more than was typed', async () => {
    expect(await run({ all: true }, ['matrix', 'alpha'])).toBe(1);

    expect(messages()).toContain(
      "The realm 'alpha' limits nothing without --realm-only"
    );
    expect(getTokens).not.toHaveBeenCalled();
  });

  test.each([['/'], ['//'], ['__default__realm__'], [undefined]])(
    'the realm %j after the host is the placeholder it is, or none: the run goes on',
    async (realm) => {
      expect(await run({ all: true, yes: true }, ['matrix', realm])).toBe(0);

      expect(messages()).not.toContain('limits nothing');
      expect(getTokens).toHaveBeenCalled();
    }
  );

  test('a run that nobody can be asked about is refused by the guard before the login, which names -d/--dry-run', async () => {
    checkBulkDelete.mockReturnValue(false);

    expect(await run({ all: true })).toBe(1);

    expect(checkBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({ dryRunOption: '-d/--dry-run' })
    );
    expect(getTokens).not.toHaveBeenCalled();
    expect(order(checkBulkDelete)).toBeLessThan(order(getTokens) ?? Infinity);
  });
});

describe('what is refused after the login and before anything is deleted', () => {
  const nothingDeleted = () => {
    expect(runConfigDelete).not.toHaveBeenCalled();
    expect(confirmBulkDelete).not.toHaveBeenCalled();
  };

  test('a failed login stops the run', async () => {
    getTokens.mockResolvedValue(false);

    expect(await run({ all: true, yes: true })).toBe(1);

    expect(resolveSelf).not.toHaveBeenCalled();
    nothingDeleted();
  });

  test('a run that cannot name the identity it logs in as does not start: it is refused, nothing is asked and nothing is deleted', async () => {
    resolveSelf.mockReturnValue([]);

    expect(await run({ all: true, yes: true })).toBe(1);

    expect(messages()).toContain(
      'The identity this run logs in as could not be determined'
    );
    expect(messages()).toContain('Nothing was deleted.');
    // the identity is looked for after the login, and before the realms are read
    expect(order(getTokens)).toBeLessThan(order(resolveSelf));
    expect(realmList).not.toHaveBeenCalled();
    nothingDeleted();
  });

  test('a deployment type that the command does not know is refused', async () => {
    login.deployment = 'idm';

    expect(await run({ all: true, yes: true })).toBe(1);

    expect(messages()).toContain("The deployment type 'idm' is not supported");
    nothingDeleted();
  });

  test('realms that cannot be read stop the run, and it says that nothing was deleted', async () => {
    realmList.mockRejectedValue(new Error('no realms'));

    expect(await run({ all: true, yes: true })).toBe(1);

    expect(messages()).toContain('Nothing was deleted.');
    nothingDeleted();
  });

  test.each([
    ['--yes', { yes: true }, undefined],
    ['--dry-run', { dryRun: true }, undefined],
    ['--global-only', { yes: true, globalOnly: true }, undefined],
    ['--realm-only /', { yes: true, realmOnly: true }, '/'],
  ])(
    'an empty list of realms stops the run (%s): every tenant has the root realm, so it is not the list, and the tenant configuration is not deleted alone',
    async (_what, options, realm) => {
      realmList.mockResolvedValue([]);

      expect(await run({ all: true, ...options }, ['matrix', realm])).toBe(1);

      expect(messages()).toContain('empty list of realms');
      expect(messages()).toContain('Nothing was deleted.');
      nothingDeleted();
    }
  );

  test('a list with the root realm only is a list: the run goes on with no realm to visit', async () => {
    realmList.mockResolvedValue(['/']);

    expect(await run({ all: true, yes: true })).toBe(0);

    expect(runConfigDelete.mock.calls.at(-1)[0].realms).toEqual([]);
  });

  test('a realm that the tenant does not have is refused with --realm-only', async () => {
    expect(
      await run({ all: true, yes: true, realmOnly: true }, ['matrix', 'nope'])
    ).toBe(1);

    expect(messages()).toContain("Realm 'nope' was not found");
    nothingDeleted();
  });
});

describe('the plan before the question and the run', () => {
  /** What the run was called with, and what the plan before the question was. */
  async function both(options, operands) {
    expect(await run(options, operands)).toBe(0);
    const [{ showPlan, typed, what, warning }] =
      confirmBulkDelete.mock.calls.at(-1);
    const runRequest = runConfigDelete.mock.calls.at(-1)[0];
    runConfigDelete.mockClear();
    await showPlan();
    const planRequest = runConfigDelete.mock.calls[0][0];
    return { runRequest, planRequest, typed, what, warning };
  }

  test.each([
    ['all', {}, undefined],
    ['--static', { static: true }, undefined],
    ['--dynamic', { dynamic: true }, undefined],
    ['--global-only', { globalOnly: true }, undefined],
    ['--realm-only alpha', { realmOnly: true }, 'alpha'],
    ['--static --realm-only bravo', { static: true, realmOnly: true }, 'bravo'],
  ])(
    '%s: the plan is made from the request of the run, and only the dry run differs',
    async (_scope, options, realm) => {
      const { runRequest, planRequest } = await both(
        { all: true, ...options },
        ['matrix', realm]
      );

      expect(planRequest.dryRun).toBe(true);
      expect(runRequest.dryRun).toBe(false);
      expect({ ...planRequest, dryRun: false }).toEqual(runRequest);
    }
  );

  test('--realm-only alpha plans and runs alpha only, --global-only no realm', async () => {
    const one = await both({ all: true, realmOnly: true }, ['matrix', 'alpha']);
    expect(one.runRequest.realms).toEqual(['alpha']);
    const none = await both({ all: true, globalOnly: true });
    expect(none.runRequest.realms).toEqual([]);
    const everything = await both({ all: true });
    expect(everything.runRequest.realms).toEqual(['alpha', 'bravo']);
  });

  test('the question asks for the host name, and its footer is the command of this run: two scopes, two footers', async () => {
    const whole = await both({ all: true });
    const scoped = await both(
      { all: true, static: true, realmOnly: true, force: true },
      ['matrix', 'alpha']
    );

    expect(whole.typed.phrase).toBe('openam-matrix.example.com');
    expect(whole.typed.preview).toBe('frodo config delete --all --yes matrix');
    expect(scoped.typed.phrase).toBe('openam-matrix.example.com');
    expect(scoped.typed.preview).toBe(
      'frodo config delete --all --static --realm-only --force --yes matrix alpha'
    );
    expect(scoped.typed.preview).not.toBe(whole.typed.preview);
  });

  test('the identity is in the request, and the question warns that the list of what is spared is incomplete', async () => {
    const { runRequest, warning, what } = await both({ all: true });

    expect(runRequest.self).toEqual([
      { category: 'service account', id: 'sa-1' },
    ]);
    expect(runRequest.host).toBe('openam-matrix.example.com');
    expect(runRequest.deployment).toBe('cloud');
    expect(warning).toContain('INCOMPLETE');
    expect(what).toContain('openam-matrix.example.com');
  });

  test.each([
    ['the whole tenant', {}, undefined],
    ['--static --realm-only alpha', { static: true, realmOnly: true }, 'alpha'],
    ['--global-only', { globalOnly: true }, undefined],
  ])(
    'the question of %s says what it deletes: the configuration in the plan above, never everything',
    async (_scope, options, realm) => {
      const { typed } = await both({ all: true, ...options }, [
        'matrix',
        realm,
      ]);

      expect(typed.message).toBe(
        'Type the host name to delete the configuration in the plan above: openam-matrix.example.com'
      );
      expect(typed.message).not.toContain('everything');
      expect(typed.hint).toContain('the configuration in the plan above');
    }
  );
});

describe('the question and the exit code', () => {
  test('a question that is answered no deletes nothing and exits 1', async () => {
    confirmBulkDelete.mockResolvedValue(false);

    expect(await run({ all: true })).toBe(1);

    expect(runConfigDelete).not.toHaveBeenCalled();
  });

  test('the run answers the exit code: failed is 1, well is 0', async () => {
    runConfigDelete.mockResolvedValue({ ok: false, steps: 22 });
    expect(await run({ all: true, yes: true })).toBe(1);
    runConfigDelete.mockResolvedValue({ ok: true, steps: 22 });
    expect(await run({ all: true, yes: true })).toBe(0);
  });

  test.each([
    [true, true],
    [undefined, true],
    [false, false],
  ])(
    'where the login says IGA is %s, the run is asked to name its items in the line of what is never touched: %s',
    async (isIGA, expected) => {
      login.isIGA = isIGA;

      await run({ all: true, yes: true });

      expect(runConfigDelete.mock.calls.at(-1)[0].iga).toBe(expected);
    }
  );

  test('--allow-failures, --force and -d reach the run', async () => {
    await run({ all: true, yes: true, allowFailures: true, force: true });
    expect(runConfigDelete.mock.calls.at(-1)[0]).toMatchObject({
      allowFailures: true,
      force: true,
      dryRun: false,
    });
    await run({ all: true, dryRun: true });
    expect(runConfigDelete.mock.calls.at(-1)[0]).toMatchObject({
      allowFailures: false,
      force: false,
      dryRun: true,
    });
  });
});

describe('--include: what is refused before the login', () => {
  test.each([
    ['a name that is not taken', ['reset']],
    ['an empty value', ['']],
    ['a good name and a bad one', ['secrets', 'bogus']],
    ['a hostile key', ['__proto__']],
    ['a value that is not text', [1]],
    ['a hole', new Array(1)],
    ['a text instead of a list', 'secrets'],
  ])(
    '%s: exit 1, the names it takes are said, nothing was deleted, and the login never happens',
    async (_what, include) => {
      expect(await run({ all: true, yes: true, include })).toBe(1);

      expect(messages()).toContain(TAKES);
      expect(messages()).toContain('Nothing was deleted.');
      expect(getTokens).not.toHaveBeenCalled();
      expect(realmList).not.toHaveBeenCalled();
      expect(confirmBulkDelete).not.toHaveBeenCalled();
      expect(runConfigDelete).not.toHaveBeenCalled();
    }
  );

  test('a refusal is said as an error, and does not repeat what was typed', async () => {
    expect(await run({ all: true, yes: true, include: ['conn --yes'] })).toBe(
      1
    );

    expect(printMessage).toHaveBeenCalledWith(
      expect.stringContaining('does not take that name'),
      'error'
    );
    expect(messages()).not.toContain('conn --yes');
  });

  test('--allow-failures does not forgive a refusal of a name: it forgives failed deletes only, so the exit is 1', async () => {
    expect(
      await run({
        all: true,
        yes: true,
        allowFailures: true,
        include: ['bogus'],
      })
    ).toBe(1);

    expect(getTokens).not.toHaveBeenCalled();
    expect(runConfigDelete).not.toHaveBeenCalled();
  });

  test('the refusal comes with -d as with -y, and even when the guard would refuse the run too', async () => {
    checkBulkDelete.mockReturnValue(false);

    expect(await run({ all: true, dryRun: true, include: ['bogus'] })).toBe(1);

    // the names are checked first: the person is told about the option before the guard speaks
    expect(messages()).toContain(TAKES);
    expect(checkBulkDelete).not.toHaveBeenCalled();
    expect(getTokens).not.toHaveBeenCalled();
  });
});

describe('--include: what a good name does', () => {
  /** The same as the `both` of the plan and the run: the request of the run, of the plan, and the question. */
  async function bothWith(options, operands) {
    expect(await run(options, operands)).toBe(0);
    const [{ showPlan, typed, warning }] = confirmBulkDelete.mock.calls.at(-1);
    const runRequest = runConfigDelete.mock.calls.at(-1)[0];
    runConfigDelete.mockClear();
    await showPlan();
    const planRequest = runConfigDelete.mock.calls[0][0];
    return { runRequest, planRequest, typed, warning };
  }

  test('without the option the request includes nothing, and the question and the footer name no secret', async () => {
    const { runRequest, planRequest, typed, warning } = await bothWith({
      all: true,
    });

    expect([...runRequest.include]).toEqual([]);
    expect([...planRequest.include]).toEqual([]);
    expect(typed.preview).toBe('frodo config delete --all --yes matrix');
    expect(warning).not.toMatch(/secret/i);
    expect(warning).toContain('ESV variables');
  });

  test('with the name the run and the plan before the question both include it, the question names the secrets, and the footer has the name', async () => {
    const { runRequest, planRequest, typed, warning } = await bothWith({
      all: true,
      include: ['secrets'],
    });

    expect([...runRequest.include]).toEqual(['secrets']);
    expect({ ...planRequest, dryRun: false }).toEqual(runRequest);
    expect(typed.preview).toBe(
      'frodo config delete --all --include secrets --yes matrix'
    );
    expect(warning).toContain(
      'The values of ESV secrets and variables cannot be recovered'
    );
  });

  test('a name that was typed twice counts once: in the request and in the footer', async () => {
    const { runRequest, typed } = await bothWith({
      all: true,
      include: ['secrets', 'secrets'],
    });

    expect([...runRequest.include]).toEqual(['secrets']);
    expect(typed.preview.match(/--include/g)).toHaveLength(1);
  });

  test('with the name of the log exporters the run and the plan include them without --reset, and the footer has the name', async () => {
    const { runRequest, planRequest, typed, warning } = await bothWith({
      all: true,
      include: ['telemetry'],
    });

    expect([...runRequest.include]).toEqual(['telemetry']);
    expect({ ...planRequest, dryRun: false }).toEqual(runRequest);
    expect(typed.preview).toBe(
      'frodo config delete --all --include telemetry --yes matrix'
    );
    expect(warning).not.toMatch(/secret/i);
  });

  test('--static with the name: no secret in the question, and the footer is what was typed, so that a copy does the same', async () => {
    const { warning, typed, runRequest } = await bothWith({
      all: true,
      static: true,
      include: ['secrets'],
    });

    expect(warning).not.toMatch(/secret|variable/i);
    expect(typed.preview).toBe(
      'frodo config delete --all --static --include secrets --yes matrix'
    );
    expect([...runRequest.include]).toEqual(['secrets']);
  });

  test('the option is checked once, before the guard: a good name changes neither the guard nor the exit code', async () => {
    expect(await run({ all: true, yes: true, include: ['secrets'] })).toBe(0);

    expect(checkBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({ dryRunOption: '-d/--dry-run' })
    );
    expect(getTokens).toHaveBeenCalled();
    expect(runConfigDelete).toHaveBeenCalled();
  });

  test('a polluted Object.prototype is not the option: nothing is included when it was not given, and no word is in the footer', async () => {
    Object.defineProperty(Object.prototype, 'include', {
      value: ['secrets'],
      configurable: true,
      writable: true,
      enumerable: false,
    });
    let answers;
    try {
      // commander gives the option a list as its default, so the property is
      // there; the action reads it as an own property all the same
      answers = await bothWith({ all: true, include: ABSENT });
    } finally {
      delete Object.prototype.include;
    }

    expect([...answers.runRequest.include]).toEqual([]);
    expect(answers.typed.preview).toBe(
      'frodo config delete --all --yes matrix'
    );
    expect(answers.warning).not.toMatch(/secrets/i);
  });
});

describe('--include: the option itself', () => {
  /** Parses a real command line with the commander of the command, and runs the action. */
  async function parse(argv) {
    process.exitCode = 0;
    const program = (
      await import('../../src/cli/config/config-delete.ts')
    ).default();
    program.exitOverride();
    await program.parseAsync(argv, { from: 'user' });
    const exitCode = process.exitCode;
    process.exitCode = 0;
    return { exitCode, program };
  }

  test('it takes one value for each use, and the operand after it is still the host: it never swallows what follows', async () => {
    const { exitCode } = await parse([
      '--all',
      '--include',
      'secrets',
      'matrix',
    ]);

    expect(exitCode).toBe(0);
    const [{ typed }] = confirmBulkDelete.mock.calls.at(-1);
    expect(typed.preview).toBe(
      'frodo config delete --all --include secrets --yes matrix'
    );
    expect([...runConfigDelete.mock.calls.at(-1)[0].include]).toEqual([
      'secrets',
    ]);
  });

  test('it can be repeated, and what was repeated counts once', async () => {
    const { exitCode } = await parse([
      '--include',
      'secrets',
      '--all',
      '--include',
      'secrets',
      'matrix',
    ]);

    expect(exitCode).toBe(0);
    expect([...runConfigDelete.mock.calls.at(-1)[0].include]).toEqual([
      'secrets',
    ]);
  });

  test.each([
    ['a good name and a bad one', ['secrets', 'bogus']],
    ['a bad name and a good one', ['bogus', 'secrets']],
    ['a good, a bad and a good one', ['secrets', 'bogus', 'secrets']],
  ])(
    'a repeated use is a list of the values, and an unknown one in it is refused before the login, whatever its place (%s)',
    async (_what, names) => {
      const { exitCode } = await parse([
        '--all',
        ...names.flatMap((name) => ['--include', name]),
        'matrix',
      ]);

      expect(exitCode).toBe(1);
      expect(getTokens).not.toHaveBeenCalled();
      expect(runConfigDelete).not.toHaveBeenCalled();
      expect(messages()).toContain('does not take that name');
    }
  );

  test('every use is kept, in the order given: the list of three has three', async () => {
    const { program } = await parse([
      '--all',
      '--include',
      'secrets',
      '--include',
      'secrets',
      '--include',
      'secrets',
      'matrix',
    ]);

    expect(program.getOptionValue('include')).toEqual([
      'secrets',
      'secrets',
      'secrets',
    ]);
  });

  test('an empty value is refused before the login, and the host that follows it is not taken for a name', async () => {
    const { exitCode } = await parse(['--all', '--include', '', 'matrix']);

    expect(exitCode).toBe(1);
    expect(messages()).toContain('needs a name');
    expect(getTokens).not.toHaveBeenCalled();
  });

  test('the value of one command line is not the value of the next: each parse starts empty', async () => {
    await parse(['--all', '--include', 'secrets', 'matrix']);
    runConfigDelete.mockClear();

    await parse(['--all', 'matrix']);

    expect([...runConfigDelete.mock.calls.at(-1)[0].include]).toEqual([]);
  });

  describe('is never saved as a default', () => {
    let home;
    let store;

    beforeEach(async () => {
      store = await import('../../src/utils/interactive/DefaultsStore.ts');
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-include-defaults-'));
      store.setDefaultsBaseDirForTests(home);
    });

    afterEach(() => {
      store.setDefaultsBaseDirForTests(undefined);
      fs.rmSync(home, { recursive: true, force: true });
    });

    const commandOf = async () =>
      (await import('../../src/cli/config/config-delete.ts')).default();

    test('the option is marked, so that the editor does not offer to save it', async () => {
      const program = await commandOf();
      const option = program.options.find((o) => o.long === '--include');

      expect(store.isNeverSavedOption(option)).toBe(true);
    });

    test('a save that holds it writes the other options and not this one', async () => {
      const program = await commandOf();

      const written = store.saveCommandDefaults(program, {
        include: ['secrets'],
        dynamic: true,
      });

      expect(written).toEqual(['dynamic']);
      expect(store.readDefaultsStore()[store.commandStoreKey(program)]).toEqual(
        {
          dynamic: true,
        }
      );
    });

    test('a default that an older file holds is not applied', async () => {
      const program = await commandOf();
      store.writeDefaultsStore({
        [store.commandStoreKey(program)]: {
          include: ['secrets'],
          dynamic: true,
        },
      });

      expect(store.applicableCommandDefaults(program)).toEqual({
        dynamic: true,
      });
    });
  });
});

describe('--reset: what is refused, and what a good use does', () => {
  /** The request of the run, of the plan, and the question, as `both` of the plan and the run. */
  async function bothReset(options, operands) {
    expect(await run(options, operands)).toBe(0);
    const [{ showPlan, typed, warning }] = confirmBulkDelete.mock.calls.at(-1);
    const runRequest = runConfigDelete.mock.calls.at(-1)[0];
    runConfigDelete.mockClear();
    await showPlan();
    const planRequest = runConfigDelete.mock.calls[0][0];
    return { runRequest, planRequest, typed, warning };
  }

  /** Parses a real command line with the commander of the command, and runs the action. */
  async function parse(argv) {
    process.exitCode = 0;
    const program = (
      await import('../../src/cli/config/config-delete.ts')
    ).default();
    program.exitOverride();
    await program.parseAsync(argv, { from: 'user' });
    const exitCode = process.exitCode;
    process.exitCode = 0;
    return { exitCode, program };
  }

  test('without --reset the request does not reset, and with it the run and the plan before the question both reset', async () => {
    const without = await bothReset({ all: true });
    const withIt = await bothReset({ all: true, reset: true });

    expect(without.runRequest.reset).toBe(false);
    expect(withIt.runRequest.reset).toBe(true);
    expect(withIt.planRequest.reset).toBe(true);
    expect({ ...withIt.planRequest, dryRun: false }).toEqual(withIt.runRequest);
  });

  test.each([['yes'], [1], ['true'], [{}], [[true]]])(
    'a --reset that is %j and not true is no --reset: the request does not reset',
    async (reset) => {
      const { runRequest } = await bothReset({ all: true, reset });

      expect(runRequest.reset).toBe(false);
    }
  );

  test('the footer of the question has --reset, so that a copy resets what the plan shows', async () => {
    const { typed } = await bothReset({ all: true, reset: true });

    expect(typed.preview).toBe(
      'frodo config delete --all --reset --yes matrix'
    );
  });

  test('--reset is not refused early any more: the login happens and the run is asked for', async () => {
    expect(await run({ all: true, yes: true, reset: true })).toBe(0);

    expect(getTokens).toHaveBeenCalled();
    expect(runConfigDelete).toHaveBeenCalled();
    expect(messages()).not.toContain('not available yet');
  });

  test.each([
    ['classic', { yes: true }],
    ['forgeops', { yes: true }],
    ['classic', { dryRun: true }],
    ['forgeops', { dryRun: true }],
  ])(
    '--reset on a %s deployment is refused after the login and before anything else, also in a plan (%j): exit 1, nothing is asked, nothing is deleted',
    async (deployment, options) => {
      login.deployment = deployment;

      expect(await run({ all: true, reset: true, ...options })).toBe(1);

      expect(getTokens).toHaveBeenCalled();
      expect(messages()).toContain(
        `--reset is offered on Identity Cloud only for now, and this is a ${deployment} deployment. Nothing was deleted.`
      );
      // nothing that is done after the refusal has been done
      expect(resolveSelf).not.toHaveBeenCalled();
      expect(realmList).not.toHaveBeenCalled();
      expect(confirmBulkDelete).not.toHaveBeenCalled();
      expect(runConfigDelete).not.toHaveBeenCalled();
    }
  );

  test.each([['classic'], ['forgeops']])(
    'a %s deployment without --reset is not refused: only the option is',
    async (deployment) => {
      login.deployment = deployment;

      expect(await run({ all: true, yes: true })).toBe(0);

      expect(runConfigDelete).toHaveBeenCalled();
    }
  );

  test('--allow-failures does not forgive the refusal of --reset on another deployment', async () => {
    login.deployment = 'classic';

    expect(
      await run({ all: true, yes: true, reset: true, allowFailures: true })
    ).toBe(1);

    expect(runConfigDelete).not.toHaveBeenCalled();
  });

  test('a guarded type without --reset is refused before the login: nothing is sent, and the refusal says what is needed', async () => {
    expect(await run({ all: true, yes: true, include: ['audit'] })).toBe(1);

    expect(messages()).toContain('--include audit needs --reset');
    expect(messages()).toContain('Nothing was deleted.');
    expect(getTokens).not.toHaveBeenCalled();
    expect(realmList).not.toHaveBeenCalled();
    expect(runConfigDelete).not.toHaveBeenCalled();
  });

  test('a guarded type with --reset is included, in the run and in the plan, and the footer has both words', async () => {
    const { runRequest, planRequest, typed } = await bothReset({
      all: true,
      reset: true,
      include: ['audit', 'secrets', 'audit'],
    });

    expect([...runRequest.include]).toEqual(['secrets', 'audit']);
    expect({ ...planRequest, dryRun: false }).toEqual(runRequest);
    expect(typed.preview).toBe(
      'frodo config delete --all --reset --include secrets --include audit --yes matrix'
    );
  });

  test.each([['csp'], ['password-policy']])(
    'the guarded type %s is refused without --reset and included with it',
    async (type) => {
      expect(await run({ all: true, yes: true, include: [type] })).toBe(1);
      expect(messages()).toContain(`--include ${type} needs --reset`);
      expect(getTokens).not.toHaveBeenCalled();

      const { runRequest, typed } = await bothReset({
        all: true,
        reset: true,
        include: [type],
      });
      expect([...runRequest.include]).toEqual([type]);
      expect(typed.preview).toBe(
        `frodo config delete --all --reset --include ${type} --yes matrix`
      );
    }
  );

  test.each([['kba'], ['cors'], ['ui-config']])(
    'the name of the safe type %s is refused before the login, with or without --reset, and the refusal says that --reset alone resets it',
    async (type) => {
      for (const reset of [true, ABSENT]) {
        getTokens.mockClear();
        expect(
          await run({ all: true, yes: true, reset, include: [type] })
        ).toBe(1);

        expect(messages()).toContain(`--include does not take ${type}`);
        expect(messages()).toContain('--reset alone resets it');
        expect(getTokens).not.toHaveBeenCalled();
      }
    }
  );

  test('the refusal of a name comes before the guard and the login, with --reset as without, and --allow-failures does not forgive it', async () => {
    checkBulkDelete.mockReturnValue(false);

    expect(
      await run({
        all: true,
        dryRun: true,
        reset: true,
        allowFailures: true,
        include: ['kba'],
      })
    ).toBe(1);

    expect(checkBulkDelete).not.toHaveBeenCalled();
    expect(getTokens).not.toHaveBeenCalled();
  });

  test('--force and --reset together are accepted: no option conflicts with the other, and both reach the run', async () => {
    const { exitCode, program } = await parse([
      '--all',
      '--reset',
      '--force',
      'matrix',
    ]);

    expect(exitCode).toBe(0);
    expect(runConfigDelete.mock.calls.at(-1)[0]).toMatchObject({
      reset: true,
      force: true,
    });
    for (const long of ['--reset', '--force']) {
      const option = program.options.find((o) => o.long === long);
      expect(option.conflictsWith).toEqual([]);
    }
    expect(
      program.options.find((o) => o.long === '--reset').description
    ).not.toMatch(/cannot be used with/i);
    expect(
      program.options.find((o) => o.long === '--force').description
    ).not.toMatch(/cannot be used with/i);
  });

  test('--reset is long only and takes no value, so the host after it is still the host', async () => {
    const { exitCode, program } = await parse(['--all', '--reset', 'matrix']);

    expect(exitCode).toBe(0);
    const option = program.options.find((o) => o.long === '--reset');
    expect(option.short).toBeUndefined();
    expect(option.required || option.optional).toBeFalsy();
    const [{ typed }] = confirmBulkDelete.mock.calls.at(-1);
    expect(typed.preview).toBe(
      'frodo config delete --all --reset --yes matrix'
    );
  });

  test('a polluted Object.prototype is not the option: nothing is reset when it was not given, and no word is in the footer', async () => {
    Object.defineProperty(Object.prototype, 'reset', {
      value: true,
      configurable: true,
      writable: true,
      enumerable: false,
    });
    let answers;
    try {
      answers = await bothReset({ all: true, reset: ABSENT });
    } finally {
      delete Object.prototype.reset;
    }

    expect(answers.runRequest.reset).toBe(false);
    expect(answers.typed.preview).toBe(
      'frodo config delete --all --yes matrix'
    );
  });

  test('a polluted Object.prototype is no --reset for the check of the names: a guarded type stays refused', async () => {
    Object.defineProperty(Object.prototype, 'reset', {
      value: true,
      configurable: true,
      writable: true,
      enumerable: false,
    });
    let exitCode;
    try {
      exitCode = await run({
        all: true,
        yes: true,
        reset: ABSENT,
        include: ['audit'],
      });
    } finally {
      delete Object.prototype.reset;
    }

    expect(exitCode).toBe(1);
    expect(messages()).toContain('--include audit needs --reset');
  });

  describe('is never saved as a default', () => {
    let home;
    let store;

    beforeEach(async () => {
      store = await import('../../src/utils/interactive/DefaultsStore.ts');
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-reset-defaults-'));
      store.setDefaultsBaseDirForTests(home);
    });

    afterEach(() => {
      store.setDefaultsBaseDirForTests(undefined);
      fs.rmSync(home, { recursive: true, force: true });
    });

    const commandOf = async () =>
      (await import('../../src/cli/config/config-delete.ts')).default();

    test('the option is marked, so that the editor does not offer to save it', async () => {
      const program = await commandOf();
      const option = program.options.find((o) => o.long === '--reset');

      expect(store.isNeverSavedOption(option)).toBe(true);
    });

    test('a save that holds it writes the other options and not this one', async () => {
      const program = await commandOf();

      const written = store.saveCommandDefaults(program, {
        reset: true,
        dynamic: true,
      });

      expect(written).toEqual(['dynamic']);
    });

    test('a default that an older file holds is not applied', async () => {
      const program = await commandOf();
      store.writeDefaultsStore({
        [store.commandStoreKey(program)]: { reset: true, dynamic: true },
      });

      expect(store.applicableCommandDefaults(program)).toEqual({
        dynamic: true,
      });
    });
  });
});
