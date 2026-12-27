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
 * The command `config push restart` (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md,
 * confirmation first): what it does before the login, and what it hands to the operation. A plain restart that nobody can be
 * asked about is refused before the login; `-s` only reads the status and `--check` decides after its check, so neither is
 * refused there; `-y, --yes` is handed to the operation, which asks (or refuses) after the check. What the operation does with
 * it is in ConfigManagerPushRestartGuard.test.js, and the real command against a fake tenant in ConfigManagerPlainForm.test.js
 * (which cannot show the hand-over: the fake tenant serves no restart status).
 *
 * The operation and the login are stubs; the guard of the command is the real one, with the terminal switched by the test.
 */

const getTokens = jest.fn();
const configManagerRestart = jest.fn();
let terminal = true;
const printed = [];

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  state: {},
  frodo: {
    utils: {
      constants: {
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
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
  },
}));
jest.unstable_mockModule('@inquirer/confirm', () => ({
  default: async () => true,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
}));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => terminal,
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule(
  '../../src/configManagerOps/FrConfigRestartOps.ts',
  () => ({ configManagerRestart })
);

const { default: setup } =
  await import('../../src/cli/config-manager/config-manager-push/config-manager-push-restart');

const run = (...args) => setup().parseAsync(args, { from: 'user' });

beforeEach(() => {
  jest.clearAllMocks();
  printed.length = 0;
  process.exitCode = undefined;
  terminal = true;
  getTokens.mockResolvedValue(true);
  configManagerRestart.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = undefined;
});

describe('frodo config push restart', () => {
  test('hands -y, --yes to the operation, with the other options as they were given', async () => {
    await run('--yes', 'matrix');
    await run('-y', '--check', '--wait', 'matrix');

    expect(configManagerRestart.mock.calls).toEqual([
      [undefined, undefined, undefined, true],
      [undefined, true, true, true],
    ]);
    expect(process.exitCode).toBeUndefined();
  });

  test('hands nothing as the answer when -y was not given: the operation asks', async () => {
    await run('--check', 'matrix');

    expect(configManagerRestart.mock.calls).toEqual([
      [undefined, true, undefined, undefined],
    ]);
  });

  test('without a terminal and without -y a plain restart is refused before the login, with an error that names -y, --yes', async () => {
    terminal = false;

    await run('matrix');

    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerRestart).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(printed).toEqual([
      {
        msg: expect.stringMatching(
          /^Refusing to restart the environment without confirmation: .* Pass -y\/--yes to go ahead without asking\.$/
        ),
        type: 'error',
      },
    ]);
  });

  test('without a terminal -s and --check are not refused before the login: one only reads, the other decides after its check', async () => {
    terminal = false;

    await run('-s', 'matrix');
    await run('--check', 'matrix');

    expect(getTokens).toHaveBeenCalledTimes(2);
    expect(configManagerRestart.mock.calls).toEqual([
      [true, undefined, undefined, undefined],
      [undefined, true, undefined, undefined],
    ]);
    expect(printed).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  test('a terminal is not refused before the login: the operation asks', async () => {
    await run('matrix');

    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(configManagerRestart).toHaveBeenCalledTimes(1);
    expect(printed).toEqual([]);
  });

  test('exits 1 when the login fails (nothing is restarted) or the operation reports a failure', async () => {
    getTokens.mockResolvedValue(false);
    await run('-y', 'matrix');
    expect(process.exitCode).toBe(1);
    expect(configManagerRestart).not.toHaveBeenCalled();

    process.exitCode = undefined;
    getTokens.mockResolvedValue(true);
    configManagerRestart.mockResolvedValue(false);
    await run('-y', 'matrix');
    expect(process.exitCode).toBe(1);
  });
});
