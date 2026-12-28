import { jest } from '@jest/globals';
import { Command } from 'commander';

/**
 * `frodo dcc session` init, apply and abort hand `-w, --wait`, `-T, --timeout`
 * and `--json` to their operation, and set the exit code from what the
 * operation answers; `--timeout` without `--wait` is refused. `state` has
 * nothing to wait for and passes `--json` only.
 *
 * The operations and the login are mocked: this pins how the commands wire them.
 */

const getTokens = jest.fn();
const applyDirectConfigurationSession = jest.fn();
const initDirectConfigurationSession = jest.fn();
const abortDirectConfigurationSession = jest.fn();
const readDirectConfigurationSessionState = jest.fn();
const verboseMessage = jest.fn();
const printMessage = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    utils: { constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' } },
  },
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(...args);
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
      this.exitOverride();
      this.configureOutput({ writeOut: () => {}, writeErr: () => {} });
    }

    handleDefaultArgsAndOpts() {}
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule(
  '../../src/ops/cloud/EnvDirectConfigurationControlOps',
  () => ({
    applyDirectConfigurationSession,
    initDirectConfigurationSession,
    abortDirectConfigurationSession,
    readDirectConfigurationSessionState,
  })
);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  verboseMessage,
  printMessage,
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));

const dir = '../../src/cli/dcc/';
const { default: setupApply } = await import(`${dir}dcc-session-apply`);
const { default: setupInit } = await import(`${dir}dcc-session-init`);
const { default: setupAbort } = await import(`${dir}dcc-session-abort`);
const { default: setupState } = await import(`${dir}dcc-session-state`);

async function run(setup, args) {
  process.exitCode = 0;
  let error;
  try {
    await setup().parseAsync(args, { from: 'user' });
  } catch (e) {
    error = e;
  }
  const exitCode = process.exitCode;
  process.exitCode = 0;
  return { exitCode, error };
}

beforeEach(() => {
  jest.clearAllMocks();
  getTokens.mockResolvedValue(true);
  applyDirectConfigurationSession.mockResolvedValue(true);
  initDirectConfigurationSession.mockResolvedValue(true);
  abortDirectConfigurationSession.mockResolvedValue(true);
  readDirectConfigurationSessionState.mockResolvedValue(true);
});

describe('dcc session apply', () => {
  test.each([
    [[], undefined, false],
    [['-w'], undefined, true],
    [['--wait'], undefined, true],
    [['--json'], true, false],
    [['--json', '--wait'], true, true],
    [['-w', '--json'], true, true],
  ])('%j passes json %s and wait %s on', async (args, json, wait) => {
    expect((await run(setupApply, args)).exitCode).toBe(0);

    expect(applyDirectConfigurationSession).toHaveBeenCalledTimes(1);
    const [jsonArgument, waitArgument] =
      applyDirectConfigurationSession.mock.calls[0];
    expect(jsonArgument).toBe(json);
    expect(Boolean(waitArgument)).toBe(wait);
    if (wait) expect(waitArgument).toBe(true);
  });

  test.each([[[]], [['--wait']]])(
    '%j sets the exit code 1 when the operation fails',
    async (args) => {
      applyDirectConfigurationSession.mockResolvedValue(false);

      expect((await run(setupApply, args)).exitCode).toBe(1);
    }
  );

  test.each([[[]], [['--wait']]])(
    '%j sets the exit code 1 and calls nothing when the login fails',
    async (args) => {
      getTokens.mockResolvedValue(false);

      expect((await run(setupApply, args)).exitCode).toBe(1);
      expect(applyDirectConfigurationSession).not.toHaveBeenCalled();
    }
  );

  test('says what it does in the verbose output, as the removed command did', async () => {
    await run(setupApply, []);

    expect(verboseMessage).toHaveBeenCalledWith(
      'Applying changes from direct configuration session.'
    );
  });

});

describe.each([
  ['init', setupInit, initDirectConfigurationSession],
  ['apply', setupApply, applyDirectConfigurationSession],
  ['abort', setupAbort, abortDirectConfigurationSession],
])('dcc session %s --wait and --timeout', (_name, setup, operation) => {
  test('declares -w, --wait, -T, --timeout <seconds> and --json', () => {
    const flags = setup().options.map((option) => option.flags);

    expect(flags).toEqual(
      expect.arrayContaining([
        '-w, --wait',
        '-T, --timeout <seconds>',
        '--json',
      ])
    );
  });

  test.each([
    [[], undefined, undefined],
    [['--wait'], true, undefined],
    [['-w', '--timeout', '1800'], true, 1800],
    [['--wait', '-T', '2.5'], true, 2.5],
  ])('%j passes wait %s and timeout %s on', async (args, wait, timeout) => {
    expect((await run(setup, args)).exitCode).toBe(0);

    expect(operation.mock.calls[0]).toEqual([undefined, wait, timeout]);
  });

  test.each([
    [['--timeout', '60'], '--timeout requires --wait.'],
    [['-T', '60', '--json'], '{"error":"--timeout requires --wait."}'],
  ])(
    '%j without --wait is refused before the login',
    async (args, message) => {
      expect((await run(setup, args)).exitCode).toBe(1);

      expect(printMessage).toHaveBeenCalledWith(message, 'error');
      expect(getTokens).not.toHaveBeenCalled();
      expect(operation).not.toHaveBeenCalled();
    }
  );

  test.each(['0', '-1', 'abc', ''])(
    'refuses --timeout %j while the command line is read',
    async (value) => {
      const { error } = await run(setup, ['--wait', '--timeout', value]);

      expect(error?.code).toBe('commander.invalidArgument');
      expect(operation).not.toHaveBeenCalled();
    }
  );
});

describe.each([
  [
    'init',
    setupInit,
    initDirectConfigurationSession,
    'Initializing direct configuration session.',
  ],
  [
    'abort',
    setupAbort,
    abortDirectConfigurationSession,
    'Aborting direct configuration session.',
  ],
])('dcc session %s', (_name, setup, operation, verbose) => {
  test('says what it does in the verbose output, as the removed command did', async () => {
    await run(setup, []);

    expect(verboseMessage).toHaveBeenCalledWith(verbose);
  });

  test('sets the exit code 1 when the operation fails', async () => {
    operation.mockResolvedValue(false);

    expect((await run(setup, [])).exitCode).toBe(1);
  });
});

describe('dcc session state', () => {
  test.each([
    [[], undefined],
    [['--json'], true],
  ])('%j passes json %s and nothing else on', async (args, json) => {
    expect((await run(setupState, args)).exitCode).toBe(0);

    expect(readDirectConfigurationSessionState.mock.calls).toEqual([[json]]);
  });

  test('says what it does in the verbose output, as the removed command did', async () => {
    await run(setupState, []);

    expect(verboseMessage).toHaveBeenCalledWith(
      'Reading direct configuration session state.'
    );
  });

  test.each(['--wait', '--timeout=1'])('does not know %s', async (option) => {
    const { error } = await run(setupState, [option]);

    expect(error?.code).toBe('commander.unknownOption');
    expect(readDirectConfigurationSessionState).not.toHaveBeenCalled();
  });

  test('sets the exit code 1 when the operation fails', async () => {
    readDirectConfigurationSessionState.mockResolvedValue(false);

    expect((await run(setupState, [])).exitCode).toBe(1);
  });
});
