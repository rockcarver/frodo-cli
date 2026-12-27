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
 * The command `frodo journey delete`: what the command line does before the
 * operation runs. The real bulk-delete guard decides (a command that can delete
 * more than the one object it names asks first:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 * with a terminal that the test switches on and off and an answer that the test
 * gives; the operation is a spy. What the operation does is in
 * ConfigManagerDeleteJourneys.test.js, and the real command against a fake
 * tenant in ConfigManagerDeleteJourneysFakeTenant.test.js.
 *
 * - A delete of all journeys (`-a`) is refused before the login without a
 *   terminal and without `-y` or `-d` (and says that the journeys of the login
 *   go too), and asks on a terminal after showing a plan that is a dry run.
 *   Only `-a` takes this branch: a pick that found nothing deletes nothing.
 * - A named delete never asks, unless it has `--force`: then it changes the
 *   objects that name the journey, so it is refused before the login without a
 *   terminal and without `-y`, and asks on a terminal after a plan, which is a
 *   dry run of the same command.
 * - `--force` and `--keep-links` cannot be used with `-a`, and `--keep-links`
 *   needs `--force`. A blank id is refused. All before the login.
 * - The command acts in the realm that the login leaves in the state.
 */

const getTokens = jest.fn();
const configManagerDeleteJourneys = jest.fn();
const printMessage = jest.fn();
const confirm = jest.fn();
let terminal;
/** The realm that the login leaves in the state. */
let loginRealm;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {
    getHost: () => 'https://openam-matrix.example.com/am',
    getRealm: () => loginRealm,
  },
  frodo: {
    utils: { constants: { DEFAULT_REALM_KEY: '__default__realm__' } },
  },
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(args[0]);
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
      return this.option('--allow-failures');
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => terminal,
}));
jest.unstable_mockModule('@inquirer/confirm', () => ({ default: confirm }));
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigJourneysOps',
  () => ({
    configManagerDeleteJourneys,
  })
);

const { default: setup } = await import('../../src/cli/journey/journey-delete');

/** Runs the command with arguments, a host and a realm; the answer is what the question gets. */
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
  configManagerDeleteJourneys.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

describe('the options', () => {
  test('-i, --journey-id selects one, -a selects all, and the rest of the options are the delete options', async () => {
    const program = await run(['-i', 'x', '-y']);

    expect(program.options.map((option) => option.long).sort()).toEqual([
      '--all',
      '--allow-failures',
      '--deep',
      '--dry-run',
      '--force',
      '--journey-id',
      '--keep-links',
      '--no-deep',
      '--yes',
    ]);
    const selector = program.options.find(
      (option) => option.long === '--journey-id'
    );
    expect(selector.short).toBe('-i');
    expect(program.options.some((option) => option.short === '-n')).toBe(false);
    expect(
      program.options.find((option) => option.long === '--dry-run').short
    ).toBe('-d');
    for (const long of ['--force', '--keep-links']) {
      expect(
        program.options.find((option) => option.long === long).short
      ).toBeUndefined();
    }
  });

  test('-i hands the id and the realm of the login to the operation, and the options that are not given stay undefined', async () => {
    await run(['-i', 'ZionLogin']);

    expect(configManagerDeleteJourneys).toHaveBeenCalledWith(
      'ZionLogin',
      'alpha',
      undefined,
      undefined,
      { force: undefined, keepLinks: undefined, deep: false }
    );
  });

  test('--deep is handed to the operation, for a named delete and for -a; --no-deep and no flag do not', async () => {
    await run(['-i', 'ZionLogin', '--deep']);
    await run(['-a', '-y', '--deep']);
    await run(['-i', 'ZionLogin', '--no-deep']);

    expect(
      configManagerDeleteJourneys.mock.calls.map((call) => call[4].deep)
    ).toEqual([true, true, false]);
  });

  test('-a cannot be used with -i, --force or --keep-links: they are rejected while the command line is parsed', async () => {
    for (const args of [
      ['-i', 'x', '-a'],
      ['-a', '--force', '-y'],
      ['--force', '-a', '-y'],
      ['-a', '--keep-links', '-y'],
    ]) {
      await expect(run(args)).rejects.toMatchObject({
        code: 'commander.conflictingOption',
      });
    }
    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
  });

  test('-a, --force and --keep-links declare the conflict on both options, so the help of each says it', async () => {
    const program = await run(['-i', 'x']);
    const option = (long) =>
      program.options.find((candidate) => candidate.long === long);

    expect(option('--all').conflictsWith).toEqual(
      expect.arrayContaining(['journeyId', 'force', 'keepLinks'])
    );
    expect(option('--force').conflictsWith).toContain('all');
    expect(option('--keep-links').conflictsWith).toContain('all');
    expect(option('--all').description).toContain('--force or --keep-links');
  });

  test('has usage examples, each of which runs without a prompt, and the help names --force', async () => {
    const program = await run(['-i', 'x']);
    let help = '';
    program.configureOutput({ writeOut: (text) => (help += text) });
    program.outputHelp();

    const examples = help
      .split('\n')
      .filter((line) => line.trimStart().startsWith('$ frodo '));
    expect(examples.length).toBeGreaterThanOrEqual(7);
    // an example that deletes all carries -d or -y; one that changes other
    // objects (--force) carries -y
    for (const example of examples) {
      if (example.includes(' -a ')) expect(example).toMatch(/ -[dy] /);
      if (example.includes('--force')) expect(example).toContain(' -y ');
      expect(example).not.toContain(' -n ');
      // every example names its target: a command line that opens no picker
      expect(example).toMatch(/ -[ia] /);
    }
    expect(help).toContain('--force');
    expect(help).toContain('is not proof that it is unused');
    // what --allow-failures does not turn into exit code 0 is said in the help of the command itself
    expect(help).toContain(
      '--allow-failures keeps the exit code at 0 for a delete that failed in a delete of all journeys, or with -i together with --force or --deep, which take several operations, but never for a refusal, a journey that does not exist, or a failed clearing, restore or unlink.'
    );
    // one realm per run, and the help says which
    expect(help).toContain('The command acts in one realm');
  });
});

