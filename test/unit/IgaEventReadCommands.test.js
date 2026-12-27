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
 * The commands `frodo iga event list`, `describe` and `export`: what the
 * command line does before and after an operation runs. Each one runs for Cloud
 * only, ends with exit code 1 when the login fails, on a tenant without IGA and
 * whenever its operation says it failed, and with exit code 0 otherwise
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md);
 * `export` hands its options on to the operation that they name, and
 * `--allow-failures` to the one that exports to separate files
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * What the operations do is covered by IgaEventOps.test.js; the commands that
 * delete and import have their own files (IgaEventDeleteCommand.test.js,
 * IgaEventImportCommand.test.js).
 */

const getTokens = jest.fn();
const listEvents = jest.fn();
const describeEvent = jest.fn();
const exportEventToFile = jest.fn();
const exportEventsToFile = jest.fn();
const exportEventsToFiles = jest.fn();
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
jest.unstable_mockModule('../../src/ops/cloud/iga/IgaEventOps', () => ({
  listEvents,
  describeEvent,
  exportEventToFile,
  exportEventsToFile,
  exportEventsToFiles,
}));

const { default: listSetup } =
  await import('../../src/cli/iga/event/iga-event-list');
const { default: describeSetup } =
  await import('../../src/cli/iga/event/iga-event-describe');
const { default: exportSetup } =
  await import('../../src/cli/iga/event/iga-event-export');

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
  listEvents,
  describeEvent,
  exportEventToFile,
  exportEventsToFile,
  exportEventsToFiles,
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
  list: [listSetup, [], [listEvents]],
  'list -l': [listSetup, ['-l'], [listEvents]],
  'describe -i': [describeSetup, ['-i', 'a1'], [describeEvent]],
  'describe -n': [describeSetup, ['-n', 'Zion Onboarding'], [describeEvent]],
  'export -i': [exportSetup, ['-i', 'a1'], [exportEventToFile]],
  'export -n': [exportSetup, ['-n', 'Zion Onboarding'], [exportEventToFile]],
  'export -a': [exportSetup, ['-a'], [exportEventsToFile]],
  'export -A': [exportSetup, ['-A'], [exportEventsToFiles]],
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

describe('frodo iga event list', () => {
  test('lists the names, and with -l all the fields', async () => {
    await run(listSetup, []);
    await run(listSetup, ['-l']);

    expect(listEvents.mock.calls).toEqual([[false], [true]]);
  });
});

describe('frodo iga event describe', () => {
  test.each([
    [
      ['-i', 'a1'],
      ['a1', undefined],
    ],
    [
      ['-n', 'Zion Onboarding'],
      [undefined, 'Zion Onboarding'],
    ],
  ])('%j describes the event by id or by name', async (args, expected) => {
    await run(describeSetup, args);

    expect(describeEvent).toHaveBeenCalledWith(...expected);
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

describe('frodo iga event export', () => {
  test('is a multi-operation command, with --allow-failures', async () => {
    const program = await run(exportSetup, ['-A']);

    expect(program.multiOpCalled).toBe(true);
    expect(program.options.map((option) => option.long)).toContain(
      '--allow-failures'
    );
  });

  test.each([
    [
      ['-i', 'a1'],
      ['a1', undefined, undefined, true, false, { deps: true }],
    ],
    [
      ['-n', 'Zion Onboarding'],
      [undefined, 'Zion Onboarding', undefined, true, false, { deps: true }],
    ],
    [
      ['-i', 'a1', '-f', 'mine.json'],
      ['a1', undefined, 'mine.json', true, false, { deps: true }],
    ],
    [
      ['-i', 'a1', '-N'],
      ['a1', undefined, undefined, false, false, { deps: true }],
    ],
    [
      ['-i', 'a1', '-M'],
      ['a1', undefined, undefined, true, true, { deps: true }],
    ],
    [
      ['-i', 'a1', '--no-deps'],
      ['a1', undefined, undefined, true, false, { deps: false }],
    ],
    [
      ['-n', 'Zion Onboarding', '-N', '-M', '--no-deps', '-f', 'x.json'],
      [undefined, 'Zion Onboarding', 'x.json', false, true, { deps: false }],
    ],
  ])('%j exports one event to a file', async (args, expected) => {
    await run(exportSetup, args);

    expect(exportEventToFile).toHaveBeenCalledTimes(1);
    expect(exportEventToFile).toHaveBeenCalledWith(...expected);
    expect(exportEventsToFile).not.toHaveBeenCalled();
    expect(exportEventsToFiles).not.toHaveBeenCalled();
  });

  test.each([
    [['-a'], [undefined, true, false, { deps: true }]],
    [
      ['-a', '-f', 'all.json'],
      ['all.json', true, false, { deps: true }],
    ],
    [
      ['-a', '-N'],
      [undefined, false, false, { deps: true }],
    ],
    [
      ['-a', '-M'],
      [undefined, true, true, { deps: true }],
    ],
    [
      ['-a', '--no-deps'],
      [undefined, true, false, { deps: false }],
    ],
    [
      ['-a', '-N', '-M', '--no-deps', '-f', 'all.json'],
      ['all.json', false, true, { deps: false }],
    ],
  ])('%j exports all events to one file', async (args, expected) => {
    await run(exportSetup, args);

    expect(exportEventsToFile).toHaveBeenCalledTimes(1);
    expect(exportEventsToFile).toHaveBeenCalledWith(...expected);
    expect(exportEventToFile).not.toHaveBeenCalled();
    expect(exportEventsToFiles).not.toHaveBeenCalled();
  });

  test('a bare -f is handed on as it is, for the operation to give the default file name', async () => {
    // the host comes first: a value after -f would be taken as the file
    await run(exportSetup, ['-i', 'a1', '-f'], { hostFirst: true });

    expect(exportEventToFile).toHaveBeenCalledWith(
      'a1',
      undefined,
      true,
      true,
      false,
      { deps: true }
    );
  });

  test.each([
    [['-A'], [true, undefined, false, { deps: true }]],
    [
      ['-A', '-N'],
      [false, undefined, false, { deps: true }],
    ],
    [
      ['-A', '--allow-failures'],
      [true, true, false, { deps: true }],
    ],
    [
      ['-A', '-N', '-M', '--no-deps', '--allow-failures'],
      [false, true, true, { deps: false }],
    ],
  ])(
    '%j exports all events to separate files, and hands --allow-failures on',
    async (args, expected) => {
      await run(exportSetup, args);

      expect(exportEventsToFiles).toHaveBeenCalledTimes(1);
      expect(exportEventsToFiles).toHaveBeenCalledWith(...expected);
      expect(exportEventToFile).not.toHaveBeenCalled();
      expect(exportEventsToFile).not.toHaveBeenCalled();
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
