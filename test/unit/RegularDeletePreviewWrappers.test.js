import { jest } from '@jest/globals';
import * as frodoLib from '@rockcarver/frodo-lib';

/**
 * The wrappers that the regular delete commands call to reach the delete code
 * of the configuration types (src/ops/<Type>Ops.ts): a preview is the delete
 * function with `dryRun` and without `allowFailures`, whatever the command line says (a
 * named object that is not there must fail a dry run, so the flag that forgives
 * failed deletes never reaches it), and the real delete is the leaf without
 * `dryRun`. The leaf is mocked, so that the arguments it gets are the proof.
 * Where a leaf can be forgiven for a miss (a theme by name), the wrapper's
 * argument decides the exit code of the dry run, and the tenant tests show it.
 */
const ROWS = [
  {
    ops: '../../src/ops/cloud/SecretsOps',
    leaf: '../../src/ops/configManager/FrConfigSecretOps',
    leafFn: 'configManagerDeleteSecrets',
    alsoUsed: ['showSecretDeletePlan'],
    preview: 'previewSecretDelete',
  },
  {
    ops: '../../src/ops/cloud/VariablesOps',
    leaf: '../../src/ops/configManager/FrConfigVariableOps',
    leafFn: 'configManagerDeleteVariables',
    preview: 'previewVariableDelete',
  },
  {
    ops: '../../src/ops/EmailTemplateOps',
    leaf: '../../src/ops/configManager/FrConfigEmailTemplatesOps',
    leafFn: 'configManagerDeleteEmailTemplates',
    preview: 'previewEmailTemplateDelete',
    real: 'deleteEmailTemplates',
  },
];

// the plan of a delete of everything is the leaf with dryRun and no name
const PLANS = [
  {
    ops: '../../src/ops/NodeOps',
    leaf: '../../src/ops/configManager/FrConfigCustomNodesOps',
    leafFn: 'configManagerDeleteCustomNodes',
    plan: 'printCustomNodesDeletePlan',
  },
];

const leafMocks = {};
const opsModules = {};
for (const row of ROWS) {
  // only the function the wrapper calls: the real module is not loaded, so
  // that nothing that imports the wrapper's module is loaded before the mock
  leafMocks[row.leaf] = Object.fromEntries(
    [row.leafFn, ...(row.alsoUsed ?? [])].map((name) => [name, jest.fn()])
  );
  jest.unstable_mockModule(row.leaf, () => leafMocks[row.leaf]);
}
// the preview of one object of a kind that has an engine plan: the engine with the name and the one realm
const ENGINE_PLANS = [
  {
    ops: '../../src/ops/CIMDProfileOps',
    leaf: '../../src/ops/CIMDProfileConfigOps',
    leafFn: 'showCIMDProfileDeletePlan',
    preview: 'previewCIMDProfileDelete',
  },
  {
    ops: '../../src/ops/OAuth2TrustedJwtIssuerOps',
    leaf: '../../src/ops/OAuth2TrustedJwtIssuerConfigOps',
    leafFn: 'showTrustedJwtIssuerDeletePlan',
    preview: 'previewTrustedIssuerDelete',
  },
];
for (const row of ENGINE_PLANS) {
  leafMocks[row.leaf] = { [row.leafFn]: jest.fn() };
  jest.unstable_mockModule(row.leaf, () => leafMocks[row.leaf]);
}
const SERVICE_LEAF = '../../src/ops/configManager/FrConfigServiceOps';
leafMocks[SERVICE_LEAF] = { configManagerDeleteServices: jest.fn() };
jest.unstable_mockModule(SERVICE_LEAF, () => leafMocks[SERVICE_LEAF]);
const SCRIPT_LEAF = '../../src/ops/configManager/FrConfigScriptOps';
leafMocks[SCRIPT_LEAF] = { configManagerDeleteScripts: jest.fn() };
jest.unstable_mockModule(SCRIPT_LEAF, () => leafMocks[SCRIPT_LEAF]);
const THEME_LEAF = '../../src/ops/configManager/FrConfigThemeOps';
leafMocks[THEME_LEAF] = { configManagerDeleteThemes: jest.fn() };
jest.unstable_mockModule(THEME_LEAF, () => leafMocks[THEME_LEAF]);
for (const row of PLANS) {
  leafMocks[row.leaf] = { [row.leafFn]: jest.fn() };
  jest.unstable_mockModule(row.leaf, () => leafMocks[row.leaf]);
}
for (const row of [...ROWS, ...PLANS]) {
  opsModules[row.ops] = await import(`${row.ops}.ts`);
}

