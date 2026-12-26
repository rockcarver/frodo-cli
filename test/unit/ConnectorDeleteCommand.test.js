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
 * The command `frodo connector delete`: what the command line does before the
 * operation runs. The real bulk-delete guard decides (a command that can
 * delete more than the one object it names asks first:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 * with a terminal that the test switches on and off and an answer that the test
 * gives; the operation is a spy. What the operation does is in
 * FrConfigConnectorDefinitionsDelete.test.js, and the real command against a
 * fake tenant in ConfigManagerDeleteConnectorDefinitionsFakeTenant.test.js.
 *
 * - A delete of all connectors (`-a`) is refused before the login without a
 *   terminal and without `-y` or `-d`, and asks on a terminal after showing a
 *   plan that is a dry run. Only `-a` takes this branch: a pick that found
 *   nothing deletes nothing.
 * - A named delete never asks, unless it has `--force`: then it goes ahead
 *   although other objects name the connector, so it is refused before the
 *   login without a terminal and without `-y`, and asks on a terminal after a
 *   plan, which is a dry run of the same command.
 * - `--force` cannot be used with `-a`, and an id of blanks is refused; both
 *   before the login.
 * - The command works on Cloud and ForgeOps, and the usage examples run without
 *   a prompt.
 */

const getTokens = jest.fn();
const configManagerDeleteConnectorDefinitions = jest.fn();
const printMessage = jest.fn();
const confirm = jest.fn();
let terminal;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {
    getHost: () => 'https://openam-matrix.example.com/am',
    getRealm: () => undefined,
  },
  frodo: {
    utils: {
      constants: {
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
      this.deploymentTypes = args[2];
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
  '../../src/ops/configManager/FrConfigConnectorDefinitionsOps',
  () => ({
    configManagerDeleteConnectorDefinitions,
  })
);

const { default: setup } =
  await import('../../src/cli/connector/connector-delete');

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
  process.exitCode = 0;
  getTokens.mockResolvedValue(true);
  configManagerDeleteConnectorDefinitions.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

describe('the options', () => {
  test('-i, --connector-id selects one, -a selects all, and the rest of the options are the delete options', async () => {
    const program = await run(['-i', 'x', '-y']);

    expect(program.options.map((option) => option.long).sort()).toEqual([
      '--all',
      '--allow-failures',
      '--connector-id',
      '--deep',
      '--dry-run',
      '--force',
      '--yes',
    ]);
    const selector = program.options.find(
      (option) => option.long === '--connector-id'
    );
    expect(selector.short).toBe('-i');
    // there is no -n on this command
    expect(program.options.some((option) => option.short === '-n')).toBe(false);
    expect(
      program.options.find((option) => option.long === '--dry-run').short
    ).toBe('-d');
  });

  test('-i hands the id to the operation, and the options that are not given stay undefined or false', async () => {
    await run(['-i', 'Azure']);

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledWith(
      'Azure',
      undefined,
      undefined,
      { force: undefined, deep: false }
    );
  });

  test('--force is long only: there is no short form', async () => {
    const program = await run(['-i', 'x']);

    const force = program.options.find((option) => option.long === '--force');
    expect(force.short).toBeUndefined();
  });

  test('--force and -a, and -i and -a, cannot be used together: they are rejected while the command line is parsed', async () => {
    for (const args of [
      ['-a', '--force', '-y'],
      ['--force', '-a', '-y'],
      ['-i', 'x', '-a'],
    ]) {
      await expect(run(args)).rejects.toMatchObject({
        code: 'commander.conflictingOption',
      });
    }
    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
  });

  test('-a and --force declare the conflict on both options, so the help of each says it', async () => {
    const program = await run(['-i', 'x']);
    const option = (long) =>
      program.options.find((candidate) => candidate.long === long);

    expect(option('--all').conflictsWith).toEqual(
      expect.arrayContaining(['connectorId', 'force'])
    );
    expect(option('--force').conflictsWith).toContain('all');
    expect(option('--all').description).toContain('-i or --force');
  });

  test('works on Cloud and ForgeOps, and on nothing else', async () => {
    const program = await run(['-i', 'x']);

    expect(program.deploymentTypes).toEqual(['cloud', 'forgeops']);
    expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud', 'forgeops']);
  });

  test('has usage examples, each of which runs without a prompt, and the help names --force', async () => {
    const program = await run(['-i', 'x']);
    let help = '';
    program.configureOutput({ writeOut: (text) => (help += text) });
    program.outputHelp();

    const examples = help
      .split('\n')
      .filter((line) => line.trimStart().startsWith('$ frodo '));
    expect(examples.length).toBeGreaterThanOrEqual(6);
    // an example that deletes all carries -d or -y; one that goes ahead
    // although other objects name the connector carries -y
    for (const example of examples) {
      if (example.includes(' -a ')) expect(example).toMatch(/ -[dy] /);
      if (example.includes('--force')) expect(example).toContain(' -y ');
      expect(example).not.toContain(' -n ');
    }
    // every example names its target: a command line that opens no picker
    for (const example of examples) {
      expect(example).toMatch(/ -[ia] /);
    }
    expect(help).toContain('--force');
    expect(help).toContain('is not proof that it is unused');
    // what --allow-failures does not turn into exit code 0 is said in the help of the command itself
    expect(help).toContain(
      '--allow-failures keeps the exit code at 0 for a delete that failed in a delete of all connectors, or with -i together with --deep, which takes several operations, but never for a refusal or for a connector that does not exist.'
    );
    // the plan lists at most 20 holders for each connector, and the help says so
    expect(help).toContain('(at most 20 for each connector)');
    expect(
      program.options.find((option) => option.long === '--dry-run').description
    ).toContain('at most 20 for each connector');
    // -y is needed for the two guarded deletes, and a plain named delete never asks
    expect(
      program.options.find((option) => option.long === '--yes').description
    ).toContain('deleting one without --force never asks');
    // the help says what --force changes: the connector, and nothing else
    expect(
      program.options.find((option) => option.long === '--force').description
    ).toContain(
      'It deletes the connector (and with --deep its mappings) and nothing else'
    );
    // --deep does not look at what names the mappings, and the help says so
    expect(help).toContain(
      'schedules or applications that name one of those mappings are not looked at'
    );
    expect(
      program.options.find((option) => option.long === '--deep').description
    ).toContain('What names those mappings is not looked up');
  });

  test('the text of the command says connector, and never remote server or group', async () => {
    const program = await run(['-i', 'x']);
    let help = '';
    program.configureOutput({ writeOut: (text) => (help += text) });
    program.outputHelp();

    expect(help).not.toMatch(/remote server|group/i);
  });
});

describe('a delete of all connectors (-a)', () => {
  test('is refused before the login without a terminal and without -y, naming -y and --dry-run and what goes', async () => {
    await run(['-a']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
    expect(refused()).toContain('all connectors');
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
      expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
      expect(
        configManagerDeleteConnectorDefinitions.mock.calls[0][0]
      ).toBeUndefined();
      expect(process.exitCode).toBe(0);
    }
  );

  test('on a terminal shows the plan (a dry run that says plan), asks with the default no, and deletes after a yes', async () => {
    terminal = true;

    await run(['-a']);

    const calls = configManagerDeleteConnectorDefinitions.mock.calls;
    // the plan: a dry run, with the flag that makes its text say plan; then the delete
    expect(calls.map((call) => call[1])).toEqual([true, undefined]);
    expect(calls[0][3]).toEqual({ force: undefined, deep: false, plan: true });
    expect(calls[1][3]).toEqual({ force: undefined, deep: false });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(messages().join('\n')).toContain(
      'This permanently deletes all connectors'
    );
    // the plan comes before the question, and the question before the delete
    expect(
      configManagerDeleteConnectorDefinitions.mock.invocationCallOrder[0]
    ).toBeLessThan(confirm.mock.invocationCallOrder[0]);
    expect(confirm.mock.invocationCallOrder[0]).toBeLessThan(
      configManagerDeleteConnectorDefinitions.mock.invocationCallOrder[1]
    );
    expect(process.exitCode).toBe(0);
  });

  test('on a terminal deletes nothing after a no, and fails', async () => {
    terminal = true;

    await run(['-a'], { answer: false });

    // only the plan was shown
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions.mock.calls[0][1]).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  test('on a terminal does not ask when the plan failed (the connectors cannot be read)', async () => {
    terminal = true;
    configManagerDeleteConnectorDefinitions.mockResolvedValue(false);

    await run(['-a']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the operation reports a failure, and hands --allow-failures on', async () => {
    configManagerDeleteConnectorDefinitions.mockResolvedValue(false);

    await run(['-a', '-y', '--allow-failures']);

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledWith(
      undefined,
      undefined,
      true,
      { force: undefined, deep: false }
    );
    expect(process.exitCode).toBe(1);
  });

  test('hands the dry run to the operation', async () => {
    await run(['-a', '-d']);

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledWith(
      undefined,
      true,
      undefined,
      { force: undefined, deep: false }
    );
  });

  test('hands --deep on, to the plan and to the delete', async () => {
    terminal = true;

    await run(['-a', '--deep']);

    const calls = configManagerDeleteConnectorDefinitions.mock.calls;
    expect(calls.map((call) => call[3])).toEqual([
      { force: undefined, deep: true, plan: true },
      { force: undefined, deep: true },
    ]);
  });
});

describe('a run that names nothing (a pick that found nothing)', () => {
  test.each([[[]], [['-y']], [['-d']], [['--deep']]])(
    '%j deletes nothing, asks nothing and exits 0: only -a deletes all',
    async (args) => {
      terminal = true;

      await run(args);

      expect(confirm).not.toHaveBeenCalled();
      expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
      expect(messages()).toContain('No connectors found to delete.');
      expect(process.exitCode).toBe(0);
    }
  );
});

describe('a login that fails', () => {
  test.each([
    [['-a', '-y']],
    [['-i', 'Azure']],
    [['-i', 'Azure', '--force', '-y']],
    [['-i', 'Azure', '-d']],
  ])('%j ends with exit code 1, and nothing is asked or run', async (args) => {
    getTokens.mockResolvedValue(false);

    await run(args);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });
});

describe('a named delete', () => {
  test('never asks and needs no -y: the operation refuses what is named by something', async () => {
    terminal = true;

    await run(['-i', 'Azure']);

    expect(confirm).not.toHaveBeenCalled();
    expect(refused()).toBeUndefined();
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test('without a terminal and without -y goes on to the login', async () => {
    await run(['-i', 'Azure']);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(refused()).toBeUndefined();
    expect(process.exitCode).toBe(0);
  });

  test('exits 1 when the operation says the delete failed or was refused', async () => {
    configManagerDeleteConnectorDefinitions.mockResolvedValue(false);

    await run(['-i', 'Azure']);

    expect(process.exitCode).toBe(1);
  });

  test('-d hands the dry run to the operation, once, and never asks', async () => {
    terminal = true;

    await run(['-i', 'Azure', '-d']);

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions.mock.calls[0][1]).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  test('--deep is handed to the operation', async () => {
    await run(['-i', 'Azure', '--deep']);

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledWith(
      'Azure',
      undefined,
      undefined,
      { force: undefined, deep: true }
    );
  });

  test.each([[''], [' '], ['   '], ['\t']])(
    'an id that is empty or blanks (%j) is refused before the login, and never means all',
    async (blank) => {
      await run(['-i', blank, '-y']);

      expect(messages().join('\n')).toContain(
        'The connector id (-i) must not be empty. To delete all connectors, use -a.'
      );
      expect(getTokens).not.toHaveBeenCalled();
      expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );
});

describe('a named delete with --force', () => {
  const force = { force: true, deep: false };

  test('is refused before the login without a terminal and without -y, naming -y and --dry-run', async () => {
    await run(['-i', 'Azure', '--force']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).not.toHaveBeenCalled();
    expect(refused()).toContain(
      "delete connector 'Azure' although other objects may name it"
    );
    expect(refused()).toContain('-y/--yes');
    expect(refused()).toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test('with -y goes on without a question, with --force handed to the operation', async () => {
    await run(['-i', 'Azure', '--force', '-y']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledWith(
      'Azure',
      undefined,
      undefined,
      force
    );
  });

  test('with -d goes on without -y and without a question, as a dry run', async () => {
    await run(['-i', 'Azure', '--force', '-d']);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions.mock.calls[0][1]).toBe(true);
    expect(configManagerDeleteConnectorDefinitions.mock.calls[0][3]).toEqual(
      force
    );
  });

  test('on a terminal shows the plan, which is a dry run with --force, asks with the default no, and deletes after a yes', async () => {
    terminal = true;

    await run(['-i', 'Azure', '--force']);

    const calls = configManagerDeleteConnectorDefinitions.mock.calls;
    expect(calls.map((call) => call[1])).toEqual([true, undefined]);
    for (const call of calls) expect(call[0]).toBe('Azure');
    // the first call is the plan before the question, and says so; the second is the delete
    expect(calls[0][3]).toEqual({ force: true, deep: false, plan: true });
    expect(calls[1][3]).toEqual(force);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(confirm.mock.calls[0][0].message).toContain(
      "Delete connector 'Azure' although other objects may name it"
    );
    expect(messages().join('\n')).toContain(
      "Connector 'Azure' is deleted, and nothing else is changed. This cannot be undone."
    );
    expect(
      configManagerDeleteConnectorDefinitions.mock.invocationCallOrder[0]
    ).toBeLessThan(confirm.mock.invocationCallOrder[0]);
  });

  test('on a terminal deletes nothing after a no, and fails', async () => {
    terminal = true;

    await run(['-i', 'Azure', '--force'], { answer: false });

    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteConnectorDefinitions.mock.calls[0][1]).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  test('on a terminal does not ask when the plan failed (the connector is not there, or cannot be checked)', async () => {
    terminal = true;
    configManagerDeleteConnectorDefinitions.mockResolvedValue(false);

    await run(['-i', 'Azure', '--force']);

    expect(confirm).not.toHaveBeenCalled();
    expect(configManagerDeleteConnectorDefinitions).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
  });

  test('with --deep the warning says that the mappings are deleted too, and --deep reaches the plan and the delete', async () => {
    terminal = true;

    await run(['-i', 'Azure', '--force', '--deep']);

    expect(messages().join('\n')).toContain(
      "Connector 'Azure' is deleted, and nothing else is changed except its mappings, which are deleted with it. This cannot be undone."
    );
    expect(
      configManagerDeleteConnectorDefinitions.mock.calls.map((call) => call[3])
    ).toEqual([
      { force: true, deep: true, plan: true },
      { force: true, deep: true },
    ]);
  });
});
