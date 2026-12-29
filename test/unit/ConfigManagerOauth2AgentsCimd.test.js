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
import {
  fakeClientPages,
  fakePullClients,
  fakePushClients,
} from '../utils/FakeOAuth2ClientFileSets.js';

/**
 * How the generic `config pull|push oauth2-agents` kind treats an agent
 * type that has a config-manager kind of its own: `CIMDProfile`
 * (`oauth-cimd-profiles`, frodo-cli#1249) and `TrustedJwtIssuer`
 * (`oauth-issuers`, frodo-cli#1259).
 *
 * The generic kind works with any agent type by name. Before the skip it read
 * and wrote these two like every other type (frodo-cli#1246 pinned that row by
 * row, and the first commit of #1259 pinned it for issuers); now it leaves them
 * to their own kind: one warning per realm and type, no read, no write, no
 * import, not a failure and not an operation of the run, the config file never
 * changed. Everything else, the types the generic kind does handle, behaves as
 * it did, and the cases that pin that stay here.
 *
 * Rows that are quirks of the generic kind for every agent type (a stray file
 * in the agents folder) are pinned as they are and are not specific to the
 * two types.
 *
 * The rows 7 and 8 of #1246 (`pull all` runs the step `oauth2-agents`, `pull
 * all-static` has no agent step) are tests of `pull all` and live in the tests of
 * the `pull all` steps.
 *
 * Technique: the library is a fake, the module under test is real, and so are
 * OperationRun, ErrorCause, ApplicationOwnedObjects and TreeLayout. The working
 * directory is a real temporary directory; the per-user settings are a fake, so
 * nothing here can touch the real home. No tenant is contacted.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const src = (file) => path.resolve(root, 'src', file);

let deployment;
let currentRealm;
let tmp;
let environment;
let printed;
const savedFiles = [];

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = Array.isArray(originalErrors)
      ? originalErrors
      : originalErrors
        ? [originalErrors]
        : [];
  }
}

/** What the library does to a file name that must exist: the directory is created. */
function filePath(relative, create) {
  const target = path.join(tmp, relative);
  if (create) fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
}

/** The library's `escapePlaceholders` (src/utils/ExportImportUtils.ts), copied. */
const escapePlaceholders = (content) =>
  JSON.parse(JSON.stringify(content).replace(/\$\{/g, '\\\\${'));

/** The library's `mergeDeep` (src/utils/JsonUtils.ts), copied: arrays merge element by element. */
function mergeDeep(obj1, obj2) {
  if (obj1) {
    for (const key of Object.keys(obj2)) {
      if (!obj1.hasOwnProperty(key) || typeof obj2[key] !== 'object') {
        obj1[key] = obj2[key];
      } else {
        mergeDeep(obj1[key], obj2[key]);
      }
    }
  }
  return obj1;
}

/** The library's `readJsonFile`: placeholders are resolved from the environment, an escaped one stays literal. */
function readJsonFile(file, resolvePlaceholders = true) {
  let content = fs.readFileSync(file, 'utf8');
  if (resolvePlaceholders) {
    const placeholders = content.match(/\\*?\${.*?}/g) ?? [];
    for (const placeholder of placeholders.filter(
      (p) => !p.startsWith('\\\\')
    )) {
      const name = placeholder.replace(/\${(.*)}/, '$1');
      if (environment[name] === undefined) {
        throw new FrodoError(`No value found for placeholder "${name}"`);
      }
      content = content.replaceAll(placeholder, environment[name]);
    }
    content = content.replace(/\\\\\${/g, '${');
  }
  return JSON.parse(content);
}

const realLib = await import('@rockcarver/frodo-lib');

const readAgentByTypeAndId = jest.fn();
const importAgent = jest.fn();
/** The ids that the library cannot read: each is a finding of its pull. */
let unreadable = new Set();
/**
 * The library's pull of the agents of every type that no other command pulls, as far as the command sees it: for each entry
 * that `select` names a file (`{ _id, _type }`), and an `unreadable` finding for an id that cannot be read.
 */
const pullAgentsConfig = jest.fn(async (_realm, select) => {
  const files = [];
  const findings = [];
  for (const [realm, types] of Object.entries(select ?? {})) {
    const folder = realm === '/' ? 'root' : realm;
    for (const [type, ids] of Object.entries(types)) {
      for (const id of ids) {
        if (unreadable.has(id)) {
          findings.push({
            kind: 'unreadable',
            id: `${folder}/${id}`,
            message: `cannot read ${type} ${id}`,
          });
          continue;
        }
        files.push({
          path: `realms/${folder}/realm-config/agents/${type}/${id}.json`,
          content: `${JSON.stringify({ _id: id, _type: { _id: type } })}\n`,
        });
      }
    }
  }
  return { fileSet: { files, ownedFolders: [] }, findings };
});
/** The library's push of the agents of every type that no other command pushes: nothing in the trees of these tests. */
const pushAgentsConfig = jest.fn(async () => []);
const readApplicationOwnership = jest.fn();
const getApplicationOwners = jest.fn();
/**
 * The library's pull and push of the OAuth2 clients, as far as the command sees them: each client of the selection is read
 * with `readAgentByTypeAndId`, and each client file that the push lists is sent with `importAgent`, so that a test sees
 * which clients the command handed to the library.
 */
const pullOAuth2ClientsConfig = jest.fn(
  fakePullClients({
    list: async () => [],
    read: (realm, id) => {
      currentRealm = realm;
      return readAgentByTypeAndId('OAuth2Client', id);
    },
  })
);
const pushOAuth2ClientsConfig = jest.fn(
  fakePushClients({
    skips: (realm) => realm === '/' && deployment === 'cloud',
    write: (realm, client) => {
      currentRealm = realm;
      return importAgent(client._id, { agent: { [client._id]: client } });
    },
  })
);

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  state: {
    getDeploymentType: () => deployment,
    setRealm: (realm) => {
      currentRealm = realm;
    },
    getRealm: () => currentRealm,
  },
  frodo: {
    utils: {
      constants: {
        DEFAULT_REALM_KEY: '__default__realm__',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
      },
      getFilePath: filePath,
      getWorkingDirectory: () => tmp,
      // records the call and writes what the real one writes: the data without `_rev`
      saveJsonToFile: jest.fn(
        (data, filename, includeMeta, keepRev, keepModifiedProperties) => {
          savedFiles.push({
            filename,
            includeMeta,
            keepRev,
            keepModifiedProperties,
          });
          const copy = structuredClone(data);
          if (!keepRev) delete copy._rev;
          fs.mkdirSync(path.dirname(filename), { recursive: true });
          fs.writeFileSync(filename, JSON.stringify(copy, null, 2));
        }
      ),
      readJsonFile,
      escapePlaceholders,
      findFilesByName: jest.fn(),
      isBase64Encoded: jest.fn(),
      json: { mergeDeep },
      assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
      secrets: realLib.frodo.utils.secrets,
    },
    realm: { readRealms: jest.fn(async () => []) },
    agent: {
      readAgentByTypeAndId,
      importAgent,
      pullAgentsConfig,
      pushAgentsConfig,
    },
    oauth2oidc: {
      client: {
        readOAuth2ClientPages: fakeClientPages(async () => []),
        pullOAuth2ClientsConfig,
        pushOAuth2ClientsConfig,
      },
    },
    app: { readApplicationOwnership, getApplicationOwners },
  },
}));