describe('a delete of all journeys (-a)', () => {
  test('is refused before the login without a terminal and without -y, naming -y and --dry-run and what goes', async () => {
    await run(['-a']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
    expect(refused()).toContain(
      'all journeys (the journeys that the realm uses for login included) and all orphaned nodes of the realm'
    );
    expect(refused()).toContain('-y/--yes');
    expect(refused()).toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test.each([[['-a', '-y']], [['-a', '-d']]])(
    '%j goes on without a question',
    async (args) => {
      await run(args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
      expect(configManagerDeleteJourneys.mock.calls[0][0]).toBeUndefined();
      expect(process.exitCode).toBe(0);
    }
  );

  test('on a terminal shows the plan (a dry run), asks, and deletes after a yes', async () => {
    terminal = true;

    await run(['-a']);

    expect(
      configManagerDeleteJourneys.mock.calls.map((call) => call[2])
    ).toEqual([true, undefined]);
    // the plan names the one realm of the run, as the delete does: an unset realm would list every realm
    expect(
      configManagerDeleteJourneys.mock.calls.map((call) => call[1])
    ).toEqual(['alpha', 'alpha']);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(messages().join('\n')).toContain(
      'This permanently deletes all journeys (the journeys that the realm uses for login included) and all orphaned nodes of the realm'
    );
    expect(process.exitCode).toBe(0);
  });

  test('on a terminal deletes nothing after a no, and fails', async () => {
    terminal = true;

    await run(['-a'], { answer: false });

    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys.mock.calls[0][2]).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the operation reports a failure, and hands --allow-failures and the dry run on', async () => {
    configManagerDeleteJourneys.mockResolvedValue(false);

    await run(['-a', '-y', '--allow-failures']);

    expect(configManagerDeleteJourneys).toHaveBeenCalledWith(
      undefined,
      'alpha',
      undefined,
      true,
      { force: undefined, keepLinks: undefined, deep: false }
    );
    expect(process.exitCode).toBe(1);
  });

  test('does not ask when the plan failed', async () => {
    terminal = true;
    configManagerDeleteJourneys.mockResolvedValue(false);

    await run(['-a']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
  });
});

describe('a realm that the login did not leave', () => {
  test.each([[undefined], [''], ['__default__realm__']])(
    'the realm %j reads as every realm in the delete, so the command stops after the login: exit 1, nothing asked, nothing deleted, for -i and for -a',
    async (realm) => {
      terminal = true;
      loginRealm = realm;

      for (const args of [
        ['-i', 'ZionLogin'],
        ['-a', '-y'],
        ['-a', '-d'],
        ['-i', 'ZionLogin', '--force', '-y'],
      ]) {
        process.exitCode = 0;
        await run(args);

        expect([args, process.exitCode]).toEqual([args, 1]);
      }
      expect(getTokens).toHaveBeenCalledTimes(4);
      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
      expect(messages()).toContain(
        'The realm of this run is not set, so nothing is deleted: the command does not run in every realm. Name the realm as an argument.'
      );
    }
  );
});

describe('a run that names nothing (a pick that found nothing)', () => {
  test.each([[[]], [['-y']], [['-d']], [['--deep']]])(
    '%j deletes nothing, asks nothing and exits 0: only -a deletes all',
    async (args) => {
      terminal = true;

      await run(args);

      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
      expect(messages()).toContain('No journeys found to delete.');
      expect(process.exitCode).toBe(0);
    }
  );
});

describe('a login that fails', () => {
  test.each([
    [['-a', '-y']],
    [['-i', 'ZionLogin']],
    [['-i', 'ZionLogin', '--force', '-y']],
    [['-i', 'ZionLogin', '-d']],
  ])('%j ends with exit code 1, and nothing is asked or run', async (args) => {
    getTokens.mockResolvedValue(false);

    await run(args);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });
});

describe('a named delete', () => {
  test('never asks and needs no -y: the operation refuses what is named by something', async () => {
    terminal = true;

    await run(['-i', 'ZionLogin']);

    expect(confirm).not.toHaveBeenCalled();
    expect(refused()).toBeUndefined();
    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test.each([[''], [' '], ['   '], ['\t']])(
    'an id that is empty or blanks (%j) is refused before the login, and never means all',
    async (blank) => {
      await run(['-i', blank, '-y']);

      expect(messages().join('\n')).toContain(
        'The journey id (-i) must not be empty. To delete all journeys, use -a.'
      );
      expect(getTokens).not.toHaveBeenCalled();
      expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );

  test('exits 1 when the operation says the delete failed or was refused', async () => {
    configManagerDeleteJourneys.mockResolvedValue(false);

    await run(['-i', 'ZionLogin']);

    expect(process.exitCode).toBe(1);
  });

  test('-d hands the dry run to the operation, once, and never asks', async () => {
    terminal = true;

    await run(['-i', 'ZionLogin', '-d']);

    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys.mock.calls[0][2]).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('a named delete with --force', () => {
  const force = { force: true, keepLinks: undefined, deep: false };

  test('is refused before the login without a terminal and without -y, naming -y and --dry-run', async () => {
    await run(['-i', 'ZionLogin', '--force']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
    expect(refused()).toContain(
      "delete journey 'ZionLogin' and change the objects that name it"
    );
    expect(refused()).toContain('-y/--yes');
    expect(refused()).toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test('with -y goes on without a question, with --force handed to the operation', async () => {
    await run(['-i', 'ZionLogin', '--force', '-y']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys).toHaveBeenCalledWith(
      'ZionLogin',
      'alpha',
      undefined,
      undefined,
      force
    );
  });

  test('with -d goes on without -y and without a question, as a dry run', async () => {
    await run(['-i', 'ZionLogin', '--force', '-d']);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys.mock.calls[0][2]).toBe(true);
    expect(configManagerDeleteJourneys.mock.calls[0][4]).toEqual(force);
  });

  test('on a terminal shows the plan, which is a dry run with --force, asks with the default no, and deletes after a yes', async () => {
    terminal = true;

    await run(['-i', 'ZionLogin', '--force', '--keep-links']);

    const calls = configManagerDeleteJourneys.mock.calls;
    expect(calls.map((call) => call[2])).toEqual([true, undefined]);
    for (const call of calls) expect(call[0]).toBe('ZionLogin');
    // the plan and the delete name the one realm of the run
    for (const call of calls) expect(call[1]).toBe('alpha');
    // the first call is the plan before the question, and says so; the second is the delete
    expect(calls[0][4]).toEqual({
      force: true,
      keepLinks: true,
      deep: false,
      plan: true,
    });
    expect(calls[1][4]).toEqual({ force: true, keepLinks: true, deep: false });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(confirm.mock.calls[0][0].message).toContain(
      "Delete journey 'ZionLogin' and change the objects that name it"
    );
    expect(messages().join('\n')).toContain(
      "Journey 'ZionLogin' is deleted and every change listed above is made. This cannot be undone."
    );
    // the plan comes before the question
    expect(
      calls[0] && configManagerDeleteJourneys.mock.invocationCallOrder[0]
    ).toBeLessThan(confirm.mock.invocationCallOrder[0]);
  });

  test('on a terminal changes and deletes nothing after a no, and fails', async () => {
    terminal = true;

    await run(['-i', 'ZionLogin', '--force'], { answer: false });

    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteJourneys.mock.calls[0][2]).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  test('on a terminal does not ask when the plan failed (the journey is not there, or is named by something)', async () => {
    terminal = true;
    configManagerDeleteJourneys.mockResolvedValue(false);

    await run(['-i', 'ZionLogin', '--force']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
  });
});

describe('--force and --keep-links', () => {
  test('--keep-links without --force is refused before the login', async () => {
    await run(['-i', 'ZionLogin', '--keep-links']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteJourneys).not.toHaveBeenCalled();
    expect(messages().join('\n')).toContain(
      '--keep-links applies together with --force only'
    );
    expect(process.exitCode).toBe(1);
  });

  test('--keep-links with --force is handed to the operation', async () => {
    await run(['-i', 'ZionLogin', '--force', '--keep-links', '-y']);

    expect(configManagerDeleteJourneys.mock.calls[0][4]).toEqual({
      force: true,
      keepLinks: true,
      deep: false,
    });
  });
});