beforeEach(() => {
  for (const module of Object.values(leafMocks)) {
    for (const fn of Object.values(module))
      fn.mockReset().mockResolvedValue(true);
  }
});

describe.each(ROWS)('$preview', (row) => {
  const leaf = () => leafMocks[row.leaf][row.leafFn];

  it('is the leaf with dryRun and without allowFailures, for one object', async () => {
    expect(await opsModules[row.ops][row.preview]('x')).toBe(true);
    expect(leaf()).toHaveBeenCalledTimes(1);
    expect(leaf().mock.calls[0]).toEqual(['x', true, false]);
  });

  it('is the leaf with dryRun and without allowFailures, for all of them', async () => {
    await opsModules[row.ops][row.preview]();
    expect(leaf().mock.calls[0]).toEqual([undefined, true, false]);
  });

  it('answers what the leaf answers, a failure included', async () => {
    leaf().mockResolvedValue(false);
    expect(await opsModules[row.ops][row.preview]('x')).toBe(false);
  });

  if (row.real) {
    it(`${row.real} is the leaf without dryRun, and passes allowFailures on`, async () => {
      await opsModules[row.ops][row.real]('x', true);
      await opsModules[row.ops][row.real](undefined, false);
      expect(leaf().mock.calls).toEqual([
        ['x', false, true],
        [undefined, false, false],
      ]);
    });
  }
});

describe.each(PLANS)('$plan', (row) => {
  it('is the leaf with dryRun and without a name or allowFailures', async () => {
    leafMocks[row.leaf][row.leafFn].mockResolvedValue(true);
    expect(await opsModules[row.ops][row.plan]()).toBe(true);
    expect(leafMocks[row.leaf][row.leafFn].mock.calls).toEqual([
      [undefined, true, false],
    ]);
  });
});

const { previewThemeDelete } = await import('../../src/ops/ThemeOps.ts');

describe('previewThemeDelete', () => {
  // the realm is the one of the connection: a realm that is not set would make
  // the delete code look at every realm, so the preview refuses to run
  const { state } = frodoLib;
  const deleteThemes = () => leafMocks[THEME_LEAF].configManagerDeleteThemes;

  it('is the leaf with the one realm of the connection, dryRun and no allowFailures', async () => {
    deleteThemes().mockReset().mockResolvedValue(true);
    state.setRealm('alpha');
    expect(await previewThemeDelete('Zion')).toBe(true);
    expect(await previewThemeDelete(undefined, 'id-1')).toBe(true);
    expect(await previewThemeDelete()).toBe(true);
    expect(deleteThemes().mock.calls).toEqual([
      ['Zion', 'alpha', true, false, undefined],
      [undefined, 'alpha', true, false, 'id-1'],
      [undefined, 'alpha', true, false, undefined],
    ]);
  });

  it('never runs for a realm that is not set', async () => {
    deleteThemes().mockReset().mockResolvedValue(true);
    state.setRealm(undefined);
    expect(await previewThemeDelete()).toBe(false);
    expect(deleteThemes()).not.toHaveBeenCalled();
  });
});

const { previewScriptDelete } = await import('../../src/ops/ScriptOps.ts');

