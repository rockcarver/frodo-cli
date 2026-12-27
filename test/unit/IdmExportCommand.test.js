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
 * The command `frodo idm export`: which operation each route runs and what it
 * hands on to it. The option `-M, --modified-properties` (false unless given)
 * reaches the operation of every route that writes more than the raw object:
 * `-i` (one configuration object), `-a` (all objects, one file) and `-A`
 * (all objects, separate files). `--raw` has no such option, and its
 * operation does not receive one. What the operations do with it is covered
 * by IdmExportModifiedPropertiesFakeAm.test.js, which runs the real CLI
 * against the fake tenant.
 */

const getTokens = jest.fn();
const exportConfigEntityToFile = jest.fn();
const exportRawConfigEntityToFile = jest.fn();
const exportAllConfigEntitiesToFile = jest.fn();
const exportAllConfigEntitiesToFiles = jest.fn();
const warnAboutOfflineConnectorServers = jest.fn();
const printMessage = jest.fn();
let directory;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  state: { getDirectory: () => directory },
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
jest.unstable_mockModule('../../src/ops/IdmOps', () => ({
  exportConfigEntityToFile,
  exportRawConfigEntityToFile,
  exportAllConfigEntitiesToFile,
  exportAllConfigEntitiesToFiles,
  warnAboutOfflineConnectorServers,
}));

const { default: setup } = await import('../../src/cli/idm/idm-export');

/** Runs the command with arguments and the host `matrix`, which comes last unless `hostFirst` says otherwise. */
async function run(args, { hostFirst = false } = {}) {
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
  exportConfigEntityToFile,
  exportRawConfigEntityToFile,
  exportAllConfigEntitiesToFile,
  exportAllConfigEntitiesToFiles,
];

beforeEach(() => {
  jest.clearAllMocks();
  directory = undefined;
  process.exitCode = 0;
  getTokens.mockResolvedValue(true);
  for (const operation of operations) operation.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = 0;
});

/** Whether exactly the operation `ran` was called. */
function expectOnly(ran) {
  for (const operation of operations) {
    expect(operation).toHaveBeenCalledTimes(operation === ran ? 1 : 0);
  }
}

describe('frodo idm export -i', () => {
  // (id, file, includeMeta, extract, keepModifiedProperties)
  test.each([
    [
      ['-i', 'sync'],
      ['sync', undefined, true, true, false],
    ],
    [
      ['-i', 'sync', '-M'],
      ['sync', undefined, true, true, true],
    ],
    [
      ['-i', 'sync', '--modified-properties'],
      ['sync', undefined, true, true, true],
    ],
    [
      ['-i', 'sync', '-x'],
      ['sync', undefined, true, false, false],
    ],
    [
      ['-i', 'sync', '-x', '-M'],
      ['sync', undefined, true, false, true],
    ],
    [
      ['-i', 'sync', '-N'],
      ['sync', undefined, false, true, false],
    ],
    [
      ['-i', 'sync', '-N', '-M'],
      ['sync', undefined, false, true, true],
    ],
    [
      ['-i', 'sync', '-x', '-N', '-M', '-f', 'mine.json'],
      ['sync', 'mine.json', false, false, true],
    ],
    [
      ['-Mi', 'script'],
      ['script', undefined, true, true, true],
    ],
  ])('%j exports one configuration object', async (args, expected) => {
    await run(args);

    expect(exportConfigEntityToFile).toHaveBeenCalledWith(...expected);
    expectOnly(exportConfigEntityToFile);
    expect(process.exitCode).toBe(0);
  });

  test('exits 1 when the export of the object fails', async () => {
    exportConfigEntityToFile.mockResolvedValue(false);

    await run(['-i', 'sync', '-M']);

    expect(process.exitCode).toBe(1);
  });
});

describe('frodo idm export --raw', () => {
  test.each([
    [
      ['-i', 'sync', '--raw'],
      ['sync', undefined],
    ],
    [
      ['-i', 'sync', '-r', '-f', 'mine.json'],
      ['sync', 'mine.json'],
    ],
  ])(
    '%j exports the raw object and hands on the id and the file only',
    async (args, expected) => {
      await run(args);

      expect(exportRawConfigEntityToFile).toHaveBeenCalledTimes(1);
      expect(exportRawConfigEntityToFile.mock.calls[0]).toEqual(expected);
      expectOnly(exportRawConfigEntityToFile);
    }
  );
});

