import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { answerReady } from '../utils/ReadyStep.js';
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
 * The value of a selector is checked by the command line before anything is sent
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command, which extends
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path). The library puts an id into the path of a request as it is, and the
 * request layer of frodo-lib 5.0.0-66 does not refuse a `?` in it (the id `a?b=c` addresses the object `a`), so
 * `frodo secretstore mapping delete -s 'a?b=c'` used to delete the mapping `a`. Checked here with the REAL CLI of this
 * checkout against a fake AM (test/utils/FakeAm.mjs, in a separate process), through the real library: what the unit
 * tests of the function (SelectorValues.test.js) and of the tree (SelectorOptionsOfTheTree.test.js) say, shown in the
 * log of the requests that the tenant received.
 *
 * - a refused value sends NO request at all, not even the login: the check runs before the command logs in;
 * - the commands of the table of the ids that hold a slash by design still send them;
 * - a name may hold what an id may not (`?`, `/`, blanks inside) and is sent as it is;
 * - the commands under `frodo config pull|push|promote|migrate` are left to the record on a selector that is an id or a name, never a path;
 * - on a terminal, a typed value that is refused opens no picker, and a value that a picker or a free-text prompt sets
 *   is refused after the pass, before the command sends anything for it (skipped where there is no pty).
 *
 * No tenant, no secrets, no master key; a temporary HOME and working directory keep it away from real profiles and
 * files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';
const SECRET_STORES = {
  stores: [{ _id: 'ESV', type: STORE_TYPE }],
  mappings: {
    ESV: [
      { secretId: 'am.zion.one', aliases: ['zion-one'] },
      { secretId: 'a', aliases: ['the-mapping-a'] },
      { secretId: 'am.zion.two', aliases: ['zion-two'] },
    ],
  },
};