const verboseMessage = jest.fn();
const stopProgressIndicator = jest.fn();
jest.unstable_mockModule(src('utils/terminal/Console'), () => ({
  printError: jest.fn((error, message) => {
    printed.push(`ERROR ${message ? `${message}: ` : ''}${error.message}`);
  }),
  printMessage: jest.fn((message, type) => {
    printed.push(`${(type ?? 'text').toUpperCase()} ${message}`);
  }),
  verboseMessage,
  createProgressIndicator: jest.fn(() => 'indicator'),
  stopProgressIndicator,
}));

jest.unstable_mockModule(src('utils/settings/SettingsStore'), () => ({
  CONFIG_MANAGER_APPLICATION_LAYOUTS: ['folders', 'kind-paths'],
  getConfigManagerApplicationLayout: () => 'kind-paths',
}));

const { configManagerExportOAuth2Agents, configManagerImportAgents } =
  await import(src('configManagerOps/FrConfigOauth2AgentOps.ts'));

const output = () => printed.join('\n');

const write = (relative, content) => {
  const target = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(
    target,
    typeof content === 'string' ? content : JSON.stringify(content, null, 2)
  );
  return target;
};

/** Writes the config file of `pull oauth2-agents` and returns its path. */
const configFile = (config) => write('config/oauth2-agents.json', config);

const exists = (relative) => fs.existsSync(path.join(tmp, relative));

/** A CIMD profile as the single read returns it: wrapped, with `_rev`. */
const cimdProfile = (id, extra = {}) => ({
  _id: id,
  _rev: '-1234',
  _type: { _id: 'CIMDProfile', name: 'CIMD Profile', collection: true },
  cimdConfig: {
    cimdClientIdUrlPatterns: {
      inherited: false,
      value: ['https://agents.example.com/*'],
    },
  },
  ...extra,
});