describe('frodo idm export -a', () => {
  // (file, entitiesFile, includeMeta, allowFailures, keepModifiedProperties)
  test.each([
    [['-a'], [undefined, undefined, true, undefined, false]],
    [
      ['-a', '-M'],
      [undefined, undefined, true, undefined, true],
    ],
    [
      ['-a', '-N', '-M'],
      [undefined, undefined, false, undefined, true],
    ],
    [
      ['-a', '-M', '-f', 'all.json', '-e', 'entities.json'],
      ['all.json', 'entities.json', true, undefined, true],
    ],
    [
      ['-a', '--allow-failures'],
      [undefined, undefined, true, true, false],
    ],
    [
      ['-a', '--allow-failures', '-M'],
      [undefined, undefined, true, true, true],
    ],
  ])('%j exports all objects to one file', async (args, expected) => {
    await run(args);

    expect(exportAllConfigEntitiesToFile).toHaveBeenCalledWith(...expected);
    expectOnly(exportAllConfigEntitiesToFile);
    expect(warnAboutOfflineConnectorServers).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test('exits 1 when the export fails', async () => {
    exportAllConfigEntitiesToFile.mockResolvedValue(false);

    await run(['-a', '-M']);

    expect(process.exitCode).toBe(1);
  });
});

describe('frodo idm export -A', () => {
  beforeEach(() => {
    directory = 'out';
  });

  // (entitiesFile, includeMeta, extract, allowFailures, keepModifiedProperties)
  test.each([
    [['-A'], [undefined, true, true, undefined, false]],
    [
      ['-A', '-M'],
      [undefined, true, true, undefined, true],
    ],
    [
      ['-A', '-x', '-M'],
      [undefined, true, false, undefined, true],
    ],
    [
      ['-A', '-N', '-M'],
      [undefined, false, true, undefined, true],
    ],
    [
      ['-A', '-e', 'entities.json', '-M'],
      ['entities.json', true, true, undefined, true],
    ],
    [
      ['-A', '--allow-failures'],
      [undefined, true, true, true, false],
    ],
    [
      ['-A', '--allow-failures', '-M'],
      [undefined, true, true, true, true],
    ],
    [['-MA'], [undefined, true, true, undefined, true]],
  ])('%j exports all objects to separate files', async (args, expected) => {
    await run(args);

    expect(exportAllConfigEntitiesToFiles).toHaveBeenCalledWith(...expected);
    expectOnly(exportAllConfigEntitiesToFiles);
    expect(warnAboutOfflineConnectorServers).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(0);
  });

  test('exits 1 when the export fails', async () => {
    exportAllConfigEntitiesToFiles.mockResolvedValue(false);

    await run(['-A', '-M']);

    expect(process.exitCode).toBe(1);
  });
});

describe('the options that cannot be combined', () => {
  // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0032-mutually-exclusive-options-are-declared-and-never-contradict-a-requirement.md
  // (declared on both options; one side is enough for the parser, so only this test notices a missing side)
  test('-M and --raw each name the other', () => {
    const { options } = setup();
    const named = (long) => options.find((o) => o.long === long).conflictsWith;

    expect(named('--modified-properties')).toEqual(['raw']);
    expect(named('--raw')).toContain('modifiedProperties');
  });
});

describe('the login and the options that cannot be combined', () => {
  test.each([
    [['-i', 'sync', '-M']],
    [['-a', '-M']],
    [['-i', 'sync', '--raw']],
  ])('%j runs nothing and exits 1 when the login fails', async (args) => {
    getTokens.mockResolvedValue(false);

    await run(args);

    for (const operation of operations)
      expect(operation).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test('-A without a directory is refused, with the usage, before the login', async () => {
    const program = setup();
    program.exitOverride();
    program.configureOutput({ writeErr: () => {}, writeOut: () => {} });

    await expect(
      program.parseAsync(['-A', '-M', 'matrix'], { from: 'user' })
    ).rejects.toMatchObject({ code: 'commander.help' });

    expect(printMessage).toHaveBeenCalledWith(
      '-D or --directory required when using -A or --all-separate',
      'error'
    );
    for (const operation of operations)
      expect(operation).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test.each([
    [['-i', 'x', '-a']],
    [['-i', 'x', '-A']],
    [['-a', '-A']],
    [['-i', 'x', '-e', 'entities.json']],
    [['-A', '-f', 'all.json']],
    // -M is for the exports that keep modified properties apart from the raw one, which has no way to keep them
    [['-i', 'x', '--raw', '-M']],
    [['-i', 'x', '-M', '-r']],
  ])('%j is rejected while the command line is parsed', async (args) => {
    await expect(run(args)).rejects.toMatchObject({
      code: 'commander.conflictingOption',
    });

    expect(getTokens).not.toHaveBeenCalled();
  });
});
