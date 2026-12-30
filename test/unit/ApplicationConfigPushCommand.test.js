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
 * The command `config push apps` (record 0040 and 0042): it adds
 * the shared `--allow-failures` option (`.multiOp()`), runs for Cloud and ForgeOps,
 * logs in first, hands the name, the realm and the value of `--allow-failures` to
 * the ops function, and exits 1 when the login fails or the ops function reports a
 * failure. What the ops function does is covered by ApplicationConfigPush.test.js.
 */

const getTokens = jest.fn();
const configManagerImportApplications = jest.fn();
let constructed;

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
      constructed = args;
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    usesRealm() {
      return this;
    }
    multiOp() {
      this.multiOpCalled = true;
      return this.option('--allow-failures');
    }
    // adds --allow-unresolved-esv on a command that writes text or files that can name an ESV placeholder; the mock only lets the chain go on
    writesEsvPlaceholders() {
      return this;
    }
  },
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
// the realm checks of the commands are proven against a fake tenant (ConfigRealmArgumentFakeTenant)
jest.unstable_mockModule('../../src/ops/configManager/RealmRefusal', () => ({
  refusesRootRealmOfCloud: () => false,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/ApplicationConfigOps', () => ({
  configManagerImportApplications,
}));

const { default: setup } =
  await import('../../src/cli/config-manager/config-manager-push/config-manager-push-applications');

const run = (...args) => {
  const program = setup();
  return program.parseAsync(args, { from: 'user' }).then(() => program);
};

beforeEach(() => {
  jest.clearAllMocks();
  process.exitCode = undefined;
  getTokens.mockResolvedValue(true);
  configManagerImportApplications.mockResolvedValue(true);
});
afterEach(() => {
  process.exitCode = undefined;
});

describe('frodo config push apps', () => {
  test('is a multi-operation command, for Cloud and ForgeOps', async () => {
    const program = await run();

    expect(program.multiOpCalled).toBe(true);
    expect(constructed[0]).toBe('frodo config push apps');
    expect(constructed[2]).toEqual(['cloud', 'forgeops']);
  });

  test('logs in for those deployment types, then pushes what was asked: name, realm and the value of --allow-failures', async () => {
    await run('-n', 'Zion Portal', '--allow-failures', 'matrix', 'alpha');

    expect(getTokens).toHaveBeenCalledWith(false, true, ['cloud', 'forgeops']);
    expect(configManagerImportApplications).toHaveBeenCalledWith(
      'Zion Portal',
      'alpha',
      true,
      undefined
    );
    expect(process.exitCode).toBeUndefined();
  });

  test('--name is the permanent alias of -n, --app-name', async () => {
    await run('--name', 'Zion Portal', 'matrix', 'alpha');

    expect(configManagerImportApplications).toHaveBeenCalledWith(
      'Zion Portal',
      'alpha',
      undefined,
      undefined
    );
  });

  test('-i, --app-id pushes the application with that id, and no name', async () => {
    await run('-i', 'app-id-1', 'matrix', 'alpha');

    expect(configManagerImportApplications).toHaveBeenCalledWith(
      undefined,
      'alpha',
      undefined,
      'app-id-1'
    );
  });

  test('without a name and without a realm it pushes everything, and failures are not allowed by default', async () => {
    await run('matrix');

    expect(configManagerImportApplications).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
      undefined
    );
  });

  test('a failed login exits 1 and pushes nothing', async () => {
    getTokens.mockResolvedValue(false);

    await run('matrix', 'alpha');

    expect(configManagerImportApplications).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  test('a push that fails exits 1', async () => {
    configManagerImportApplications.mockResolvedValue(false);

    await run('matrix', 'alpha');

    expect(process.exitCode).toBe(1);
  });
});
