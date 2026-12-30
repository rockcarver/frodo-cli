/**
 * What `frodo_discover` says about the server that answers it, on the real path: a real `mcp server start`
 * process (the built CLI, over stdio) answers a real MCP client, with the fake AM (test/utils/FakeAm.mjs)
 * as the tenant. The unit tests of `buildMcpServer` pin each field and each failure path; these tests pin
 * that the server hands the result of the library to them, with the real library, the real package version,
 * the real policy of the command line, and the credential that the process really logged in with (read from
 * the request log of the fake tenant).
 */
import cp from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { startFakeAm } from '../../utils/StartFakeAm.js';

const execFile = promisify(cp.execFile);
const cliPath = path.resolve('dist/launch.cjs');
const cliVersion = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const PASSWORD = 'Passw0rd!';
const SESSION_TOKEN = 'fake-token';
const SERVICE_ACCOUNT_ID = 'sa-matrix-id';
const SERVICE_ACCOUNT_TOKEN = 'MARKER-SATOKEN-000001';
// a throwaway key, made when the test process starts
const SERVICE_ACCOUNT_JWK = JSON.stringify(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'jwk',
  })
);

let testDirectory;
let fakeAm;

/**
 * Starts the fake tenant and a real server against it, runs `body` with the connected client and the
 * requests that the fake tenant has seen, and stops both.
 * @param {object} setup how the server is started
 * @param {string} setup.policy the policy of the server (`--policy`)
 * @param {(host: string) => string[]} setup.args the arguments of `mcp server start` before the options
 * @param {'password' | 'service-account'} setup.journey what the fake tenant offers
 * @param {object} [setup.fake] more options of the fake tenant (`startFakeAm`)
 * @param {Record<string, string>} [setup.env] more environment of the server
 * @param {(host: string) => Promise<void>} [setup.before] what to run before the server starts
 * @param {(client: Client, requests: () => string[], records: () => { method: string, url: string, body?: string }[]) => Promise<void>} body what to do with the server
 */
async function withServer(setup, body) {
  const recordPath = path.join(testDirectory, 'requests.jsonl');
  fakeAm = await startFakeAm({
    recordPath,
    journey: setup.journey ?? 'password',
    sessionTtlSeconds: 3600,
    ...(setup.journey === 'service-account' && {
      accessToken: SERVICE_ACCOUNT_TOKEN,
    }),
    ...setup.fake,
  });
  const host = `http://127.0.0.1:${fakeAm.port}/am`;
  const env = {
    ...process.env,
    HOME: testDirectory,
    FRODO_TEST: '0',
    NO_COLOR: '1',
    FRODO_NO_UPDATE_CHECK: '1',
    FRODO_NO_CACHE: '1',
    FRODO_TOKEN_CACHE_PATH: path.join(testDirectory, 'TokenCache.json'),
    // the key is given, so it is held elsewhere: a save without a sign-in is
    // not refused (the rule on upper environments)
    FRODO_MASTER_KEY: 'made-up-test-master-key',
    FRODO_MASTER_KEY_PATH: path.join(testDirectory, 'masterkey.key'),
    FRODO_CONNECTION_PROFILES_PATH: path.join(
      testDirectory,
      'Connections.json'
    ),
  };
  for (const name of [
    'FRODO_SA_ID',
    'FRODO_SA_JWK',
    'FRODO_USERNAME',
    'FRODO_PASSWORD',
  ]) {
    delete env[name];
  }
  Object.assign(env, setup.env);
  await setup.before?.(host, env);
  const client = new Client(
    { name: 'frodo-cli-test', version: '1.0.0' },
    { supportedProtocolVersions: ['2025-11-25'] }
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      cliPath,
      'mcp',
      'server',
      'start',
      ...setup.args(host),
      '--policy',
      setup.policy,
      '--profile',
      'all',
    ],
    env,
    cwd: testDirectory,
    stderr: 'pipe',
  });
  const records = () =>
    fs.existsSync(recordPath)
      ? fs
          .readFileSync(recordPath, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  const requests = () => records().map(({ method, url }) => `${method} ${url}`);
  try {
    await client.connect(transport);
    await body(client, requests, records);
  } finally {
    await client.close().catch(() => undefined);
    fakeAm.stop();
    fakeAm = undefined;
  }
}

const discover = async (client) => {
  const answer = await client.callTool({
    name: 'frodo_discover',
    arguments: {},
  });
  expect(answer.isError).not.toBe(true);
  const text = answer.content[0].text;
  return { text, data: JSON.parse(text).data };
};

const SERVICE_ACCOUNT_ENV = {
  FRODO_SA_ID: SERVICE_ACCOUNT_ID,
  FRODO_SA_JWK: SERVICE_ACCOUNT_JWK,
};
const loggedInAsUser = (requests) =>
  requests().some((line) => line.endsWith('/am/json/realms/root/authenticate'));
