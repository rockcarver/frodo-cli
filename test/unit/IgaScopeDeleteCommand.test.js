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
 * The command `frodo iga scope delete`: what the command line does before and
 * after an operation runs. It adds the shared `--allow-failures` option
 * (`.multiOp()`), runs for Cloud only, refuses a delete of all scopes that
 * nobody can be asked about before it logs in (naming `-y/--yes` and
 * `--dry-run`: a command that can delete more than the one object it names
 * asks first, see
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 * shows the plan and asks (the default answer is no) when there is a terminal,
 * never asks for one named scope, deletes nothing with `-d`, and sets the exit
 * code (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md)
 * to 1 whenever the operation says it failed, was declined or was refused.
 * What the operations do is covered by IgaScopeOps.test.js and
 * BulkDeleteItemFailures.test.js.
 *
 * The guard (src/utils/BulkDeleteGuard.ts) is the real one; the library, the
 * login, the console, the terminal and the question are stubs.
 */

const getTokens = jest.fn();
const deleteScope = jest.fn();
const deleteScopes = jest.fn();
const previewScopeDelete = jest.fn();
const printScopePlan = jest.fn();
const printMessage = jest.fn();
const confirm = jest.fn();
let terminal;
let isIga;
let constructed;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  state: {
    getHost: () => 'https://openam-matrix.example.com/am',
    getRealm: () => 'alpha',
    getIsIGA: () => isIga,
  },
  frodo: {
    utils: {
      constants: {
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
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
jest.unstable_mockModule('../../src/ops/cloud/iga/IgaScopeOps', () => ({
  deleteScope,
  deleteScopes,
  previewScopeDelete,
  printScopePlan,
}));

const { default: setup } = await import(
  '../../src/cli/iga/scope/iga-scope-delete'
);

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
  isIga = true;
  process.exitCode = 0;
  getTokens.mockResolvedValue(true);
  deleteScope.mockResolvedValue(true);
  deleteScopes.mockResolvedValue(true);
  previewScopeDelete.mockResolvedValue(true);
  printScopePlan.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

describe('the options', () => {
  test('is a multi-operation command for Cloud, and says so to the login', async () => {
    const program = await run(['-a', '-y']);

    expect(program.multiOpCalled).toBe(true);
    expect(constructed[0]).toBe('frodo iga scope delete');
    expect(constructed[2]).toEqual(['cloud']);
    expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud']);
  });

  test('-i, -n and -a select, -d is the dry run and -y the yes', async () => {
    const program = await run(['-i', 'x']);

    expect(program.options.map((option) => option.long).sort()).toEqual([
      '--all',
      '--allow-failures',
      '--dry-run',
      '--scope-id',
      '--scope-name',
      '--yes',
    ]);
    expect(
      program.options.find((option) => option.long === '--dry-run').short
    ).toBe('-d');
  });

  test.each([[['-i', 'x', '-n', 'y']], [['-i', 'x', '-a']], [['-n', 'y', '-a']]])(
    '%j is rejected while the command line is parsed',
    async (args) => {
      await expect(run(args)).rejects.toMatchObject({
        code: 'commander.conflictingOption',
      });

      expect(getTokens).not.toHaveBeenCalled();
    }
  );

  test('has usage examples, each of which runs without a prompt', async () => {
    const program = await run(['-i', 'x']);
    let help = '';
    program.configureOutput({ writeOut: (text) => (help += text) });
    program.outputHelp();

    const examples = help
      .split('\n')
      .filter((line) => line.trimStart().startsWith('$ frodo '));
    expect(examples.length).toBeGreaterThanOrEqual(5);
    // an example that deletes all carries -d or -y, and every example names its target
    for (const example of examples) {
      if (example.includes(' -a ')) expect(example).toMatch(/ -[dy] /);
      expect(example).toMatch(/ -[ina] /);
    }
  });
});

describe('a delete of all scopes (-a)', () => {
  test('is refused before the login without a terminal and without -y, naming -y/--yes and --dry-run, and exits 1', async () => {
    await run(['-a']);

    expect(getTokens).not.toHaveBeenCalled();
    expect(deleteScopes).not.toHaveBeenCalled();
    expect(refused()).toContain('all scopes');
    expect(refused()).toContain('-y/--yes');
    expect(refused()).toContain('--dry-run');
    expect(process.exitCode).toBe(1);
  });

  test('with -y goes on without a question and deletes', async () => {
    await run(['-a', '-y']);

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(refused()).toBeUndefined();
    expect(deleteScopes).toHaveBeenCalledTimes(1);
    expect(deleteScopes).toHaveBeenCalledWith(undefined, undefined);
    expect(process.exitCode).toBe(0);
  });

  test.each([[['-a', '-d']], [['-a', '-d', '-y']]])(
    '%j goes on without a question, and only shows the plan',
    async (args) => {
      await run(args);

      expect(confirm).not.toHaveBeenCalled();
      expect(refused()).toBeUndefined();
      expect(deleteScopes).toHaveBeenCalledWith(undefined, true);
      expect(deleteScope).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(0);
    }
  );

  test('on a terminal shows the plan first, asks with the default no, and deletes after a yes', async () => {
    terminal = true;
    printScopePlan.mockImplementation(async () => {
      expect(confirm).not.toHaveBeenCalled();
      return true;
    });

    await run(['-a']);

    expect(printScopePlan).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0].default).toBe(false);
    expect(messages().join('\n')).toContain(
      'This permanently deletes all scopes from https://openam-matrix.example.com/am (realm alpha).'
    );
    expect(deleteScopes).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test('on a terminal deletes nothing after a no, says so, and exits 1', async () => {
    terminal = true;

    await run(['-a'], { answer: false });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deleteScopes).not.toHaveBeenCalled();
    expect(messages()).toContain('Delete aborted.');
    expect(process.exitCode).toBe(1);
  });

  test('on a terminal does not ask when the plan failed, and exits 1', async () => {
    terminal = true;
    printScopePlan.mockResolvedValue(false);

    await run(['-a']);

    expect(confirm).not.toHaveBeenCalled();
    expect(deleteScopes).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the delete reports a failed item, and hands --allow-failures on', async () => {
    deleteScopes.mockResolvedValue(false);

    await run(['-a', '-y', '--allow-failures']);

    expect(deleteScopes).toHaveBeenCalledWith(true, undefined);
    expect(process.exitCode).toBe(1);
  });

  test('exits 0 when every item was deleted', async () => {
    await run(['-a', '-y']);

    expect(process.exitCode).toBe(0);
  });
});

describe('a named delete', () => {
  test.each([
    [['-i', 'a1'], ['a1', undefined]],
    [['-n', 'Zion Operators'], [undefined, 'Zion Operators']],
  ])('%j never asks, and hands the id or the name on', async (args, expected) => {
    terminal = true;

    await run(args);

    expect(confirm).not.toHaveBeenCalled();
    expect(refused()).toBeUndefined();
    expect(deleteScope).toHaveBeenCalledWith(...expected);
    expect(previewScopeDelete).not.toHaveBeenCalled();
    expect(deleteScopes).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  test.each([
    [['-i', 'a1', '-d'], ['a1', undefined]],
    [['-n', 'Zion Operators', '-d'], [undefined, 'Zion Operators']],
  ])('%j only previews: nothing is deleted', async (args, expected) => {
    await run(args);

    expect(previewScopeDelete).toHaveBeenCalledWith(...expected);
    expect(deleteScope).not.toHaveBeenCalled();
    expect(deleteScopes).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  test('exits 1 when the delete says it failed', async () => {
    deleteScope.mockResolvedValue(false);

    await run(['-n', 'Zion Operators']);

    expect(process.exitCode).toBe(1);
  });

  test('exits 1 when the preview says the scope is not there', async () => {
    previewScopeDelete.mockResolvedValue(false);

    await run(['-i', 'a1', '-d']);

    expect(process.exitCode).toBe(1);
  });
});

describe('a blank id or name', () => {
  test.each([
    [['-i', ' '], 'The scope id (-i) must not be blank.'],
    [['-n', '  '], 'The scope name (-n) must not be blank.'],
    [['-n', '\t', '-y'], 'The scope name (-n) must not be blank.'],
    [['-i', ' ', '-d'], 'The scope id (-i) must not be blank.'],
  ])(
    '%j is refused before the login, sends nothing and exits 1',
    async (args, message) => {
      terminal = true;

      await run(args);

      expect(messages()).toEqual([message]);
      expect(printMessage.mock.calls[0][1]).toBe('error');
      expect(getTokens).not.toHaveBeenCalled();
      expect(deleteScope).not.toHaveBeenCalled();
      expect(deleteScopes).not.toHaveBeenCalled();
      expect(previewScopeDelete).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );
});

describe('a run that cannot start', () => {
  test.each([[['-n', 'Zion Operators']], [['-a', '-y']], [['-i', 'a1', '-d']]])(
    '%j ends with exit code 1 when the login fails, and nothing is asked or run',
    async (args) => {
      getTokens.mockResolvedValue(false);

      await run(args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      expect(deleteScope).not.toHaveBeenCalled();
      expect(deleteScopes).not.toHaveBeenCalled();
      expect(previewScopeDelete).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );

  test.each([[['-n', 'Zion Operators']], [['-a', '-y']], [['-a', '-d']]])(
    '%j ends with exit code 1 on a tenant without IGA, and nothing is asked or run',
    async (args) => {
      isIga = false;

      await run(args);

      expect(messages()).toContain(
        'Command not supported for non-IGA cloud tenants'
      );
      expect(deleteScope).not.toHaveBeenCalled();
      expect(deleteScopes).not.toHaveBeenCalled();
      expect(previewScopeDelete).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      expect(process.exitCode).toBe(1);
    }
  );
});
