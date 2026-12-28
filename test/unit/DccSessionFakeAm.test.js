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
 * `frodo dcc session apply` and its `--wait` driven through the REAL CLI of
 * this checkout against the fake AM of test/utils/FakeAm.mjs in a separate
 * process, with no tenant and no recording. The fake serves the session API of
 * a Cloud tenant with scripted answers, and its request log shows what the
 * command asked for and in which order.
 *
 * What it proves that the unit tests of the operation (library stubbed, the
 * sleep stubbed) cannot: that the built command waits for real, 10 seconds
 * before each read of the state and goes round the loop until the state says
 * the session is applied; that it reads nothing without `--wait`; that the
 * `Status:` lines, the sentence and the document go to the streams they should;
 * and that a refused apply call, a tenant without the API and a state of ERROR
 * end with exit code 1.
 *
 * The check of whether Direct Configuration Control (DCC) applies, which runs
 * before each of these calls, is proved here with the real library: the reads
 * of `/environment/info` and `/environment/feature`, a service account that
 * holds `fr:idc:feature:read` only and is asked for it, and the scopes that a
 * failure, or `--verbose`, names. Every branch of the check is DccAvailability.test.js.
 *
 * Only two tests really wait, because the command polls every 10 seconds and
 * has no option to shorten it: the one with two reads (20 seconds) and the one
 * with a state of ERROR (10 seconds). Everything else answers at once (the
 * apply call already says SESSION_APPLIED) or fails before the wait. What a
 * wait does with a status it does not know, with a state that cannot be read
 * and with `--json` is proved by the unit test of the operation, where the
 * sleep is stubbed.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
// a command that has not ended by then is killed, well before the timeout of the test
const MAX_RUN_MS = 90000;
const SESSION = '/environment/direct-configuration/session/';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

// the answers of the tenant: a status and how far it is, and no `editable`
const APPLYING = { percentComplete: 50, status: 'SESSION_APPLYING' };
const APPLIED = { percentComplete: 100, status: 'SESSION_APPLIED' };
const INITIALISED = { percentComplete: 100, status: 'SESSION_INITIALISED' };

