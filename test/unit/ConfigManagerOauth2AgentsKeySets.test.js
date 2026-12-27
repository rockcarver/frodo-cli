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

/**
 * Private and secret key material in the files of the OAuth2 clients that the
 * `config-manager pull|push oauth2-agents` command writes and reads itself (a pull never writes private or secret key material, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md;
 * secrets are never exported in the clear, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md): the key set of an OAuth2 client is `signEncOAuth2ClientConfig.jwkSet`.
 * A key set with a private or a symmetric key is not written: the file has
 * `${<ID>_JWKSET}` in its place and a warning says so; a push fills the variable from
 * the key set as it is. The remote consent agent and every other agent type are the
 * library's: the same rule for them is a row of its tests and of the fake-tenant table of
 * the agents family (ConfigManagerAgentsFamilyFakeTenant.test.js).
 *
 * Technique as in ConfigManagerOauth2AgentsCimd.test.js: the library is a fake (its
 * `readJsonFile` fills a placeholder into the TEXT of the file, as the real one
 * does), the module under test is real, the working directory is a real temporary
 * directory. No tenant is contacted.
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

const escapePlaceholders = (content) =>
  JSON.parse(JSON.stringify(content).replace(/\$\{/g, '\\\\${'));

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

/** Whether a text is the content of a JSON string as it stands. */
const isStringContent = (value) => {
  try {
    JSON.parse(`"${value}"`);
    return true;
  } catch {
    return false;
  }
};

/**
 * The library's `readJsonFile`: placeholders are put into the text, an escaped one stays literal. A value in a string
 * is read as escaped when it can be, and is escaped otherwise.
 */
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
      const value = environment[name];
      content = content.replaceAll(
        placeholder,
        isStringContent(value) ? value : JSON.stringify(value).slice(1, -1)
      );
    }
    content = content.replace(/\\\\\${/g, '${');
  }
  return JSON.parse(content);
}

const realLib = await import('@rockcarver/frodo-lib');

const readAgentByTypeAndId = jest.fn();
const importAgent = jest.fn();
// the agents of every other type are the library's: this tree holds none
const pullAgentsConfig = jest.fn();
const pushAgentsConfig = jest.fn(async () => []);

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  state: {
    getDeploymentType: () => deployment,
    setRealm: (realm) => {
      currentRealm = realm;
    },
    getRealm: () => currentRealm,
    getEnv: (key) => environment[key],
    getEnvs: () => environment,
    setEnv: (key, value) => {
      environment[key] = value;
    },
    setEnvs: (env, clear) => {
      environment = clear ? { ...env } : { ...environment, ...env };
    },
    getUseProcessEnvironmentForPlaceholders: () => false,
  },
  frodo: {
    utils: {
      constants: {
        DEFAULT_REALM_KEY: '__default__realm__',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
      },
      getFilePath: (relative, create) => {
        const target = path.join(tmp, relative);
        if (create) fs.mkdirSync(path.dirname(target), { recursive: true });
        return target;
      },
      getWorkingDirectory: () => tmp,
      saveJsonToFile: (data, filename, includeMeta, keepRev) => {
        const copy = structuredClone(data);
        if (!keepRev) delete copy._rev;
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, JSON.stringify(copy, null, 2));
      },
      readJsonFile,
      // the library's fill of one placeholder, which `readAgentFile` asks for
      fillFileSetPlaceholders: (text) => {
        const name = text.slice(2, -1);
        if (environment[name] === undefined) {
          throw new FrodoError(`No value found for placeholder "${name}"`);
        }
        return environment[name];
      },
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
    app: {
      readApplicationOwnership: jest.fn(async () => ({ entries: [] })),
      getApplicationOwners: jest.fn(() => []),
    },
  },
}));

