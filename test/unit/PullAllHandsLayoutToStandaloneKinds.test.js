import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { configOfStub } from '../utils/SupportedConfigTypes.js';

/**
 * `config-manager pull all` decides the layout of the tree once, before its first
 * step, and hands the decision to the four standalone kinds that it concerns
 * (decision record 0042, slice S3 of frodo-cli#1101): in a new tree the marker is
 * written only by the last step, `apps`, so the earlier steps cannot read
 * it. `pull all-static` has no `apps` step and decides nothing: its steps
 * read the marker of the tree.
 *
 * The four exporters are fakes that record how they are called; everything else a
 * step touches is a deep fake.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const src = (file) => path.resolve(root, 'src', file);

let tmp;

const deep = () =>
  new Proxy(function () {}, {
    get: (_target, prop) => {
      if (prop === 'then') return undefined;
      if (prop === Symbol.toPrimitive) return () => '';
      return deep();
    },
    apply: () => deep(),
  });

jest.unstable_mockModule('@rockcarver/frodo-lib', () => {
  const frodo = deep();
  const constants = {
    CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
    FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
    CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
    DEFAULT_REALM_KEY: '__default__realm__',
  };
  return {
    FrodoError: class FrodoError extends Error {},
    state: {
      getDeploymentType: () => 'cloud',
      getRealm: () => 'alpha',
      setRealm: () => undefined,
      // a step that pulls everything says so in the verbose output
      getVerbose: () => false,
    },
    frodo: new Proxy(frodo, {
      get: (target, prop) => {
        if (prop === 'utils') {
          return new Proxy(target.utils, {
            get: (utils, key) =>
              key === 'constants'
                ? constants
                : key === 'getWorkingDirectory'
                  ? () => tmp
                  : utils[key],
          });
        }
        // the lists of steps are made from the types of the library: its real answer
        if (prop === 'config') return configOfStub;
        return target[prop];
      },
    }),
  };
});

jest.unstable_mockModule(src('utils/settings/SettingsStore'), () => ({
  CONFIG_MANAGER_APPLICATION_LAYOUTS: ['folders', 'kind-paths'],
  getConfigManagerApplicationLayout: () => 'folders',
}));

const calls = {
  oauth2: jest.fn(async () => true),
  clients: jest.fn(async () => true),
  saml: jest.fn(async () => true),
  connectors: jest.fn(async () => true),
  mappings: jest.fn(async () => true),
  applications: jest.fn(async () => true),
};
jest.unstable_mockModule(
  src('configManagerOps/FrConfigOauth2AgentOps'),
  () => ({
    configManagerExportOAuth2Agents: calls.oauth2,
  })
);
jest.unstable_mockModule(
  src('ops/configManager/FrConfigOAuth2ClientOps'),
  () => ({ configManagerExportOAuth2Clients: calls.clients })
);
jest.unstable_mockModule(src('ops/configManager/FrConfigSamlOps'), () => ({
  configManagerExportSaml: calls.saml,
}));
jest.unstable_mockModule(
  src('ops/configManager/FrConfigConnectorDefinitionsOps'),
  () => ({ configManagerExportConnectorDefinitions: calls.connectors, configManagerImportConnectors: calls.connectors })
);
jest.unstable_mockModule(
  src('ops/configManager/FrConfigConnectorMappingOps'),
  () => ({ configManagerExportMappings: calls.mappings, configManagerImportMappings: calls.mappings, guardPushOfAllMappings: async () => true, previewPushOfAllMappings: async () => true })
);
jest.unstable_mockModule(src('ops/ApplicationConfigOps'), () => ({
  configManagerExportApplications: calls.applications,
}));

const {
  configManagerExportAllWithConfigFolder,
  deploymentMapAll,
  deploymentMapAllStatic,
} = await import(
  src('ops/configManager/FrConfigAllOps.ts')
);

let deployment = 'cloud';
const stepNamed = (map, name) =>
  map[deployment].find((step) => step.name === name);
const FOLDERS_NEW = { tree: 'new', layout: 'folders', createMarker: true };

beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-pull-all-layout-'));
  fs.writeFileSync(path.join(tmp, 'agents.json'), '{}');
  fs.writeFileSync(path.join(tmp, 'oauth-clients.json'), '{}');
  fs.writeFileSync(path.join(tmp, 'saml.json'), '{}');
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe.each(['cloud', 'forgeops'])('the steps of `pull all` (%s)', (type) => {
  beforeEach(() => {
    deployment = type;
  });

  const options = (extra = {}) => ({ configFolder: tmp, ...extra });

  test('agents, oauth-clients and saml get the file and the layout decision', async () => {
    await stepNamed(deploymentMapAll, 'agents').export(
      options({ applicationLayout: FOLDERS_NEW })
    );
    await stepNamed(deploymentMapAll, 'oauth-clients').export(
      options({ applicationLayout: FOLDERS_NEW })
    );
    await stepNamed(deploymentMapAll, 'saml').export(
      options({ applicationLayout: FOLDERS_NEW })
    );

    // the file, the failures flag, the layout decision and the realm that narrows a pull without a file (none)
    expect(calls.oauth2).toHaveBeenCalledWith(
      `${tmp}/agents.json`,
      false,
      FOLDERS_NEW,
      undefined,
      undefined,
      'agents',
      false
    );
    expect(calls.clients).toHaveBeenCalledWith(
      `${tmp}/oauth-clients.json`,
      false,
      FOLDERS_NEW,
      undefined,
      undefined,
      false
    );
    expect(calls.saml).toHaveBeenCalledWith(
      `${tmp}/saml.json`,
      false,
      FOLDERS_NEW,
      undefined
    );
  });

  test('connectors and connector-mappings get the layout decision', async () => {
    await stepNamed(deploymentMapAll, 'connectors').export(
      options({ applicationLayout: FOLDERS_NEW })
    );
    await stepNamed(deploymentMapAll, 'connector-mappings').export(
      options({ applicationLayout: FOLDERS_NEW })
    );

    expect(calls.connectors).toHaveBeenCalledWith(
      undefined,
      false,
      FOLDERS_NEW
    );
    expect(calls.mappings).toHaveBeenCalledWith(undefined, false, FOLDERS_NEW);
  });

  test('without a decision the exporters get none, and read the marker themselves', async () => {
    await stepNamed(deploymentMapAll, 'agents').export(options());
    await stepNamed(deploymentMapAll, 'connector-mappings').export(options());

    expect(calls.oauth2).toHaveBeenCalledWith(
      `${tmp}/agents.json`,
      false,
      undefined,
      undefined,
      undefined,
      'agents',
      false
    );
    expect(calls.mappings).toHaveBeenCalledWith(undefined, false, undefined);
  });

  test('a config folder without the file pulls everything: the exporter gets no file, and the layout decision and the realm', async () => {
    fs.rmSync(path.join(tmp, 'saml.json'));

    const outcome = await stepNamed(deploymentMapAll, 'saml').export(
      options({ applicationLayout: FOLDERS_NEW, realm: 'alpha' })
    );

    expect(outcome).toBe(true);
    expect(calls.saml).toHaveBeenCalledWith(null, false, FOLDERS_NEW, 'alpha');
  });

  test('the steps of `pull all-static` are unchanged: they read the marker themselves', async () => {
    await stepNamed(deploymentMapAllStatic, 'connectors').export(
      options({ applicationLayout: FOLDERS_NEW })
    );
    await stepNamed(deploymentMapAllStatic, 'connector-mappings').export(
      options({ applicationLayout: FOLDERS_NEW })
    );

    expect(calls.connectors).toHaveBeenCalledWith();
    expect(calls.mappings).toHaveBeenCalledWith();
  });
});

describe.each(['cloud', 'forgeops'])(
  'the order of the steps of `pull all` (%s)',
  (type) => {
    test('the four standalone commands come last, then aiagents, just before apps: the recorded replays hand out their recordings in order', () => {
      const names = deploymentMapAll[type].map((step) => step.name);

      expect(names.slice(-7)).toEqual([
        'connectors',
        'agents',
        'oauth-clients',
        'connector-mappings',
        'saml',
        'aiagents',
        'apps',
      ]);
    });
  }
);

describe('the runner of `pull all`', () => {
  beforeEach(() => {
    deployment = 'cloud';
  });

  // The steps above are called one by one, with a decision that the test makes. This one runs the command: the
  // runner finds the `apps` step by its name, decides the layout of the tree once, before the first step, and hands
  // the decision to the steps. A runner that looks for another name, or inverts the check, hands none.
  test('decides the layout of a new tree before the first step and hands it to the steps that need it', async () => {
    await configManagerExportAllWithConfigFolder({ configFolder: tmp });

    expect(calls.applications).toHaveBeenCalledTimes(1);
    expect(calls.applications.mock.calls[0][4]).toEqual(FOLDERS_NEW);
    expect(calls.connectors).toHaveBeenCalledWith(
      undefined,
      false,
      FOLDERS_NEW
    );
    expect(calls.mappings).toHaveBeenCalledWith(undefined, false, FOLDERS_NEW);
    expect(calls.saml).toHaveBeenCalledWith(
      `${tmp}/saml.json`,
      false,
      FOLDERS_NEW,
      undefined
    );
  });
});