suite('dcc session apply through the CLI', () => {
  let home;
  let work;
  let logDir;
  let recordPath;
  const fakes = [];

  beforeAll(() => {
    ensureFrodoArtifact();
    // the fakes outlive a test, so the log they append to does too
    logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-dcc-log-'));
    recordPath = path.join(logDir, 'requests.jsonl');
  });

  afterAll(() => {
    for (const fake of fakes) fake.stop();
    fs.rmSync(logDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-dcc-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-dcc-work-'));
    fs.rmSync(recordPath, { force: true });
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Starts a fake AM that serves the session API and is stopped when the suite ends. */
  async function fake(directConfiguration, options = {}) {
    const started = await startFakeAm({
      journey: 'service-account',
      recordPath,
      directConfiguration,
      ...options,
    });
    fakes.push(started);
    return started;
  }

  /**
   * Runs `frodo dcc session <args>` against the fake, without a terminal, and
   * answers its exit code, both outputs and how long it ran. A command that is
   * still running after MAX_RUN_MS is killed with its launcher (the exit code is
   * then null), so that a command that never ends fails the test instead of
   * running on after it.
   */
  function session(server, args) {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const child = cp.spawn(
        binaryPath,
        [
          'dcc',
          'session',
          ...args,
          `http://127.0.0.1:${server.port}/am`,
          '--type',
          'cloud',
        ],
        {
          cwd: work,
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
          // its own process group, so that a stopped command takes the Node process of its launcher with it
          detached: true,
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      const guard = setTimeout(() => {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // it ended on its own just now
        }
      }, MAX_RUN_MS);
      child.once('error', reject);
      child.once('close', (code) => {
        clearTimeout(guard);
        resolve({
          code,
          stdout,
          stderr,
          seconds: (Date.now() - started) / 1000,
        });
      });
    });
  }

  /** The calls of the session API, in order, as `METHOD /path`. */
  const sessionCalls = () =>
    readRequests(recordPath)
      .filter(({ url }) => url.includes(SESSION))
      .map(({ method, url }) => `${method} ${url.slice(url.indexOf(SESSION))}`);

  describe('apply without --wait', () => {
    it(
      'sends one apply call, reads no state, says that it is being applied, and exits 0',
      async () => {
        const server = await fake({});

        const { code, stdout, stderr } = await session(server, ['apply']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain(
          'is being applied (Status: SESSION_APPLYING)'
        );
        expect(stdout).toBe('');
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it(
      'exits 1 when the tenant still reports the session as active',
      async () => {
        const server = await fake({ apply: INITIALISED });

        const { code, stderr } = await session(server, ['apply']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain('still active');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'exits 1 when the apply call is refused',
      async () => {
        const server = await fake(
          {},
          { failRequests: [{ method: 'PUT', path: `${SESSION}apply` }] }
        );

        const { code, stdout } = await session(server, ['apply']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stdout).toBe('');
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });

  describe('a tenant that does not serve the session API', () => {
    it.each([[['apply']], [['apply', '--wait']]])(
      '%j exits 1 with the error of the 404 and waits for nothing',
      async (args) => {
        const server = await fake(undefined);

        const { code, stdout, stderr } = await session(server, args);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain('Status: 404');
        expect(stdout).toBe('');
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });

  describe('apply --wait', () => {
    it(
      'needs no wait when the apply call already answers SESSION_APPLIED: no state read, the sentence on stderr, exit 0',
      async () => {
        const server = await fake({ apply: APPLIED });

        const { code, stdout, stderr } = await session(server, [
          'apply',
          '--wait',
        ]);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain('Configuration applied and direct');
        expect(stderr).not.toContain('Status:');
        expect(stdout).toBe('');
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it(
      '--json leaves one document on stdout, the final state, and no sentence',
      async () => {
        const server = await fake({ apply: APPLIED });

        const { code, stdout, stderr } = await session(server, [
          'apply',
          '--wait',
          '--json',
        ]);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stdout).toBe(`${JSON.stringify(APPLIED, null, 2)}\n`);
        expect(stderr).not.toContain('Configuration applied');
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it(
      'exits 1 when the apply call is refused, and waits for nothing',
      async () => {
        const server = await fake(
          { states: [APPLIED] },
          { failRequests: [{ method: 'PUT', path: `${SESSION}apply` }] }
        );

        const { code, stdout } = await session(server, ['apply', '--wait']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stdout).toBe('');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'waits for real: 10 seconds before each read, goes round the loop until SESSION_APPLIED, then says so and exits 0',
      async () => {
        const server = await fake({ states: [APPLYING, APPLIED] });

        const { code, stdout, stderr, seconds } = await session(server, [
          'apply',
          '-w',
        ]);

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}apply`,
          `GET ${SESSION}state`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain('Status: SESSION_APPLYING');
        expect(stderr.indexOf('Status: SESSION_APPLYING')).toBeLessThan(
          stderr.indexOf('Status: SESSION_APPLIED')
        );
        expect(stderr).toContain('Configuration applied and direct');
        expect(stdout).toBe('');
        expect(code).toBe(0);
        // it slept before each read, and it slept the full interval each time
        expect(seconds).toBeGreaterThanOrEqual(19.5);
      },
      TIMEOUT
    );

    it(
      'a state of ERROR ends the wait with the message and exit code 1, after one read',
      async () => {
        const server = await fake({
          states: [{ percentComplete: 50, status: 'ERROR' }, APPLIED],
        });

        const { code, stdout, stderr } = await session(server, [
          'apply',
          '--wait',
        ]);

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}apply`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain('Status: ERROR');
        expect(stderr).toContain(
          'Direct configuration session encountered an error (Status: ERROR).'
        );
        expect(stderr).not.toContain('Configuration applied');
        expect(stdout).toBe('');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'does not wait for an apply that did not start: no state read, exit 1',
      async () => {
        const server = await fake({ apply: INITIALISED, states: [APPLIED] });

        const { code, stderr } = await session(server, ['apply', '--wait']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain('still active');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'ends with exit code 1, after one read, when the session goes back to initialised',
      async () => {
        const server = await fake({ states: [INITIALISED, APPLIED] });

        const { code, stderr } = await session(server, ['apply', '--wait']);

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}apply`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain(
          'The configuration was not applied (Status: SESSION_INITIALISED)'
        );
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });

  describe('the other commands judge the answer by its status', () => {
    it.each([
      ['init', {}, 'is being initialized (Status: SESSION_INITIALISING)'],
      ['abort', {}, 'is being aborted (Status: SESSION_ABORTING)'],
      [
        'state',
        {},
        'No active direct configuration session is present (Status: NO_SESSION)',
      ],
      [
        'state',
        { states: [INITIALISED] },
        'is active and editable (Status: SESSION_INITIALISED)',
      ],
    ])(
      '%s on %j says so and exits 0',
      async (verb, tenant, sentence) => {
        const server = await fake(tenant);

        const { code, stderr } = await session(server, [verb]);

        expect(stderr).toContain(sentence);
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it.each([
      ['init', { init: { percentComplete: 100, status: 'NO_SESSION' } }],
      ['apply', { apply: INITIALISED }],
      ['abort', { abort: INITIALISED }],
    ])(
      '%s that the tenant did not accept exits 1, with and without --json',
      async (verb, tenant) => {
        const server = await fake(tenant);

        const text = await session(server, [verb]);
        const json = await session(server, [verb, '--json']);

        expect(text.code).toBe(1);
        expect(json.code).toBe(1);
        // the answer is the one document on stdout
        expect(JSON.parse(json.stdout)).toHaveProperty('status');
      },
      TIMEOUT
    );
  });

  describe('the other session commands send one call and wait for nothing', () => {
    it.each([
      ['init', 'PUT', 'init'],
      ['abort', 'PUT', 'abort'],
      ['state', 'GET', 'state'],
    ])(
      '%s',
      async (verb, method, call) => {
        const server = await fake({});

        const { code } = await session(server, [verb, '--json']);

        expect(sessionCalls()).toEqual([`${method} ${SESSION}${call}`]);
        expect(code).toBe(0);
      },
      TIMEOUT
    );
  });

  describe('the check of whether DCC applies', () => {
    const FEATURE = 'customer-controlled-config';
    const installed = [{ _id: FEATURE, status: 'installed' }];
    const uninstalled = [{ _id: FEATURE, status: 'uninstalled' }];
    const upper = { immutable: true, locked: false };
    const direct = { immutable: false, locked: false };
    const NOT_NEEDED = 'takes direct changes';
    const NOT_ENABLED = 'is not enabled for this environment';
    const SESSION_SCOPE = 'fr:idc:direct-configuration:session:*';
    const FEATURE_SCOPE_HINT = 'Could not check whether Direct Configuration';

    /** The requests of the check and of the session, in order. */
    const calls = () =>
      readRequests(recordPath)
        .filter(({ url }) =>
          /\/environment\/(info|feature|direct-configuration)/.test(url)
        )
        .map(
          ({ method, url }) =>
            `${method} ${url.slice(url.indexOf('/environment/'))}`
        );
    const INFO = 'GET /environment/info';
    const FEATURES = 'GET /environment/feature';

    describe.each([
      ['takes direct changes', { info: direct }, NOT_NEEDED, [INFO]],
      [
        'has no DCC installed',
        { info: upper, features: uninstalled },
        NOT_ENABLED,
        [INFO, FEATURES],
      ],
    ])('on a tenant that %s', (_, tenant, sentence, checks) => {
      it.each([['init'], ['apply'], ['abort']])(
        '%s sends nothing to the session, says why on stderr and exits 1',
        async (verb) => {
          const server = await fake(tenant);

          const { code, stdout, stderr } = await session(server, [verb]);

          expect(calls()).toEqual(checks);
          expect(stderr).toContain(sentence);
          expect(stderr).toContain('Nothing was sent.');
          expect(stdout).toBe('');
          expect(code).toBe(1);
        },
        TIMEOUT
      );

      it(
        'apply --json says why in an object on stderr',
        async () => {
          const server = await fake(tenant);

          const { code, stdout, stderr } = await session(server, [
            'apply',
            '--json',
          ]);

          expect(sessionCalls()).toEqual([]);
          expect(stderr).toContain('{"error":');
          expect(stderr).toContain(sentence);
          expect(stdout).toBe('');
          expect(code).toBe(1);
        },
        TIMEOUT
      );

      it(
        'state says why and exits 0, without reading a session',
        async () => {
          const server = await fake(tenant);

          const { code, stdout, stderr } = await session(server, ['state']);

          expect(calls()).toEqual(checks);
          expect(stderr).toContain(sentence);
          expect(stderr).not.toContain('Nothing was sent.');
          expect(stdout).toBe('');
          expect(code).toBe(0);
        },
        TIMEOUT
      );

      it(
        'state --json prints that it does not apply on stdout',
        async () => {
          const server = await fake(tenant);

          const { code, stdout } = await session(server, ['state', '--json']);

          const report = JSON.parse(stdout);
          expect(report).toMatchObject({
            editable: false,
            applicable: false,
          });
          expect(report.message).toContain(sentence);
          expect(sessionCalls()).toEqual([]);
          expect(code).toBe(0);
        },
        TIMEOUT
      );
    });

    it(
      'sends the call on an immutable tenant with DCC installed',
      async () => {
        const server = await fake({ info: upper, features: installed });

        const { code, stderr } = await session(server, ['init']);

        expect(calls()).toEqual([INFO, FEATURES, `PUT ${SESSION}init`]);
        expect(stderr).toContain('session is being initialized');
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    describe('a service account that the login gives no feature scope', () => {
      const tenant = (features, accountScopes) => ({
        info: upper,
        features,
        accountScopes,
      });
      /** The scope lists that the token requests asked for. */
      const asked = () =>
        readRequests(recordPath)
          .filter(({ url }) => url.includes('/access_token'))
          .map(({ body }) => new URLSearchParams(body).get('scope'));
      /** The bearer of the first request of the check and of the session. */
      const bearerOf = (path) =>
        readRequests(recordPath).find(({ url }) => url.includes(path)).headers
          .authorization;

      it(
        'is asked for fr:idc:feature:read alone when it holds that, and the session call keeps the token of the login',
        async () => {
          const server = await fake(
            tenant(installed, ['fr:am:*', SESSION_SCOPE, 'fr:idc:feature:read']),
            { recordHeaders: ['authorization'] }
          );

          const { code, stderr } = await session(server, ['init']);

          expect(stderr).toContain('session is being initialized');
          expect(code).toBe(0);
          expect(sessionCalls()).toEqual([`PUT ${SESSION}init`]);
          // one token request of the library after the login, with that scope alone
          expect(asked().filter((scope) => !scope.includes(' '))).toEqual([
            'fr:idc:feature:read',
          ]);
          expect(asked().at(-1)).toBe('fr:idc:feature:read');
          expect(bearerOf('/environment/feature')).toBe(
            'Bearer fake-service-account-token.feature-read.no-am'
          );
          expect(bearerOf(`${SESSION}init`)).toBe(
            'Bearer fake-service-account-token'
          );
        },
        TIMEOUT
      );

      it(
        'and the read that it then makes says DCC is not enabled',
        async () => {
          const server = await fake(
            tenant(uninstalled, [
              'fr:am:*',
              SESSION_SCOPE,
              'fr:idc:feature:read',
            ])
          );

          const { code, stderr } = await session(server, ['abort']);

          expect(sessionCalls()).toEqual([]);
          expect(stderr).toContain(NOT_ENABLED);
          expect(code).toBe(1);
        },
        TIMEOUT
      );

      it(
        'and that holds none of it is tried anyway, without a word when the call works',
        async () => {
          const server = await fake(
            tenant(uninstalled, ['fr:am:*', SESSION_SCOPE])
          );

          const { code, stderr } = await session(server, ['init']);

          expect(sessionCalls()).toEqual([`PUT ${SESSION}init`]);
          expect(calls()).not.toContain(FEATURES);
          expect(stderr).not.toContain(FEATURE_SCOPE_HINT);
          expect(code).toBe(0);
        },
        TIMEOUT
      );

      it(
        'says with --verbose that the features could not be read, also when the call works',
        async () => {
          const server = await fake(
            tenant(uninstalled, ['fr:am:*', SESSION_SCOPE])
          );

          const { code, stderr } = await session(server, ['init', '--verbose']);

          expect(sessionCalls()).toEqual([`PUT ${SESSION}init`]);
          expect(stderr).toContain(
            'Could not read the environment features: the login lacks the scope fr:idc:feature:read'
          );
          expect(code).toBe(0);
        },
        TIMEOUT
      );

      it(
        'names the scope that it could not check with when the call then fails',
        async () => {
          const server = await fake(
            tenant(uninstalled, ['fr:am:*', SESSION_SCOPE]),
            {
              failRequests: [{ method: 'PUT', path: `${SESSION}init` }],
            }
          );

          const { code, stderr } = await session(server, ['init']);

          expect(sessionCalls()).toEqual([`PUT ${SESSION}init`]);
          expect(stderr).toContain(FEATURE_SCOPE_HINT);
          expect(stderr).toContain('fr:idc:feature:read');
          expect(stderr).not.toContain('that this command needs');
          expect(code).toBe(1);
        },
        TIMEOUT
      );

      it(
        'names both scopes when the account lacks the scope of the session too, and sends no session call',
        async () => {
          const server = await fake(
            tenant(installed, ['fr:am:*', 'fr:idm:*'])
          );

          const { code, stderr } = await session(server, ['apply']);

          expect(sessionCalls()).toEqual([]);
          expect(stderr).toContain(
            `The login lacks the scope ${SESSION_SCOPE} that this command needs.`
          );
          expect(stderr).toContain(FEATURE_SCOPE_HINT);
          expect(code).toBe(1);
        },
        TIMEOUT
      );
    });

    it.each([[['init']], [['init', '--json']]])(
      '%j names the session scope when the tenant answers 403 for it',
      async (args) => {
        const server = await fake(
          { info: upper, features: installed },
          {
            answerRequests: [
              {
                method: 'PUT',
                path: `${SESSION}init`,
                status: 403,
                body: {
                  code: 403,
                  reason: 'Forbidden',
                  message: 'The access token does not have sufficient scope',
                },
              },
            ],
          }
        );

        const { code, stdout, stderr } = await session(server, args);

        expect(stderr).toContain(
          `The login lacks the scope ${SESSION_SCOPE} that this command needs.`
        );
        expect(stderr).not.toContain(FEATURE_SCOPE_HINT);
        expect(stderr).toContain('Error initiating direct configuration');
        if (args.includes('--json')) expect(stderr).toContain('{"error":');
        expect(stdout).toBe('');
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });

  /**
   * Every status of a session, as a tenant may answer it. A wait is given
   * `--timeout 1`: it sleeps one second, reads the state once and judges it, so
   * that every status goes through the wait of the built command without the
   * 10 seconds between two reads.
   */
  describe('every status of a session', () => {
    const at = (status, more = {}) => ({
      percentComplete: 33,
      status,
      ...more,
    });
    const NONE = 'No active direct configuration session is present';
    const INITIALIZING = 'is being initialized';
    const APPLYING_WORDS = 'is being applied';
    const ABORTING_WORDS = 'is being aborted';
    const STATE_WORDS = {
      NO_SESSION: NONE,
      SESSION_INITIALISE_REQUESTED: INITIALIZING,
      SESSION_INITIALISING: INITIALIZING,
      SESSION_INITIALISED: 'is active and editable',
      MUTABLE_COMMIT_REQUESTED: APPLYING_WORDS,
      MUTABLE_COMMIT_FINISHED: APPLYING_WORDS,
      MUTABLE_RESTART_REQUESTED: APPLYING_WORDS,
      MUTABLE_RESTART_PROGRESSING: APPLYING_WORDS,
      MUTABLE_RESTART_FINISHED: APPLYING_WORDS,
      USERSTORE_COMMIT_REQUESTED: APPLYING_WORDS,
      USERSTORE_COMMIT_FINISHED: APPLYING_WORDS,
      SESSION_APPLY_REQUESTED: APPLYING_WORDS,
      SESSION_APPLYING: APPLYING_WORDS,
      SESSION_APPLIED: NONE,
      SESSION_ABORT_REQUESTED: ABORTING_WORDS,
      SESSION_ABORT_PROGRESSING: ABORTING_WORDS,
      SESSION_ABORTING: ABORTING_WORDS,
      MISSING_ESV: 'ESVs that the configuration names are missing',
      ERROR: 'reports an error',
      SOMETHING_NEW: 'is in a state that Frodo does not know',
    };
    const STATUSES = Object.keys(STATE_WORDS);
    const APPLY_STEPS = STATUSES.filter(
      (status) => STATE_WORDS[status] === APPLYING_WORDS
    );
    const LOGS = 'frodo log fetch -c am-mutable,idm-mutable -l ERROR';

    it.each(STATUSES)(
      'state says what %s means and exits 0',
      async (status) => {
        const server = await fake({ states: [at(status)] });

        const { code, stderr } = await session(server, ['state']);

        expect(stderr).toContain(STATE_WORDS[status]);
        expect(stderr).toContain(`(Status: ${status})`);
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it.each([
      ['init', 'SESSION_INITIALISE_REQUESTED', INITIALIZING],
      ...APPLY_STEPS.map((status) => ['apply', status, APPLYING_WORDS]),
      ['abort', 'SESSION_ABORT_REQUESTED', ABORTING_WORDS],
      ['abort', 'SESSION_ABORT_PROGRESSING', ABORTING_WORDS],
    ])(
      '%s that the tenant answers with %s is taken: exit 0',
      async (verb, status, words) => {
        const server = await fake({ [verb]: at(status) });

        const { code, stderr } = await session(server, [verb]);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}${verb}`]);
        expect(stderr).toContain(words);
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it.each(['init', 'apply', 'abort'])(
      '%s that the tenant answers with ERROR exits 1 and says where the logs are',
      async (verb) => {
        const server = await fake({
          [verb]: at('ERROR', { message: 'the restart failed' }),
        });

        const { code, stderr } = await session(server, [verb]);

        expect(stderr).toContain('(Status: ERROR)');
        expect(stderr).toContain(LOGS);
        expect(stderr).toContain('message: the restart failed');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    /** What `apply --wait` reads once, and how the command ends. */
    const AFTER_APPLY = {
      ...Object.fromEntries(
        APPLY_STEPS.map((status) => [status, [1, 'Timed out after 1 second waiting']])
      ),
      SOMETHING_NEW: [1, 'Timed out after 1 second waiting'],
      SESSION_APPLIED: [0, 'Configuration applied and direct'],
      NO_SESSION: [1, 'was aborted'],
      SESSION_INITIALISE_REQUESTED: [1, 'was not applied'],
      SESSION_INITIALISING: [1, 'was not applied'],
      SESSION_INITIALISED: [1, 'was not applied'],
      SESSION_ABORT_REQUESTED: [1, 'was not applied'],
      SESSION_ABORT_PROGRESSING: [1, 'was not applied'],
      SESSION_ABORTING: [1, 'was not applied'],
      MISSING_ESV: [1, 'ESVs that it names are missing'],
      ERROR: [1, 'encountered an error'],
    };

    it.each(STATUSES)(
      'apply --wait that reads %s ends as it should, also when the time is up',
      async (status) => {
        const server = await fake({ states: [at(status)] });
        const [exit, words] = AFTER_APPLY[status];

        const { code, stderr } = await session(server, [
          'apply',
          '--wait',
          '--timeout',
          '1',
        ]);

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}apply`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain(`Status: ${status}`);
        expect(stderr).toContain(words);
        expect(code).toBe(exit);
      },
      TIMEOUT
    );

    it(
      'apply --wait names the missing ESVs that the tenant names, and --json prints the state',
      async () => {
        const missing = at('MISSING_ESV', {
          missingESVs: ['esv-one', 'esv-two'],
        });
        const server = await fake({ states: [missing] });

        const { code, stdout, stderr } = await session(server, [
          'apply',
          '--wait',
          '--json',
          '-T',
          '1',
        ]);

        expect(JSON.parse(stdout)).toEqual(missing);
        expect(stderr).toContain('frodo esv variable create');
        expect(stderr).toContain('missingESVs:');
        expect(stderr).toContain('esv-two');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'a refused apply call prints what its body holds besides the message',
      async () => {
        const server = await fake(
          {},
          {
            answerRequests: [
              {
                method: 'PUT',
                path: `${SESSION}apply`,
                status: 400,
                body: {
                  code: 400,
                  reason: 'Bad Request',
                  message: 'ESVs are missing',
                  missingESVs: ['esv-one', 'esv-two'],
                },
              },
            ],
          }
        );

        const { code, stderr } = await session(server, ['apply', '--wait']);

        expect(sessionCalls()).toEqual([`PUT ${SESSION}apply`]);
        expect(stderr).toContain('ESVs are missing');
        expect(stderr).toContain(
          'Details from the tenant:\n  missingESVs:\n    esv-one\n    esv-two'
        );
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it.each([
      [
        'init',
        'SESSION_INITIALISE_REQUESTED',
        1,
        'waiting for the direct configuration session to be initialized',
      ],
      ['init', 'SOMETHING_NEW', 1, 'Timed out after 1 second waiting'],
      ['init', 'SESSION_INITIALISED', 0, 'session initialized'],
      ['init', 'ERROR', 1, 'was not initialized'],
      [
        'abort',
        'SESSION_ABORT_PROGRESSING',
        1,
        'waiting for the direct configuration session to end',
      ],
      ['abort', 'SOMETHING_NEW', 1, 'Timed out after 1 second waiting'],
      ['abort', 'NO_SESSION', 0, 'Configuration aborted and direct'],
      ['abort', 'SESSION_INITIALISED', 1, 'was not aborted'],
      ['abort', 'ERROR', 1, 'was not aborted'],
    ])(
      '%s --wait that reads %s exits %i',
      async (verb, status, exit, words) => {
        const server = await fake({ states: [at(status)] });

        const { code, stderr } = await session(server, [
          verb,
          '--wait',
          '--timeout',
          '1',
        ]);

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}${verb}`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain(words);
        expect(code).toBe(exit);
      },
      TIMEOUT
    );

    it.each([
      [
        'init',
        [at('SESSION_INITIALISE_REQUESTED'), at('SESSION_INITIALISED')],
        'session initialized',
      ],
      [
        'abort',
        [at('SESSION_ABORT_REQUESTED'), at('NO_SESSION')],
        'Configuration aborted and direct',
      ],
    ])(
      '%s -w reads until the session is there, then says so and exits 0',
      async (verb, states, words) => {
        const server = await fake({ states });

        const { code, stderr } = await session(server, [verb, '-w']);

        if (verb === 'init') {
          expect(stderr).toMatch(/^Status: SESSION_INITIALISING$/m);
        }

        expect(sessionCalls()).toEqual([
          `PUT ${SESSION}${verb}`,
          `GET ${SESSION}state`,
          `GET ${SESSION}state`,
        ]);
        expect(stderr).toContain(words);
        expect(code).toBe(0);
      },
      TIMEOUT
    );

    it.each(['init', 'apply', 'abort'])(
      '%s --timeout without --wait is refused and sends nothing',
      async (verb) => {
        const server = await fake({});

        const { code, stderr } = await session(server, [
          verb,
          '--timeout',
          '60',
        ]);

        expect(sessionCalls()).toEqual([]);
        expect(stderr).toContain('--timeout requires --wait.');
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });
});
