import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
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
 * recording. The list of the environment and its install and uninstall actions
 * are scripted answers of the fake. A test of a missing scope says which scopes
 * the service account holds, and the token endpoint then refuses any other, as
 * the platform does.
 *
 * What it proves that the tests with a stubbed library cannot: the options of
 * the command line and what is refused before the login, that the pinned
 * library sends what these commands expect (the request log), the refusal of a
 * login without the scope, that such a login asks for no code on a terminal,
 * and the exit code of the process.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

/** The terminal test needs python3 with `pty`. */
const hasPty = cp.spawnSync('python3', ['-c', 'import pty']).status === 0;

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

/** A service account that was granted these scopes and no other. */
const ACCOUNT = (...accountScopes) => ({ accountScopes });

/** The scope lists that the token requests asked for. */
const askedScopes = (requests) =>
  requests
    .filter(({ url }) => url.includes('/access_token'))
    .map(({ body }) => new URLSearchParams(body).get('scope'));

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
  async function fake(answerRequests = [], directConfiguration) {
    const started = await startFakeAm({
      journey: 'service-account',
      recordPath,
      features: IDM_FEATURES,
      answerRequests,
      directConfiguration,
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
    'list: the ids of both sources alone, sorted, and nothing is changed',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list']);

      expect(stdout).toBe('am/2fa/profiles\ngroups\nremote-mcp\n');
      expect(code).toBe(0);
      expect(actionsOf(readRequests(recordPath))).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'list --long: two-line version headings, a status for IDM and cloud features alike, and a dash for no installed version',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list', '--long']);

      expect(stdout).toMatch(
        /Id\s*│Source\s*│Status\s*│Installed\s*│Available/
      );
      expect(stdout).toMatch(/│\s*│\s*│Version\s*│Version/);
      expect(stdout).toMatch(/am\/2fa\/profiles\s*│idm\s*│uninstalled\s*│-\s*│1/);
      expect(stdout).toMatch(/groups\s*│idm\s*│installed\s*│1\s*│1/);
      expect(stdout).toMatch(/remote-mcp\s*│cloud\s*│uninstalled\s*│-\s*│1\.0/);
      expect(stdout).not.toContain('not installed');
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'an id that both sources hold: printed once by list, a row for each source with --long',
    async () => {
      const server = await fake([
        {
          ...LIST(),
          body: {
            result: [
              {
                _id: 'groups',
                availableVersions: ['2.0'],
                status: 'installing',
              },
            ],
            resultCount: 1,
          },
        },
      ]);

      const plain = await run(server, ['list']);
      const long = await run(server, ['list', '--long']);

      expect(plain.stdout).toBe('am/2fa/profiles\ngroups\n');
      expect(long.stdout).toMatch(
        /groups\s*│idm\s*│installed\s*│1[\s\S]*groups\s*│cloud\s*│installing\s*│-/
      );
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
      // the word that --long prints for an IDM feature is not in the data
      expect(listed.rows.slice(0, 2).map((row) => 'status' in row)).toEqual([
        false,
        false,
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
    'list with an account without the feature scope: the IDM ids, one note, exit 0, and the environment is not asked',
    async () => {
      const server = await fake([LIST()], ACCOUNT('fr:am:*', 'fr:idm:*'));

      const { code, stdout, stderr } = await run(server, ['list']);

      expect(stdout.trim().split('\n')).toEqual([
        'am/2fa/profiles',
        'groups',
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
    'list --source cloud with an account without the scope: says so and exits 1',
    async () => {
      const server = await fake([LIST()], ACCOUNT('fr:am:*', 'fr:idm:*'));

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
    'list with an account that holds the read scope alone: the cloud ids too, read with a token of that scope',
    async () => {
      const server = await fake(
        [LIST('installed')],
        ACCOUNT('fr:am:*', 'fr:idm:*', 'fr:idc:feature:read')
      );

      const { code, stdout } = await run(server, ['list']);

      expect(stdout.trim().split('\n')).toEqual([
        'am/2fa/profiles',
        'groups',
        'remote-mcp',
      ]);
      expect(code).toBe(0);
      expect(askedScopes(readRequests(recordPath)).at(-1)).toBe(
        'fr:idc:feature:read'
      );
    },
    TIMEOUT
  );

  /**
   * The same account with a user name and password as well. A user login never
   * gets a feature scope, and this tenant asks a user for a code, so a sign-in
   * as the user would stop the command at a prompt for nothing.
   */
  (hasPty ? test : test.skip)(
    'list on a terminal, with a user name and password too: no sign-in as the user, so no code is asked for',
    async () => {
      const server = await fake([LIST()], ACCOUNT('fr:am:*', 'fr:idm:*'));
      const terminalHome = createShellTestHome();
      try {
        const { plainOutput } = runShellScenario({
          homeDir: terminalHome,
          allowPrompting: true,
          args: [
            'feature',
            'list',
            `http://127.0.0.1:${server.port}/am`,
            'someone@example.com',
            'secret',
            '--type',
            'cloud',
          ],
          env: {
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
          },
          actions: [
            // a code prompt would hold the command here, before the list
            {
              type: 'wait_plain',
              regex: 'am/2fa/profiles[\\s\\S]*groups',
              timeoutMs: 30000,
            },
            { type: 'sleep', ms: 800 },
          ],
        });

        expect(plainOutput).toContain('Cloud features are not listed');
        expect(plainOutput).not.toContain('verification code');
        const requests = readRequests(recordPath);
        expect(askedScopes(requests)).toContain('fr:idc:feature:read');
        expect(
          requests.filter(({ url }) => url.includes('/authenticate'))
        ).toEqual([]);
      } finally {
        removeShellTestHome(terminalHome);
      }
    },
    TIMEOUT
  );

  test(
    'list --source idm asks the environment for nothing and prints the IDM ids',
    async () => {
      const server = await fake([LIST()]);

      const { code, stdout } = await run(server, ['list', '--source', 'idm']);

      expect(stdout.trim().split('\n')).toEqual([
        'am/2fa/profiles',
        'groups',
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
    'describe: an IDM feature is installed or uninstalled by its installed version, and --json holds no status',
    async () => {
      const server = await fake([LIST()]);

      const installed = await run(server, ['describe', '-i', 'groups']);
      const shown = await run(server, ['describe', '-i', 'am/2fa/profiles']);
      const json = await run(server, [
        'describe',
        '-i',
        'am/2fa/profiles',
        '--json',
      ]);

      expect(installed.stdout).toMatch(/Status\s*│\s*installed/);
      expect(installed.stdout).toMatch(/Installed version\s*│\s*1/);
      expect(shown.stdout).toMatch(/Status\s*│\s*uninstalled/);
      expect(shown.stdout).toMatch(/Installed version\s*│\s*-/);
      expect(JSON.parse(json.stdout)).not.toHaveProperty('status');
      expect(json.code).toBe(0);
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
