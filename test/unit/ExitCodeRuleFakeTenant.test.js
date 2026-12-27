import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import http from 'http';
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
 * A delete of one object, and the tenant that refuses it. Every kind of delete
 * that accepts `--allow-failures` and reaches a different operation is here:
 * before the rule, some exited 0 with the option and some 1.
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
    ['journey', 'delete', '-i', 'zzzJ'],
    {
      journeys: { zzzJ: { n1: 'UsernameCollectorNode' } },
      // the themes that could link the journey
      idmEntities: {
        'ui/themerealm': { _id: 'ui/themerealm', realm: { alpha: [] } },
      },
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
];

const secretWithVersions = {
  _id: 'esv-zzz',
  activeVersion: '3',
  loadedVersion: '3',
  loaded: true,
  versions: [
    { version: '3', status: 'ENABLED', loaded: true },
    { version: '2', status: 'ENABLED' },
    { version: '1', status: 'DISABLED' },
  ],
};

/**
 * A delete that takes several operations for the one object it names, with one
 * operation that the tenant refuses: `--allow-failures` keeps its meaning.
 */
const DELETES_OF_SEVERAL_OPERATIONS = [
  [
    'the teardown of a remote proxy',
    [
      'idm',
      'remote-proxy',
      'teardown',
      '-i',
      'zzz',
      '-y',
      '--keep-client',
      '--timeout',
      '1',
    ],
    {
      idmEntities: {
        'external.idm/zzz': {
          _id: 'external.idm/zzz',
          instanceUrl: '&{esv.remote.proxy.zzz.host}',
          authType: 'bearer',
          clientId: 'zzz-client',
        },
      },
      variableStore: [
        {
          _id: 'esv-remote-proxy-zzz-host',
          valueBase64: Buffer.from('https://zzz.example.invalid').toString(
            'base64'
          ),
          expressionType: 'string',
        },
      ],
      esvSecrets: [
        {
          _id: 'esv-remote-proxy-zzz',
          activeVersion: '1',
          loadedVersion: '1',
          loaded: true,
          versions: [{ version: '1', status: 'ENABLED', loaded: true }],
        },
      ],
      acceptWrites: true,
      ...refuses('DELETE', 'variables/esv-remote-proxy-zzz-host'),
    },
  ],
  [
    'the prune of the versions of one secret',
    ['esv', 'secret', 'version', 'prune', '-i', 'esv-zzz'],
    { esvSecrets: [secretWithVersions], ...refuses('DELETE', 'versions/2') },
  ],
  [
    'a forced delete of a journey',
    ['journey', 'delete', '-i', 'zzzJ', '--force', '-y'],
    {
      journeys: { zzzJ: { n1: 'UsernameCollectorNode' } },
      emptyCollections: true,
      ...refuses('DELETE', 'trees/zzzJ'),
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
  function run(args, { input = '', env, stdin } = {}) {
    const result = cp.spawnSync(process.execPath, [launch, ...args], {
      // `stdin: 'ignore'` is `< /dev/null`
      ...(stdin ? { stdio: [stdin, 'pipe', 'pipe'] } : { input }),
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

    it.each(DELETES_OF_SEVERAL_OPERATIONS)(
      '%s honours --allow-failures: exit code 1 without it, 0 with it',
      async (_kind, args, tenant) => {
        await startTenant(tenant);
        const failed = run([...args, ...cloud]);
        fakeAm.stop();
        await startTenant(tenant);
        const allowed = run([...args, '--allow-failures', ...cloud]);

        expect(failed.status).toBe(1);
        expect(allowed.output).toContain('--allow-failures was given');
        expect(allowed.status).toBe(0);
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
      ['a pipe that holds nothing is not a yes: exit code 1', '', 1, false],
      ['a yes that the input ends on is not given: exit code 1', 'y', 1, false],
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

    it(
      'with /dev/null for input nothing is applied, it says how to apply, and the exit code is 1',
      async () => {
        await startTenant({
          ...tenant,
          recordPath: path.join(home, 'requests.jsonl'),
        });

        const { status, output } = run(
          ['esv', 'apply', '--no-wait', ...cloud],
          { stdin: 'ignore' }
        );

        expect(output).toContain('Apply updates?');
        expect(output).toContain(
          'The input ended before the question was answered. -y, --yes applies without the question.'
        );
        expect(output).toContain('Nothing was applied.');
        expect(
          fs.readFileSync(path.join(home, 'requests.jsonl'), 'utf8')
        ).not.toContain('_action=restart');
        expect(status).toBe(1);
      },
      TIMEOUT
    );
  });

  /**
   * Starts `frodo log tail` against `host`, resolves `seen` once the first event
   * is printed and `exit` with how the process ended.
   */
  function tail(host) {
    // the log commands look for the connection profile of the host first
    fs.writeFileSync(
      path.join(home, 'Connections.json'),
      JSON.stringify({ [host]: {} }),
      { mode: 0o600 }
    );
    const child = cp.spawn(
      process.execPath,
      [launch, 'log', 'tail', '-c', 'am-core', ...cloud],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: environment({
          FRODO_HOST: host,
          FRODO_LOG_KEY: 'dummy-log-api-key',
          FRODO_LOG_SECRET: 'dummy-log-api-secret',
        }),
      }
    );
    let output = '';
    const exit = new Promise((resolve) =>
      child.on('exit', (code, signal) => resolve({ code, signal }))
    );
    const seen = new Promise((resolve) => {
      const collect = (data) => {
        output += data;
        if (output.includes('zzz-tail-event')) resolve();
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
    });
    return { child, exit, seen: Promise.race([seen, exit]) };
  }

  const tailEvents = {
    logEvents: [
      {
        source: 'am-core',
        timestamp: '2026-12-01T00:00:00Z',
        payload: { level: 'ERROR', transactionId: 'zzz-tail-event' },
      },
    ],
  };

  it(
    'a log tail that is stopped by SIGTERM has come to its normal end: exit code 0',
    async () => {
      await startTenant(tailEvents);
      const { child, exit, seen } = tail(`http://127.0.0.1:${fakeAm.port}/am`);
      try {
        await seen;
        child.kill('SIGTERM');

        expect(await exit).toEqual({ code: 0, signal: null });
      } finally {
        child.kill('SIGKILL');
      }
    },
    TIMEOUT
  );

  it(
    'a log tail that is stopped while a poll gets no answer ends at once, not when the request times out',
    async () => {
      await startTenant(tailEvents);
      // passes every request on to the fake tenant, but never answers a poll
      // that reads on from the first one
      let held;
      const pending = new Promise((resolve) => (held = resolve));
      const proxy = http.createServer((request, response) => {
        if (request.url.includes('_pagedResultsCookie')) return held();
        const upstream = http.request(
          {
            host: '127.0.0.1',
            port: fakeAm.port,
            path: request.url,
            method: request.method,
            headers: request.headers,
          },
          (answer) => {
            response.writeHead(answer.statusCode, answer.headers);
            answer.pipe(response);
          }
        );
        request.pipe(upstream);
      });
      await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
      const { child, exit, seen } = tail(
        `http://127.0.0.1:${proxy.address().port}/am`
      );
      try {
        await seen;
        await pending;
        const stoppedAt = Date.now();
        child.kill('SIGINT');

        expect(await exit).toEqual({ code: 0, signal: null });
        // the request would time out after about 30 seconds
        expect(Date.now() - stoppedAt).toBeLessThan(15000);
      } finally {
        child.kill('SIGKILL');
        proxy.closeAllConnections();
        proxy.close();
      }
    },
    TIMEOUT
  );
});