describe('previewScriptDelete', () => {
  // the realm is the one of the connection and a script is named: otherwise the
  // delete code would look at every realm or at every script
  const { state } = frodoLib;
  const deleteScripts = () => leafMocks[SCRIPT_LEAF].configManagerDeleteScripts;

  it('is the leaf with no prefix, the one realm, dryRun, no allowFailures and the name or the id', async () => {
    deleteScripts().mockReset().mockResolvedValue(true);
    state.setRealm('alpha');
    expect(await previewScriptDelete('Example')).toBe(true);
    expect(await previewScriptDelete(undefined, 'id-1')).toBe(true);
    expect(deleteScripts().mock.calls).toEqual([
      [[], 'alpha', 'Example', true, false, undefined],
      [[], 'alpha', undefined, true, false, 'id-1'],
    ]);
  });

  it('never runs for a realm that is not set, or without a name or an id', async () => {
    deleteScripts().mockReset().mockResolvedValue(true);
    state.setRealm(undefined);
    expect(await previewScriptDelete('Example')).toBe(false);
    state.setRealm('alpha');
    expect(await previewScriptDelete()).toBe(false);
    expect(deleteScripts()).not.toHaveBeenCalled();
  });
});

describe.each(ENGINE_PLANS)('$preview', (row) => {
  // the realm is the one of the connection and an object is named: otherwise the
  // plan would cover every realm or every object
  const { state } = frodoLib;
  let preview;
  beforeAll(async () => {
    preview = (await import(`${row.ops}.ts`))[row.preview];
  });
  const engine = () => leafMocks[row.leaf][row.leafFn];

  it('is the engine plan with the name and the one realm of the connection', async () => {
    engine().mockReset().mockResolvedValue(true);
    state.setRealm('alpha');
    expect(await preview('x')).toBe(true);
    expect(engine().mock.calls).toEqual([['x', 'alpha']]);
    engine().mockResolvedValue(false);
    expect(await preview('x')).toBe(false);
  });

  it('never runs for a realm that is not set, or without a name', async () => {
    engine().mockReset().mockResolvedValue(true);
    state.setRealm(undefined);
    expect(await preview('x')).toBe(false);
    state.setRealm('alpha');
    expect(await preview('')).toBe(false);
    expect(engine()).not.toHaveBeenCalled();
  });
});

const { deleteRealmServices, previewServiceDelete } =
  await import('../../src/ops/ServiceOps.ts');

describe('the service wrappers', () => {
  // the leaf is given the one realm of the connection: without a realm it
  // deletes in every realm of the tenant
  const { state } = frodoLib;
  const deleteServices = () =>
    leafMocks[SERVICE_LEAF].configManagerDeleteServices;

  it('delete the services of the one realm of the connection, with allowFailures and no dry run', async () => {
    deleteServices().mockReset().mockResolvedValue(true);
    state.setRealm('alpha');
    expect(await deleteRealmServices('email', true)).toBe(true);
    expect(await deleteRealmServices()).toBe(true);
    expect(deleteServices().mock.calls).toEqual([
      ['email', 'alpha', false, true],
      [undefined, 'alpha', false, false],
    ]);
  });

  it('preview with dryRun, no allowFailures, and the plan flag for the delete of all of them', async () => {
    deleteServices().mockReset().mockResolvedValue(true);
    state.setRealm('alpha');
    await previewServiceDelete('email');
    await previewServiceDelete();
    expect(deleteServices().mock.calls).toEqual([
      ['email', 'alpha', true, false, { plan: false }],
      [undefined, 'alpha', true, false, { plan: true }],
    ]);
  });

  it('never run for a realm that is not set', async () => {
    deleteServices().mockReset().mockResolvedValue(true);
    state.setRealm(undefined);
    expect(await deleteRealmServices()).toBe(false);
    expect(await deleteRealmServices('email')).toBe(false);
    expect(await previewServiceDelete()).toBe(false);
    expect(deleteServices()).not.toHaveBeenCalled();
  });
});
