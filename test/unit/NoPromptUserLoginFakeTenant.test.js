import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';
import { signInOverHttp, startFrodo } from '../utils/WebShell.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The real CLI against a fake tenant (test/utils/FakeAm.mjs): a service account
 * whose token lacks the scope of a command, with a user name and password held
 * beside it and a user that is asked for a code. With prompting turned off the
 * command stays with the service account: no user login is sent, no code is
 * asked for, and the command fails with its own refusal. Without it, the
 * command goes on to the user login as before. All credentials are made up, and
 * a temporary HOME keeps the test away from real files.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
// what says that the user was not used: the command line's words with a library
// that has no switch for it, else the words of the library's refusal
const NOT_USED =
  /does not go on to the user name and password|user name and password that are held were not used/;

suite('a service account that lacks a scope, with a user beside it', () => {
  const TIMEOUT = 120000;
  const jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
  let home;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-no-prompt-home-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      tokenScope: 'fr:idm:*',
    });
  });

  afterEach(() => {
    fakeAm.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Runs `frodo oauth client list` once; the code is there on stdin for a command that asks. */
  function listClients(extraArgs = [], extraEnv = {}) {
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_SA_ID: 'made-up-service-account',
      FRODO_SA_JWK: jwk,
      FRODO_USERNAME: 'someone@example.com',
      FRODO_PASSWORD: 'made-up-password',
      FRODO_TEST: '',
      FRODO_NO_CACHE: 'true',
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      ...extraEnv,
    };
    if (!('FRODO_NO_PROMPT' in extraEnv)) delete env.FRODO_NO_PROMPT;
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'oauth',
          'client',
          'list',
          '-m',
          'cloud',
          ...extraArgs,
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
        ],
        { cwd: home, env, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
      child.stdin.on('error', () => {});
      child.stdin.end('123456\n');
    });
  }

  const userLogins = () =>
    fs
      .readFileSync(record, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((request) => request.url.includes('/authenticate'));

  it.each([
    ['FRODO_NO_PROMPT', [], { FRODO_NO_PROMPT: '1' }],
    ['--no-prompt', ['--no-prompt'], {}],
  ])(
    'with %s it sends no user login and asks for no code',
    async (_name, args, env) => {
      const { code, output } = await listClients(args, env);

      expect(userLogins()).toEqual([]);
      expect(output).not.toContain('Enter verification code');
      expect(output).toMatch(NOT_USED);
      expect(code).toBe(1);
    },
    TIMEOUT
  );

  it(
    'without it, it goes on to the user login and asks for the code',
    async () => {
      const { output } = await listClients();

      expect(userLogins().length).toBeGreaterThan(0);
      expect(output).toContain('Enter verification code');
      expect(output).not.toMatch(NOT_USED);
    },
    TIMEOUT
  );
});

/**
 * The same opt-out where the command line signs in somewhere else than in the
 * run's own library: the receiving tenant of `idm remote-proxy`, and the engine
 * of a tab of `shell --web`, a process of its own. Both use a saved connection
 * profile that holds a service account without the scope and a user that is
 * asked for a code.
 */
