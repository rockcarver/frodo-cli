import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Command } from 'commander';

/**
 * The command `frodo app delete`: what the command line does before an
 * operation runs. It adds the shared `--allow-failures` option (`.multiOp()`),
 * runs for Cloud and ForgeOps, refuses a delete of all applications that
 * nobody can be asked about before it logs in (naming `-y/--yes` and
 * `--dry-run`: asks first, see
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * many operations, see https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md;
 * the exit code, see https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md), asks before `-a` deletes
 * anything, shows the plan first, never asks for one named application and
 * hands the name or id, the realm of the login, the dry run and
 * `--allow-failures` to the delete of applications. Only `-a`
 * takes the branch that deletes all: a pick that found nothing deletes
 * nothing. `--no-deep` keeps the delete of the record alone that the command
 * always had, and cannot be used with `-d`. What the delete does is covered by
 * ApplicationConfigDelete.test.js and AppDeleteFakeTenant.test.js.
 */

const getTokens = jest.fn();
const configManagerDeleteApplications = jest.fn();
const showApplicationDeletePlan = jest.fn();
const deleteApplication = jest.fn();
const deleteApplications = jest.fn();
const printMessage = jest.fn();
const confirm = jest.fn();
let terminal;
let constructed;
/** The realm that the login leaves in the state. */
let loginRealm;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  state: {
    getHost: () => 'https://openam-matrix.example.com/am',
    getRealm: () => loginRealm,
  },
  frodo: {
    utils: {
      constants: {
        DEFAULT_REALM_KEY: '__default__realm__',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
      },
    },
  },
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(args[0]);
      constructed = args;
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    multiOp() {
      this.multiOpCalled = true;
      return this.option('--allow-failures');
    }
  },
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => terminal,
}));
jest.unstable_mockModule('@inquirer/confirm', () => ({ default: confirm }));
jest.unstable_mockModule('../../src/ops/ApplicationConfigDeleteOps', () => ({
  configManagerDeleteApplications,
  showApplicationDeletePlan,
}));
jest.unstable_mockModule('../../src/ops/ApplicationOps', () => ({
  deleteApplication,
  deleteApplications,
}));

const { default: setup } = await import('../../src/cli/app/app-delete');

/** Runs the command with arguments and a host; the answer is what the question gets. */
async function run(args, { answer = true } = {}) {
  confirm.mockReset().mockResolvedValue(answer);
  const program = setup();
  program.exitOverride();
  program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
  await program.parseAsync([...args, 'matrix'], { from: 'user' });
  return program;
}

const messages = () => printMessage.mock.calls.map(([text]) => String(text));
const refused = () => messages().find((text) => text.startsWith('Refusing'));