beforeEach(() => {
  deployment = 'cloud';
  currentRealm = undefined;
  environment = {};
  printed = [];
  savedFiles.length = 0;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-oauth2-agents-cimd-'));
  verboseMessage.mockReset();
  stopProgressIndicator.mockReset();
  unreadable = new Set();
  pullAgentsConfig.mockClear();
  pullOAuth2ClientsConfig.mockClear();
  pushOAuth2ClientsConfig.mockClear();
  pushAgentsConfig.mockReset().mockResolvedValue([]);
  readAgentByTypeAndId.mockReset();
  importAgent.mockReset().mockResolvedValue({});
  readApplicationOwnership.mockReset().mockResolvedValue({ entries: [] });
  getApplicationOwners.mockReset().mockReturnValue([]);
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
/**
 * The committed content of an issuer in the e2e tree: the object as the single
 * read returns it and as `pull oauth2-agents` used to write it.
 */
const ISSUER_FIXTURE = JSON.parse(
  fs.readFileSync(
    path.resolve(
      root,
      'test/e2e/exports/fr-config-manager/forgeops/realms/alpha/realm-config/agents/TrustedJwtIssuer/testJWT.json'
    ),
    'utf8'
  )
);

/** The agent types that have a kind of their own, with an object of each as the single read returns it. */
const SKIPPED = [
  {
    agentType: 'CIMDProfile',
    plural: 'CIMD profiles',
    kind: 'oauth-cimd-profiles',
    make: (id, extra = {}) => cimdProfile(id, extra),
  },
  {
    agentType: 'TrustedJwtIssuer',
    plural: 'trusted JWT issuers',
    kind: 'oauth-issuers',
    make: (id, extra = {}) => ({
      ...ISSUER_FIXTURE,
      _id: id,
      _rev: '-77',
      ...extra,
    }),
  },
  {
    agentType: 'SoftwarePublisher',
    plural: 'software publishers',
    kind: 'oauth-software-publishers',
    make: (id, extra = {}) => ({
      _id: id,
      _rev: '-77',
      _type: {
        _id: 'SoftwarePublisher',
        collection: true,
        name: 'OAuth2 Software Publisher',
      },
      issuer: { inherited: false },
      jwksUri: { inherited: false },
      ...extra,
    }),
  },
];

const AGENT_PATH = (agentType, id, realm = 'alpha') =>
  `realms/${realm}/realm-config/agents/${agentType}/${id}.json`;

const warnings = () => printed.filter((line) => line.startsWith('WARN '));

const OTHER_AGENT = (id, type = 'RemoteConsentAgent') => ({
  _id: id,
  _type: { _id: type },
});

describe.each(SKIPPED)(
  'pull oauth2-agents leaves $agentType to $kind',
  ({ agentType, plural, kind, make }) => {
    const command = `"frodo config pull ${kind}"`;

    test('an entry is neither read nor written, and one warning names the realm, the id and the command', async () => {
      readAgentByTypeAndId.mockResolvedValue(make('zion-agents'));
      const file = configFile({
        alpha: { [agentType]: [{ id: 'zion-agents' }] },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(readAgentByTypeAndId).not.toHaveBeenCalled();
      expect(pullAgentsConfig).not.toHaveBeenCalled();
      expect(savedFiles).toEqual([]);
      expect(exists('realms')).toBe(false);
      expect(warnings()).toEqual([
        `WARN Skipping 1 ${agentType} entry of realm 'alpha' (zion-agents): ${plural} are pulled by ${command}.`,
      ]);
    });

    test('one warning per realm and type, not per entry, and the entries of other types in the same file are still pulled', async () => {
      const file = configFile({
        alpha: {
          [agentType]: [{ id: 'zion-one' }, { id: 'zion-two' }],
          RemoteConsentAgent: [{ id: 'zion-consent' }],
        },
        bravo: { [agentType]: [{ id: 'matrix-one' }] },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(warnings()).toEqual([
        `WARN Skipping 2 ${agentType} entries of realm 'alpha' (zion-one, zion-two): ${plural} are pulled by ${command}.`,
        `WARN Skipping 1 ${agentType} entry of realm 'bravo' (matrix-one): ${plural} are pulled by ${command}.`,
      ]);
      // the entry of the other type goes to the library, and nothing of the skipped type does
      expect(pullAgentsConfig.mock.calls).toEqual([
        [
          undefined,
          { alpha: { RemoteConsentAgent: ['zion-consent'] } },
          undefined,
        ],
      ]);
      expect(exists(AGENT_PATH('RemoteConsentAgent', 'zion-consent'))).toBe(
        true
      );
      expect(exists(AGENT_PATH(agentType, 'zion-one'))).toBe(false);
    });

    test('an entry with overrides gets the extra sentence, one without does not, and the overrides are not applied', async () => {
      const file = configFile({
        alpha: {
          [agentType]: [
            { id: 'zion-one', overrides: { cimdConfig: { x: 1 } } },
            { id: 'zion-two' },
          ],
        },
        bravo: { [agentType]: [{ id: 'matrix-one' }] },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(warnings()).toEqual([
        `WARN Skipping 2 ${agentType} entries of realm 'alpha' (zion-one, zion-two): ${plural} are pulled by ${command}. Their overrides are not applied here: move them to the overrides file of that command (--config-file).`,
        `WARN Skipping 1 ${agentType} entry of realm 'bravo' (matrix-one): ${plural} are pulled by ${command}.`,
      ]);
      expect(readAgentByTypeAndId).not.toHaveBeenCalled();
      expect(pullAgentsConfig).not.toHaveBeenCalled();
    });

    test('a skip is not an operation: the result is true, a read that would fail is never tried, --allow-failures makes no difference, and the failures of other types are counted without it', async () => {
      unreadable = new Set(['zion-one', 'zion-two', 'zion-consent']);
      const only = configFile({ alpha: { [agentType]: [{ id: 'zion-one' }] } });

      expect(await configManagerExportOAuth2Agents(only)).toBe(true);
      const withoutFlag = output();
      printed = [];
      expect(await configManagerExportOAuth2Agents(only, true)).toBe(true);
      expect(output()).toBe(withoutFlag);
      expect(readAgentByTypeAndId).not.toHaveBeenCalled();
      expect(pullAgentsConfig).not.toHaveBeenCalled();
      expect(withoutFlag).not.toContain('failed');

      printed = [];
      const mixed = configFile({
        alpha: {
          [agentType]: [{ id: 'zion-one' }, { id: 'zion-two' }],
          RemoteConsentAgent: [{ id: 'zion-consent' }],
        },
      });
      expect(await configManagerExportOAuth2Agents(mixed)).toBe(false);
      // the two skipped entries are not in the count
      expect(output()).toContain('1 of 1 agent failed');
      // the library names an agent that it cannot read by its realm and its id
      expect(output()).toContain('alpha/zion-consent');
      expect(output()).not.toContain(`alpha/${agentType}`);
      printed = [];
      expect(await configManagerExportOAuth2Agents(mixed, true)).toBe(true);
    });

    test('the config file is never changed', async () => {
      const file = configFile({
        alpha: {
          [agentType]: [{ id: 'zion-one', overrides: { a: '${B}' } }],
        },
      });
      const before = fs.readFileSync(file);

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(fs.readFileSync(file).equals(before)).toBe(true);
    });

    test.each([
      ['an empty list', []],
      ['a value that is not a list', { id: 'zion-one' }],
    ])('%s says nothing and reads nothing', async (_name, entries) => {
      const file = configFile({ alpha: { [agentType]: entries } });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(warnings()).toEqual([]);
      expect(readAgentByTypeAndId).not.toHaveBeenCalled();
      expect(pullAgentsConfig).not.toHaveBeenCalled();
    });

    test('the skip does not depend on the deployment: Cloud, ForgeOps and classic skip a realm; ForgeOps and classic name the root realm "/"; the root realm of a Cloud tenant is left alone as before', async () => {
      for (const shape of ['cloud', 'forgeops', 'classic']) {
        deployment = shape;
        printed = [];
        const file = configFile({
          '/': { [agentType]: [{ id: 'zion-root' }] },
          alpha: { [agentType]: [{ id: 'zion-one' }] },
        });

        expect(await configManagerExportOAuth2Agents(file)).toBe(true);

        expect(readAgentByTypeAndId).not.toHaveBeenCalled();
        expect(pullAgentsConfig).not.toHaveBeenCalled();
        expect(exists('realms')).toBe(false);
        const expected = [
          `WARN Skipping 1 ${agentType} entry of realm 'alpha' (zion-one): ${plural} are pulled by ${command}.`,
        ];
        if (shape !== 'cloud') {
          expected.unshift(
            `WARN Skipping 1 ${agentType} entry of realm '/' (zion-root): ${plural} are pulled by ${command}.`
          );
        }
        expect(warnings()).toEqual(expected);
      }
    });

    describe('a tree that uses the application layout (folders)', () => {
      beforeEach(() => {
        write('frodo-config-manager.json', {
          applications: 'folders',
          formatVersion: 1,
        });
      });

      test('the ownership of a realm is not read for these entries alone, and a failure to read it would not fail the command', async () => {
        readApplicationOwnership.mockRejectedValue(
          new FrodoError('cannot read the applications')
        );
        const file = configFile({
          alpha: { [agentType]: [{ id: 'zion-agents' }] },
        });

        expect(await configManagerExportOAuth2Agents(file)).toBe(true);

        expect(readApplicationOwnership).not.toHaveBeenCalled();
        expect(output()).not.toContain('ownership of realm');
        expect(warnings()).toHaveLength(1);
      });

      test('a realm that also has other types still reads the ownership once, and a client is still asked about its owner', async () => {
        readAgentByTypeAndId.mockImplementation(async (type, id) =>
          OTHER_AGENT(id, type)
        );
        const file = configFile({
          alpha: {
            [agentType]: [{ id: 'zion-agents' }],
            OAuth2Client: [{ id: 'zion-client' }],
          },
        });

        expect(await configManagerExportOAuth2Agents(file)).toBe(true);

        expect(readApplicationOwnership).toHaveBeenCalledTimes(1);
        expect(getApplicationOwners).toHaveBeenCalledTimes(1);
        expect(readAgentByTypeAndId.mock.calls).toEqual([
          ['OAuth2Client', 'zion-client'],
        ]);
      });
    });
  }
);

describe('pull oauth2-agents still handles the other types as before', () => {
  // The agents of every type but the OAuth2 client are the library's: this command hands it the type and the id of each entry and
  // the overrides of the file, and the library reads, splits, escapes and merges them. What it writes is pinned by the tests of the
  // library and by the fake-tenant table of the agents family (ConfigManagerAgentsFamilyFakeTenant.test.js). The OAuth2 clients
  // are the library's too (its own pull and push of them): what the command hands to them is pinned here.
  test('the OAuth2 clients and every other type go to the library: the clients of a realm with their overrides in one call, each other type of the realm in its own', async () => {
    readAgentByTypeAndId.mockImplementation(async (type, id) =>
      OTHER_AGENT(id, type)
    );
    const types = [
      'OAuth2Client',
      'IdentityGatewayAgent',
      'J2EEAgent',
      'WebAgent',
      '2.2_Agent',
      'SharedAgent',
      'RemoteConsentAgent',
    ];
    // an override written for the wrapped files of the first 5.0.0 prereleases is handed over as it is
    const overrides = (type) => ({
      jwksUri: { inherited: false, value: `\${${type}}` },
    });
    const file = configFile({
      alpha: Object.fromEntries(
        types.map((type) => [
          type,
          [{ id: 'zion', overrides: overrides(type) }],
        ])
      ),
    });

    expect(await configManagerExportOAuth2Agents(file)).toBe(true);

    expect(pullOAuth2ClientsConfig.mock.calls).toEqual([
      [
        'alpha',
        { alpha: ['zion'] },
        { alpha: [{ id: 'zion', overrides: overrides('OAuth2Client') }] },
      ],
    ]);
    // the library matches an override to an agent by its id alone, and this id is held by six types: each type is its own call
    expect(pullAgentsConfig.mock.calls).toEqual(
      types
        .filter((type) => type !== 'OAuth2Client')
        .map((type) => [
          undefined,
          { alpha: { [type]: ['zion'] } },
          { alpha: [{ id: 'zion', overrides: overrides(type) }] },
        ])
    );
    expect(warnings()).toEqual([]);
  });

  test('an agent that the library cannot read is one failed operation, the others are still pulled, and --allow-failures keeps the exit code at 0', async () => {
    unreadable = new Set(['zion-web']);
    const config = {
      alpha: {
        WebAgent: [{ id: 'zion-web' }],
        RemoteConsentAgent: [{ id: 'zion-consent' }],
      },
    };

    expect(await configManagerExportOAuth2Agents(configFile(config))).toBe(
      false
    );

    expect(exists(AGENT_PATH('WebAgent', 'zion-web'))).toBe(false);
    expect(exists(AGENT_PATH('RemoteConsentAgent', 'zion-consent'))).toBe(true);
    expect(output()).toContain('1 of 2 agents failed');

    printed = [];
    expect(
      await configManagerExportOAuth2Agents(configFile(config), true)
    ).toBe(true);
    expect(output()).toContain('The exit code stays 0');
  });

  test('an OAuth2 client that cannot be read is one failed operation, the others, the agents of the library included, are still pulled', async () => {
    readAgentByTypeAndId.mockImplementation(async (type, id) => {
      if (id === 'zion-client') throw new FrodoError(`cannot read ${id}`);
      return OTHER_AGENT(id, type);
    });
    const config = {
      alpha: {
        OAuth2Client: [{ id: 'zion-client' }, { id: 'matrix-client' }],
        RemoteConsentAgent: [{ id: 'zion-consent' }],
      },
    };

    expect(await configManagerExportOAuth2Agents(configFile(config))).toBe(
      false
    );

    expect(exists(AGENT_PATH('OAuth2Client', 'zion-client'))).toBe(false);
    expect(exists(AGENT_PATH('OAuth2Client', 'matrix-client'))).toBe(true);
    expect(exists(AGENT_PATH('RemoteConsentAgent', 'zion-consent'))).toBe(true);
    expect(output()).toContain('1 of 3 agents failed');
    // the library names a client that it cannot read by its realm and its id
    expect(output()).toContain('alpha/zion-client');
  });

  test('a pull of the library that throws fails the command whatever --allow-failures says, and the OAuth2 clients are still pulled (a command runs everything, then fails)', async () => {
    pullAgentsConfig.mockRejectedValueOnce(
      new FrodoError('cannot reach the tenant')
    );
    readAgentByTypeAndId.mockResolvedValue(
      OTHER_AGENT('zion-client', 'OAuth2Client')
    );
    const file = configFile({
      alpha: {
        WebAgent: [{ id: 'zion-web' }],
        OAuth2Client: [{ id: 'zion-client' }],
      },
    });

    expect(await configManagerExportOAuth2Agents(file, true)).toBe(false);

    expect(output()).toContain('cannot reach the tenant');
    expect(exists(AGENT_PATH('OAuth2Client', 'zion-client'))).toBe(true);
    expect(exists(AGENT_PATH('WebAgent', 'zion-web'))).toBe(false);
  });

  test('the agents of a realm without a config file are one library call for the realm, and one that throws fails the command', async () => {
    expect(
      await configManagerExportOAuth2Agents(
        null,
        false,
        undefined,
        'alpha',
        undefined,
        'agents'
      )
    ).toBe(true);
    expect(pullAgentsConfig.mock.calls).toEqual([
      ['alpha', undefined, undefined],
    ]);

    pullAgentsConfig.mockRejectedValueOnce(
      new FrodoError('cannot reach the tenant')
    );
    expect(
      await configManagerExportOAuth2Agents(
        null,
        true,
        undefined,
        'alpha',
        undefined,
        'agents'
      )
    ).toBe(false);
  });

  test('the root realm of a Cloud tenant is not asked for when it is named, and the root realm of ForgeOps is', async () => {
    expect(
      await configManagerExportOAuth2Agents(
        null,
        false,
        undefined,
        '/',
        undefined,
        'agents'
      )
    ).toBe(true);
    expect(pullAgentsConfig).not.toHaveBeenCalled();

    deployment = 'forgeops';
    expect(
      await configManagerExportOAuth2Agents(
        null,
        false,
        undefined,
        '/',
        undefined,
        'agents'
      )
    ).toBe(true);
    expect(pullAgentsConfig.mock.calls).toEqual([['/', undefined, undefined]]);
  });

  test('only the OAuth2 clients can be owned by an application: a marker that cannot be read stops the commands that pull them, and not the one that pulls the other agents', async () => {
    write('frodo-config-manager.json', '{ not json');
    const file = configFile({ alpha: { WebAgent: [{ id: 'zion-web' }] } });

    expect(
      await configManagerExportOAuth2Agents(
        file,
        false,
        undefined,
        undefined,
        undefined,
        'agents'
      )
    ).toBe(true);
    expect(exists(AGENT_PATH('WebAgent', 'zion-web'))).toBe(true);

    for (const family of ['both', 'oauth-clients']) {
      printed = [];
      expect(
        await configManagerExportOAuth2Agents(
          file,
          false,
          undefined,
          undefined,
          undefined,
          family
        )
      ).toBe(false);
      expect(output()).toContain('layout marker');
    }
  });

  test('the root realm of a Cloud tenant is skipped, nothing is read', async () => {
    const file = configFile({ '/': { WebAgent: [{ id: 'zion-web' }] } });

    expect(await configManagerExportOAuth2Agents(file)).toBe(true);

    expect(readAgentByTypeAndId).not.toHaveBeenCalled();
    expect(pullAgentsConfig).not.toHaveBeenCalled();
    expect(exists('realms/root')).toBe(false);
  });

  test.each(['forgeops', 'classic'])(
    'the root realm of %s is pulled into the folder root: the library is asked for it as the realm /, and an OAuth2 client is read in it',
    async (shape) => {
      deployment = shape;
      readAgentByTypeAndId.mockResolvedValue(
        OTHER_AGENT('zion-client', 'OAuth2Client')
      );
      const file = configFile({
        '/': {
          WebAgent: [{ id: 'zion-web' }],
          OAuth2Client: [{ id: 'zion-client' }],
        },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(currentRealm).toBe('/');
      expect(pullAgentsConfig.mock.calls).toEqual([
        [undefined, { '/': { WebAgent: ['zion-web'] } }, undefined],
      ]);
      expect(exists(AGENT_PATH('WebAgent', 'zion-web', 'root'))).toBe(true);
      expect(exists(AGENT_PATH('OAuth2Client', 'zion-client', 'root'))).toBe(
        true
      );
    }
  );

  describe('in a tree that uses the application layout (folders)', () => {
    beforeEach(() => {
      write('frodo-config-manager.json', {
        applications: 'folders',
        formatVersion: 1,
      });
    });

    test('the ownership of a realm is read for its OAuth2 clients only: a realm with agents of other types alone does not read it, so a failure to read it fails nothing', async () => {
      readApplicationOwnership.mockRejectedValue(
        new FrodoError('cannot read the applications')
      );
      const file = configFile({
        alpha: { RemoteConsentAgent: [{ id: 'zion-consent' }] },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(readApplicationOwnership).not.toHaveBeenCalled();
      expect(output()).not.toContain('ownership of realm');
      expect(exists(AGENT_PATH('RemoteConsentAgent', 'zion-consent'))).toBe(
        true
      );
    });

    test('a failure to read the ownership of a realm that has an OAuth2 client is recorded as a failed operation and fails the command, and the agents of the realm are still pulled', async () => {
      readApplicationOwnership.mockRejectedValue(
        new FrodoError('cannot read the applications')
      );
      readAgentByTypeAndId.mockResolvedValue(
        OTHER_AGENT('zion-client', 'OAuth2Client')
      );
      const file = configFile({
        alpha: {
          RemoteConsentAgent: [{ id: 'zion-consent' }],
          OAuth2Client: [{ id: 'zion-client' }],
        },
      });

      expect(await configManagerExportOAuth2Agents(file)).toBe(false);

      expect(output()).toContain('ownership of realm alpha');
      expect(exists(AGENT_PATH('RemoteConsentAgent', 'zion-consent'))).toBe(
        true
      );
      expect(exists(AGENT_PATH('OAuth2Client', 'zion-client'))).toBe(false);
    });
  });
});

describe.each(SKIPPED)(
  'push oauth2-agents leaves $agentType to $kind',
  ({ agentType, kind, make }) => {
    const command = `"frodo config push ${kind}"`;

    test('the files of the folder are not imported, and one warning counts them and names the command', async () => {
      write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
      write(AGENT_PATH(agentType, 'zion-two'), make('zion-two'));
      write(`realms/alpha/realm-config/agents/${agentType}/notes.txt`, 'x');

      expect(await configManagerImportAgents()).toBe(true);

      expect(importAgent).not.toHaveBeenCalled();
      expect(warnings()).toEqual([
        `WARN Skipping the 2 ${agentType} file(s) of realm 'alpha': they are pushed by ${command}.`,
      ]);
    });

    test('the files of other types in the same realm are still imported, and one warning per realm and type', async () => {
      write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
      write(AGENT_PATH(agentType, 'matrix-one', 'bravo'), make('matrix-one'));
      write(
        AGENT_PATH('OAuth2Client', 'zion-client'),
        OTHER_AGENT('zion-client', 'OAuth2Client')
      );

      expect(await configManagerImportAgents()).toBe(true);

      expect(importAgent).toHaveBeenCalledTimes(1);
      expect(importAgent.mock.calls[0][0]).toBe('zion-client');
      expect(warnings().sort()).toEqual([
        `WARN Skipping the 1 ${agentType} file(s) of realm 'alpha': they are pushed by ${command}.`,
        `WARN Skipping the 1 ${agentType} file(s) of realm 'bravo': they are pushed by ${command}.`,
      ]);
    });

    test('nothing in the folder is read: a file that cannot be parsed and one with a placeholder without a value fail nothing', async () => {
      write(AGENT_PATH(agentType, 'broken'), '{ not json');
      write(
        AGENT_PATH(agentType, 'placeholder'),
        make('placeholder', { note: 'https://${NOT_SET}/' })
      );

      expect(await configManagerImportAgents()).toBe(true);
      expect(await configManagerImportAgents(true)).toBe(true);

      expect(importAgent).not.toHaveBeenCalled();
      expect(output()).not.toContain('NOT_SET');
      expect(output()).not.toContain('failed');
    });

    test('a skip is not an operation: failures of other types are counted without it, and --allow-failures makes no difference to the skip', async () => {
      write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
      write(AGENT_PATH(agentType, 'zion-two'), make('zion-two'));
      write(
        AGENT_PATH('OAuth2Client', 'zion-client'),
        OTHER_AGENT('zion-client', 'OAuth2Client')
      );
      importAgent.mockRejectedValue(new FrodoError('cannot import'));

      expect(await configManagerImportAgents()).toBe(false);
      expect(output()).toContain('1 of 1 agent failed');
      expect(output()).toContain(`alpha/zion-client`);
      expect(output()).not.toContain(`alpha/${agentType}`);

      printed = [];
      expect(await configManagerImportAgents(true)).toBe(true);
      expect(importAgent).toHaveBeenCalledTimes(2);
    });

    test('an empty folder, and a stray file where the folder would be, say nothing and add no failure', async () => {
      fs.mkdirSync(
        path.join(tmp, `realms/alpha/realm-config/agents/${agentType}`),
        {
          recursive: true,
        }
      );
      write(
        `realms/bravo/realm-config/agents/${agentType}`,
        'a file, not a folder'
      );

      expect(await configManagerImportAgents()).toBe(true);

      expect(warnings()).toEqual([]);
      expect(importAgent).not.toHaveBeenCalled();
    });

    test('the skip does not depend on the deployment: the root realm of a Cloud tenant is left alone as before, ForgeOps and classic name it "/"', async () => {
      for (const shape of ['cloud', 'forgeops', 'classic']) {
        deployment = shape;
        printed = [];
        write(AGENT_PATH(agentType, 'zion-root', 'root'), make('zion-root'));
        write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));

        expect(await configManagerImportAgents()).toBe(true);

        expect(importAgent).not.toHaveBeenCalled();
        const expected = [
          `WARN Skipping the 1 ${agentType} file(s) of realm 'alpha': they are pushed by ${command}.`,
        ];
        if (shape !== 'cloud') {
          expected.push(
            `WARN Skipping the 1 ${agentType} file(s) of realm '/': they are pushed by ${command}.`
          );
        }
        expect(warnings().sort()).toEqual(expected.sort());
      }
    });

    test('no file of the tree is changed', async () => {
      const target = write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
      const before = fs.readFileSync(target);

      expect(await configManagerImportAgents()).toBe(true);

      expect(fs.readFileSync(target).equals(before)).toBe(true);
    });

    describe('a tree that uses the application layout (folders)', () => {
      beforeEach(() => {
        write('frodo-config-manager.json', {
          applications: 'folders',
          formatVersion: 1,
        });
        // an application folder that cannot be read: it fails the client files of its realm
        write(
          'realms/alpha/applications/Broken/application.json',
          '{ not json'
        );
      });

      test('the application folders are not read for these files alone, so a broken one fails nothing', async () => {
        write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));

        expect(await configManagerImportAgents()).toBe(true);

        expect(output()).not.toContain('application folders of realm');
        expect(warnings()).toHaveLength(1);
      });

      test('a realm that also has other types still reads them, and the broken folder fails the clients as before', async () => {
        write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
        write(
          AGENT_PATH('OAuth2Client', 'zion-client'),
          OTHER_AGENT('zion-client', 'OAuth2Client')
        );

        expect(await configManagerImportAgents()).toBe(false);

        expect(output()).toContain('application folders of realm alpha');
        expect(importAgent).not.toHaveBeenCalled();
      });
    });
  }
);

describe('push oauth2-agents with the folders of several skipped types', () => {
  test('warns in the order of the type names, whatever order the file system lists the folders in', async () => {
    for (const { agentType, make } of SKIPPED) {
      write(AGENT_PATH(agentType, 'zion-one'), make('zion-one'));
    }
    // a file system may list the folders in any order (ext4 does, by hash): list them in reverse
    const real = fs.readdirSync;
    const spy = jest
      .spyOn(fs, 'readdirSync')
      .mockImplementation((dir, ...rest) => {
        const result = real(dir, ...rest);
        return String(dir).endsWith(
          path.join('alpha', 'realm-config', 'agents')
        )
          ? [...result].reverse()
          : result;
      });
    try {
      expect(await configManagerImportAgents()).toBe(true);
    } finally {
      spy.mockRestore();
    }

    expect(
      warnings().map((line) => line.match(/Skipping the 1 (\w+) file/)[1])
    ).toEqual(['CIMDProfile', 'SoftwarePublisher', 'TrustedJwtIssuer']);
  });
});

describe('push oauth2-agents still handles the other types as before', () => {
  // The files of every agent type but the OAuth2 client are the library's push (pushAgentsConfig): this command gives it the folder
  // and counts its outcomes. What it does with a file is pinned by the tests of the library and by the fake-tenant table of the
  // agents family. The OAuth2 clients go to the library's push of the clients; what the command hands to it is pinned here.
  test('the library is given the folder once for the OAuth2 clients and once for the files of every other type', async () => {
    const types = [
      'OAuth2Client',
      'SharedAgent',
      'WebAgent',
      'RemoteConsentAgent',
    ];
    for (const type of types) {
      write(
        AGENT_PATH(type, `zion-${type}`),
        OTHER_AGENT(`zion-${type}`, type)
      );
    }

    expect(await configManagerImportAgents()).toBe(true);

    expect(importAgent.mock.calls.map(([id]) => id)).toEqual([
      'zion-OAuth2Client',
    ]);
    // the library gets a reader of the working directory, and no realm
    for (const push of [pushAgentsConfig, pushOAuth2ClientsConfig]) {
      expect(push).toHaveBeenCalledTimes(1);
      expect(push.mock.calls[0]).toEqual([expect.anything(), undefined]);
    }
    const reader = pushOAuth2ClientsConfig.mock.calls[0][0];
    expect(
      (
        await reader.listDirectory(
          'realms/alpha/realm-config/agents/OAuth2Client'
        )
      ).map((entry) => entry.name)
    ).toEqual(['zion-OAuth2Client.json']);
    expect(warnings()).toEqual([]);
  });

  test('a push that the library cannot do fails the command whatever --allow-failures says, and the OAuth2 clients are still pushed (a command runs everything, then fails)', async () => {
    write(
      AGENT_PATH('OAuth2Client', 'zion-web'),
      OTHER_AGENT('zion-web', 'OAuth2Client')
    );
    pushAgentsConfig.mockRejectedValue(
      new FrodoError('cannot read the folder')
    );

    expect(await configManagerImportAgents(true)).toBe(false);

    expect(output()).toContain('cannot read the folder');
    expect(importAgent).toHaveBeenCalledTimes(1);
    // the line under the progress indicator does not say that it went well
    expect(stopProgressIndicator).toHaveBeenCalledWith(
      'indicator',
      expect.stringContaining('completed with errors'),
      'fail'
    );
  });

  test('only the OAuth2 clients can be owned by an application: a marker that cannot be read stops the commands that push them, and not the one that pushes the other agents', async () => {
    write('frodo-config-manager.json', '{ not json');
    write(
      AGENT_PATH('OAuth2Client', 'zion-client'),
      OTHER_AGENT('zion-client', 'OAuth2Client')
    );

    expect(await configManagerImportAgents(false, 'agents')).toBe(true);
    expect(pushAgentsConfig).toHaveBeenCalledTimes(1);
    expect(importAgent).not.toHaveBeenCalled();

    for (const family of ['both', 'oauth-clients']) {
      printed = [];
      expect(await configManagerImportAgents(false, family)).toBe(false);
      expect(output()).toContain('layout marker');
    }
  });

  test('an outcome of the library with an error is one failed operation, named in the summary, and the OAuth2 clients are still pushed', async () => {
    write(
      AGENT_PATH('OAuth2Client', 'zion-client'),
      OTHER_AGENT('zion-client', 'OAuth2Client')
    );
    pushAgentsConfig.mockResolvedValue([
      { id: 'alpha/zion-web', error: new FrodoError('cannot import zion-web') },
      { id: 'alpha/zion-other' },
    ]);

    expect(await configManagerImportAgents()).toBe(false);

    expect(output()).toContain('1 of 3 agents failed');
    expect(output()).toContain('alpha/zion-web');
    expect(importAgent).toHaveBeenCalledTimes(1);
    printed = [];
    expect(await configManagerImportAgents(true)).toBe(true);
  });

  test('a tree without a realms folder is an error', async () => {
    expect(await configManagerImportAgents()).toBe(false);
    expect(output()).toContain('No realms folder found');
    expect(importAgent).not.toHaveBeenCalled();
    expect(pushAgentsConfig).not.toHaveBeenCalled();
  });
});

/**
 * The agent types of the e2e input of `pull oauth2-agents`
 * (test/e2e/fr-config-manager-pull-config/oauth2-agents.json), one test per
 * type, with the real ids and overrides of that file (frodo-cli#1342). What
 * `pull` writes and what `push` sends for each type is pinned here without a
 * tenant and without a recording, so that a change to the generic kind that
 * touches one type shows up as that type's test. The types that have a kind of
 * their own (`TrustedJwtIssuer`, `SoftwarePublisher`) are only asserted to be
 * left alone: the skip is tested above.
 */
const E2E_INPUT = JSON.parse(
  fs.readFileSync(
    path.resolve(
      root,
      'test/e2e/fr-config-manager-pull-config/oauth2-agents.json'
    ),
    'utf8'
  )
);
const HANDLED_TYPES = [
  '2.2_Agent',
  'IdentityGatewayAgent',
  'J2EEAgent',
  'OAuth2Client',
  'RemoteConsentAgent',
  'SharedAgent',
  'WebAgent',
];
/** The OAuth2 clients have a pull and a push of their own in the library, apart from the other agent types. */
const OWN_TYPES = ['OAuth2Client'];
const LIBRARY_TYPES = HANDLED_TYPES.filter((type) => !OWN_TYPES.includes(type));
/** The types of the e2e input that the generic kind leaves to a kind of their own. */
const DEDICATED_IN_INPUT = ['SoftwarePublisher', 'TrustedJwtIssuer'];
const E2E_REALMS = Object.keys(E2E_INPUT); // '/', 'alpha', 'bravo'
const realmFolder = (realm) => (realm === '/' ? 'root' : realm);

/** The input of the e2e test restricted to one agent type: every realm, the entries of that type. */
const inputOf = (agentType) =>
  Object.fromEntries(
    E2E_REALMS.map((realm) => [
      realm,
      { [agentType]: E2E_INPUT[realm][agentType] },
    ])
  );

/** The names of the placeholders in the overrides of the entries of one type. */
const placeholdersOf = (agentType) => [
  ...new Set(
    JSON.stringify(inputOf(agentType)).match(/(?<=\$\{)[^}]+(?=\})/g) ?? []
  ),
];

/**
 * What the single read returns for an agent: the writable shape, no password (AM never returns
 * one), operational attributes included, a property that is not set and one that is inherited.
 */
const agentAsRead = (type, id) => ({
  _id: id,
  _rev: '-1234',
  _type: { _id: type, name: type, collection: true },
  createdBy: 'id=amadmin,ou=user,ou=am-config',
  creationDate: 1700000000000,
  lastModifiedBy: 'id=amadmin,ou=user,ou=am-config',
  lastModifiedDate: 1700000001000,
  description: { inherited: false, value: `a ${type}` },
  notSetOnTheAgent: { inherited: false },
  fromTheGroup: { inherited: true, value: 'the group value' },
});

test('the e2e input still lists the seven handled types and the two that have a kind of their own, in the three realms', () => {
  expect(E2E_REALMS).toEqual(['/', 'alpha', 'bravo']);
  for (const realm of E2E_REALMS) {
    expect(Object.keys(E2E_INPUT[realm]).sort()).toEqual(
      [...HANDLED_TYPES, ...DEDICATED_IN_INPUT].sort()
    );
  }
});

describe.each(LIBRARY_TYPES)(
  'the type %s as the e2e input lists it: the library pulls and pushes it',
  (agentType) => {
    test('pull hands the library each entry by realm, type and id, with its overrides as the input holds them, and writes and reads nothing itself', async () => {
      deployment = 'forgeops';
      const file = configFile(inputOf(agentType));

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(pullAgentsConfig.mock.calls).toEqual(
        E2E_REALMS.map((realm) => {
          const entries = E2E_INPUT[realm][agentType];
          const overrides = entries
            .filter((entry) => entry.overrides)
            .map(({ id, overrides }) => ({ id, overrides }));
          return [
            undefined,
            { [realm]: { [agentType]: entries.map((entry) => entry.id) } },
            overrides.length > 0 ? { [realm]: overrides } : undefined,
          ];
        })
      );
      expect(readAgentByTypeAndId).not.toHaveBeenCalled();
      expect(savedFiles).toEqual([]);
      expect(warnings()).toEqual([]);
    });

    test('push hands the library the folder once and sends nothing itself', async () => {
      deployment = 'forgeops';
      for (const realm of E2E_REALMS) {
        for (const entry of E2E_INPUT[realm][agentType]) {
          write(
            AGENT_PATH(agentType, entry.id, realmFolder(realm)),
            agentAsRead(agentType, entry.id)
          );
        }
      }

      expect(await configManagerImportAgents()).toBe(true);

      expect(pushAgentsConfig).toHaveBeenCalledTimes(1);
      expect(importAgent).not.toHaveBeenCalled();
      expect(warnings()).toEqual([]);
    });
  }
);

describe.each(OWN_TYPES)(
  'the type %s as the e2e input lists it: the library pulls and pushes it',
  (agentType) => {
    test('pull hands the library the ids of each realm, with their overrides as the input holds them, and writes the files that it gives', async () => {
      deployment = 'forgeops';
      readAgentByTypeAndId.mockImplementation(async (type, id) =>
        agentAsRead(type, id)
      );
      const file = configFile(inputOf(agentType));

      expect(await configManagerExportOAuth2Agents(file)).toBe(true);

      expect(pullOAuth2ClientsConfig.mock.calls).toEqual(
        E2E_REALMS.map((realm) => {
          const entries = E2E_INPUT[realm][agentType];
          const overrides = entries
            .filter((entry) => entry.overrides)
            .map(({ id, overrides }) => ({ id, overrides }));
          return [
            realm,
            { [realm]: entries.map((entry) => entry.id) },
            overrides.length > 0 ? { [realm]: overrides } : undefined,
          ];
        })
      );
      for (const realm of E2E_REALMS) {
        for (const entry of E2E_INPUT[realm][agentType]) {
          expect(
            exists(AGENT_PATH(agentType, entry.id, realmFolder(realm)))
          ).toBe(true);
        }
      }
      expect(warnings()).toEqual([]);
    });

    test('push hands the library the files of every realm', async () => {
      deployment = 'forgeops';
      for (const realm of E2E_REALMS) {
        for (const entry of E2E_INPUT[realm][agentType]) {
          write(
            AGENT_PATH(agentType, entry.id, realmFolder(realm)),
            agentAsRead(agentType, entry.id)
          );
        }
      }

      expect(await configManagerImportAgents()).toBe(true);

      expect(pushOAuth2ClientsConfig).toHaveBeenCalledTimes(1);
      expect(importAgent.mock.calls.map(([id]) => id).sort()).toEqual(
        E2E_REALMS.flatMap((realm) =>
          E2E_INPUT[realm][agentType].map((entry) => entry.id)
        ).sort()
      );
      expect(warnings()).toEqual([]);
    });
  }
);

test('the one type of the e2e input that has a kind of its own is read and written by no one here: one warning per realm of the input', async () => {
  deployment = 'forgeops';
  const file = configFile(inputOf('TrustedJwtIssuer'));

  expect(await configManagerExportOAuth2Agents(file)).toBe(true);

  expect(readAgentByTypeAndId).not.toHaveBeenCalled();
  expect(savedFiles).toEqual([]);
  expect(warnings()).toHaveLength(E2E_REALMS.length);
  for (const line of warnings()) expect(line).toContain('oauth-issuers');
});
