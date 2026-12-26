import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The exit code rule of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md,
 * through the REAL CLI of this checkout against the fake tenant of
 * test/utils/FakeAm.mjs, without a terminal: 0 done or nothing needed doing,
 * 1 not done (failed, refused, or a no). No tenant, no secrets; a temporary HOME
 * keeps the run away from real profiles. What a person does at a terminal is in
 * ExitCodeRule.pty.test.js.
 *
 * Skipped on Windows: the CLI is started through its launcher script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

const jwk = () =>
  JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );

const refuses = (method, fragment) => ({
  failRequests: [{ method, path: fragment }],
});

const SCRIPT_ID = 'aaaaaaaa-0000-0000-0000-000000000001';

/**
 * A delete that names one object, and the tenant that refuses it. Every kind of
 * delete that accepts `--allow-failures` and reaches a different operation is
 * here: before the rule, seven of the first fourteen exited 0 with the option.
 */
const NAMED_DELETES = [
  [
    'email template',
    ['email', 'template', 'delete', '-i', 'zzz'],
    {
      idmEntities: { 'emailTemplate/zzz': { _id: 'emailTemplate/zzz' } },
      ...refuses('DELETE', 'emailTemplate/zzz'),
    },
  ],
  [
    'schedule',
    ['idm', 'schedule', 'delete', '-i', 'zzz'],
    {
      idmEntities: { 'schedule/zzz': { _id: 'schedule/zzz' } },
      ...refuses('DELETE', 'schedule/zzz'),
    },
  ],
  [
    'locale',
    ['idm', 'locale', 'delete', '-i', 'en'],
    {
      idmEntities: { 'uilocale/en': { _id: 'uilocale/en' } },
      ...refuses('DELETE', 'uilocale/en'),
    },
  ],
  [
    'mapping',
    ['mapping', 'delete', '-i', 'sync/zzz', '--force', '-y'],
    {
      idmEntities: {
        sync: {
          _id: 'sync',
          mappings: [
            {
              name: 'zzz',
              source: 'managed/alpha_user',
              target: 'system/zzz/account',
            },
          ],
        },
      },
      ...refuses('PUT', 'config/sync'),
    },
  ],
  [
    'role',
    ['role', 'delete', '-i', 'zzz'],
    {
      internalRoles: [{ _id: 'zzz', name: 'zzz' }],
      ...refuses('DELETE', 'internal/role/zzz'),
    },
  ],
  [
    'endpoint',
    ['idm', 'endpoint', 'delete', '-i', 'zzz'],
    {
      idmEntities: { 'endpoint/zzz': { _id: 'endpoint/zzz' } },
      ...refuses('DELETE', 'endpoint/zzz'),
    },
  ],
  [
    'circle of trust',
    ['saml', 'cot', 'delete', '-i', 'zzz'],
    {
      circlesOfTrust: {
        alpha: [{ _id: 'zzz', trustedProviders: [], status: 'active' }],
      },
      ...refuses('DELETE', 'circlesoftrust/zzz'),
    },
  ],
  [
    'service',
    ['service', 'delete', '-i', 'zzzA'],
    {
      realmServices: { realms: { alpha: [{ _id: 'zzzA' }] } },
      ...refuses('DELETE', 'services/zzzA'),
    },
  ],
  [
    'script',
    ['script', 'delete', '-i', SCRIPT_ID],
    {
      scriptStore: [{ name: 'zzz-a', _id: SCRIPT_ID }],
      ...refuses('DELETE', 'scripts/aaaaaaaa'),
    },
  ],
  [
    'ESV variable',
    ['esv', 'variable', 'delete', '-i', 'esv-zzz'],
    { variables: ['esv-zzz'], ...refuses('DELETE', 'variables/esv-zzz') },
  ],
  [
    'ESV secret',
    ['esv', 'secret', 'delete', '-i', 'esv-zzz'],
    { secrets: ['esv-zzz'], ...refuses('DELETE', 'secrets/esv-zzz') },
  ],
  [
    'journey',
    ['journey', 'delete', '-i', 'zzzJ', '--force', '-y'],
    {
      journeys: { zzzJ: { n1: 'UsernameCollectorNode' } },
      emptyCollections: true,
      ...refuses('DELETE', 'trees/zzzJ'),
    },
  ],
  [
    'OAuth2 client',
    ['oauth', 'client', 'delete', '-i', 'zzz'],
    {
      agents: { alpha: { OAuth2Client: [{ _id: 'zzz' }] } },
      ...refuses('DELETE', 'OAuth2Client/zzz'),
    },
  ],
  [
    'versions of one secret',
    ['esv', 'secret', 'version', 'prune', '-i', 'esv-zzz'],
    {
      esvSecrets: [
        {
          _id: 'esv-zzz',
          activeVersion: '2',
          loadedVersion: '2',
          loaded: true,
          versions: [
            { version: '2', status: 'ENABLED', loaded: true },
            { version: '1', status: 'ENABLED' },
          ],
        },
      ],
      ...refuses('DELETE', 'versions/1'),
    },
  ],
];