const loggedInAsServiceAccount = (requests) =>
  requests().some((line) => line.endsWith('/am/oauth2/access_token'));

beforeEach(() => {
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mcp-disc-'));
});

afterEach(() => {
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

test.each(['read-only', 'admin'])(
  'frodo_discover says the policy (%s), the type of the credential and both versions, and no value of the credential',
  async (policy) => {
    await withServer(
      {
        policy,
        args: (host) => [host, 'admin', PASSWORD, '--type', 'classic'],
      },
      async (c) => {
        const { text, data } = await discover(c);

        expect(data.service).toEqual({ policy });
        expect(data.authMode).toBe('admin-account');
        expect(data.server.cli).toEqual({ version: cliVersion });
        expect(data.server.lib.version).toMatch(/^\d+\.\d+\.\d+/);
        // in front of what the library says, which is still there
        expect(Object.keys(data).slice(0, 3)).toEqual([
          'server',
          'service',
          'authMode',
        ]);
        expect(data).toHaveProperty('activeTarget');
        expect(data).toHaveProperty('nextSteps');
        for (const secret of [PASSWORD, SESSION_TOKEN]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  },
  180000
);

describe('the credential that the process logged in with is the one that frodo_discover says', () => {
  test('a user and a password in the environment (admin-env)', async () => {
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host, '--type', 'classic'],
        env: { FRODO_USERNAME: 'admin', FRODO_PASSWORD: PASSWORD },
      },
      async (c, requests) => {
        const { text, data } = await discover(c);

        expect(loggedInAsUser(requests)).toBe(true);
        expect(data.authMode).toBe('admin-account');
        expect(text).not.toContain(PASSWORD);
      }
    );
  }, 180000);

  test('a saved connection with a user and a password (saved)', async () => {
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host],
        before: async (host, env) => {
          await execFile(
            process.execPath,
            [
              cliPath,
              'conn',
              'save',
              host,
              'admin',
              PASSWORD,
              '--type',
              'classic',
            ],
            { env, cwd: testDirectory }
          );
        },
      },
      async (c, requests) => {
        const { text, data } = await discover(c);

        expect(loggedInAsUser(requests)).toBe(true);
        expect(data.authMode).toBe('admin-account');
        expect(text).not.toContain(PASSWORD);
      }
    );
  }, 180000);

  test('a service account in the environment (sa-env)', async () => {
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host, '--type', 'cloud'],
        journey: 'service-account',
        env: SERVICE_ACCOUNT_ENV,
      },
      async (c, requests) => {
        const { text, data } = await discover(c);

        expect(loggedInAsServiceAccount(requests)).toBe(true);
        expect(data.authMode).toBe('service-account');
        for (const secret of [
          SERVICE_ACCOUNT_ID,
          SERVICE_ACCOUNT_TOKEN,
          SERVICE_ACCOUNT_JWK,
        ]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  }, 180000);

  test('a service account in the environment and a user on the command line, on a classic deployment (mixed-classic): the process logs in as the user, and says so', async () => {
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host, 'admin', PASSWORD, '--type', 'classic'],
        env: SERVICE_ACCOUNT_ENV,
      },
      async (c, requests) => {
        const { text, data } = await discover(c);

        // the log of the tenant is the truth about which credential was used
        expect(loggedInAsUser(requests)).toBe(true);
        expect(loggedInAsServiceAccount(requests)).toBe(false);
        expect(data.authMode).toBe('admin-account');
        for (const secret of [PASSWORD, SERVICE_ACCOUNT_ID, SESSION_TOKEN]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  }, 180000);

  test('a call with a realm override of the same process on a Cloud deployment (mixed-cloud): the process logged in with the service account, and the call is served with it too (cli#1681)', async () => {
    const isServiceAccountGrant = (record) =>
      record.method === 'POST' &&
      record.url.endsWith('/am/oauth2/access_token') &&
      String(record.body).includes('client_id=service-account');
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host, 'admin', PASSWORD, '--type', 'cloud'],
        journey: 'service-account',
        env: SERVICE_ACCOUNT_ENV,
      },
      async (c, requests, records) => {
        // the server logs in once, with the credential that its start chose on Cloud (the service account of the
        // environment comes before a user): that is what authMode says, and the tenant saw no login of a user
        const { data } = await discover(c);
        expect(data.authMode).toBe('service-account');
        const grants = records().filter(isServiceAccountGrant).length;
        expect(grants).toBe(1);

        const answer = await c.callTool({
          name: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: 'authn.journey.readJourneys',
            realm: 'bravo',
          },
        });

        // the instance of the call logged in with the same credential (the tenant log is the truth), and the call
        // went to the realm that it named
        const text = answer.content[0].text;
        expect(text).not.toContain('authentication failed');
        expect(records().filter(isServiceAccountGrant).length).toBeGreaterThan(
          grants
        );
        expect(requests().some((line) => line.includes('/realms/bravo/'))).toBe(
          true
        );
        expect(loggedInAsUser(requests)).toBe(false);
        for (const secret of [
          PASSWORD,
          SERVICE_ACCOUNT_ID,
          SERVICE_ACCOUNT_TOKEN,
        ]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  }, 180000);

  test('a call with a realm override of the same process on a Cloud deployment (cloud-user): the process logged in as the user that its connection prefers, and the call is served with that user (cli#1681)', async () => {
    const isServiceAccountGrant = (record) =>
      record.method === 'POST' &&
      record.url.endsWith('/am/oauth2/access_token') &&
      String(record.body).includes('client_id=service-account');
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host],
        // makes the fake tenant finish the login of a user on Cloud (the authorization code and the token)
        fake: { logApiKeys: [] },
        before: async (host, env) => {
          await execFile(
            process.execPath,
            [
              cliPath,
              'conn',
              'save',
              host,
              'admin',
              PASSWORD,
              '--type',
              'cloud',
              '--no-sa',
              '--no-log-api',
              '--no-validate',
              '--preferred-credential',
              'user',
            ],
            { env, cwd: testDirectory, timeout: 60000 }
          );
        },
      },
      async (c, requests, records) => {
        const { data } = await discover(c);
        expect(data.authMode).toBe('admin-account');
        expect(loggedInAsUser(requests)).toBe(true);
        const loggedIn = records().length;

        const answer = await c.callTool({
          name: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: 'authn.journey.readJourneys',
            realm: 'bravo',
          },
        });

        // the instance of the call logged in as the user too, and the call went to the realm that it named
        const text = answer.content[0].text;
        expect(text).not.toContain('authentication failed');
        const ofTheCall = records().slice(loggedIn);
        expect(
          ofTheCall.some(
            (record) =>
              record.method === 'POST' &&
              record.url.endsWith('/am/json/realms/root/authenticate')
          )
        ).toBe(true);
        expect(
          ofTheCall.some((record) => record.url.includes('/realms/bravo/'))
        ).toBe(true);
        expect(records().some(isServiceAccountGrant)).toBe(false);
        for (const secret of [PASSWORD, SESSION_TOKEN]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  }, 180000);

  test('a call with a realm override of the same process (mixed-classic): it is served with the user too, as authMode says (cli#1681)', async () => {
    await withServer(
      {
        policy: 'read-only',
        args: (host) => [host, 'admin', PASSWORD, '--type', 'classic'],
        env: SERVICE_ACCOUNT_ENV,
      },
      async (c, requests) => {
        const { data } = await discover(c);
        expect(data.authMode).toBe('admin-account');

        // the fake tenant has no journeys to read: the answer is its 404, not a refusal of the credential
        const answer = await c.callTool({
          name: 'frodo_dispatch_read_only',
          arguments: {
            capabilityId: 'authn.journey.readJourneys',
            realm: 'bravo',
          },
        });

        const text = answer.content[0].text;
        expect(text).not.toContain('Incomplete or no credentials');
        expect(text).not.toContain('authentication failed');
        // the request of the call went to the realm that it named, and the log of the tenant is the truth
        // about which credential served it
        expect(requests().some((line) => line.includes('/realms/bravo/'))).toBe(
          true
        );
        expect(loggedInAsServiceAccount(requests)).toBe(false);
        for (const secret of [PASSWORD, SERVICE_ACCOUNT_ID, SESSION_TOKEN]) {
          expect(text).not.toContain(secret);
        }
      }
    );
  }, 180000);
});

test('the other tools do not carry it, and the instructions say that the credential that this server runs with is the only one that the tools use', async () => {
  await withServer(
    {
      policy: 'read-only',
      args: (host) => [host, 'admin', PASSWORD, '--type', 'classic'],
    },
    async (c) => {
      const answer = await c.callTool({
        name: 'frodo_find_capabilities',
        arguments: {
          query: 'read journey',
          limit: 1,
          executeRecommended: false,
        },
      });
      expect(answer.isError).not.toBe(true);
      const { data } = JSON.parse(answer.content[0].text);
      for (const field of ['server', 'service', 'authMode']) {
        expect(data).not.toHaveProperty(field);
      }

      expect(c.getInstructions()).toContain(
        'The credential this server runs with (see authMode) is the only one that these tools use: a local `frodo` command in a shell runs under the login of the operator, which can be wider than that credential, so do not run one in a read-only task unless asked to.'
      );
    }
  );
}, 180000);