jest.unstable_mockModule(src('utils/terminal/Console'), () => ({
  printError: jest.fn((error, message) => {
    printed.push(`ERROR ${message ? `${message}: ` : ''}${error.message}`);
  }),
  printMessage: jest.fn((message, type) => {
    printed.push(`${(type ?? 'text').toUpperCase()} ${message}`);
  }),
  verboseMessage: jest.fn(),
  createProgressIndicator: jest.fn(() => 'indicator'),
  stopProgressIndicator: jest.fn(),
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
const readRaw = (relative) => fs.readFileSync(path.join(tmp, relative), 'utf8');
const AGENT_PATH = (agentType, id, realm = 'alpha') =>
  `realms/${realm}/realm-config/agents/${agentType}/${id}.json`;

const keys = (members) =>
  JSON.stringify({
    keys: [{ kty: 'RSA', n: 'modulus', e: 'AQAB', ...members }],
  });
const set = (value) => ({ inherited: false, value });

/** An OAuth2 client as the single read returns it: its key set is in the signing and encryption group. */
const oauth2Client = (id, jwkSet) => ({
  _id: id,
  _rev: '-1',
  _type: { _id: 'OAuth2Client', name: 'OAuth2 Clients', collection: true },
  coreOAuth2ClientConfig: {
    clientName: set(['Zion client']),
    status: set('Active'),
  },
  signEncOAuth2ClientConfig: {
    jwkSet: jwkSet === undefined ? { inherited: false } : set(jwkSet),
    tokenEndpointAuthMethod: set('private_key_jwt'),
  },
});

beforeEach(() => {
  deployment = 'cloud';
  currentRealm = undefined;
  environment = {};
  printed = [];
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-oauth2-agents-keysets-'));
  readAgentByTypeAndId.mockReset();
  importAgent.mockReset().mockResolvedValue({});
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const pull = async (agentType, id, object) => {
  readAgentByTypeAndId.mockResolvedValue(object);
  const file = write('config/oauth2-agents.json', {
    alpha: { [agentType]: [{ id }] },
  });
  return configManagerExportOAuth2Agents(file);
};

describe('pull oauth2-agents', () => {
  test('an OAuth2 client with a private key in its key set is written with the placeholder, and the warning names the object, the property and the variable', async () => {
    expect(
      await pull(
        'OAuth2Client',
        'zion-client',
        oauth2Client('zion-client', keys({ d: 'private-part' }))
      )
    ).toBe(true);

    const text = readRaw(AGENT_PATH('OAuth2Client', 'zion-client'));
    expect(JSON.parse(text).signEncOAuth2ClientConfig.jwkSet).toBe(
      '${ZION_CLIENT_JWKSET}'
    );
    expect(text).toContain('"jwkSet": "${ZION_CLIENT_JWKSET}"');
    expect(text).not.toContain('private-part');
    expect(output()).toContain(
      "WARN OAuth2Client 'zion-client' of realm 'alpha' holds private or secret key material in signEncOAuth2ClientConfig.jwkSet: it is not written. The file has ${ZION_CLIENT_JWKSET} in its place; set that variable to the key set when you push."
    );
    expect(output()).not.toContain('private-part');
  });

  test('the rest of the OAuth2 client is written as it was', async () => {
    await pull(
      'OAuth2Client',
      'zion-client',
      oauth2Client('zion-client', keys({ k: 'private-part' }))
    );

    const file = JSON.parse(readRaw(AGENT_PATH('OAuth2Client', 'zion-client')));
    expect(file.coreOAuth2ClientConfig).toEqual({
      clientName: ['Zion client'],
      status: 'Active',
    });
    expect(file.signEncOAuth2ClientConfig.tokenEndpointAuthMethod).toBe(
      'private_key_jwt'
    );
  });

  test('a key set with public keys only is written as it is and nothing is said', async () => {
    const value = keys({ kid: 'k1', use: 'sig' });

    expect(
      await pull(
        'OAuth2Client',
        'zion-client',
        oauth2Client('zion-client', value)
      )
    ).toBe(true);

    expect(
      JSON.parse(readRaw(AGENT_PATH('OAuth2Client', 'zion-client')))
        .signEncOAuth2ClientConfig.jwkSet
    ).toBe(value);
    expect(output()).toBe('');
  });

  test('a client without a key set is silent', async () => {
    expect(
      await pull('OAuth2Client', 'zion-client', oauth2Client('zion-client'))
    ).toBe(true);

    expect(output()).toBe('');
  });
});

describe('push oauth2-agents', () => {
  test('fills the variable that the pull named with the key set as it is', async () => {
    const keySet = keys({ d: 'private-"part"' });
    await pull(
      'OAuth2Client',
      'zion-client',
      oauth2Client('zion-client', keySet)
    );
    environment = { ZION_CLIENT_JWKSET: keySet };

    expect(await configManagerImportAgents()).toBe(true);

    expect(importAgent).toHaveBeenCalledTimes(1);
    const [id, data] = importAgent.mock.calls[0];
    expect(id).toBe('zion-client');
    expect(data.agent['zion-client'].signEncOAuth2ClientConfig.jwkSet).toBe(
      keySet
    );
    // what the state held before is back
    expect(environment).toEqual({ ZION_CLIENT_JWKSET: keySet });
  });

  test('refuses the file and names the variable when it has no value, and sends nothing for it', async () => {
    await pull(
      'OAuth2Client',
      'zion-client',
      oauth2Client('zion-client', keys({ d: 'private-part' }))
    );

    expect(await configManagerImportAgents()).toBe(false);

    expect(importAgent).not.toHaveBeenCalled();
    expect(output()).toContain(
      'No value found for placeholder "ZION_CLIENT_JWKSET"'
    );
  });

  test('a file that never had a key set is read as before', async () => {
    write(AGENT_PATH('OAuth2Client', 'zion-client'), {
      _id: 'zion-client',
      coreOAuth2ClientConfig: { status: 'Active' },
    });

    expect(await configManagerImportAgents()).toBe(true);

    expect(importAgent).toHaveBeenCalledTimes(1);
  });
});