beforeEach(() => {
  jest.clearAllMocks();
  terminal = false;
  loginRealm = 'alpha';
  process.exitCode = 0;
  getTokens.mockResolvedValue(true);
  configManagerDeleteApplications.mockResolvedValue(true);
  showApplicationDeletePlan.mockResolvedValue(true);
  deleteApplication.mockResolvedValue(true);
  deleteApplications.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

describe('the options', () => {
  test('is a multi-operation command for Cloud and ForgeOps, and says so to the login', async () => {
    const program = await run(['-a', '-y']);

    expect(program.multiOpCalled).toBe(true);
    expect(constructed[0]).toBe('frodo app delete');
    expect(constructed[2]).toEqual(['cloud', 'forgeops']);
    expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud', 'forgeops']);
  });

  test('-i, -n and -a select, -d is the dry run, and --no-deep is the record only', async () => {
    const program = await run(['-i', 'x']);

    expect(program.options.map((option) => option.long).sort()).toEqual([
      '--all',
      '--allow-failures',
      '--app-id',
      '--app-name',
      '--dry-run',
      '--no-deep',
      '--yes',
    ]);
    expect(
      program.options.find((option) => option.long === '--dry-run').short
    ).toBe('-d');
  });

  test.each([
    [['-i', 'x', '-n', 'y']],
    [['-i', 'x', '-a']],
    [['-n', 'y', '-a']],
    [['-a', '-d', '--no-deep']],
    [['-i', 'x', '-d', '--no-deep']],
  ])('%j is rejected while the command line is parsed', async (args) => {
    await expect(run(args)).rejects.toMatchObject({
      code: 'commander.conflictingOption',
    });

    expect(getTokens).not.toHaveBeenCalled();
  });

  test('has usage examples, each of which runs without a prompt, and says what is and is not deleted', async () => {
    const program = await run(['-i', 'x']);
    let help = '';
    program.configureOutput({ writeOut: (text) => (help += text) });
    program.outputHelp();

    const examples = help
      .split('\n')
      .filter((line) => line.trimStart().startsWith('$ frodo '));
    expect(examples.length).toBeGreaterThanOrEqual(6);
    // an example that deletes all carries -d or -y, and every example names its target
    for (const example of examples) {
      if (example.includes(' -a ')) expect(example).toMatch(/ -[dy] /);
      expect(example).toMatch(/ -[ina] /);
    }
    expect(help).toContain(
      'An owned object that another application still names is kept'
    );
    expect(help).toContain(
      'An application whose connector is active is not deleted'
    );
    // the loss of the clean-up of Identity Governance tenants is said
    expect(help).toContain(
      'The glossary schemas, request forms and request types of Identity Governance tenants are not deleted by this command.'
    );
    expect(help).toContain(
      'With --no-deep only the application record is deleted'
    );
    expect(help).toContain('The command acts in one realm');
  });
});

describe('a blank id or name, and a realm that the login did not leave', () => {
  test.each([
    [
      ['-i', ' '],
      'The application id (-i) must not be empty. To delete all applications, use -a.',
    ],
    [
      ['-n', '  '],
      'The application name (-n) must not be empty. To delete all applications, use -a.',
    ],
    [
      ['-n', '\t', '-y'],
      'The application name (-n) must not be empty. To delete all applications, use -a.',
    ],
  ])(
    '%j is refused before the login, and never means all',
    async (args, message) => {
      await run(args);

      expect(messages()).toContain(message);
      expect(getTokens).not.toHaveBeenCalled();
      expect(configManagerDeleteApplications).not.toHaveBeenCalled();
      expect(deleteApplication).not.toHaveBeenCalled();
      expect(deleteApplications).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );

  test.each([[undefined], [''], ['__default__realm__']])(
    'the realm %j reads as every realm in the delete, so the command stops after the login: exit 1, nothing asked, nothing deleted, with and without --no-deep',
    async (realm) => {
      terminal = true;
      loginRealm = realm;

      for (const args of [
        ['-i', 'a1'],
        ['-n', 'Zion Portal', '-d'],
        ['-a', '-y'],
        ['-a', '-d'],
        ['-i', 'a1', '--no-deep'],
        ['-a', '-y', '--no-deep'],
      ]) {
        process.exitCode = 0;
        await run(args);

        expect([args, process.exitCode]).toEqual([args, 1]);
      }
      expect(getTokens).toHaveBeenCalledTimes(6);
      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteApplications).not.toHaveBeenCalled();
      expect(deleteApplication).not.toHaveBeenCalled();
      expect(deleteApplications).not.toHaveBeenCalled();
      expect(messages()).toContain(
        'The realm of this run is not set, so nothing is deleted: the command does not run in every realm. Name the realm as an argument.'
      );
    }
  );
});

describe('a delete of all applications (-a)', () => {
  test('is refused before the login without a terminal and without -y, naming -y/--yes and --dry-run', async () => {
    await run(['-a']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteApplications).not.toHaveBeenCalled();
    expect(refused()).toContain('all applications and the objects they own');
    expect(refused()).toContain('-y/--yes');
    expect(refused()).toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test.each([[['-a', '-y']], [['-a', '-d']]])(
    '%j goes on without a question, in the realm of the login',
    async (args) => {
      await run(args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteApplications).toHaveBeenCalledTimes(1);
      expect(configManagerDeleteApplications.mock.calls[0].slice(0, 2)).toEqual(
        [undefined, 'alpha']
      );
      expect(configManagerDeleteApplications.mock.calls[0][2]).toBe(
        args.includes('-d') ? true : undefined
      );
      expect(deleteApplications).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(0);
    }
  );

  test('on a terminal shows the plan for the realm, asks with the default no, and deletes after a yes', async () => {
    terminal = true;
    showApplicationDeletePlan.mockImplementation(async () => {
      expect(confirm).not.toHaveBeenCalled();
      return true;
    });

    await run(['-a']);

    expect(showApplicationDeletePlan).toHaveBeenCalledWith(undefined, 'alpha');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(messages().join('\n')).toContain(
      'This permanently deletes all applications and the objects they own'
    );
    expect(configManagerDeleteApplications).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test('on a terminal deletes nothing after a no, and fails', async () => {
    terminal = true;

    await run(['-a'], { answer: false });

    expect(configManagerDeleteApplications).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test('on a terminal does not ask when the plan failed', async () => {
    terminal = true;
    showApplicationDeletePlan.mockResolvedValue(false);

    await run(['-a']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteApplications).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the delete reports a failure, and hands --allow-failures on', async () => {
    configManagerDeleteApplications.mockResolvedValue(false);

    await run(['-a', '-y', '--allow-failures']);

    expect(configManagerDeleteApplications).toHaveBeenCalledWith(
      undefined,
      'alpha',
      undefined,
      true
    );
    expect(process.exitCode).toBe(1);
  });
});

describe('a run that names nothing (a pick that found nothing)', () => {
  test.each([[[]], [['-y']], [['-d']]])(
    '%j deletes nothing, asks nothing and exits 0: only -a deletes all',
    async (args) => {
      terminal = true;

      await run(args);

      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteApplications).not.toHaveBeenCalled();
      expect(deleteApplication).not.toHaveBeenCalled();
      expect(deleteApplications).not.toHaveBeenCalled();
      expect(messages()).toContain('No applications found to delete.');
      expect(process.exitCode).toBe(0);
    }
  );
});

describe('a named delete', () => {
  test.each([
    [
      ['-i', 'a1'],
      [undefined, 'alpha', undefined, undefined, 'a1'],
    ],
    [
      ['-n', 'Zion Portal'],
      ['Zion Portal', 'alpha', undefined, undefined, undefined],
    ],
    [
      ['-n', 'Zion Portal', '-d'],
      ['Zion Portal', 'alpha', true, undefined, undefined],
    ],
    [
      ['-i', 'a1', '--allow-failures'],
      [undefined, 'alpha', undefined, true, 'a1'],
    ],
  ])(
    '%j never asks, and hands the name or id, the realm and the options on',
    async (args, expected) => {
      terminal = true;

      await run(args);

      expect(confirm).not.toHaveBeenCalled();
      expect(refused()).toBeUndefined();
      expect(configManagerDeleteApplications).toHaveBeenCalledWith(...expected);
      expect(deleteApplication).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(0);
    }
  );

  test('exits 1 when the delete says it failed or was refused (an active connector)', async () => {
    configManagerDeleteApplications.mockResolvedValue(false);

    await run(['-n', 'Zion Portal']);

    expect(process.exitCode).toBe(1);
  });

  test.each([[['-n', 'Zion Portal']], [['-a', '-y']], [['-i', 'a1', '-d']]])(
    '%j ends with exit code 1 when the login fails, and nothing is asked or run',
    async (args) => {
      getTokens.mockResolvedValue(false);

      await run(args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      expect(configManagerDeleteApplications).not.toHaveBeenCalled();
      expect(deleteApplication).not.toHaveBeenCalled();
      expect(deleteApplications).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );
});

describe('--no-deep is the delete of the record alone', () => {
  test('a named delete calls the old function with deep false, and the delete of the leaf is not used', async () => {
    await run(['-i', 'a1', '--no-deep']);

    expect(deleteApplication).toHaveBeenCalledWith('a1', undefined, false);
    expect(configManagerDeleteApplications).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  test('-a is checked before the login, asks without a plan, and calls the old function with deep false', async () => {
    terminal = true;

    await run(['-a', '--no-deep', '--allow-failures']);

    expect(showApplicationDeletePlan).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deleteApplications).toHaveBeenCalledWith(false, true);
    expect(configManagerDeleteApplications).not.toHaveBeenCalled();
  });

  test('without a terminal -a is refused before the login and the refusal does not name --dry-run, which is not available', async () => {
    await run(['-a', '--no-deep']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(refused()).toContain('-y/--yes');
    expect(refused()).not.toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the old function reports a failure', async () => {
    deleteApplication.mockResolvedValue(false);
    await run(['-n', 'x', '--no-deep']);
    expect(process.exitCode).toBe(1);

    process.exitCode = 0;
    deleteApplications.mockResolvedValue(false);
    await run(['-a', '-y', '--no-deep']);
    expect(process.exitCode).toBe(1);
  });
});