suite('a saved connection whose service account lacks a scope', () => {
  const TIMEOUT = 120000;
  const jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
  const SERVICE_ACCOUNT = 'made-up-service-account';
  let home;
  let profiles;
  let jwkFile;
  let record;
  let fakeAm;
  let senderAm;
  let url;

  /** The environment of a run: no credential and no opt-out of this process. */
  const environment = (extra = {}) => ({
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('FRODO_'))
    ),
    HOME: home,
    USERPROFILE: home,
    FRODO_CONNECTION_PROFILES_PATH: profiles,
    FRODO_NO_CACHE: 'true',
    FRODO_NO_UPDATE_CHECK: '1',
    // the key is given, so it is held elsewhere and a save without a sign-in is not refused
    FRODO_MASTER_KEY: 'made-up-test-master-key',
    NODE_OPTIONS: '',
    NO_COLOR: '1',
    ...extra,
  });

  function frodo(args, extraEnv = {}) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, args, {
        cwd: home,
        env: environment(extraEnv),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
      child.stdin.on('error', () => {});
      child.stdin.end('123456\n');
    });
  }

  const userLogins = () =>
    readRequests(record).filter((request) =>
      request.url.includes('/authenticate')
    ).length;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-no-prompt-saved-'));
    profiles = path.join(home, 'Connections.json');
    jwkFile = path.join(home, 'service-account.jwk.json');
    fs.writeFileSync(jwkFile, jwk, { mode: 0o600 });
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      tokenScope: 'fr:idm:*',
      acceptWrites: true,
      emptyCollections: true,
    });
    url = `http://127.0.0.1:${fakeAm.port}/am`;
    const saved = await frodo(
      [
        'conn',
        'save',
        url,
        'someone@example.com',
        'made-up-password',
        '-m',
        'cloud',
        '--no-validate',
        '--no-log-api',
        '--sa-id',
        SERVICE_ACCOUNT,
        '--sa-jwk-file',
        jwkFile,
      ],
      { FRODO_NO_PROMPT: '1' }
    );
    expect(saved.code).toBe(0);
  }, TIMEOUT);

  afterEach(() => {
    fakeAm?.stop();
    senderAm?.stop();
    senderAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it.each([
    ['FRODO_NO_PROMPT', false, [], { FRODO_NO_PROMPT: '1' }],
    ['--no-prompt', false, ['--no-prompt'], {}],
    ['no opt-out', true, [], {}],
  ])(
    'with %s the receiving tenant of a remote proxy gets a user login: %s',
    async (_name, sent, args, env) => {
      senderAm = await startFakeAm({
        journey: 'service-account',
        acceptWrites: true,
        emptyCollections: true,
        secrets: [],
        variables: [],
      });

      const { code, output } = await frodo(
        [
          'idm',
          'remote-proxy',
          'setup',
          '--target',
          url,
          '--dry-run',
          '-m',
          'cloud',
          ...args,
          '--sa-id',
          SERVICE_ACCOUNT,
          '--sa-jwk-file',
          jwkFile,
          `http://127.0.0.1:${senderAm.port}/am`,
          'alpha',
        ],
        env
      );

      expect(userLogins() > 0).toBe(sent);
      expect(output).toContain('fr:am:*');
      expect(code).toBe(1);
    },
    TIMEOUT
  );

  // Without the opt-out the user login is made as before, but no code is ever
  // read: the standard input of an engine is the protocol of the console.
  it.each([
    ['--no-prompt', false, ['--no-prompt'], { FRODO_NO_PROMPT: '' }],
    ['FRODO_NO_PROMPT', false, [], { FRODO_NO_PROMPT: '1' }],
    ['no opt-out', true, [], { FRODO_NO_PROMPT: '' }],
  ])(
    'with %s an engine of the web console sends a user login: %s, and goes on answering',
    async (_name, sent, args, env) => {
      // the console gets the environment of the other runs: none of the
      // variables of this process, which may hold a key that did not encrypt
      // the profile (an undefined value takes a variable out)
      const none = Object.fromEntries(
        Object.keys(process.env)
          .filter((name) => name.startsWith('FRODO_'))
          .map((name) => [name, undefined])
      );
      const server = startFrodo({
        args: ['shell', '--web', '--no-open', ...args],
        homeDir: home,
        env: { ...none, ...environment({ FRODO_TEST: '', ...env }) },
      });
      try {
        const call = await signInOverHttp(await server.link());
        const { json: session } = await call('GET', '/api/session');
        const connected = await call(
          'POST',
          '/api/connect',
          { host: url },
          session.engine
        );
        expect(connected.json.ok).toBe(true);

        const read = await call(
          'POST',
          '/api/eval',
          { code: 'await frodo.oauth2oidc.client.readOAuth2Clients()' },
          session.engine
        );
        expect(read.json.status).toBe('error');
        const next = await call(
          'POST',
          '/api/eval',
          { code: '1 + 1' },
          session.engine
        );
        expect(next.json.result.preview).toBe('2');
        expect(userLogins() > 0).toBe(sent);
      } finally {
        await server.stop();
      }
    },
    TIMEOUT
  );
});
