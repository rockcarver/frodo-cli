import { jest } from '@jest/globals';
import { Command } from 'commander';

/**
 * The ten commands `config-manager pull|push secrets|service-objects|themes|
 * custom-nodes|endpoints` as record 0040 asks of a command that handles several
 * items: each one adds the shared `--allow-failures` option (`.multiOp()`),
 * hands its value to the ops function after the arguments it had before, and
 * exits 1 when the ops function reports a failure or when the login fails. What
 * the ops functions of secrets do is covered by ConfigManagerSecretsFakeTenant.test.js; those of the others by their own
 * tables.
 */

const OPS = {
  'src/ops/configManager/FrConfigSecretOps': [
    'configManagerExportSecrets',
    'configManagerImportSecrets',
    'findSecretVersionsToPrune',
  ],
  'src/ops/configManager/FrConfigServiceObjectsOps': [
    'configManagerExportServiceObjectsFromFile',
    'configManagerImportServiceObjects',
  ],
  'src/ops/configManager/FrConfigThemeOps': [
    'configManagerExportThemes',
    'configManagerImportThemes',
  ],
  'src/ops/configManager/FrConfigCustomNodesOps': [
    'configManagerExportCustomNodes',
    'configManagerImportCustomNodes',
  ],
  'src/ops/configManager/FrConfigEndpointsOps': [
    'configManagerExportEndpoints',
    'configManagerImportEndpoints',
  ],
};
const ops = {};
for (const [module, names] of Object.entries(OPS)) {
  const exports = {};
  for (const name of names) {
    exports[name] = jest.fn();
    ops[name] = exports[name];
  }
  jest.unstable_mockModule(`../../${module}`, () => exports);
}
const getTokens = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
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
      super(...args);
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
      return this;
    }
    // adds --allow-unresolved-esv on a command that writes text or files that can name an ESV placeholder; the mock only lets the chain go on
    writesEsvPlaceholders() {
      return this;
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
}));
// push secrets: a prune is guarded (record 0037, covered by
// ConfigManagerPushSecretsCommand.test.js); here the guard lets it through
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete: jest.fn(() => true),
  confirmBulkDelete: jest.fn(async () => true),
}));
jest.unstable_mockModule('../../src/ops/cloud/SecretsOps', () => ({
  printPrunePlan: jest.fn(),
  summarizePrunePlan: jest.fn(() => ({ secrets: 0, affected: 0, versions: 0 })),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));

/**
 * `options` are set on the command, `before` is what the ops function is called
 * with ahead of the value of `--allow-failures`. The realm the action gets is
 * `alpha`.
 */
const COMMANDS = [
  {
    name: 'config-manager pull secrets',
    path: 'config-manager-pull/config-manager-pull-secrets',
    op: 'configManagerExportSecrets',
    options: { activeOnly: true, report: true },
    before: [true, true],
  },
  {
    name: 'config-manager push secrets',
    path: 'config-manager-push/config-manager-push-secrets',
    op: 'configManagerImportSecrets',
    options: { secretId: 'esv-a', prune: true, yes: true },
    before: ['esv-a', true],
  },
  {
    name: 'config-manager pull service-objects',
    path: 'config-manager-pull/config-manager-pull-service-objects',
    op: 'configManagerExportServiceObjectsFromFile',
    options: { configFile: 'service-objects.json' },
    before: ['service-objects.json'],
  },
  {
    name: 'config-manager push service-objects',
    path: 'config-manager-push/config-manager-push-service-objects',
    op: 'configManagerImportServiceObjects',
    options: {},
    before: [],
  },
  {
    name: 'config-manager pull themes',
    path: 'config-manager-pull/config-manager-pull-themes',
    op: 'configManagerExportThemes',
    options: {},
    before: ['alpha'],
  },
  {
    name: 'config-manager push themes',
    path: 'config-manager-push/config-manager-push-themes',
    op: 'configManagerImportThemes',
    options: {},
    before: ['alpha'],
  },
  {
    name: 'config-manager pull custom-nodes',
    path: 'config-manager-pull/config-manager-pull-custom-nodes',
    op: 'configManagerExportCustomNodes',
    options: { nodeName: 'My Node' },
    before: ['My Node'],
  },
  {
    name: 'config-manager push custom-nodes',
    path: 'config-manager-push/config-manager-push-custom-nodes',
    op: 'configManagerImportCustomNodes',
    options: { nodeName: 'My Node', filenameFilter: '~node' },
    before: ['My Node', '~node'],
  },
  {
    name: 'config-manager pull endpoints',
    path: 'config-manager-pull/config-manager-pull-endpoints',
    op: 'configManagerExportEndpoints',
    options: { endpointId: 'my-endpoint' },
    before: ['my-endpoint'],
  },
  {
    name: 'config-manager push endpoints',
    path: 'config-manager-push/config-manager-push-endpoints',
    op: 'configManagerImportEndpoints',
    options: { endpointId: 'my-endpoint', filenameFilter: '~endpoint' },
    before: ['my-endpoint', '~endpoint'],
  },
];

const setups = {};
for (const c of COMMANDS) {
  setups[c.path] = (
    await import(`../../src/cli/config-manager/${c.path}`)
  ).default;
}

/** Runs the action of the command as commander does, with the given options. */
async function invoke(program, options) {
  process.exitCode = 0;
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
  }
  return program._actionHandler.call(program, [
    undefined,
    'alpha',
    undefined,
    undefined,
  ]);
}

describe.each(COMMANDS)('$name', (c) => {
  let exitCodeBefore;

  beforeEach(() => {
    jest.clearAllMocks();
    exitCodeBefore = process.exitCode;
    getTokens.mockResolvedValue(true);
    for (const op of Object.values(ops)) op.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    process.exitCode = exitCodeBefore;
  });

  test('adds the shared --allow-failures option', () => {
    expect(setups[c.path]().multiOpCalled).toBe(true);
  });

  test.each([true, undefined])(
    'hands its options and the value of --allow-failures (%s) to the ops function',
    async (allowFailures) => {
      await invoke(setups[c.path](), { ...c.options, allowFailures });

      expect(ops[c.op].mock.calls).toEqual([[...c.before, allowFailures]]);
      expect(process.exitCode).toBe(0);
    }
  );

  test('exits 1 when the ops function reports a failure', async () => {
    ops[c.op].mockResolvedValue(false);

    await invoke(setups[c.path](), { ...c.options, allowFailures: true });

    expect(ops[c.op].mock.calls).toHaveLength(1);
    expect(process.exitCode).toBe(1);
  });

  test('exits 1 and does nothing when the login fails', async () => {
    getTokens.mockResolvedValue(false);

    await invoke(setups[c.path](), c.options);

    for (const op of Object.values(ops)) expect(op.mock.calls).toHaveLength(0);
    expect(process.exitCode).toBe(1);
  });
});
