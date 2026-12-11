/**
 * What `frodo_discover` says about the server that answers it, on the real path: a real `mcp server start`
 * process (the built CLI, over stdio) answers a real MCP client, with the fake AM (test/utils/FakeAm.mjs)
 * as the tenant. The unit tests of `buildMcpServer` pin each field and each failure path; this test pins
 * that the server hands the result of the library to them, with the real library, the real package version
 * and the real policy of the command line.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { startFakeAm } from '../../utils/StartFakeAm.js';

const cliPath = path.resolve('dist/launch.cjs');
const cliVersion = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const PASSWORD = 'Passw0rd!';
const SESSION_TOKEN = 'fake-token';

let testDirectory;
let fakeAm;

/**
 * Starts the fake tenant and a real server against it, runs `body` with the connected client and stops both.
 * @param {string} policy the policy of the server (`--policy`)
 * @param {(connected: Client) => Promise<void>} body what to do with the server
 */
async function withServer(policy, body) {
  fakeAm = await startFakeAm({
    recordPath: path.join(testDirectory, 'requests.jsonl'),
    journey: 'password',
    sessionTtlSeconds: 3600,
  });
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
      `http://127.0.0.1:${fakeAm.port}/am`,
      'admin',
      PASSWORD,
      '--type',
      'classic',
      '--policy',
      policy,
      '--profile',
      'all',
    ],
    env: {
      ...process.env,
      HOME: testDirectory,
      FRODO_TEST: '0',
      NO_COLOR: '1',
      FRODO_NO_UPDATE_CHECK: '1',
      FRODO_NO_CACHE: '1',
      FRODO_TOKEN_CACHE_PATH: path.join(testDirectory, 'TokenCache.json'),
      FRODO_MASTER_KEY_PATH: path.join(testDirectory, 'masterkey.key'),
      FRODO_CONNECTION_PROFILES_PATH: path.join(
        testDirectory,
        'Connections.json'
      ),
    },
    cwd: testDirectory,
    stderr: 'pipe',
  });
  try {
    await client.connect(transport);
    await body(client);
  } finally {
    await client.close().catch(() => undefined);
    fakeAm.stop();
    fakeAm = undefined;
  }
}

beforeEach(() => {
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mcp-disc-'));
});

afterEach(() => {
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

test.each(['read-only', 'admin'])(
  'frodo_discover says the policy (%s), the type of the credential and both versions, and no value of the credential',
  async (policy) => {
    await withServer(policy, async (c) => {
      const answer = await c.callTool({
        name: 'frodo_discover',
        arguments: {},
      });
      expect(answer.isError).not.toBe(true);
      const text = answer.content[0].text;
      const { data } = JSON.parse(text);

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
    });
  },
  180000
);

test('the other tools do not carry it, and the instructions say that the credential of the profile is the only one that the tools use', async () => {
  await withServer('read-only', async (c) => {
    const answer = await c.callTool({
      name: 'frodo_find_skills',
      arguments: { query: 'read journey', limit: 1, executeRecommended: false },
    });
    expect(answer.isError).not.toBe(true);
    const { data } = JSON.parse(answer.content[0].text);
    for (const field of ['server', 'service', 'authMode']) {
      expect(data).not.toHaveProperty(field);
    }

    expect(c.getInstructions()).toContain(
      'The credential of this profile is the only one that these tools use: a local `frodo` command in a shell runs under the login of the operator, which can be wider than this profile, so do not run one in a read-only task unless asked to.'
    );
  });
}, 180000);
