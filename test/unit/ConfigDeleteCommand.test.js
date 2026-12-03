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
    getHost: () => login.host,
    getRealm: () => login.realm,
    setRealm,
    getServiceAccountId: () => '',
    getAdminClientId: () => '',
    getUsername: () => '',
  },
}));
jest.unstable_mockModule('../../src/utils/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/ColorTheme', () => ({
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
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
}));
jest.unstable_mockModule('../../src/utils/FrConfig', () => ({ realmList }));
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

const messages = () =>
  printMessage.mock.calls.map(([text]) => String(text)).join('\n');

/** Runs the action with these option values and operands; resolves to the exit code. */
async function run(options, [host, realm] = ['matrix', undefined]) {
  process.exitCode = 0;
  const program = (
    await import('../../src/cli/config/config-delete.ts')
  ).default();
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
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

  test('--reset is not available yet', async () => {
    expect(await run({ all: true, reset: true })).toBe(1);

    expect(messages()).toContain('--reset is not available yet');
    expect(getTokens).not.toHaveBeenCalled();
  });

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
