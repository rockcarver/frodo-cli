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
 * The commands `frodo iga scope list`, `describe` and `export`: what the
 * command line does before and after an operation runs. Each one runs for Cloud
 * only, ends with exit code 1 when the login fails, on a tenant without IGA and
 * whenever its operation says it failed, and with exit code 0 otherwise
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md);
 * `export` hands its options on to the operation that they name, and
 * `--allow-failures` to the one that exports to separate files
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * What the operations do is covered by IgaScopeOps.test.js; the commands that
 * delete and import have their own files (IgaScopeDeleteCommand.test.js,
 * IgaScopeImportCommand.test.js).
 */

const getTokens = jest.fn();
const listScopes = jest.fn();
const describeScope = jest.fn();
const exportScopeToFile = jest.fn();
const exportScopesToFile = jest.fn();
const exportScopesToFiles = jest.fn();
const printMessage = jest.fn();
let isIga;
let constructed;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  state: { getIsIGA: () => isIga },
  frodo: { utils: { constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' } } },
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
jest.unstable_mockModule('../../src/ops/cloud/iga/IgaScopeOps', () => ({
  listScopes,
  describeScope,
  exportScopeToFile,
  exportScopesToFile,
  exportScopesToFiles,
}));

const { default: listSetup } = await import(
  '../../src/cli/iga/scope/iga-scope-list'
);
const { default: describeSetup } = await import(
  '../../src/cli/iga/scope/iga-scope-describe'
);
const { default: exportSetup } = await import(
  '../../src/cli/iga/scope/iga-scope-export'
);

/** Runs a command with arguments and the host `matrix`, which comes last unless `hostFirst` says otherwise. */
async function run(setup, args, { hostFirst = false } = {}) {
  const program = setup();
  program.exitOverride();
  program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
  await program.parseAsync(
    hostFirst ? ['matrix', ...args] : [...args, 'matrix'],
    { from: 'user' }
  );
  return program;
}

const operations = [
  listScopes,
  describeScope,
  exportScopeToFile,
  exportScopesToFile,
  exportScopesToFiles,
];
const messages = () => printMessage.mock.calls.map(([text]) => String(text));

beforeEach(() => {
  jest.clearAllMocks();
  isIga = true;
  process.exitCode = 0;
  getTokens.mockResolvedValue(true);
  for (const operation of operations) operation.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

/** The command lines of a command that run its operation, one per route. */
const ROUTES = {
  list: [listSetup, [], [listScopes]],
  'list -l': [listSetup, ['-l'], [listScopes]],
  'describe -i': [describeSetup, ['-i', 'a1'], [describeScope]],
  'describe -n': [describeSetup, ['-n', 'Zion Operators'], [describeScope]],
  'export -i': [exportSetup, ['-i', 'a1'], [exportScopeToFile]],
  'export -n': [exportSetup, ['-n', 'Zion Operators'], [exportScopeToFile]],
  'export -a': [exportSetup, ['-a'], [exportScopesToFile]],
  'export -A': [exportSetup, ['-A'], [exportScopesToFiles]],
};

describe('every route of list, describe and export', () => {
  const routes = Object.entries(ROUTES);

  test.each(routes)(
    '%s exits 0 when its operation succeeds',
    async (name, [setup, args]) => {
      await run(setup, args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBe(0);
    }
  );

  test.each(routes)(
    '%s exits 1 when its operation says it failed',
    async (name, [setup, args, ran]) => {
      for (const operation of ran) operation.mockResolvedValue(false);

      await run(setup, args);

      for (const operation of ran) expect(operation).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBe(1);
    }
  );

  test.each(routes)(
    '%s exits 1 when the login fails, and runs nothing',
    async (name, [setup, args]) => {
      getTokens.mockResolvedValue(false);

      await run(setup, args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );

  test.each(routes)(
    '%s exits 1 on a tenant without IGA, says so, and runs nothing',
    async (name, [setup, args]) => {
      isIga = false;

      await run(setup, args);

      expect(messages()).toEqual([
        'Command not supported for non-IGA cloud tenants',
      ]);
      expect(printMessage.mock.calls[0][1]).toBe('error');
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );

  test.each(routes)(
    '%s says to the login that it is a command for Cloud',
    async (name, [setup, args]) => {
      await run(setup, args);

      expect(constructed[2]).toEqual(['cloud']);
      expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud']);
    }
  );
});

describe('a blank id or name of describe and export', () => {
  test.each([
    ['describe', ['-i', ' '], 'The scope id (-i) must not be blank.'],
    ['describe', ['-n', '  '], 'The scope name (-n) must not be blank.'],
    ['export', ['-i', ' '], 'The scope id (-i) must not be blank.'],
    ['export', ['-n', '  '], 'The scope name (-n) must not be blank.'],
  ])(
    '%s %j is refused before the login, runs nothing and exits 1',
    async (verb, args, message) => {
      await run(verb === 'describe' ? describeSetup : exportSetup, args);

      expect(messages()).toEqual([message]);
      expect(getTokens).not.toHaveBeenCalled();
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );
});

describe('frodo iga scope list', () => {
  test('lists the names, and with -l all the fields', async () => {
    await run(listSetup, []);
    await run(listSetup, ['-l']);

    expect(listScopes.mock.calls).toEqual([[false], [true]]);
  });
});

describe('frodo iga scope describe', () => {
  test.each([
    [['-i', 'a1'], ['a1', undefined]],
    [['-n', 'Zion Operators'], [undefined, 'Zion Operators']],
  ])('%j describes the scope by id or by name', async (args, expected) => {
    await run(describeSetup, args);

    expect(describeScope).toHaveBeenCalledWith(...expected);
  });

  test.each([[['-i', 'x', '-n', 'y']]])(
    '%j is rejected while the command line is parsed',
    async (args) => {
      await expect(run(describeSetup, args)).rejects.toMatchObject({
        code: 'commander.conflictingOption',
      });

      expect(getTokens).not.toHaveBeenCalled();
    }
  );
});

describe('frodo iga scope export', () => {
  test('is a multi-operation command, with --allow-failures', async () => {
    const program = await run(exportSetup, ['-A']);

    expect(program.multiOpCalled).toBe(true);
    expect(program.options.map((option) => option.long)).toContain(
      '--allow-failures'
    );
  });

  test.each([
    [['-i', 'a1'], ['a1', undefined, undefined, true, false]],
    [['-n', 'Zion Operators'], [undefined, 'Zion Operators', undefined, true, false]],
    [['-i', 'a1', '-f', 'mine.json'], ['a1', undefined, 'mine.json', true, false]],
    [['-i', 'a1', '-N'], ['a1', undefined, undefined, false, false]],
    [['-i', 'a1', '-N', '-M'], ['a1', undefined, undefined, false, true]],
    [['-n', 'Zion Operators', '-N', '-f', 'x.json'], [undefined, 'Zion Operators', 'x.json', false, false]],
  ])('%j exports one scope to a file', async (args, expected) => {
    await run(exportSetup, args);

    expect(exportScopeToFile).toHaveBeenCalledTimes(1);
    expect(exportScopeToFile).toHaveBeenCalledWith(...expected);
    expect(exportScopesToFile).not.toHaveBeenCalled();
    expect(exportScopesToFiles).not.toHaveBeenCalled();
  });

  test.each([
    [['-a'], [undefined, true, false]],
    [['-a', '-f', 'all.json'], ['all.json', true, false]],
    [['-a', '-N'], [undefined, false, false]],
    [['-a', '-N', '-M'], [undefined, false, true]],
    [['-a', '-N', '-f', 'all.json'], ['all.json', false, false]],
  ])('%j exports all scopes to one file', async (args, expected) => {
    await run(exportSetup, args);

    expect(exportScopesToFile).toHaveBeenCalledTimes(1);
    expect(exportScopesToFile).toHaveBeenCalledWith(...expected);
    expect(exportScopeToFile).not.toHaveBeenCalled();
    expect(exportScopesToFiles).not.toHaveBeenCalled();
  });

  test('a bare -f is handed on as it is, for the operation to give the default file name', async () => {
    // the host comes first: a value after -f would be taken as the file
    await run(exportSetup, ['-i', 'a1', '-f'], { hostFirst: true });

    expect(exportScopeToFile).toHaveBeenCalledWith('a1', undefined, true, true, false);
  });

  test.each([
    [['-A'], [true, undefined, false]],
    [['-A', '-N'], [false, undefined, false]],
    [['-A', '-N', '-M'], [false, undefined, true]],
    [['-A', '--allow-failures'], [true, true, false]],
    [['-A', '-N', '--allow-failures'], [false, true, false]],
  ])(
    '%j exports all scopes to separate files, and hands --allow-failures on',
    async (args, expected) => {
      await run(exportSetup, args);

      expect(exportScopesToFiles).toHaveBeenCalledTimes(1);
      expect(exportScopesToFiles).toHaveBeenCalledWith(...expected);
      expect(exportScopeToFile).not.toHaveBeenCalled();
      expect(exportScopesToFile).not.toHaveBeenCalled();
    }
  );

  test.each([
    [['-i', 'x', '-n', 'y']],
    [['-i', 'x', '-a']],
    [['-n', 'y', '-A']],
    [['-a', '-A']],
    [['-A', '-f', 'f.json']],
  ])('%j is rejected while the command line is parsed', async (args) => {
    await expect(run(exportSetup, args)).rejects.toMatchObject({
      code: 'commander.conflictingOption',
    });

    expect(getTokens).not.toHaveBeenCalled();
  });
});
