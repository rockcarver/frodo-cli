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
 * The command `frodo iga event import`: what the command line does before and
 * after an operation runs. It adds the shared `--allow-failures` option
 * (`.multiOp()`), runs for Cloud only, refuses `-i`, `-n` and `-a` without `-f`
 * before it logs in, picks the one operation that the options name (a event by
 * id or name, the first event of a file, all events of a file, all events of
 * the files of a directory) and sets the exit code
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md)
 * to 1 whenever the operation says it failed. What the operations do is covered
 * by IgaEventOps.test.js.
 */

const getTokens = jest.fn();
const importEventFromFile = jest.fn();
const importFirstEventFromFile = jest.fn();
const importEventsFromFile = jest.fn();
const importEventsFromFiles = jest.fn();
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
  importEventFromFile,
  importFirstEventFromFile,
  importEventsFromFile,
  importEventsFromFiles,
}));

const { default: setup } =
  await import('../../src/cli/iga/event/iga-event-import');

async function run(args) {
  const program = setup();
  program.exitOverride();
  program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
  await program.parseAsync([...args, 'matrix'], { from: 'user' });
  return program;
}

const operations = [
  importEventFromFile,
  importFirstEventFromFile,
  importEventsFromFile,
  importEventsFromFiles,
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

describe('the options', () => {
  test('is a multi-operation command for Cloud, and says so to the login', async () => {
    const program = await run(['-A']);

    expect(program.multiOpCalled).toBe(true);
    expect(constructed[0]).toBe('frodo iga event import');
    expect(constructed[2]).toEqual(['cloud']);
    expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud']);
  });

  test('-f takes a value: a bare -f is not a file', async () => {
    const program = await run(['-A']);

    const file = program.options.find((option) => option.long === '--file');
    expect(file.required).toBe(true);
    expect(file.optional).toBe(false);
  });

  test.each([
    [['-i', 'x', '-n', 'y', '-f', 'f.json']],
    [['-i', 'x', '-a', '-f', 'f.json']],
    [['-n', 'y', '-A']],
    [['-a', '-A']],
    [['-A', '-f', 'f.json']],
  ])('%j is rejected while the command line is parsed', async (args) => {
    await expect(run(args)).rejects.toMatchObject({
      code: 'commander.conflictingOption',
    });

    expect(getTokens).not.toHaveBeenCalled();
  });
});

describe('-i, -n and -a need -f', () => {
  test.each([[['-i', 'x']], [['-n', 'y']], [['-a']]])(
    '%j is refused before the login, names -f, imports nothing and exits 1',
    async (args) => {
      await run(args);

      expect(messages()).toEqual([
        '-f, --file required with -i, --event-id, -n, --event-name, -a, and --all flags',
      ]);
      expect(printMessage.mock.calls[0][1]).toBe('error');
      expect(getTokens).not.toHaveBeenCalled();
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );
});

describe('the operation that the options name', () => {
  test.each([
    [
      ['-i', 'a1', '-f', 'f.json'],
      importEventFromFile,
      ['f.json', 'a1', undefined, undefined, { deps: true }],
    ],
    [
      ['-n', 'Zion Onboarding', '-f', 'f.json'],
      importEventFromFile,
      ['f.json', undefined, 'Zion Onboarding', undefined, { deps: true }],
    ],
    [['-f', 'f.json'], importFirstEventFromFile, ['f.json', { deps: true }]],
    [
      ['-a', '-f', 'f.json'],
      importEventsFromFile,
      ['f.json', undefined, { deps: true }],
    ],
    [
      ['-a', '-f', 'f.json', '--allow-failures'],
      importEventsFromFile,
      ['f.json', true, { deps: true }],
    ],
    [['-A'], importEventsFromFiles, [undefined, { deps: true }]],
    [['-A', '--allow-failures'], importEventsFromFiles, [true, { deps: true }]],
    [
      ['-i', 'a1', '-f', 'f.json', '--allow-failures', '--no-deps'],
      importEventFromFile,
      ['f.json', 'a1', undefined, true, { deps: false }],
    ],
    [
      ['-f', 'f.json', '--no-deps'],
      importFirstEventFromFile,
      ['f.json', { deps: false }],
    ],
    [
      ['-a', '-f', 'f.json', '--no-deps'],
      importEventsFromFile,
      ['f.json', undefined, { deps: false }],
    ],
    [['-A', '--no-deps'], importEventsFromFiles, [undefined, { deps: false }]],
  ])(
    '%j runs one operation, with its arguments, and exits 0',
    async (args, operation, expected) => {
      await run(args);

      expect(operation).toHaveBeenCalledTimes(1);
      expect(operation).toHaveBeenCalledWith(...expected);
      for (const other of operations.filter((o) => o !== operation)) {
        expect(other).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(0);
    }
  );

  test.each([
    [['-i', 'a1', '-f', 'f.json']],
    [['-f', 'f.json']],
    [['-a', '-f', 'f.json']],
    [['-A']],
  ])('%j exits 1 when the operation says it failed', async (args) => {
    for (const operation of operations) operation.mockResolvedValue(false);

    await run(args);

    expect(process.exitCode).toBe(1);
  });
});

describe('a run that cannot start', () => {
  test.each([[['-f', 'f.json']], [['-A']], [['-i', 'a1', '-f', 'f.json']]])(
    '%j ends with exit code 1 when the login fails, and imports nothing',
    async (args) => {
      getTokens.mockResolvedValue(false);

      await run(args);

      expect(getTokens).toHaveBeenCalledTimes(1);
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );

  test.each([[['-f', 'f.json']], [['-A']], [['-i', 'a1', '-f', 'f.json']]])(
    '%j ends with exit code 1 on a tenant without IGA, and imports nothing',
    async (args) => {
      isIga = false;

      await run(args);

      expect(messages()).toContain(
        'Command not supported for non-IGA cloud tenants'
      );
      for (const operation of operations) {
        expect(operation).not.toHaveBeenCalled();
      }
      expect(process.exitCode).toBe(1);
    }
  );
});