suite('the exit code rule without a terminal, against a fake tenant', () => {
  let fakeAm;
  let home;
  let serviceAccountKey;

  beforeAll(() => {
    ensureFrodoArtifact();
    serviceAccountKey = jwk();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-exit-home-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function startTenant(options = {}) {
    fakeAm = await startFakeAm({ journey: 'service-account', ...options });
  }

  /** The environment of a run: nothing of the machine, the fake tenant when there is one. */
  const environment = (env = {}) => ({
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
    FRODO_NO_CACHE: 'true',
    FRODO_NO_PROMPT: '',
    FRODO_MOCK: '',
    NO_COLOR: '1',
    FRODO_HOST: fakeAm ? `http://127.0.0.1:${fakeAm.port}/am` : '',
    FRODO_REALM: 'alpha',
    FRODO_USERNAME: '',
    FRODO_PASSWORD: '',
    FRODO_SA_ID: fakeAm ? 'test-account' : '',
    FRODO_SA_JWK: fakeAm ? serviceAccountKey : '',
    FRODO_CREDENTIAL: '',
    ...env,
  });

  /** Runs `frodo <args...>` with no terminal; `input` is what a pipe holds. */
  function run(args, { input = '', env } = {}) {
    const result = cp.spawnSync(process.execPath, [launch, ...args], {
      input,
      encoding: 'utf8',
      env: environment(env),
    });
    return {
      status: result.status,
      signal: result.signal,
      output: result.stdout + result.stderr,
    };
  }

  const cloud = ['--type', 'cloud'];

  describe('a named delete that the tenant refuses is not done', () => {
    it.each(NAMED_DELETES)(
      '%s: exit code 1, also with --allow-failures',
      async (_kind, args, tenant) => {
        await startTenant(tenant);

        const { status, output } = run([...args, '--allow-failures', ...cloud]);

        // the refusal is the one of the fake tenant, not a command that stopped earlier
        expect(output).toMatch(/fake tenant operation failed|500/);
        expect(output).not.toContain('--allow-failures was given');
        expect(status).toBe(1);
      },
      TIMEOUT
    );

    it(
      'a delete of many still honours --allow-failures',
      async () => {
        await startTenant({
          scriptStore: [
            { name: 'zzz-a', _id: SCRIPT_ID },
            { name: 'zzz-b', _id: 'bbbbbbbb-0000-0000-0000-000000000002' },
          ],
          ...refuses('DELETE', 'scripts/aaaaaaaa'),
        });

        const { status, output } = run([
          'script',
          'delete',
          '-a',
          '-y',
          '--allow-failures',
          ...cloud,
        ]);

        expect(output).toContain('--allow-failures was given');
        expect(status).toBe(0);
      },
      TIMEOUT
    );
  });

  describe('a dry run of a delete of all services exits as the delete would', () => {
    const tenant = {
      realmServices: { realms: { alpha: [{ _id: 'zzzA' }, { _id: 'zzzB' }] } },
      ...refuses('GET', 'services/zzzA'),
    };

    it.each([
      [['-d'], 1],
      [['-d', '--allow-failures'], 0],
      [['-y', '-d', '--allow-failures'], 0],
    ])(
      'service delete -a %s: exit code %i when a service cannot be read',
      async (options, expected) => {
        await startTenant(tenant);

        const { status, output } = run([
          'service',
          'delete',
          '-a',
          ...options,
          ...cloud,
        ]);

        expect(output).toContain('zzzA');
        expect(status).toBe(expected);
      },
      TIMEOUT
    );

    it(
      'a dry run of one named service that cannot be read is not done, also with --allow-failures',
      async () => {
        await startTenant(tenant);

        const { status } = run([
          'service',
          'delete',
          '-i',
          'zzzA',
          '-d',
          '--allow-failures',
          ...cloud,
        ]);

        expect(status).toBe(1);
      },
      TIMEOUT
    );
  });

  it(
    'conn delete of a profile that is not there is not done: exit code 1',
    () => {
      const { status, output } = run([
        'conn',
        'delete',
        'no-such-profile.example.com',
      ]);

      expect(output).toContain('No connection profile');
      expect(status).toBe(1);
    },
    TIMEOUT
  );

  it.each([
    ['frodo', []],
    ['frodo journey', ['journey']],
    ['frodo esv secret', ['esv', 'secret']],
    ['frodo conn', ['conn']],
    ['frodo settings', ['settings']],
  ])(
    '%s with no sub-command exits 1, with and without --no-prompt',
    (_name, args) => {
      expect(run(args).status).toBe(1);
      expect(run([...args, '--no-prompt']).status).toBe(1);
    },
    TIMEOUT
  );

  describe('the question of esv apply', () => {
    const tenant = {
      secrets: [],
      variableStore: [
        {
          _id: 'esv-zzz',
          valueBase64: 'enp6',
          expressionType: 'string',
          loaded: false,
          lastChangeDate: '2026-12-01T00:00:00Z',
          lastChangedBy: 'someone',
        },
      ],
      answerRequests: [
        {
          method: 'GET',
          path: '/environment/startup',
          body: { restartStatus: 'ready' },
        },
      ],
      acceptWrites: true,
    };

    it.each([
      ['a no is not done: exit code 1', 'n\n', 1, false],
      ['the default, no, is not done: exit code 1', '\n', 1, false],
      ['a yes applies: exit code 0', 'y\n', 0, true],
    ])(
      '%s',
      async (_name, input, expected, restarts) => {
        await startTenant({
          ...tenant,
          recordPath: path.join(home, 'requests.jsonl'),
        });

        const { status, output } = run(
          ['esv', 'apply', '--no-wait', ...cloud],
          {
            input,
          }
        );

        expect(output).toContain('Apply updates?');
        const requests = fs.readFileSync(
          path.join(home, 'requests.jsonl'),
          'utf8'
        );
        expect(requests.includes('_action=restart')).toBe(restarts);
        expect(status).toBe(expected);
      },
      TIMEOUT
    );
  });

  it(
    'a log tail that is stopped by SIGTERM has come to its normal end: exit code 0',
    async () => {
      await startTenant({
        logEvents: [
          {
            source: 'am-core',
            timestamp: '2026-12-01T00:00:00Z',
            payload: { level: 'ERROR', transactionId: 'zzz-tail-event' },
          },
        ],
      });
      // the log commands look for the connection profile of the host first
      fs.writeFileSync(
        path.join(home, 'Connections.json'),
        JSON.stringify({ [`http://127.0.0.1:${fakeAm.port}/am`]: {} }),
        { mode: 0o600 }
      );
      const child = cp.spawn(
        process.execPath,
        [launch, 'log', 'tail', '-c', 'am-core', ...cloud],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: environment({
            FRODO_LOG_KEY: 'dummy-log-api-key',
            FRODO_LOG_SECRET: 'dummy-log-api-secret',
          }),
        }
      );
      let output = '';
      const seen = new Promise((resolve) => {
        const collect = (data) => {
          output += data;
          if (output.includes('zzz-tail-event')) resolve();
        };
        child.stdout.on('data', collect);
        child.stderr.on('data', collect);
      });
      const exit = new Promise((resolve) =>
        child.on('exit', (code, signal) => resolve({ code, signal }))
      );
      try {
        await Promise.race([seen, exit]);
        child.kill('SIGTERM');

        expect(await exit).toEqual({ code: 0, signal: null });
      } finally {
        child.kill('SIGKILL');
      }
    },
    TIMEOUT
  );
});
