/**
 * A server has nobody to answer. `frodo mcp server start`, on either transport
 * and with no opt-out given, never goes on from its service account to the user
 * name and password that it also holds, and reads no code for a second factor
 * from its standard input: a tool call that needs more than the service account
 * has fails, and no user login is sent.
 *
 * The real CLI runs against a fake tenant (test/utils/FakeAm.mjs) whose service
 * account token lacks the scope of the call and whose user is asked for a code.
 * All credentials are made up, and a temporary HOME keeps the test away from
 * real files. The call for another realm is served by an instance of its own,
 * which the library keeps from a user login only with the switch
 * `setAllowUserLoginEscalation`, so that case runs only with such a library.
 */
import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { state } from '@rockcarver/frodo-lib';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

const run = process.platform === 'win32' ? describe.skip : describe;
const itWithTheSwitch =
  typeof state.setAllowUserLoginEscalation === 'function' ? it : it.skip;

run('frodo mcp server start never goes on to a user login by itself', () => {
  const TIMEOUT = 120000;
  const jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
  const CALL = {
    name: 'frodo_dispatch_read_only',
    arguments: {
      capabilityId: 'oauth2oidc.client.readOAuth2Clients',
      args: {},
    },
  };
  let home;
  let record;
  let fakeAm;
  let child;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  // the shim of the test binary starts a process of its own, so the whole
  // process group of the server is ended
  afterEach(async () => {
    if (child && child.exitCode === null) {
      const closed = new Promise((resolve) => child.once('close', resolve));
      process.kill(-child.pid, 'SIGKILL');
      await closed;
    }
    child = undefined;
    fakeAm?.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** A fake tenant; `journey` `service-account` answers the token request of one. */
  async function tenant(journey) {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mcp-no-login-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      ...(journey ? { journey } : {}),
      recordPath: record,
      tokenScope: 'fr:idm:*',
    });
  }

  /**
   * Starts the server with a user name and password, and with a service account
   * unless `serviceAccount` is false. `env` is added to its environment.
   */
  function start(args, { serviceAccount = true, env = {} } = {}) {
    const own = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_CONFIG_PATH: path.join(home, '.frodo'),
      FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
      FRODO_HOST: '',
      FRODO_REALM: '',
      FRODO_USERNAME: 'someone@example.com',
      FRODO_PASSWORD: 'made-up-password',
      FRODO_SA_ID: serviceAccount ? 'made-up-service-account' : '',
      FRODO_SA_JWK: serviceAccount ? jwk : '',
      FRODO_CREDENTIAL: '',
      FRODO_FORCE_LOGIN_AS_USER: '',
      FRODO_MCP_AUTH_TOKEN: '',
      FRODO_TEST: '',
      FRODO_NO_CACHE: 'true',
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      ...env,
    };
    delete own.FRODO_NO_PROMPT;
    child = cp.spawn(
      binaryPath,
      [
        'mcp',
        'server',
        'start',
        '-m',
        'cloud',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
      ],
      {
        cwd: home,
        env: own,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      }
    );
    const seen = { out: '', err: '' };
    child.stdout.on('data', (chunk) => (seen.out += chunk));
    child.stderr.on('data', (chunk) => (seen.err += chunk));
    child.stdin.on('error', () => {});
    return seen;
  }

  async function until(found, seen, timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = found();
      if (value !== undefined) return value;
      if (child.exitCode !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(
      `not seen; exit code ${child.exitCode}; ${seen.err.slice(-1500)}`
    );
  }

  /** One tool call over stdio, after the handshake; its answer. */
  async function overStdio(call, options) {
    const seen = start([], options);
    const send = (message) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    const answer = (id) =>
      until(() => {
        const line = seen.out
          .split('\n')
          .slice(0, -1)
          .find((text) => text.includes(`"id":${id}`));
        return line ? JSON.parse(line) : undefined;
      }, seen);
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' },
      },
    });
    await answer(1);
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/call', params: call });
    return { answer: await answer(2), seen };
  }

  /** One tool call over HTTP; its answer. */
  async function overHttp(call, options) {
    const seen = start(
      ['--transport', 'http', '--port', 'auto', '--allow-unauthenticated'],
      options
    );
    const port = await until(
      () =>
        /listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(
          seen.out + seen.err
        )?.[1],
      seen
    );
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: call,
      }),
      signal: AbortSignal.timeout(60000),
    });
    // the answer is one of the events of the stream, after the server's notes
    const messages = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice('data: '.length)));
    return { answer: messages.find((message) => message.id === 2), seen };
  }

  const userLogins = () =>
    fs
      .readFileSync(record, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((request) => request.url.includes('/authenticate'));

  const transports = [
    ['stdio', overStdio],
    ['HTTP', overHttp],
  ];

  it.each(transports)(
    'over %s a call that lacks a scope fails, and no user login is sent',
    async (_name, ask) => {
      await tenant('service-account');

      const { answer, seen } = await ask(CALL);

      expect(answer.result.isError).toBe(true);
      expect(userLogins()).toEqual([]);
      expect(seen.err).not.toContain('Multi-factor authentication');
    },
    TIMEOUT
  );

  itWithTheSwitch(
    'a call for another realm sends no user login either',
    async () => {
      await tenant('service-account');

      const { answer } = await overStdio({
        ...CALL,
        arguments: { ...CALL.arguments, realm: 'bravo' },
      });

      expect(answer.result.isError).toBe(true);
      expect(userLogins()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'a stdio server whose own sign-in needs a code reads none and ends',
    async () => {
      await tenant();
      const seen = start([], { serviceAccount: false });

      const code = await new Promise((resolve) => child.once('close', resolve));

      expect(code).toBe(1);
      expect(seen.err).toContain('a running server has nobody to answer');
      expect(seen.err).not.toContain('Enter verification code');
      expect(seen.out).not.toContain('Enter verification code');
    },
    TIMEOUT
  );
});