suite(
  'a selector that is not a plain name is refused before anything is sent (fake tenant)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-selectors-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-selectors-work-'));
      record = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Starts the fake and returns a function that runs the CLI once against it. */
    async function tenant(options, credentials) {
      fakeAm = await startFakeAm({ recordPath: record, ...options });
      return (args, extraEnvironment = {}) =>
        new Promise((resolve, reject) => {
          const child = cp.spawn(binaryPath, args, {
            cwd: work,
            env: {
              ...process.env,
              HOME: home,
              USERPROFILE: home,
              FRODO_HOST: `http://127.0.0.1:${fakeAm.port}/am`,
              FRODO_REALM: '',
              FRODO_TEST: '',
              FRODO_NO_CACHE: 'true',
              FRODO_NO_PROMPT: '1',
              NODE_OPTIONS: '',
              NO_COLOR: '1',
              ...credentials,
              ...extraEnvironment,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          let output = '';
          child.stdout.on('data', (chunk) => (output += chunk));
          child.stderr.on('data', (chunk) => (output += chunk));
          child.once('error', reject);
          child.once('close', (code) => resolve({ code, output }));
        });
    }

    const plainLogin = {
      FRODO_USERNAME: 'someone',
      FRODO_PASSWORD: 'secret',
    };
    const serviceAccount = {
      FRODO_SA_ID: 'test-account',
      FRODO_SA_JWK: serviceAccountJwk,
    };

    const host = () => `http://127.0.0.1:${fakeAm.port}/am`;
    const requests = () => readRequests(record);
    const forget = () => fs.rmSync(record, { force: true });
    const deletes = () =>
      requests()
        .filter(({ method }) => method === 'DELETE')
        .map(({ url }) => url.split('?')[0]);

    describe('secretstore mapping delete -s', () => {
      const deleteMapping = (run, id, ...extra) =>
        run([
          'secretstore',
          'mapping',
          'delete',
          '-i',
          'ESV',
          '-t',
          STORE_TYPE,
          '-s',
          id,
          ...extra,
          host(),
          'alpha',
          '--type',
          'cloud',
        ]);

      it(
        'does not delete the mapping a for the id a?b=c: the tenant receives nothing, not even the login, and the exit code is 1',
        async () => {
          const run = await tenant(
            { journey: 'service-account', secretStores: SECRET_STORES },
            serviceAccount
          );

          const { code, output } = await deleteMapping(run, 'a?b=c');

          expect(requests()).toEqual([]);
          expect(output).toContain(
            "error: option '-s, --secret-id <secret-id>' argument is invalid. An id is put into the path of a request as it is, so it must be a plain name:"
          );
          expect(output).not.toContain('a?b=c');
          expect(code).toBe(1);
        },
        TIMEOUT
      );

      it(
        'refuses every spelling of an id that leaves its place, with and without --dry-run and --allow-failures, and sends nothing',
        async () => {
          const run = await tenant(
            { journey: 'service-account', secretStores: SECRET_STORES },
            serviceAccount
          );

          for (const id of [
            'a?b',
            'a#b',
            'a;b',
            'a/b',
            '..',
            '%2e%2e',
            ' ',
            ' a',
          ]) {
            for (const extra of [[], ['--dry-run'], ['--allow-failures']]) {
              forget();

              const { code } = await deleteMapping(run, id, ...extra);

              expect([id, extra, requests()]).toEqual([id, extra, []]);
              expect([id, extra, code]).toEqual([id, extra, 1]);
            }
          }
        },
        TIMEOUT * 3
      );

      it(
        'still deletes the mapping that it names, with one delete',
        async () => {
          const run = await tenant(
            { journey: 'service-account', secretStores: SECRET_STORES },
            serviceAccount
          );

          const { code } = await deleteMapping(run, 'am.zion.two');

          expect(deletes()).toHaveLength(1);
          expect(deletes()[0]).toMatch(/\/ESV\/mappings\/am\.zion\.two$/);
          expect(code).toBe(0);
        },
        TIMEOUT
      );
    });

    describe('the id of other commands', () => {
      const cases = [
        [
          'journey delete -i',
          ['journey', 'delete', '-i', 'a?b', 'HOST', 'alpha'],
          {
            journey: 'password',
            journeys: { a: { n1: 'ScriptedDecisionNode' } },
          },
          plainLogin,
          "option '-i, --journey-id <journey>'",
        ],
        [
          'esv secret delete -i',
          [
            'esv',
            'secret',
            'delete',
            '-i',
            'a#b',
            'HOST',
            'alpha',
            '--type',
            'cloud',
          ],
          { journey: 'service-account', secrets: ['a'] },
          serviceAccount,
          "option '-i, --secret-id <secret-id>'",
        ],
        [
          'script delete -i',
          ['script', 'delete', '-i', 'a/b', 'HOST', 'alpha'],
          { journey: 'password', scriptStore: ['a'] },
          plainLogin,
          "option '-i, --script-id <uuid>'",
        ],
        [
          'esv variable create -i',
          [
            'esv',
            'variable',
            'create',
            '-i',
            'a?b',
            '--value',
            'x',
            'HOST',
            'alpha',
            '--type',
            'cloud',
          ],
          { journey: 'service-account', variables: [] },
          serviceAccount,
          "option '-i, --variable-id <variable-id>'",
        ],
        [
          'idm delete -i with three names',
          ['idm', 'delete', '-i', 'a/b/c', 'HOST', 'alpha'],
          { journey: 'password', idmEntities: { 'a/b': {} } },
          plainLogin,
          "option '-i, --entity-id <entity-id>'",
        ],
        [
          'idm export -i with an empty name between',
          ['idm', 'export', '-i', 'a//b', 'HOST', 'alpha'],
          { journey: 'password', idmEntities: {} },
          plainLogin,
          "option '-i, --entity-id <id>'",
        ],
        [
          'service delete -i',
          ['service', 'delete', '-i', 'a;b', 'HOST', 'alpha'],
          { journey: 'password', services: ['a'] },
          plainLogin,
          "option '-i, --service-id <service-id>'",
        ],
        [
          'feature describe -i with five names',
          ['feature', 'describe', '-i', 'a/b/c/d/e', 'HOST', 'alpha'],
          { journey: 'service-account', features: [] },
          serviceAccount,
          "option '-i, --feature-id <id>'",
        ],
      ];

      it.each(cases)(
        '%s: the tenant receives nothing and the exit code is 1',
        async (_name, args, fake, credentials, option) => {
          // 'HOST' needs the port of the fake, so the arguments are written with a placeholder first
          const run = await tenant(fake, credentials);
          const real = args.map((arg) =>
            arg.startsWith('http://127.0.0.1:') ? 'HOST' : arg
          );

          const { code, output } = await run(real);

          expect(requests()).toEqual([]);
          expect(output).toContain(`error: ${option} argument is invalid.`);
          expect(code).toBe(1);
        },
        TIMEOUT
      );
    });

    describe('the negation of an option that takes a value: --no-llt-esv', () => {
      // commander sets the attribute of --llt-esv to false when --no-llt-esv is typed: no typed value, so the check
      // lets it pass and the command logs in (the token is output instead of stored)
      const create = (run, ...extra) =>
        run([
          'admin',
          'create-oauth2-client-with-admin-privileges',
          '--llt',
          ...extra,
          host(),
          'alpha',
        ]);

      it(
        '--llt --no-llt-esv reaches the command: it is not refused, and the tenant receives the login',
        async () => {
          const run = await tenant({ journey: 'password' }, plainLogin);

          const { output } = await create(run, '--no-llt-esv');

          expect(output).not.toContain('argument is invalid');
          expect(requests().length).toBeGreaterThan(0);
        },
        TIMEOUT
      );

      it(
        '--llt-esv with a plain name still reaches the command, and a typed value that is not a plain name is refused before the login',
        async () => {
          const run = await tenant({ journey: 'password' }, plainLogin);

          const plain = await create(run, '--llt-esv', 'esv-my-token');
          expect(plain.output).not.toContain('argument is invalid');
          expect(requests().length).toBeGreaterThan(0);

          forget();
          for (const value of ['a?b', 'a/b', 'a;b', ' ']) {
            const refused = await create(run, '--llt-esv', value);
            expect([value, refused.code]).toEqual([value, 1]);
            expect(refused.output).toContain(
              "error: option '--llt-esv <esv>' argument is invalid."
            );
          }
          expect(requests()).toEqual([]);
        },
        TIMEOUT * 2
      );
    });

    describe('a name', () => {
      it(
        'that is blank is refused before the login: script delete -n and app export -n',
        async () => {
          const run = await tenant(
            { journey: 'password', scriptStore: ['a'] },
            plainLogin
          );

          const blank =
            'argument is invalid. The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.';
          const control =
            'argument is invalid. A name is text that is not blank and holds no control character.';

          for (const [args, message] of [
            [['script', 'delete', '-n', ' ', host(), 'alpha'], blank],
            [['script', 'delete', '-n', '\t', host(), 'alpha'], blank],
            [['script', 'describe', '-n', 'a\nb', host(), 'alpha'], control],
            [['app', 'export', '-n', ' ', host(), 'alpha'], blank],
            [['realm', 'export', '-n', '\u00a0', host(), 'alpha'], blank],
          ]) {
            forget();

            const { code, output } = await run(args);

            expect([args, requests()]).toEqual([args, []]);
            expect(output).toContain(message);
            expect(code).toBe(1);
          }
        },
        TIMEOUT * 2
      );

      it(
        'may hold a question mark and is looked up as it is: script delete -n sends the delete of the script of that name',
        async () => {
          const run = await tenant(
            {
              journey: 'password',
              scriptStore: [
                { name: 'Is it a name?', _id: 'script-question-mark' },
              ],
            },
            plainLogin
          );

          const { code, output } = await run([
            'script',
            'delete',
            '-n',
            'Is it a name?',
            host(),
            'alpha',
          ]);

          expect(output).not.toContain('argument is invalid');
          expect(deletes()).toEqual([
            expect.stringMatching(/\/scripts\/script-question-mark$/),
          ]);
          expect(code).toBe(0);
        },
        TIMEOUT
      );
    });

    describe('an id that holds a slash by design', () => {
      it(
        'is sent: idm delete -i emailTemplate/zion deletes that configuration entity, and idm export -i reads it',
        async () => {
          const run = await tenant(
            {
              journey: 'service-account',
              idmEntities: {
                'emailTemplate/zion': {
                  _id: 'emailTemplate/zion',
                  enabled: true,
                },
              },
            },
            serviceAccount
          );

          const exported = await run([
            'idm',
            'export',
            '-i',
            'emailTemplate/zion',
            '-f',
            'zion.json',
            host(),
            'alpha',
            '--type',
            'cloud',
          ]);
          const deleted = await run([
            'idm',
            'delete',
            '-i',
            'emailTemplate/zion',
            host(),
            'alpha',
            '--type',
            'cloud',
          ]);

          expect(exported.output).not.toContain('argument is invalid');
          expect(
            requests().some(
              ({ method, url }) =>
                method === 'GET' &&
                url.includes('/openidm/config/emailTemplate/zion')
            )
          ).toBe(true);
          expect(deletes()).toEqual([
            expect.stringMatching(/\/openidm\/config\/emailTemplate\/zion$/),
          ]);
          expect(deleted.code).toBe(0);
        },
        TIMEOUT * 2
      );

      it(
        'is sent: the id of a feature of four names is read',
        async () => {
          const run = await tenant(
            {
              journey: 'service-account',
              features: [
                {
                  _id: 'audit/activity/watchedFields/wildcard',
                  installedVersion: '1',
                  availableVersions: ['1'],
                },
              ],
            },
            serviceAccount
          );

          const { output } = await run([
            'feature',
            'describe',
            '-i',
            'audit/activity/watchedFields/wildcard',
            '--source',
            'idm',
            host(),
            'alpha',
            '--type',
            'cloud',
          ]);

          expect(output).not.toContain('argument is invalid');
          expect(
            requests().some(({ url }) =>
              url.includes(
                '/openidm/feature/audit/activity/watchedFields/wildcard'
              )
            )
          ).toBe(true);
        },
        TIMEOUT
      );

      it(
        'is not sent when it holds more names than its route: idm delete -i a/b/c',
        async () => {
          const run = await tenant(
            { journey: 'password', idmEntities: {} },
            plainLogin
          );

          const { code } = await run([
            'idm',
            'delete',
            '-i',
            'a/b/c',
            host(),
            'alpha',
          ]);

          expect(requests()).toEqual([]);
          expect(code).toBe(1);
        },
        TIMEOUT
      );
    });

    describe('frodo config pull, push, promote and migrate', () => {
      it(
        'are left to the record on a selector that is an id or a name, never a path: config pull journeys -i a?b is not refused by this check, and the command logs in',
        async () => {
          const run = await tenant(
            {
              journey: 'password',
              journeys: { a: { n1: 'ScriptedDecisionNode' } },
            },
            plainLogin
          );

          const { output } = await run([
            'config',
            'pull',
            'journeys',
            '-i',
            'a?b',
            host(),
            'alpha',
          ]);

          expect(output).not.toContain('argument is invalid');
          expect(requests().length).toBeGreaterThan(0);
        },
        TIMEOUT
      );
    });

    describe('the values of the environment', () => {
      it(
        'are not selectors: a password or a host with a question mark is not refused by this check',
        async () => {
          const run = await tenant(
            { journey: 'password', journeys: {} },
            {
              FRODO_USERNAME: 'someone',
              FRODO_PASSWORD: 'p?ss/w#rd;',
            }
          );

          const { output } = await run(['journey', 'list', host(), 'alpha']);

          expect(output).not.toContain('argument is invalid');
          expect(requests().length).toBeGreaterThan(0);
        },
        TIMEOUT
      );
    });
  }
);

/**
 * On a terminal. The check runs twice in the hooks that run before a command (FrodoCommand): for what was typed,
 * before the pass that asks for what is missing, and for what the pass set, a value that a picker returned or that a
 * person typed into a prompt. A typed value that is refused opens no picker and no menu, and the tenant receives no
 * request; a value from a prompt is refused after the Ready step, before the command sends anything for it.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const ptySuite = hasPty ? describe : describe.skip;

const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: 'someone',
  FRODO_PASSWORD: 'not-a-password',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
};

ptySuite('a selector that is not a plain name, on a terminal', () => {
  let home;
  let fakeAm;
  let record;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = createShellTestHome();
    record = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const requests = () => readRequests(record);

  async function scenario(fake, credentials, args, actions) {
    fakeAm = await startFakeAm({ recordPath: record, ...fake });
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        ...credentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
      },
      args: args.map((arg) =>
        arg === 'HOST' ? `http://127.0.0.1:${fakeAm.port}/am` : arg
      ),
      actions,
    });
  }

  const classic = ['HOST', '/', '--type', 'classic'];
  const trees = ['a?b', 'zion-login'];

  it('a typed value that is refused opens no menu and no picker, and nothing is sent, not even the login', async () => {
    const run = await scenario(
      { journey: 'password', trees },
      {},
      ['journey', 'validate', '-i', 'a?b', ...classic],
      [
        { type: 'wait_exit', timeoutMs: 60000 },
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'after' },
      ]
    );

    const { plain } = run.captures.after;
    expect(plain).toContain(
      "error: option '-i, --journey-id <journey>' argument is invalid."
    );
    expect(plain).not.toContain('Choose which journeys to validate');
    expect(plain).not.toContain('Select journey to act on');
    expect(requests()).toEqual([]);
    expect(run.exitCode).toBe(1);
  }, 120000);

  it('a typed value that is refused is refused before the questions: nothing is asked for what the command line lacks', async () => {
    const serviceAccount = {
      FRODO_SA_ID: 'test-account',
      FRODO_SA_JWK: JSON.stringify(
        generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
          format: 'jwk',
        })
      ),
    };
    const run = await scenario(
      { journey: 'service-account', variables: [] },
      serviceAccount,
      [
        'esv',
        'variable',
        'create',
        '-i',
        'a?b',
        'HOST',
        'alpha',
        '--type',
        'cloud',
      ],
      [
        { type: 'wait_exit', timeoutMs: 60000 },
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'after' },
      ]
    );

    // --value is missing, so the pass would ask for it: it does not get to
    const { plain } = run.captures.after;
    expect(plain).toContain(
      "error: option '-i, --variable-id <variable-id>' argument is invalid."
    );
    expect(plain).not.toContain('Enter a value for --value');
    expect(requests()).toEqual([]);
    expect(run.exitCode).toBe(1);
  }, 120000);

  it('a value that a picker returns is refused after the pass, and nothing is read or sent for it', async () => {
    const run = await scenario(
      { journey: 'password', trees },
      {},
      ['journey', 'validate', ...classic],
      [
        {
          type: 'wait_plain',
          regex: 'Choose which journeys to validate',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 400 },
        { type: 'key', name: 'enter' },
        {
          type: 'wait_plain',
          regex: 'Select journey to act on',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 400 },
        // the list is in order: a?b is the first row
        { type: 'key', name: 'enter' },
        ...answerReady(),
        { type: 'wait_exit', timeoutMs: 60000 },
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'after' },
      ]
    );

    expect(run.captures.after.plain).toContain(
      "error: option '-i, --journey-id <journey>' argument is invalid."
    );
    // the tenant was asked for the list of journeys that the picker showed, and for nothing about the one picked
    expect(requests().some(({ url }) => url.includes('/trees/a'))).toBe(false);
    expect(run.exitCode).toBe(1);
  }, 120000);

  it('a value that is typed into a prompt is refused after the Ready step, and nothing is sent for it', async () => {
    const serviceAccount = {
      FRODO_SA_ID: 'test-account',
      FRODO_SA_JWK: JSON.stringify(
        generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
          format: 'jwk',
        })
      ),
    };
    const run = await scenario(
      { journey: 'service-account', variables: [] },
      serviceAccount,
      ['esv', 'variable', 'create', 'HOST', 'alpha', '--type', 'cloud'],
      [
        {
          type: 'wait_plain',
          regex: 'Enter a value for -i, --variable-id',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 300 },
        { type: 'send_line', text: 'a?b' },
        {
          type: 'wait_plain',
          regex: 'Enter a value for --value',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 300 },
        { type: 'send_line', text: 'x' },
        ...answerReady(),
        { type: 'wait_exit', timeoutMs: 60000 },
        { type: 'sleep', ms: 300 },
        { type: 'capture', label: 'after' },
      ]
    );

    expect(run.captures.after.plain).toContain(
      "error: option '-i, --variable-id <variable-id>' argument is invalid."
    );
    expect(
      requests().filter(({ url }) => url.includes('/environment/variables'))
    ).toEqual([]);
    expect(run.exitCode).toBe(1);
  }, 120000);
});
