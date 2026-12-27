import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `frodo feature` over IDM features and the features of the environment,
 * driven through the REAL CLI of this checkout against the fake AM of
 * test/utils/FakeAm.mjs in a separate process, with no tenant and no
 * recording. The list of the environment, its install and uninstall actions
 * and the scope of the token are scripted answers of the fake.
 *
 * What it proves that the tests with a stubbed library cannot: the options of
 * the command line and what is refused before the login, that the pinned
 * library sends what these commands expect (the request log), the refusal of a
 * login without the scope, and the exit code of the process.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const IDM_FEATURES = [
  { _id: 'groups', installedVersion: '1', availableVersions: ['1'] },
  { _id: 'am/2fa/profiles', installedVersion: null, availableVersions: ['1'] },
];

/** The list of the environment, as the platform answers it. */
const envList = (remoteMcp = 'uninstalled') => ({
  result: [
    {
      _id: 'remote-mcp',
      availableVersions: ['1.0'],
      status: remoteMcp,
      ...(remoteMcp === 'installed' ? { installedVersion: '1.0' } : {}),
    },
  ],
  resultCount: 1,
});

const LIST = (remoteMcp) => ({
  method: 'GET',
  path: '/environment/feature',
  body: envList(remoteMcp),
});

const ACTION = (action, answer = {}) => ({
  method: 'POST',
  path: `/environment/feature/remote-mcp?_action=${action}`,
  body: { success: true, status: 200, message: `feature ${action}ed` },
  ...answer,
});

const CONFLICT = (action, message) =>
  ACTION(action, {
    status: 409,
    body: { code: 409, reason: 'Conflict', message },
  });

/** A token answer that says which scopes the token carries. */
const TOKEN = (scope) => ({
  method: 'POST',
  path: '/access_token',
  body: {
    access_token: 'fake-service-account-token',
    token_type: 'Bearer',
    expires_in: 3600,
    scope,
  },
});

/** The requests that change the environment. */
const actionsOf = (requests) =>
  requests.filter(
    ({ method, url }) =>
      method === 'POST' && url.includes('/environment/feature/')
  );

suite('feature through the CLI, IDM and cloud features', () => {
  let home;
  let logDir;
  let recordPath;
  const fakes = [];

  beforeAll(() => {
    ensureFrodoArtifact();
    logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-feature-log-'));
    recordPath = path.join(logDir, 'requests.jsonl');
  });

  afterAll(() => {
    for (const fake of fakes) fake.stop();
    fs.rmSync(logDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-feature-home-'));
    fs.rmSync(recordPath, { force: true });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Starts a fake AM that is stopped when the suite ends. */
  async function fake(answerRequests = []) {
    const started = await startFakeAm({
      journey: 'service-account',
      recordPath,
      features: IDM_FEATURES,
      answerRequests,
    });
    fakes.push(started);
    return started;
  }

  /** Runs `frodo feature <args>` without a terminal and answers its exit code and both outputs. */
  function run(server, args) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'feature',
          ...args,
          `http://127.0.0.1:${server.port}/am`,
          '--type',
          'cloud',
        ],
        {
          cwd: home,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_HOST: '',
            FRODO_REALM: '',
            FRODO_USERNAME: '',
            FRODO_PASSWORD: '',
            FRODO_CREDENTIAL: '',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  test(
    'list: the rows of both sources, IDM first, each marked, and nothing is changed',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list']);

      expect(stdout.trim().split('\n')).toEqual([
        'groups (idm)',
        'am/2fa/profiles (idm, not installed)',
        'remote-mcp (cloud, not installed)',
      ]);
      expect(code).toBe(0);
      expect(actionsOf(readRequests(recordPath))).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'list --long: the source and the status of each, a dash for IDM',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list', '--long']);

      expect(stdout).toMatch(/Id\s*│Source\s*│Status\s*│Installed/);
      expect(stdout).toMatch(/groups\s*│idm\s*│-\s*│1\s/);
      expect(stdout).toMatch(
        /remote-mcp\s*│cloud\s*│uninstalled\s*│not installed/
      );
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'list --json: the rows and the outcome of each source, and nothing else on stdout',
    async () => {
      const server = await fake([LIST('installed')]);

      const { code, stdout } = await run(server, ['list', '--json']);

      const listed = JSON.parse(stdout);
      expect(listed.outcomes).toEqual([
        { source: 'idm', outcome: 'ok' },
        { source: 'cloud', outcome: 'ok' },
      ]);
      expect(listed.rows[2]).toEqual({
        id: 'remote-mcp',
        source: 'cloud',
        status: 'installed',
        installedVersion: '1.0',
        availableVersions: ['1.0'],
      });
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'list with a token without the feature scope: the IDM rows, one note, exit 0, and the environment is not asked',
    async () => {
      const server = await fake([TOKEN('fr:am:* fr:idm:*'), LIST()]);

      const { code, stdout, stderr } = await run(server, ['list']);

      expect(stdout.trim().split('\n')).toEqual([
        'groups (idm)',
        'am/2fa/profiles (idm, not installed)',
      ]);
      expect(stderr).toContain(
        'Cloud features are not listed: this login does not carry the scope fr:idc:feature:read.'
      );
      expect(code).toBe(0);
      expect(
        readRequests(recordPath).filter(({ url }) =>
          url.includes('/environment/feature')
        )
      ).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'list --source cloud with a token without the scope: says so and exits 1',
    async () => {
      const server = await fake([TOKEN('fr:am:* fr:idm:*'), LIST()]);

      const { code, stdout, stderr } = await run(server, [
        'list',
        '--source',
        'cloud',
      ]);

      expect(stdout).toBe('');
      expect(stderr).toContain('Cloud features are not listed');
      expect(code).toBe(1);
    },
    TIMEOUT
  );

  test(
    'list --source idm asks the environment for nothing and prints the ids without a source',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list', '--source', 'idm']);

      expect(stdout.trim().split('\n')).toEqual([
        'groups',
        'am/2fa/profiles (not installed)',
      ]);
      expect(code).toBe(0);
      expect(
        readRequests(recordPath).filter(({ url }) =>
          url.includes('/environment/feature')
        )
      ).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'describe: a cloud feature as label rows',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, [
        'describe',
        '-i',
        'remote-mcp',
      ]);

      expect(stdout).toContain('remote-mcp');
      expect(stdout).toMatch(/Source\s*│\s*cloud/);
      expect(stdout).toMatch(/Status\s*│\s*uninstalled/);
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'install -y of a cloud feature sends one install and says that it runs on',
    async () => {
      const server = await fake([LIST(), ACTION('install')]);

      const { code, stderr } = await run(server, [
        'install',
        '-i',
        'remote-mcp',
        '-y',
      ]);

      expect(stderr).toContain(
        'The install of feature "remote-mcp" was accepted and runs on.'
      );
      expect(code).toBe(0);
      expect(actionsOf(readRequests(recordPath)).map(({ url }) => url)).toEqual(
        ['/environment/feature/remote-mcp?_action=install']
      );
    },
    TIMEOUT
  );

  test.each([
    ['feature is already installed', 0, 'is already installed'],
    ['operation not allowed at this time', 1, 'is running already'],
  ])(
    'install answered 409 "%s" exits %i',
    async (message, exit, said) => {
      const server = await fake([LIST(), CONFLICT('install', message)]);

      const { code, stderr } = await run(server, [
        'install',
        '-i',
        'remote-mcp',
        '-y',
      ]);

      expect(stderr).toContain(said);
      expect(code).toBe(exit);
    },
    TIMEOUT
  );

  test(
    'install --wait reads the status until it is installed',
    async () => {
      const server = await fake([
        { ...LIST('uninstalled'), nth: 1 },
        LIST('installed'),
        ACTION('install'),
      ]);

      const { code, stderr } = await run(server, [
        'install',
        '-i',
        'remote-mcp',
        '-y',
        '--wait',
        '--timeout',
        '30',
      ]);

      expect(stderr).toContain('Waiting up to 30 seconds');
      expect(stderr).toContain('Installed feature "remote-mcp".');
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'uninstall -y of an installed cloud feature sends one uninstall',
    async () => {
      const server = await fake([LIST('installed'), ACTION('uninstall')]);

      const { code, stderr } = await run(server, [
        'uninstall',
        '-i',
        'remote-mcp',
        '-y',
      ]);

      expect(stderr).toContain('The uninstall of feature "remote-mcp"');
      expect(code).toBe(0);
      expect(actionsOf(readRequests(recordPath)).map(({ url }) => url)).toEqual(
        ['/environment/feature/remote-mcp?_action=uninstall']
      );
    },
    TIMEOUT
  );

  test(
    'uninstall of an IDM feature is refused with the reason and sends nothing',
    async () => {
      const server = await fake([LIST()]);

      const { code, stderr } = await run(server, [
        'uninstall',
        '-i',
        'am/2fa/profiles',
        '-y',
      ]);

      expect(stderr).toContain(
        'the install of an IDM feature cannot be undone'
      );
      expect(code).toBe(1);
      expect(actionsOf(readRequests(recordPath))).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'validate of a cloud id says that validate is for IDM features and exits 0',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout, stderr } = await run(server, [
        'validate',
        '-i',
        'remote-mcp',
      ]);

      expect(stderr).toContain(
        'Feature "remote-mcp" is a cloud feature: "frodo feature validate" checks IDM features only.'
      );
      expect(stdout).toBe('');
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test.each([
    [
      ['uninstall', '-i', 'remote-mcp'],
      /Refusing to uninstall the feature "remote-mcp" without confirmation/,
    ],
    [
      ['install', '-i', 'remote-mcp', '-y', '--timeout', '5'],
      /--timeout requires --wait\./,
    ],
    [
      ['uninstall', '-i', 'remote-mcp', '-y', '--timeout', '5'],
      /--timeout requires --wait\./,
    ],
    [['list', '--source', 'environment'], /Allowed choices are idm, cloud/],
    [['list', '--long', '--json'], /cannot be used with option/],
  ])(
    '%j fails with exit 1, says why, and never logs in',
    async (args, message) => {
      const server = await fake([LIST()]);

      const { code, stdout, stderr } = await run(server, args);

      expect(stderr).toMatch(message);
      expect(stdout).toBe('');
      expect(code).toBe(1);
      expect(readRequests(recordPath)).toEqual([]);
    },
    TIMEOUT
  );
});
