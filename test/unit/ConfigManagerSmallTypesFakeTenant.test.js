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
 * `frodo config pull` and `frodo config push` of the content security policy (`csp`), of the terms and conditions
 * (`terms-and-conditions`) and of the internal roles (`internal-roles`), and the steps of the three in `config pull all`,
 * `config pull all-static` and `config push all-static`: the REAL CLI of this checkout against a fake AM
 * (test/utils/FakeAm.mjs, in a separate process), through the real library. The log of the requests that the tenant
 * received (URL, body as it was sent, a few headers, order) and the bytes of the files say what the commands do. This file
 * is the characterization of the three types, written before they move onto the file-set functions of the library, so that
 * the move is measured against the behaviour and not against the code: every row was green on the code before the move,
 * the odd behaviours included (each is named in its title; the move changes some of them on purpose, and every such row is
 * the one that the move commit rewrites).
 *
 * csp: pull reads the enforced and then the report-only policy (two reads, Cloud only), merges the file of `--config-file`
 * over them, and writes one file `csp/csp.json`; push writes the two policies, enforced first, each as one operation of one
 * summary (`-n` names one of them). terms: pull reads the one config entity `selfservice.terms` and writes it as
 * `terms-conditions/terms-conditions.json` with the text of every translation in a file `<version>/<language>.html`; push
 * reads them back and writes the entity. internal roles: pull reads the list of the roles (or one by name) and writes a file
 * for each role that has privileges; push writes one role for each file of the folder.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory keep it away from real
 * profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const itWhenNotRoot =
  typeof process.getuid === 'function' && process.getuid() === 0 ? it.skip : it;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const ALIAS_NOTICE =
  "'config-manager' is now called 'config'. The old name still works and will be removed in a future major release.\n";
const experimental = (command) =>
  `Experimental feature in use: '${command}'. This feature may change without notice.\n`;

/** The requests of a login and a logout: what a run sends before and after its own work. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

/** What the files hold: the text of a JSON file as a pull writes it (two spaces, a final newline). */
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;

const CSP_URL = '/environment/content-security-policy';
const TERMS_ID = 'selfservice.terms';
const TERMS_URL = `/openidm/config/${TERMS_ID}`;
const ROLE_URL = '/openidm/internal/role';

// what the tenant holds of the two policies: the keys out of order
const ENFORCED = {
  directives: {
    'script-src': ["'self'", 'https://cdn.example.com'],
    'default-src': ["'self'"],
  },
  active: true,
};
const REPORT_ONLY = {
  directives: {
    'default-src': ["'none'"],
    'report-uri': 'https://reports.example.com/csp',
  },
  active: false,
};
const CSP_TENANT = { enforced: ENFORCED, 'report-only': REPORT_ONLY };
// what a pull writes of them: the keys in order at every depth, the lists as the tenant has them
const CSP_FILE = {
  enforced: {
    active: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", 'https://cdn.example.com'],
    },
  },
  'report-only': {
    active: false,
    directives: {
      'default-src': ["'none'"],
      'report-uri': 'https://reports.example.com/csp',
    },
  },
};
const CSP_TEXT = jsonText(CSP_FILE);
const ENFORCED_BODY = JSON.stringify(CSP_FILE.enforced);
const REPORT_ONLY_BODY = JSON.stringify(CSP_FILE['report-only']);

suite(
  'config pull and config push of csp, terms-and-conditions and internal-roles against a fake tenant',
  () => {
    let home;
    let work;
    let fakes;
    let counter;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-small-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-small-work-'));
      fakes = [];
      counter = 0;
    });

    afterEach(() => {
      for (const { fake } of fakes) fake.stop();
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /**
     * Starts a fake tenant with the options it is given (what it holds, the requests that fail or are answered otherwise) and a
     * log of its own that also holds a few request headers. `forgeops` makes it one that a user name and password log in to.
     */
    async function tenant({ forgeops = false, ...options } = {}) {
      counter += 1;
      const record = path.join(home, `requests-${counter}.jsonl`);
      const fake = await startFakeAm({
        journey: forgeops ? 'password' : 'service-account',
        ...(forgeops ? { logApiKeys: [] } : {}),
        recordPath: record,
        recordHeaders: [
          'content-type',
          'accept-api-version',
          'if-match',
          'if-none-match',
        ],
        ...options,
      });
      const started = { fake, record };
      fakes.push(started);
      return started;
    }

    /** Runs the CLI once against a tenant, without a terminal. */
    function cli(
      args,
      { fake },
      { env = {}, cwd = work, forgeops = false } = {}
    ) {
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            args[0],
            args[1],
            args[2],
            `http://127.0.0.1:${fake.port}/am`,
            ...(forgeops
              ? ['alpha', 'admin', 'a-password', '--type', 'forgeops']
              : ['--type', 'cloud']),
            ...args.slice(3),
          ],
          {
            cwd,
            env: {
              ...process.env,
              HOME: home,
              USERPROFILE: home,
              FRODO_REALM: '',
              FRODO_TEST: '',
              FRODO_NO_CACHE: 'true',
              FRODO_NO_PROMPT: '1',
              FRODO_NO_UPDATE_CHECK: '1',
              ...(forgeops
                ? {}
                : {
                    FRODO_SA_ID: 'test-account',
                    FRODO_SA_JWK: serviceAccountJwk,
                  }),
              NODE_OPTIONS: '',
              NO_COLOR: '1',
              ...env,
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

    const pull = (type, started, extra = [], options) =>
      cli(['config', 'pull', type, ...extra], started, options);
    // -y for the push that asks before it deletes: the requests that these tests count are the ones of the push
    // (the question and what it reads are ListReplacementGuardFakeTenant.test.js)
    const push = (type, started, extra = [], options) =>
      cli(
        [
          'config',
          'push',
          type,
          ...(type === 'terms-and-conditions' ? ['-y'] : []),
          ...extra,
        ],
        started,
        options
      );

    /** Every request of a run besides the login and the logout. */
    const entriesOf = ({ record }) =>
      readRequests(record).filter(({ url }) => !LOGIN.test(url));
    /** As `METHOD path`, in the order the tenant got them. */
    const requestsOf = (started) =>
      entriesOf(started).map(
        ({ method, url }) =>
          `${method} ${decodeURIComponent(url.split('?')[0])}`
      );
    /** The queries of the reads, as the tenant got them. */
    const queriesOf = (started) =>
      entriesOf(started)
        .filter(({ method }) => method === 'GET')
        .map(({ url }) => decodeURIComponent(url.split('?')[1] ?? ''));
    /** The writes with their body as it was sent (the text, not parsed), in order. */
    const writesOf = (started) =>
      entriesOf(started).filter(({ method }) => method === 'PUT');
    const bodiesOf = (started) => writesOf(started).map(({ body }) => body);
    const jsonOf = (started) =>
      bodiesOf(started).map((body) => JSON.parse(body));

    const at = (relative, folder = work) =>
      path.join(folder, ...relative.split('/'));
    const writeFile = (relative, text, folder = work) => {
      fs.mkdirSync(path.dirname(at(relative, folder)), { recursive: true });
      fs.writeFileSync(at(relative, folder), text);
    };
    const writeFiles = (files, folder = work) => {
      for (const [relative, text] of Object.entries(files)) {
        writeFile(relative, text, folder);
      }
    };
    /** Every file below a folder, relative, sorted. */
    const listing = (folder = work) => {
      const found = [];
      const walk = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else found.push(path.relative(folder, full));
        }
      };
      walk(folder);
      return found.sort();
    };
    const read = (relative, folder = work) =>
      fs.readFileSync(at(relative, folder), 'utf8');
    const noStack = (text) => expect(text).not.toMatch(/\n\s+at \S/);
    const count = (text, part) => text.split(part).length - 1;
    /** The lines of a run without the line that says that the feature is experimental. */
    const linesOf = (stderr) => stderr.split('\n').slice(1, -1);

    describe('csp', () => {
      const PULL = 'frodo config pull csp';
      const PUSH = 'frodo config push csp';
      const GET_ENFORCED = `GET ${CSP_URL}/enforced`;
      const GET_REPORT_ONLY = `GET ${CSP_URL}/report-only`;
      const PUT_ENFORCED = `PUT ${CSP_URL}/enforced`;
      const PUT_REPORT_ONLY = `PUT ${CSP_URL}/report-only`;
      const FILE = 'csp/csp.json';
      /** A tenant that holds the two policies. */
      const holding = (extra = {}) =>
        tenant({ contentSecurityPolicy: CSP_TENANT, ...extra });
      /** A tenant that holds none and takes both writes. */
      const empty = (extra = {}) =>
        tenant({ contentSecurityPolicy: {}, ...extra });
      const SEND = {
        enforced: { active: true },
        'report-only': { active: false },
      };

      describe('pull', () => {
        it(
          'reads the enforced policy and then the report-only policy, writes one file byte for byte, and says nothing else',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            // the two reads are sent with the version of the environment API, as JSON
            for (const { headers } of entriesOf(started)) {
              expect(headers).toEqual({
                'content-type': 'application/json',
                'accept-api-version': 'protocol=1.0,resource=1.0',
              });
            }
            expect(read(FILE)).toBe(CSP_TEXT);
            // nothing else is made: no other file, no temporary file left behind
            expect(listing()).toEqual([FILE]);
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'pull', 'csp'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PULL));
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            expect(read(FILE)).toBe(CSP_TEXT);
          },
          TIMEOUT
        );

        it(
          'writes below the working directory that -D names, and makes it when it is missing',
          async () => {
            const started = await holding();
            const target = at('deep/er');

            const { code } = await pull('csp', started, ['-D', target]);

            expect(code).toBe(0);
            expect(read(FILE, target)).toBe(CSP_TEXT);
            expect(listing()).toEqual([`deep/er/${FILE}`]);
          },
          TIMEOUT
        );

        it(
          'replaces the file that is there, and leaves every other file alone',
          async () => {
            const started = await holding();
            writeFile(FILE, '{"old":true}');
            writeFile('csp/other.json', '{"keep":1}');
            writeFile('unrelated.txt', 'unrelated');

            const { code } = await pull('csp', started);

            expect(code).toBe(0);
            expect(read(FILE)).toBe(CSP_TEXT);
            expect(read('csp/other.json')).toBe('{"keep":1}');
            expect(read('unrelated.txt')).toBe('unrelated');
            expect(listing()).toEqual(
              [FILE, 'csp/other.json', 'unrelated.txt'].sort()
            );
          },
          TIMEOUT
        );

        it(
          'with --verbose says what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull('csp', started, [
              '--verbose',
            ]);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toMatch(/\nExporting content security policy\n$/);
            expect(count(stderr, 'Exporting content security policy')).toBe(1);
            expect(read(FILE)).toBe(CSP_TEXT);
          },
          TIMEOUT
        );

        it(
          'twice writes the same bytes',
          async () => {
            const started = await holding();

            const first = await pull('csp', started);
            const bytes = read(FILE);
            const second = await pull('csp', started);

            expect([first.code, second.code]).toEqual([0, 0]);
            expect(read(FILE)).toBe(bytes);
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            expect(listing()).toEqual([FILE]);
          },
          TIMEOUT
        );

        it(
          'never writes a value for a placeholder: a variable of the process and of -E stay out of the file',
          async () => {
            const marker = 'PULL-MARKER-4c1e-0123456789';
            const started = await holding();

            const { code } = await pull(
              'csp',
              started,
              ['-E', `T_NAME=${marker}`],
              {
                env: { T_NAME: marker },
              }
            );

            expect(code).toBe(0);
            expect(read(FILE)).not.toContain(marker);
          },
          TIMEOUT
        );

        it(
          'a ${ in what the tenant answers is written escaped, so that a push reads it as text',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: {
                enforced: {
                  active: true,
                  directives: {
                    'report-uri': 'https://r.example.com/x?k=${REPORT_KEY}',
                  },
                },
                'report-only': { active: false, directives: {} },
              },
            });

            const { code } = await pull('csp', started);

            expect(code).toBe(0);
            expect(read(FILE)).toContain(
              '"report-uri": "https://r.example.com/x?k=\\\\${REPORT_KEY}"'
            );
          },
          TIMEOUT
        );

        it.each([
          ['-n', ['-n', 'enforced'], "unknown option '-n'"],
          [
            '--allow-failures',
            ['--allow-failures'],
            "unknown option '--allow-failures'",
          ],
        ])(
          'has no option %s: the command line is refused, nothing is sent',
          async (_option, extra, text) => {
            const started = await holding();

            const { code, stdout, stderr } = await pull('csp', started, extra);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(text);
            expect(requestsOf(started)).toEqual([]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('pull --config-file', () => {
        const OVERRIDES = {
          enforced: {
            active: { $bool: '${CSP_ENFORCED}' },
            directives: { 'script-src': ['https://override.example.com'] },
          },
          'report-only': { directives: { 'img-src': ["'self'"] } },
        };

        it(
          'merges the file over the two policies: objects by key, a list by position, a key that the tenant does not have is added',
          async () => {
            const started = await holding();
            writeFile('overrides.json', JSON.stringify(OVERRIDES));

            const { code, stdout, stderr } = await pull('csp', started, [
              '--config-file',
              'overrides.json',
            ]);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            // the two reads come before the file is read, and nothing else is sent
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            expect(JSON.parse(read(FILE))).toEqual({
              enforced: {
                active: { $bool: '${CSP_ENFORCED}' },
                directives: {
                  'default-src': ["'self'"],
                  // position 0 is replaced, position 1 stays
                  'script-src': [
                    'https://override.example.com',
                    'https://cdn.example.com',
                  ],
                },
              },
              'report-only': {
                active: false,
                directives: {
                  'default-src': ["'none'"],
                  'img-src': ["'self'"],
                  'report-uri': 'https://reports.example.com/csp',
                },
              },
            });
            expect(listing()).toEqual([FILE, 'overrides.json']);
          },
          TIMEOUT
        );

        it(
          'leaves the placeholder of the file as it is, also when -E and the process have a value for it',
          async () => {
            const started = await holding();
            writeFile('overrides.json', JSON.stringify(OVERRIDES));

            const { code } = await pull(
              'csp',
              started,
              ['--config-file', 'overrides.json', '-E', 'CSP_ENFORCED=true'],
              { env: { CSP_ENFORCED: 'true' } }
            );

            expect(code).toBe(0);
            expect(read(FILE)).toContain('"$bool": "${CSP_ENFORCED}"');
          },
          TIMEOUT
        );

        it(
          'an override file that is the JSON null is refused by the library: nothing is requested and nothing is written',
          async () => {
            const started = await holding();
            writeFile('overrides.json', 'null');

            const { code, stdout, stderr } = await pull('csp', started, [
              '--config-file',
              'overrides.json',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error exporting content security policy',
              'The overrides of the content security policies must be a JSON object.',
            ]);
            expect(requestsOf(started)).toEqual([]);
            expect(listing()).toEqual(['overrides.json']);
          },
          TIMEOUT
        );

        it(
          'an override file that is a list is refused by the library: nothing is requested and nothing is written',
          async () => {
            const started = await holding();
            writeFile('overrides.json', '["a","b"]');

            const { code, stdout, stderr } = await pull('csp', started, [
              '--config-file',
              'overrides.json',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error exporting content security policy',
              'The overrides of the content security policies must be a JSON object.',
            ]);
            expect(requestsOf(started)).toEqual([]);
            expect(listing()).toEqual(['overrides.json']);
          },
          TIMEOUT
        );

        it(
          'an override file that is not there: nothing is requested, the exit code is 1, one line says why, and nothing is written',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull('csp', started, [
              '--config-file',
              'missing.json',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "ENOENT: no such file or directory, open 'missing.json'",
            ]);
            expect(requestsOf(started)).toEqual([]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an override file that is not JSON: nothing is requested, the exit code is 1, one line says why, and nothing is written',
          async () => {
            const started = await holding();
            writeFile('overrides.json', 'this is not json');

            const { code, stdout, stderr } = await pull('csp', started, [
              '--config-file',
              'overrides.json',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toHaveLength(1);
            expect(linesOf(stderr)[0]).toContain('is not valid JSON');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
            expect(listing()).toEqual(['overrides.json']);
          },
          TIMEOUT
        );
      });

      describe('pull: a failure is exit code 1 with no stack', () => {
        it(
          'the tenant refuses the enforced policy: the header, the status, the report-only policy is not read, nothing is written',
          async () => {
            const started = await holding({
              failRequests: [{ method: 'GET', path: `${CSP_URL}/enforced` }],
            });

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error reading enforced content security policy')
            ).toBe(1);
            expect(stderr).toContain('Status: 500');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([GET_ENFORCED]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the report-only policy: both were asked for, the header, the status, nothing is written',
          async () => {
            const started = await holding({
              failRequests: [{ method: 'GET', path: `${CSP_URL}/report-only` }],
            });

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error reading report-only content security policy')
            ).toBe(1);
            expect(stderr).toContain('Status: 500');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant holds no report-only policy (404): the header, the status, nothing is written',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: { enforced: ENFORCED },
            });

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error reading report-only content security policy')
            ).toBe(1);
            expect(stderr).toContain('Status: 404');
            noStack(stderr);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant answers 403 with the text of the platform: the text is in the message, nothing is written',
          async () => {
            const started = await holding({
              answerRequests: [
                {
                  method: 'GET',
                  path: `${CSP_URL}/enforced`,
                  status: 403,
                  body: {
                    code: 403,
                    reason: 'Forbidden',
                    message:
                      'This operation is not available in PingOne Advanced Identity Cloud.',
                  },
                },
              ],
            });

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('Status: 403');
            expect(stderr).toContain(
              'Message: This operation is not available in PingOne Advanced Identity Cloud.'
            );
            noStack(stderr);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['an empty answer', { text: '' }, '""'],
          ['the JSON null', { body: null }, 'null'],
          ['a list', { body: [] }, '[]'],
          ['a text', { body: 'just text' }, '"just text"'],
        ])(
          'an answer that is not an object (%s) for the enforced policy is written as it is, with exit code 0',
          async (_label, answer, written) => {
            const started = await holding({
              answerRequests: [
                { method: 'GET', path: `${CSP_URL}/enforced`, ...answer },
              ],
            });

            const { code, stdout } = await pull('csp', started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(read(FILE)).toBe(
              jsonText({
                enforced: JSON.parse(written),
                'report-only': CSP_FILE['report-only'],
              })
            );
          },
          TIMEOUT
        );

        it(
          'csp is a file where the folder belongs: exit code 1, one header, the file is not replaced',
          async () => {
            const started = await holding();
            writeFile('csp', 'not a folder');

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error exporting content security policy')
            ).toBe(1);
            expect(stderr).toContain("The path 'csp' is a file, not a folder.");
            noStack(stderr);
            expect(read('csp')).toBe('not a folder');
          },
          TIMEOUT
        );

        it(
          'csp/csp.json is a folder where the file belongs: exit code 1, one header',
          async () => {
            const started = await holding();
            writeFile('csp/csp.json/inside', 'x');

            const { code, stdout, stderr } = await pull('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error exporting content security policy')
            ).toBe(1);
            expect(stderr).toContain(
              "The path 'csp/csp.json' is a folder, not a file."
            );
            noStack(stderr);
            expect(listing()).toEqual(['csp/csp.json/inside']);
          },
          TIMEOUT
        );

        it(
          'the working directory is a file: exit code 1, nothing is replaced',
          async () => {
            const started = await holding();
            writeFile('a-file', 'x');

            const { code, stdout, stderr } = await pull('csp', started, [
              '-D',
              at('a-file'),
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('is not a folder.');
            noStack(stderr);
            expect(read('a-file')).toBe('x');
          },
          TIMEOUT
        );

        itWhenNotRoot(
          'a folder that cannot be made: exit code 1, nothing is written',
          async () => {
            const started = await holding();
            const locked = at('locked');
            fs.mkdirSync(locked);
            fs.chmodSync(locked, 0o555);

            try {
              const { code, stdout, stderr } = await pull('csp', started, [
                '-D',
                path.join(locked, 'inside'),
              ]);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              noStack(stderr);
              expect(fs.readdirSync(locked)).toEqual([]);
            } finally {
              fs.chmodSync(locked, 0o755);
            }
          },
          TIMEOUT
        );

        it(
          'is Cloud only: on a ForgeOps tenant it is refused before any request, and nothing is written',
          async () => {
            const started = await holding({ forgeops: true });

            const { code, stdout, stderr } = await pull('csp', started, [], {
              forgeops: true,
            });

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "Command does not support deployment type 'forgeops'"
            );
            expect(requestsOf(started)).toEqual([]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push', () => {
        it(
          'writes the enforced policy and then the report-only policy, each with the body of its member of the file, and says nothing else',
          async () => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
            // the body is the compact text of the member, in the order of the file
            expect(bodiesOf(started)).toEqual([
              ENFORCED_BODY,
              REPORT_ONLY_BODY,
            ]);
            for (const { headers } of writesOf(started)) {
              expect(headers).toEqual({
                'content-type': 'application/json',
                'accept-api-version': 'protocol=1.0,resource=1.0',
              });
            }
            // the push does not change the folder
            expect(read(FILE)).toBe(CSP_TEXT);
            expect(listing()).toEqual([FILE]);
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'push', 'csp'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PUSH));
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
            expect(bodiesOf(started)).toEqual([
              ENFORCED_BODY,
              REPORT_ONLY_BODY,
            ]);
          },
          TIMEOUT
        );

        it(
          'reads the folder that -D names',
          async () => {
            const started = await empty();
            const source = at('elsewhere');
            writeFile(FILE, CSP_TEXT, source);

            const { code } = await push('csp', started, ['-D', source]);

            expect(code).toBe(0);
            expect(bodiesOf(started)).toEqual([
              ENFORCED_BODY,
              REPORT_ONLY_BODY,
            ]);
          },
          TIMEOUT
        );

        it(
          'reads only csp/csp.json: another file of the folder, and a file beside it, are never read',
          async () => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);
            writeFile('csp/other.json', '{"enforced":{"active":false}}');
            writeFile('csp.json', '{"enforced":{"active":false}}');

            const { code } = await push('csp', started);

            expect(code).toBe(0);
            expect(bodiesOf(started)).toEqual([
              ENFORCED_BODY,
              REPORT_ONLY_BODY,
            ]);
          },
          TIMEOUT
        );

        it(
          'with --verbose says what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [
              '--verbose',
            ]);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toMatch(
              /\nImporting content security policy\.\.\.\n$/
            );
            expect(count(stderr, 'Importing content security policy...')).toBe(
              1
            );
          },
          TIMEOUT
        );

        it(
          'pull, push, pull: the second pull writes the bytes of the first, and the tenant holds what it held',
          async () => {
            const started = await holding();

            const first = await pull('csp', started);
            const bytes = read(FILE);
            const pushed = await push('csp', started);
            const second = await pull('csp', started);

            expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
            expect(read(FILE)).toBe(bytes);
            expect(bytes).toBe(CSP_TEXT);
            expect(requestsOf(started)).toEqual([
              GET_ENFORCED,
              GET_REPORT_ONLY,
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
              GET_ENFORCED,
              GET_REPORT_ONLY,
            ]);
            expect(bodiesOf(started)).toEqual([
              ENFORCED_BODY,
              REPORT_ONLY_BODY,
            ]);
          },
          TIMEOUT
        );

        it(
          'fills a placeholder from -E, from --env-file and from the environment of the process',
          async () => {
            const started = await empty();
            writeFile(
              FILE,
              JSON.stringify({
                enforced: {
                  active: true,
                  directives: {
                    'script-src': ['${T_FLAG}', '${T_FILE}'],
                  },
                },
                'report-only': {
                  active: false,
                  directives: { 'report-uri': '${T_PROCESS}' },
                },
              })
            );
            writeFile('values.env', 'T_FILE=file-value\n');

            const { code } = await push(
              'csp',
              started,
              ['-E', 'T_FLAG=flag-value', '--env-file', at('values.env')],
              { env: { T_PROCESS: 'process-value' } }
            );

            expect(code).toBe(0);
            expect(jsonOf(started)).toEqual([
              {
                active: true,
                directives: { 'script-src': ['flag-value', 'file-value'] },
              },
              {
                active: false,
                directives: { 'report-uri': 'process-value' },
              },
            ]);
          },
          TIMEOUT
        );

        it(
          'sends an escaped placeholder as text',
          async () => {
            const started = await empty();
            writeFile(
              FILE,
              '{"enforced":{"active":true,"note":"\\\\${T_TEXT} stays"},"report-only":{"active":false}}'
            );

            const { code } = await push('csp', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].note).toBe('${T_TEXT} stays');
          },
          TIMEOUT
        );

        it(
          'a marker $bool is sent as the object it is, with its placeholder filled: nothing resolves it into a boolean',
          async () => {
            const started = await empty();
            writeFile(
              FILE,
              JSON.stringify({
                enforced: { active: { $bool: '${CSP_ENFORCED}' } },
                'report-only': { active: false },
              })
            );

            const { code } = await push('csp', started, [
              '-E',
              'CSP_ENFORCED=true',
            ]);

            expect(code).toBe(0);
            expect(jsonOf(started)[0]).toEqual({ active: { $bool: 'true' } });
          },
          TIMEOUT
        );

        it(
          'a placeholder that has no value: exit code 1, the name is in the message, and nothing is sent',
          async () => {
            const started = await empty();
            writeFile(
              FILE,
              JSON.stringify({
                enforced: { active: true, note: '${T_NO_VALUE}' },
                'report-only': { active: false },
              })
            );

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('T_NO_VALUE');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the value of a placeholder is in neither stream when the tenant refuses the write',
          async () => {
            const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
            const started = await empty({
              failRequests: [{ method: 'PUT', path: CSP_URL }],
            });
            writeFile(
              FILE,
              JSON.stringify({
                enforced: { active: true, note: '${T_CANARY}' },
                'report-only': { active: false },
              })
            );

            const { code, stdout, stderr } = await push(
              'csp',
              started,
              ['-E', `T_CANARY=${marker}`],
              { env: { T_CANARY: marker } }
            );

            expect(code).toBe(1);
            // the value did go into the request (the placeholder was filled), and the run failed
            expect(jsonOf(started)[0]).toEqual({ active: true, note: marker });
            expect(stdout).not.toContain(marker);
            expect(stderr).not.toContain(marker);
          },
          TIMEOUT
        );
      });

      describe('push -n', () => {
        it.each([
          ['-n enforced', ['-n', 'enforced'], [PUT_ENFORCED], [ENFORCED_BODY]],
          [
            '--name report-only',
            ['--name', 'report-only'],
            [PUT_REPORT_ONLY],
            [REPORT_ONLY_BODY],
          ],
          [
            '--name=enforced',
            ['--name=enforced'],
            [PUT_ENFORCED],
            [ENFORCED_BODY],
          ],
          [
            '-n report-only',
            ['-n', 'report-only'],
            [PUT_REPORT_ONLY],
            [REPORT_ONLY_BODY],
          ],
        ])(
          '%s writes that policy only',
          async (_spelling, extra, requests, bodies) => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, extra);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsOf(started)).toEqual(requests);
            expect(bodiesOf(started)).toEqual(bodies);
          },
          TIMEOUT
        );

        it.each([['bogus'], ['Enforced'], ['report_only']])(
          'a name that is neither policy (%s): exit code 1, one line, and nothing is sent',
          async (name) => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [
              '-n',
              name,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `Invalid CSP name '${name}'. Valid values are 'enforced' or 'report-only'.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a name that is neither policy is refused before the file is looked for',
          async () => {
            const started = await empty();

            const { code, stderr } = await push('csp', started, [
              '-n',
              'bogus',
            ]);

            expect(code).toBe(1);
            expect(linesOf(stderr)).toEqual([
              "Invalid CSP name 'bogus'. Valid values are 'enforced' or 'report-only'.",
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an empty name is refused by the command line, never as all: nothing is sent',
          async () => {
            const started = await empty();
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [
              '-n',
              '',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "option '-n, --policy-name <policy-name>' argument '' is invalid."
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: a failure is exit code 1 with no stack', () => {
        it(
          'the file is missing: the header and the line of the library, and nothing is sent',
          async () => {
            const started = await empty();

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing content security policy',
              `Error processing ${FILE}`,
              `  The file ${FILE} does not exist.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the file is not JSON: one header, and nothing is sent',
          async () => {
            const started = await empty();
            writeFile(FILE, 'this is not json');

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error parsing JSON from csp/csp.json')).toBe(
              1
            );
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the file is the JSON null: the library refuses the file, the header and its line, no summary, and nothing is sent',
          async () => {
            const started = await empty();
            writeFile(FILE, 'null');

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing content security policy',
              `Error processing ${FILE}`,
              `  The file ${FILE} does not hold a JSON object.`,
            ]);
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the file is an object without either policy: each policy fails on its own, two of two, and nothing is sent',
          async () => {
            const started = await empty();
            writeFile(FILE, '{}');

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([]);
            expect(stderr).toContain('2 of 2 policies failed:');
            for (const policy of ['enforced', 'report-only']) {
              expect(stderr).toContain(
                `  - ${policy}: The file ${FILE} holds no policy named ${policy} that is a JSON object.`
              );
            }
            noStack(stderr);
          },
          TIMEOUT
        );

        it(
          'the file is a list: the library refuses the file, the header and its line, no summary, and nothing is sent',
          async () => {
            const started = await empty();
            writeFile(FILE, '[1,2]');

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([]);
            expect(linesOf(stderr)).toEqual([
              'Error importing content security policy',
              `Error processing ${FILE}`,
              `  The file ${FILE} does not hold a JSON object.`,
            ]);
            noStack(stderr);
          },
          TIMEOUT
        );

        it(
          'the file lacks the report-only policy: nothing is sent for it, the enforced one is written, and the summary says one of two',
          async () => {
            const started = await empty();
            writeFile(FILE, JSON.stringify({ enforced: SEND.enforced }));

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([PUT_ENFORCED]);
            expect(bodiesOf(started)).toEqual(['{"active":true}']);
            expect(stderr).toContain('1 of 2 policies failed:');
            expect(stderr).toContain(
              `  - report-only: The file ${FILE} holds no policy named report-only that is a JSON object.`
            );
          },
          TIMEOUT
        );

        it(
          'a policy that is not an object (a number, a text) fails on its own and is not sent, so that both are two of two',
          async () => {
            const started = await empty();
            writeFile(FILE, '{"enforced":5,"report-only":"x"}');

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('2 of 2 policies failed:');
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the enforced write: the report-only policy is still written, one summary names the policy, exit code 1',
          async () => {
            const started = await empty({
              failRequests: [{ method: 'PUT', path: `${CSP_URL}/enforced` }],
            });
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error updating enforced content security policy')
            ).toBe(1);
            expect(stderr).toContain('Status: 500');
            expect(stderr).toContain('1 of 2 policies failed:');
            expect(stderr).toContain(
              '  - enforced: fake tenant operation failed'
            );
            noStack(stderr);
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses both writes: two of two',
          async () => {
            const started = await empty({
              failRequests: [{ method: 'PUT', path: CSP_URL }],
            });
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('2 of 2 policies failed:');
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the one write that -n names: one of one',
          async () => {
            const started = await empty({
              failRequests: [{ method: 'PUT', path: `${CSP_URL}/report-only` }],
            });
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [
              '-n',
              'report-only',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 1 policy failed:');
            expect(requestsOf(started)).toEqual([PUT_REPORT_ONLY]);
          },
          TIMEOUT
        );

        it(
          '--allow-failures keeps the exit code at 0 for a refused write, says so, and still names the policy',
          async () => {
            const started = await empty({
              failRequests: [{ method: 'PUT', path: `${CSP_URL}/enforced` }],
            });
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [
              '--allow-failures',
            ]);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 policies failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
          },
          TIMEOUT
        );

        it(
          '--allow-failures forgives neither a file that cannot be used (missing, not JSON, not an object) nor a name that is no policy',
          async () => {
            const started = await empty();

            const missing = await push('csp', started, ['--allow-failures']);
            writeFile(FILE, 'this is not json');
            const notJson = await push('csp', started, ['--allow-failures']);
            writeFile(FILE, '[1,2]');
            const notObject = await push('csp', started, ['--allow-failures']);
            const named = await push('csp', started, [
              '--allow-failures',
              '-n',
              'bogus',
            ]);

            expect(missing.code).toBe(1);
            expect(notJson.code).toBe(1);
            expect(notObject.code).toBe(1);
            for (const { stderr } of [missing, notJson, notObject]) {
              expect(stderr).not.toContain('--allow-failures was given');
            }
            expect(named.code).toBe(1);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'is Cloud only: on a ForgeOps tenant it is refused before any request',
          async () => {
            const started = await empty({ forgeops: true });
            writeFile(FILE, CSP_TEXT);

            const { code, stdout, stderr } = await push('csp', started, [], {
              forgeops: true,
            });

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "Command does not support deployment type 'forgeops'"
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });
    });

    describe('terms-and-conditions', () => {
      const PULL = 'frodo config pull terms-and-conditions';
      const PUSH = 'frodo config push terms-and-conditions';
      const GET = `GET ${TERMS_URL}`;
      const PUT = `PUT ${TERMS_URL}`;
      const JSON_FILE = 'terms-conditions/terms-conditions.json';
      const EN_1 = 'terms-conditions/0.1/en.html';
      const FR_1 = 'terms-conditions/0.1/fr.html';
      const EN_2 = 'terms-conditions/0.2/en.html';

      // what the tenant holds: the keys out of order, a `_rev`, text with a ${ in it, and two versions
      const TEXT_EN_1 = '<h1>Terms of use</h1>\n<p>Valid in ${year} é</p>';
      const TEXT_FR_1 = '<h1>Conditions</h1>';
      const TEXT_EN_2 = '<h1>Terms of use 0.2</h1>\n';
      const TENANT = {
        versions: [
          {
            termsTranslations: { fr: TEXT_FR_1, en: TEXT_EN_1 },
            createDate: '2026-01-01T00:00:00.000Z',
            version: '0.1',
          },
          {
            termsTranslations: { en: TEXT_EN_2 },
            createDate: '2026-02-01T00:00:00.000Z',
            version: '0.2',
          },
        ],
        active: true,
        _rev: '00000000-0000-0000-0000-000000000042',
        lastModifiedDate: '2026-03-01T00:00:00.000Z',
        createDate: '2026-01-01T00:00:00.000Z',
        _id: TERMS_ID,
      };
      // what a pull writes of it: no `_rev`, the keys in order, a reference for each text, the text with one final newline
      const TERMS_FILE = {
        _id: TERMS_ID,
        active: true,
        createDate: '2026-01-01T00:00:00.000Z',
        versions: [
          {
            createDate: '2026-01-01T00:00:00.000Z',
            termsTranslations: {
              en: { file: '0.1/en.html' },
              fr: { file: '0.1/fr.html' },
            },
            version: '0.1',
          },
          {
            createDate: '2026-02-01T00:00:00.000Z',
            termsTranslations: { en: { file: '0.2/en.html' } },
            version: '0.2',
          },
        ],
      };
      const FILES = {
        [JSON_FILE]: jsonText(TERMS_FILE),
        [EN_1]: `${TEXT_EN_1}\n`,
        [FR_1]: `${TEXT_FR_1}\n`,
        [EN_2]: TEXT_EN_2,
      };
      /** The entity that a push of those files sends: the text in place of the references. */
      const SENT = {
        _id: TERMS_ID,
        active: true,
        createDate: '2026-01-01T00:00:00.000Z',
        versions: [
          {
            createDate: '2026-01-01T00:00:00.000Z',
            termsTranslations: { en: `${TEXT_EN_1}\n`, fr: `${TEXT_FR_1}\n` },
            version: '0.1',
          },
          {
            createDate: '2026-02-01T00:00:00.000Z',
            termsTranslations: { en: TEXT_EN_2 },
            version: '0.2',
          },
        ],
      };
      const holding = (extra = {}) =>
        tenant({ idmEntities: { [TERMS_ID]: TENANT }, ...extra });
      const none = (extra = {}) => tenant({ idmEntities: {}, ...extra });
      /** A small entity with the given versions, as the tenant holds it. */
      const entityOf = (versions, rest = {}) => ({
        _id: TERMS_ID,
        active: true,
        versions,
        ...rest,
      });
      const version = (name, translations) => ({
        version: name,
        termsTranslations: translations,
      });
      /** The files of a small tree to push: the JSON of the entity and the text of what it refers to. */
      const treeOf = (entity, texts = {}) => ({
        [JSON_FILE]: JSON.stringify(entity),
        ...Object.fromEntries(
          Object.entries(texts).map(([name, text]) => [
            `terms-conditions/${name}`,
            text,
          ])
        ),
      });
      const reference = (file) => ({ file });
      const HELLO = entityOf([
        version('0.1', { en: reference('0.1/en.html') }),
      ]);

      describe('pull', () => {
        it(
          'reads the one entity, writes the JSON and a file for each text byte for byte, and says nothing else',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            for (const { headers } of entriesOf(started)) {
              expect(headers).toEqual({ 'content-type': 'application/json' });
            }
            for (const [relative, text] of Object.entries(FILES)) {
              expect(read(relative)).toBe(text);
            }
            // nothing else is made: no other file, no temporary file left behind
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'pull', 'terms-and-conditions'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'writes below the working directory that -D names, and makes it when it is missing',
          async () => {
            const started = await holding();
            const target = at('deep/er');

            const { code } = await pull('terms-and-conditions', started, [
              '-D',
              target,
            ]);

            expect(code).toBe(0);
            expect(read(JSON_FILE, target)).toBe(FILES[JSON_FILE]);
            expect(listing()).toEqual(
              Object.keys(FILES)
                .map((file) => `deep/er/${file}`)
                .sort()
            );
          },
          TIMEOUT
        );

        it(
          'replaces the files that are there, and leaves every other file alone: a text of a version that the tenant no longer has stays',
          async () => {
            const started = await holding();
            writeFile(EN_1, 'old text');
            writeFile('terms-conditions/0.0/en.html', 'a version that is gone');
            writeFile('terms-conditions/other.json', '{"keep":1}');
            writeFile('unrelated.txt', 'unrelated');

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(EN_1)).toBe(FILES[EN_1]);
            expect(read('terms-conditions/0.0/en.html')).toBe(
              'a version that is gone'
            );
            expect(read('terms-conditions/other.json')).toBe('{"keep":1}');
            expect(read('unrelated.txt')).toBe('unrelated');
            expect(listing()).toEqual(
              [
                ...Object.keys(FILES),
                'terms-conditions/0.0/en.html',
                'terms-conditions/other.json',
                'unrelated.txt',
              ].sort()
            );
          },
          TIMEOUT
        );

        it(
          'with --verbose says what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started,
              ['--verbose']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toMatch(/\nExporting terms and conditions\.\.\.\n$/);
            expect(count(stderr, 'Exporting terms and conditions...')).toBe(1);
          },
          TIMEOUT
        );

        it(
          'twice writes the same bytes',
          async () => {
            const started = await holding();

            const first = await pull('terms-and-conditions', started);
            const bytes = Object.keys(FILES).map((file) => read(file));
            const second = await pull('terms-and-conditions', started);

            expect([first.code, second.code]).toEqual([0, 0]);
            expect(Object.keys(FILES).map((file) => read(file))).toEqual(bytes);
            expect(requestsOf(started)).toEqual([GET, GET]);
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'never writes a value for a placeholder: a variable of the process and of -E stay out of the files',
          async () => {
            const marker = 'PULL-MARKER-4c1e-0123456789';
            const started = await holding();

            const { code } = await pull(
              'terms-and-conditions',
              started,
              ['-E', `year=${marker}`],
              { env: { year: marker } }
            );

            expect(code).toBe(0);
            for (const file of Object.keys(FILES)) {
              expect(read(file)).not.toContain(marker);
            }
          },
          TIMEOUT
        );

        it(
          'a ${ is written as it is in the text of a file, and escaped in the JSON so that a push reads it as text',
          async () => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version('0.1', { en: 'Dear ${name}' })], {
                  description: 'see ${ref}',
                }),
              },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(EN_1)).toBe('Dear ${name}\n');
            expect(read(EN_1)).not.toContain('\\${');
            expect(read(JSON_FILE)).toContain(
              '"description": "see \\\\${ref}"'
            );
          },
          TIMEOUT
        );

        it(
          'the JSON has no _rev and no modified property, and the keys are in order at every depth',
          async () => {
            const started = await holding();

            await pull('terms-and-conditions', started);

            const written = JSON.parse(read(JSON_FILE));
            expect(Object.hasOwn(written, '_rev')).toBe(false);
            expect(Object.hasOwn(written, 'lastModifiedDate')).toBe(false);
            expect(Object.keys(written)).toEqual([
              '_id',
              'active',
              'createDate',
              'versions',
            ]);
            expect(Object.keys(written.versions[0])).toEqual([
              'createDate',
              'termsTranslations',
              'version',
            ]);
          },
          TIMEOUT
        );

        it.each([
          ['has no final newline', 'text', 'text\n'],
          ['has a final newline', 'text\n', 'text\n'],
          ['has two final newlines', 'text\n\n', 'text\n\n'],
          ['is empty', '', '\n'],
          ['ends in CR LF', 'a\r\nb\r\n', 'a\r\nb\r\n'],
          ['has a CR LF inside and no final newline', 'a\r\nb', 'a\r\nb\n'],
        ])(
          'a text that %s is written with a final newline when it has none',
          async (_label, text, written) => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version('0.1', { en: text })]),
              },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(EN_1)).toBe(written);
          },
          TIMEOUT
        );

        it(
          'an entity that lists no version writes only the JSON, in its folder',
          async () => {
            const started = await tenant({
              idmEntities: { [TERMS_ID]: entityOf([]) },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(listing()).toEqual([JSON_FILE]);
            expect(JSON.parse(read(JSON_FILE)).versions).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['an object', { a: 1 }],
          ['the JSON null', null],
          ['a number', 5],
          ['a boolean', true],
        ])(
          'a translation that is %s refuses the whole pull: one line from the library, exit code 1, nothing is written',
          async (_label, translation) => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version('0.1', { en: translation })]),
              },
            });

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: the text in "en" of the version "0.1" is not a text.`,
            ]);
            expect(requestsOf(started)).toEqual([GET]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a version that has no name refuses the whole pull: one line from the library, exit code 1, nothing is written; so does a version that is a number',
          async () => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([
                  { termsTranslations: { en: 'x' } },
                  version(5, { en: 'y' }),
                ]),
              },
            });

            const { code, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(linesOf(stderr)).toEqual([
              `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: the version number 1 has no name that is a text.`,
            ]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'two versions with one name refuse the whole pull: one line from the library, exit code 1, nothing is written',
          async () => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([
                  version('0.1', { en: 'first' }),
                  version('0.1', { en: 'second' }),
                ]),
              },
            });

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: the text in "en" of the version "0.1" would have the file name of another text.`,
            ]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['a/b', 'a%2Fb/en.html', 'a%2Fb'],
          ['C:x', 'C%3Ax/en.html', 'C%3Ax'],
          ['with space', 'with space/en.html', 'with space'],
          ['é', 'é/en.html', 'é'],
          ['a%b', 'a%b/en.html', 'a%b'],
          ['.hidden', '.hidden/en.html', '.hidden'],
        ])(
          'a version called %s is a folder that is written in the one name %s',
          async (name, reference, folder) => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version(name, { en: 'x' })]),
              },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(`terms-conditions/${reference}`)).toBe('x\n');
            expect(listing()).toEqual(
              [JSON_FILE, `terms-conditions/${folder}/en.html`].sort()
            );
            expect(
              JSON.parse(read(JSON_FILE)).versions[0].termsTranslations.en.file
            ).toBe(reference);
          },
          TIMEOUT
        );

        it.each([
          ['en-US', 'en-US.html'],
          ['zh_Hans', 'zh_Hans.html'],
          ['with space', 'with space.html'],
          ['é', 'é.html'],
          ['a/b', 'a%2Fb.html'],
        ])(
          'a language called %s is a file called %s',
          async (language, file) => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version('0.1', { [language]: 'x' })]),
              },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(`terms-conditions/0.1/${file}`)).toBe('x\n');
          },
          TIMEOUT
        );

        it.each([
          [
            'a version',
            (name) => [version(name, { en: 'x' })],
            (name) =>
              name === ''
                ? 'the version number 2 has no name that is a text.'
                : `the version "${name}" is not a name that a file can have.`,
          ],
          [
            'a language',
            (name) => [version('0.1', { [name]: 'x' })],
            (name) =>
              `the language "${name}" is not a name that a file can have.`,
          ],
        ])(
          '%s that is not a name (.., ., the empty text) refuses the whole pull: one line from the library, nothing written, not even the other versions',
          async (_label, versionsOf, reason) => {
            for (const name of ['..', '.', '']) {
              const started = await tenant({
                idmEntities: {
                  [TERMS_ID]: entityOf([
                    version('0.0', { en: 'fine' }),
                    ...versionsOf(name),
                  ]),
                },
              });

              const { code, stdout, stderr } = await pull(
                'terms-and-conditions',
                started
              );

              expect(code).toBe(1);
              expect(stdout).toBe('');
              expect(linesOf(stderr)).toEqual([
                `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: ${reason(name)}`,
              ]);
              expect(requestsOf(started)).toEqual([GET]);
              expect(fs.readdirSync(work)).toEqual([]);
            }
          },
          TIMEOUT
        );

        it.each([
          [
            'two versions whose names differ only in case',
            [
              ['0.0', { en: 'fine' }],
              ['A', { en: 'x' }],
              ['a', { en: 'y' }],
            ],
            'the text in "en" of the version "a" would have the file name of another text.',
          ],
          [
            'two languages of one version whose names differ only in case',
            [
              ['0.0', { en: 'fine' }],
              ['0.1', { en: 'x', EN: 'y' }],
            ],
            'the text in "EN" of the version "0.1" would have the file name of another text.',
          ],
        ])(
          '%s refuse the whole pull before any file, on every disk: one line, nothing written, not even the version before them',
          async (_label, versions, line) => {
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf(
                  versions.map(([name, translations]) =>
                    version(name, translations)
                  )
                ),
              },
            });

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: ${line}`,
            ]);
            expect(requestsOf(started)).toEqual([GET]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a version name of 300 characters is cut to 241 and a checksum of the whole name, in the file and in the reference',
          async () => {
            const long = 'v'.repeat(300);
            const folder = `${'v'.repeat(241)}~11361191`;
            const started = await tenant({
              idmEntities: {
                [TERMS_ID]: entityOf([version(long, { en: 'x' })]),
              },
            });

            const { code } = await pull('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(read(`terms-conditions/${folder}/en.html`)).toBe('x\n');
            const written = JSON.parse(read(JSON_FILE)).versions[0];
            expect(written.version).toBe(long);
            expect(written.termsTranslations.en.file).toBe(`${folder}/en.html`);
          },
          TIMEOUT
        );
      });

      describe('pull: a failure is exit code 1 with no stack', () => {
        it.each([
          [
            'the tenant refuses the read (500)',
            { failRequests: [{ method: 'GET', path: TERMS_URL }] },
            'Status: 500',
          ],
          [
            'the tenant has no such entity (404)',
            { idmEntities: {} },
            'Status: 404',
          ],
          [
            'the tenant answers 403',
            {
              answerRequests: [
                {
                  method: 'GET',
                  path: TERMS_URL,
                  status: 403,
                  body: {
                    code: 403,
                    reason: 'Forbidden',
                    message: 'Access denied',
                  },
                },
              ],
            },
            'Message: Access denied',
          ],
        ])(
          '%s: the header, the status, one request, nothing written',
          async (_label, options, text) => {
            const started = await holding(options);

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, `Error reading config entity ${TERMS_ID}`)
            ).toBe(1);
            expect(stderr).toContain(text);
            noStack(stderr);
            expect(requestsOf(started)).toEqual([GET]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            'an empty answer',
            { text: '' },
            'the answer of the tenant is not an object.',
          ],
          [
            'the JSON null',
            { body: null },
            'the answer of the tenant is not an object.',
          ],
          [
            'a list',
            { body: [] },
            'the answer of the tenant is not an object.',
          ],
          [
            'a text',
            { body: 'text' },
            'the answer of the tenant is not an object.',
          ],
          [
            'versions that are not objects',
            { body: entityOf(['text']) },
            'the version number 1 is not an object.',
          ],
        ])(
          'an answer that is %s: exit code 1, one line from the library, nothing written',
          async (_label, answer, reason) => {
            const started = await holding({
              answerRequests: [{ method: 'GET', path: TERMS_URL, ...answer }],
            });

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `terms and conditions '${TERMS_ID}': No file was written for the terms and conditions: ${reason}`,
            ]);
            expect(requestsOf(started)).toEqual([GET]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            'an object without versions',
            { body: { _id: TERMS_ID, active: true } },
            { _id: TERMS_ID, active: true },
          ],
          [
            'a version without translations',
            { body: entityOf([{ version: '0.1' }]) },
            { _id: TERMS_ID, active: true, versions: [{ version: '0.1' }] },
          ],
        ])(
          'an answer that is %s is not refused: only the JSON is written, with exit code 0',
          async (_label, answer, written) => {
            const started = await holding({
              answerRequests: [{ method: 'GET', path: TERMS_URL, ...answer }],
            });

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(listing()).toEqual([JSON_FILE]);
            expect(JSON.parse(read(JSON_FILE))).toEqual(written);
          },
          TIMEOUT
        );

        it(
          'terms-conditions is a file where the folder belongs: exit code 1, nothing is replaced',
          async () => {
            const started = await holding();
            writeFile('terms-conditions', 'not a folder');

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting terms and conditions')).toBe(
              1
            );
            expect(stderr).toContain(
              "The path 'terms-conditions' is a file, not a folder."
            );
            noStack(stderr);
            expect(read('terms-conditions')).toBe('not a folder');
          },
          TIMEOUT
        );

        it(
          'terms-conditions.json is a folder where the file belongs: the texts are written all the same, the exit code is 1 with one header',
          async () => {
            const started = await holding();
            writeFile(`${JSON_FILE}/inside`, 'x');

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting terms and conditions')).toBe(
              1
            );
            expect(stderr).toContain(
              `The path '${JSON_FILE}' is a folder, not a file.`
            );
            noStack(stderr);
            expect(read(EN_1)).toBe(FILES[EN_1]);
            expect(read(EN_2)).toBe(FILES[EN_2]);
          },
          TIMEOUT
        );

        it(
          'a text file is a folder where the file belongs: exit code 1 with one header, and the other files and the JSON are written all the same',
          async () => {
            const started = await holding();
            writeFile(`${EN_1}/inside`, 'x');

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting terms and conditions')).toBe(
              1
            );
            expect(stderr).toContain(
              `The path '${EN_1}' is a folder, not a file.`
            );
            noStack(stderr);
            expect(read(JSON_FILE)).toBe(FILES[JSON_FILE]);
            expect(read(FR_1)).toBe(FILES[FR_1]);
            expect(read(EN_2)).toBe(FILES[EN_2]);
            expect(read(`${EN_1}/inside`)).toBe('x');
          },
          TIMEOUT
        );

        it(
          'the working directory is a file: exit code 1, nothing is replaced',
          async () => {
            const started = await holding();
            writeFile('a-file', 'x');

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started,
              ['-D', at('a-file')]
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('is not a folder.');
            noStack(stderr);
            expect(read('a-file')).toBe('x');
          },
          TIMEOUT
        );

        itWhenNotRoot(
          'a folder that cannot be made: exit code 1, nothing is written',
          async () => {
            const started = await holding();
            const locked = at('locked');
            fs.mkdirSync(locked);
            fs.chmodSync(locked, 0o555);

            try {
              const { code, stdout, stderr } = await pull(
                'terms-and-conditions',
                started,
                ['-D', path.join(locked, 'inside')]
              );

              expect(code).toBe(1);
              expect(stdout).toBe('');
              noStack(stderr);
              expect(fs.readdirSync(locked)).toEqual([]);
            } finally {
              fs.chmodSync(locked, 0o755);
            }
          },
          TIMEOUT
        );

        it(
          'has no option of its own: --allow-failures is refused before any request',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'terms-and-conditions',
              started,
              ['--allow-failures']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain("unknown option '--allow-failures'");
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'runs on a ForgeOps tenant too: the same read, the same files',
          async () => {
            const started = await holding({ forgeops: true });

            const { code, stdout } = await pull(
              'terms-and-conditions',
              started,
              [],
              {
                forgeops: true,
              }
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([GET]);
            for (const [relative, text] of Object.entries(FILES)) {
              expect(read(relative)).toBe(text);
            }
          },
          TIMEOUT
        );
      });

      describe('push', () => {
        it(
          'writes the entity once with the text of each file in place of its reference, and says nothing else',
          async () => {
            const started = await none();
            writeFiles(FILES);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsOf(started)).toEqual([PUT]);
            expect(jsonOf(started)).toEqual([SENT]);
            for (const { headers } of writesOf(started)) {
              expect(headers).toEqual({ 'content-type': 'application/json' });
            }
            // the push does not change the folder
            expect(listing()).toEqual(Object.keys(FILES).sort());
            for (const [relative, text] of Object.entries(FILES)) {
              expect(read(relative)).toBe(text);
            }
          },
          TIMEOUT
        );

        it(
          'the body is the text of the file in the order of the file, with the translations replaced in place',
          async () => {
            const started = await none();
            writeFiles(FILES);

            await push('terms-and-conditions', started);

            expect(bodiesOf(started)).toEqual([JSON.stringify(SENT)]);
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await none();
            writeFiles(FILES);

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'push', 'terms-and-conditions'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PUSH));
            expect(jsonOf(started)).toEqual([SENT]);
          },
          TIMEOUT
        );

        it(
          'reads the folder that -D names',
          async () => {
            const started = await none();
            const source = at('elsewhere');
            writeFiles(FILES, source);

            const { code } = await push('terms-and-conditions', started, [
              '-D',
              source,
            ]);

            expect(code).toBe(0);
            expect(jsonOf(started)).toEqual([SENT]);
          },
          TIMEOUT
        );

        it(
          'reads only what the JSON refers to: another file, another version folder and a language that no version lists are never read',
          async () => {
            const started = await none();
            writeFiles(FILES);
            writeFile('terms-conditions/other.json', '{"_id":"managed","a":1}');
            writeFile('terms-conditions/0.9/en.html', 'a stray version');
            writeFile('terms-conditions/0.1/de.html', 'a stray language');
            writeFile('x.json', '{"_id":"managed","a":1}');

            const { code } = await push('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([PUT]);
            expect(jsonOf(started)).toEqual([SENT]);
          },
          TIMEOUT
        );

        it(
          'with --verbose says (in the words of another command) what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await none();
            writeFiles(FILES);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['--verbose']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            // the line is the one of the UI configuration: it is what the command prints today
            expect(stderr).toMatch(
              /\nExporting config entity ui-configuration\n$/
            );
            expect(
              count(stderr, 'Exporting config entity ui-configuration')
            ).toBe(1);
          },
          TIMEOUT
        );

        it(
          'pull, push, pull: the second pull writes the bytes of the first, and the text that went to the tenant has the final newline that the pull added',
          async () => {
            const started = await holding();

            const first = await pull('terms-and-conditions', started);
            const bytes = Object.keys(FILES).map((file) => read(file));
            const pushed = await push('terms-and-conditions', started);
            const second = await pull('terms-and-conditions', started);

            expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
            expect(Object.keys(FILES).map((file) => read(file))).toEqual(bytes);
            expect(requestsOf(started)).toEqual([GET, PUT, GET]);
            const sent = jsonOf(started)[0];
            // the tenant held the text without the newline, and now holds it with the newline
            expect(TENANT.versions[0].termsTranslations.fr).toBe(TEXT_FR_1);
            expect(sent.versions[0].termsTranslations.fr).toBe(
              `${TEXT_FR_1}\n`
            );
            expect(Object.hasOwn(sent, '_rev')).toBe(false);
          },
          TIMEOUT
        );

        it(
          'fills a placeholder of the JSON from -E, from --env-file and from the environment of the process',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([version('0.1', { en: reference('0.1/en.html') })], {
                  fromFlag: '${T_FLAG}',
                  fromFile: '${T_FILE}',
                  fromProcess: '${T_PROCESS}',
                }),
                { '0.1/en.html': 'text' }
              )
            );
            writeFile('values.env', 'T_FILE=file-value\n');

            const { code } = await push(
              'terms-and-conditions',
              started,
              ['-E', 'T_FLAG=flag-value', '--env-file', at('values.env')],
              { env: { T_PROCESS: 'process-value' } }
            );

            expect(code).toBe(0);
            const [body] = jsonOf(started);
            expect(body.fromFlag).toBe('flag-value');
            expect(body.fromFile).toBe('file-value');
            expect(body.fromProcess).toBe('process-value');
          },
          TIMEOUT
        );

        it(
          'sends an escaped placeholder of the JSON as text',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([version('0.1', { en: reference('0.1/en.html') })], {
                  note: '\\${T_TEXT} stays',
                }),
                {
                  '0.1/en.html': 'text',
                }
              )
            );

            const { code } = await push('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].note).toBe('${T_TEXT} stays');
          },
          TIMEOUT
        );

        it(
          'a placeholder of the JSON that has no value: exit code 1, the name is in the message, and nothing is sent',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([version('0.1', { en: reference('0.1/en.html') })], {
                  note: '${T_NO_VALUE}',
                }),
                {
                  '0.1/en.html': 'text',
                }
              )
            );

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  No value found for placeholder "T_NO_VALUE"',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the text of a file is read as it is: the byte order mark, the line ends and an escaped name keep their bytes, and a name without a value stays',
          async () => {
            const started = await none();
            const html =
              '\ufeffline 1\r\nline 2 ${T_Q} ${T_UNSET} \\${T_R}\r\n';
            writeFiles(treeOf(HELLO, { '0.1/en.html': html }));

            // the process holds a value for two of the names: that alone fills nothing
            const { code } = await push('terms-and-conditions', started, [], {
              env: { T_Q: 'value', T_R: 'value' },
            });

            expect(code).toBe(0);
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              html
            );
          },
          TIMEOUT
        );

        it(
          'a name in the text that -E or --env-file holds a value for is filled in by the push, and one behind a backslash stays as typed, as does a name without a value',
          async () => {
            const started = await none();
            const html = 'a ${T_FLAG} b ${T_FILE} c ${T_UNSET} d \\${T_FLAG}';
            writeFiles(treeOf(HELLO, { '0.1/en.html': html }));
            writeFile('values.env', 'T_FILE=file-value\n');

            const { code } = await push('terms-and-conditions', started, [
              '-E',
              'T_FLAG=flag-value',
              '--env-file',
              at('values.env'),
            ]);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              'a flag-value b file-value c ${T_UNSET} d \\${T_FLAG}'
            );
          },
          TIMEOUT
        );

        it(
          'the value of a placeholder is in neither stream when the tenant refuses the write',
          async () => {
            const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
            const started = await none({
              failRequests: [{ method: 'PUT', path: TERMS_URL }],
            });
            writeFiles(
              treeOf(
                entityOf([version('0.1', { en: reference('0.1/en.html') })], {
                  note: '${T_CANARY}',
                }),
                {
                  '0.1/en.html': 'text',
                }
              )
            );

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['-E', `T_CANARY=${marker}`],
              { env: { T_CANARY: marker } }
            );

            expect(code).toBe(1);
            expect(jsonOf(started)[0].note).toBe(marker);
            expect(stdout).not.toContain(marker);
            expect(stderr).not.toContain(marker);
          },
          TIMEOUT
        );

        it(
          'has no option of its own: --allow-failures is refused before any request',
          async () => {
            const started = await none();
            writeFiles(FILES);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['--allow-failures']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain("unknown option '--allow-failures'");
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'runs on a ForgeOps tenant too: the same write',
          async () => {
            const started = await none({ forgeops: true });
            writeFiles(FILES);

            const { code, stdout } = await push(
              'terms-and-conditions',
              started,
              [],
              {
                forgeops: true,
              }
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([PUT]);
            expect(jsonOf(started)).toEqual([SENT]);
          },
          TIMEOUT
        );
      });

      describe('push: what a translation refers to', () => {
        it.each([
          [
            'a folder of the terms',
            'other/dir.html',
            { 'other/dir.html': 'sibling' },
            'sibling',
          ],
          [
            'a path that goes up and comes back',
            '0.1/../0.1/en.html',
            { '0.1/en.html': 'inside' },
            'inside',
          ],
          [
            'a path with a dot',
            './0.1/en.html',
            { '0.1/en.html': 'dot' },
            'dot',
          ],
        ])(
          'a reference to %s is read',
          async (_label, file, texts, text) => {
            const started = await none();
            writeFiles(
              treeOf(entityOf([version('0.1', { en: reference(file) })]), texts)
            );

            const { code } = await push('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              text
            );
          },
          TIMEOUT
        );

        it.each([
          ['a path that goes up', '../x.html'],
          [
            'a path that goes up into another folder of the tree',
            '../csp/csp.json',
          ],
          ['an absolute path', '/etc/hostname'],
          ['an empty path', ''],
          ['a path that goes up from the middle', '0.1/../../x.html'],
          ['a path that goes up by backslashes', '..\\..\\x.html'],
          ['a path that hides the way up in a drive letter', '..C:/x.html'],
          [
            'a path that hides the way up in two drive letters',
            '..C:/..C:/x.html',
          ],
          ['a path that hides the dots in a drive letter', '.C:./x.html'],
          ['a drive letter', 'C:x'],
          ['a colon after the first letter', 'a:b'],
        ])(
          'a reference to %s is refused by the library: the header, the file and the reason, and nothing is sent',
          async (_label, file) => {
            const started = await none();
            writeFiles(
              treeOf(entityOf([version('0.1', { en: reference(file) })]), {})
            );
            // what a reference that goes up would reach: a folder, which a read would fail on with a line of its own (a read before
            // the refusal would show in the lines below), and a file
            writeFile('x.html/inside', 'decoy');
            writeFile('csp/csp.json', '{"decoy":{}}');

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  the text "en" of the version "0.1" refers to a file that is not inside the folder terms-conditions.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a reference whose name holds a placeholder is refused by the library, also when -E holds a value for it, and nothing is sent: a pull writes every ${ escaped, so a reference never has one',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([
                  version('0.1', { en: reference('${T_FOLDER}/en.html') }),
                ]),
                { '0.1/en.html': 'x' }
              )
            );

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['-E', 'T_FOLDER=0.1']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  the text "en" of the version "0.1" refers to a file by a name that holds a placeholder, and a reference never does: a pull writes every `${` escaped.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a reference to a file under a shortened name is read as it stands: the folder is not made again from the version and the language',
          async () => {
            // a version of 300 characters: a pull writes its folder as the start of the name, `~` and a checksum of the whole name
            const long = 'v'.repeat(300);
            const folder = `${'v'.repeat(241)}~11361191`;
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([
                  version(long, { en: reference(`${folder}/en.html`) }),
                ]),
                { [`${folder}/en.html`]: '<p>kept</p>' }
              )
            );

            const { code, stdout } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([PUT]);
            expect(jsonOf(started)[0].versions[0]).toEqual({
              version: long,
              termsTranslations: { en: '<p>kept</p>' },
            });
          },
          TIMEOUT
        );

        it(
          'a reference with other members than file is read for its file, and the other members are dropped',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([
                  version('0.1', { en: { file: '0.1/en.html', extra: 1 } }),
                ]),
                { '0.1/en.html': 'x' }
              )
            );

            const { code } = await push('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              'x'
            );
          },
          TIMEOUT
        );

        it(
          'a translation that is a text and not a reference is taken as the text: it is sent as it is, and the file of its version and language is not read',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(entityOf([version('0.1', { en: 'Plain text' })]), {
                '0.1/en.html': 'from the file',
              })
            );

            const { code, stdout } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              'Plain text'
            );
          },
          TIMEOUT
        );

        it.each([
          ['a number', 5],
          ['the JSON null', null],
        ])(
          'a translation that is %s is neither a text nor a reference: refused by the library with the language and the version, and nothing is sent',
          async (_label, translation) => {
            const started = await none();
            writeFiles(
              treeOf(entityOf([version('0.1', { en: translation })]), {
                '0.1/en.html': 'from the file',
              })
            );

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  the text "en" of the version "0.1" is neither a text nor a reference to a file.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a version that is not a name, with a translation that is a text: nothing is read for it, so the text is sent as it is',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(entityOf([version('../x', { en: 'plain' })]), {})
            );
            writeFile('x/en.html', 'outside');

            const { code } = await push('terms-and-conditions', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].versions[0].termsTranslations.en).toBe(
              'plain'
            );
          },
          TIMEOUT
        );

        it(
          'one text that is missing fails the whole push: the other texts are there, and nothing is sent',
          async () => {
            const started = await none();
            writeFiles(
              treeOf(
                entityOf([
                  version('0.1', {
                    en: reference('0.1/en.html'),
                    fr: reference('0.1/fr.html'),
                  }),
                ]),
                { '0.1/en.html': 'en text' }
              )
            );

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  The file of the text "fr" of the version "0.1" does not exist.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a text that is a folder: exit code 1, one line, nothing sent',
          async () => {
            const started = await none();
            writeFiles(treeOf(HELLO, { '0.1/en.html/inside': 'x' }));

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              '  Error reading the file of the text "en" of the version "0.1"',
              `    The path '${EN_1}' is a directory, not a file.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: a failure is exit code 1 with no stack', () => {
        it(
          'the JSON is missing: the header and the line of the library, and nothing is sent',
          async () => {
            const started = await none();

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              `  The file ${JSON_FILE} does not exist.`,
            ]);
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the JSON is not JSON: one header with the file, and nothing is sent',
          async () => {
            const started = await none();
            writeFile(JSON_FILE, 'this is not json');

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, `Error parsing JSON from ${JSON_FILE}`)).toBe(
              1
            );
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['has no versions', { _id: TERMS_ID, active: true }],
          ['has versions that are not a list', entityOf('text')],
          [
            'has a version without translations',
            entityOf([{ version: '0.1' }]),
          ],
          [
            'has a version whose translations are a list',
            entityOf([version('0.1', ['x'])]),
          ],
        ])(
          'the JSON %s: it is refused, nothing is sent, so that the push does not take the versions of the tenant away, exit code 1',
          async (_label, entity) => {
            const started = await none();
            writeFile(JSON_FILE, JSON.stringify(entity));

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `The file ${JSON_FILE} holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.`,
            ]);
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['an empty list', '[]'],
          ['the JSON null', 'null'],
          ['a text', '"x"'],
          ['a number', '5'],
        ])(
          'a file that is %s and not an object is refused by the library: the header, the file and the reason, and nothing is sent',
          async (_label, text) => {
            const started = await none();
            writeFile(JSON_FILE, text);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              `  The file ${JSON_FILE} holds no _id that is a text.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        // the library fills the placeholders and then reads the text as JSON, so the push is judged on what it sends: a
        // placeholder without quotes stands in the place of a value
        const UNQUOTED_ACTIVE =
          '{"_id":"selfservice.terms","active":${T_ACTIVE}}';
        it.each([
          ['has no versions', UNQUOTED_ACTIVE],
          [
            'has a version without translations',
            '{"_id":"selfservice.terms","versions":[{"version":"0.1"}],"active":${T_ACTIVE}}',
          ],
          [
            'has versions that are not a list',
            '{"_id":"selfservice.terms","versions":"text","active":${T_ACTIVE}}',
          ],
        ])(
          'a file with a placeholder without quotes that %s is refused all the same, and nothing is sent, so that the placeholder cannot hide it',
          async (_label, text) => {
            const started = await none();
            writeFile(JSON_FILE, text);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['-E', 'T_ACTIVE=true']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `The file ${JSON_FILE} holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            'versions that are null',
            '{"_id":"selfservice.terms","versions":null}',
          ],
          [
            'a version that is null',
            '{"_id":"selfservice.terms","versions":[null]}',
          ],
          [
            'translations that are null',
            '{"_id":"selfservice.terms","versions":[{"version":"0.1","termsTranslations":null}]}',
          ],
          [
            'versions that are an object',
            '{"_id":"selfservice.terms","versions":{}}',
          ],
          // a literal null is no placeholder: with an unquoted placeholder elsewhere in the file it is refused all the same
          [
            'versions that are null, next to a placeholder without quotes',
            '{"_id":"selfservice.terms","versions":null,"active":${T_ACTIVE}}',
          ],
          [
            'a version that is null, next to a placeholder without quotes',
            '{"_id":"selfservice.terms","versions":[null],"active":${T_ACTIVE}}',
          ],
          [
            'translations that are null, next to a placeholder without quotes',
            '{"_id":"selfservice.terms","versions":[{"version":"0.1","termsTranslations":null}],"active":${T_ACTIVE}}',
          ],
        ])(
          'a file with %s is refused, and nothing is sent: only the place of a placeholder is left to the push, never a null that the file holds',
          async (_label, text) => {
            const started = await none();
            writeFile(JSON_FILE, text);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              ['-E', 'T_ACTIVE=true']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `The file ${JSON_FILE} holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        // What the check of the push cannot see, because the library fills the placeholders after it: the library judges the
        // file again once they are filled (frodo-lib 5.0.0-66, https://github.com/rockcarver/frodo-lib/pull/1229, which closed
        // https://github.com/rockcarver/frodo-lib/issues/1228) and refuses it before any request, with one of its two messages.
        // The first four are the value of a placeholder that is not a list of versions or an object of translations; the last
        // two are a file that is not JSON either way, because a placeholder stands for a key or for a whole pair: the check
        // of the command is skipped, and the library refuses the file (frodo-lib 5.0.0-90: before, it filled the file and
        // found no versions in it).
        const NO_VERSIONS =
          'The terms and conditions file must hold a list of versions.';
        const NO_TRANSLATIONS =
          'Version number 1 must hold an object of terms translations.';
        const NO_VALUE_PLACE = `The file ${JSON_FILE} holds a placeholder without quotes that does not stand where a value stands.`;
        const NOT_ONE_VALUE = `The file ${JSON_FILE} holds a placeholder without quotes whose value is not one JSON value.`;
        it.each([
          [
            'the versions are filled with a number',
            '{"_id":"selfservice.terms","versions":${T_VALUE}}',
            ['T_VALUE=5'],
            NO_VERSIONS,
          ],
          [
            'the versions are filled with null',
            '{"_id":"selfservice.terms","versions":${T_VALUE}}',
            ['T_VALUE=null'],
            NO_VERSIONS,
          ],
          [
            'the translations are filled with null',
            '{"_id":"selfservice.terms","versions":[{"version":"0.1","termsTranslations":${T_VALUE}}]}',
            ['T_VALUE=null'],
            NO_TRANSLATIONS,
          ],
          [
            'a version is filled with an object that holds no translations',
            '{"_id":"selfservice.terms","versions":[${T_VALUE}]}',
            ['T_VALUE={"version":"0.1"}'],
            NO_TRANSLATIONS,
          ],
          [
            'a placeholder stands for a key',
            '{"_id":"selfservice.terms",${T_VALUE}:true}',
            ['T_VALUE="active"'],
            NO_VALUE_PLACE,
          ],
          [
            'a placeholder stands for a whole pair',
            '{"_id":"selfservice.terms",${T_VALUE}}',
            ['T_VALUE="active":true'],
            NOT_ONE_VALUE,
          ],
        ])(
          'a file where %s is refused by the library, and nothing is sent: the terms of the tenant are kept',
          async (_label, text, values, message) => {
            const started = await none();
            writeFile(JSON_FILE, text);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started,
              values.flatMap((value) => ['-E', value])
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              `  ${message}`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            'the list of versions is the placeholder (an empty list is a list)',
            '{"_id":"selfservice.terms","versions":${T_VALUE}}',
            '[]',
            { _id: TERMS_ID, versions: [] },
          ],
          [
            'the translations of a version are the placeholder',
            '{"_id":"selfservice.terms","versions":[{"version":"0.1","termsTranslations":${T_VALUE}}]}',
            '{"en":"x"}',
            {
              _id: TERMS_ID,
              versions: [{ version: '0.1', termsTranslations: { en: 'x' } }],
            },
          ],
        ])(
          'a placeholder without quotes where %s is left to the push: it is sent with the value',
          async (_label, text, value, sent) => {
            const started = await none();
            writeFile(JSON_FILE, text);

            const { code, stdout } = await push(
              'terms-and-conditions',
              started,
              ['-E', `T_VALUE=${value}`]
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([PUT]);
            expect(jsonOf(started)).toEqual([sent]);
          },
          TIMEOUT
        );

        it.each([
          ['an id that is another entity', 'other.thing'],
          ['an id with a slash', 'a/b'],
          ['an id that climbs out of the config path', '../x'],
        ])(
          'a file that holds %s is refused by the library, which does not show the id, and nothing is sent (%s)',
          async (_label, id) => {
            const started = await none();
            writeFiles(treeOf({ _id: id, active: true, versions: [] }, {}));

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              `  The file ${JSON_FILE} does not hold the id of this type, "${TERMS_ID}".`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a file that holds no id is refused, and nothing is sent',
          async () => {
            const started = await none();
            writeFiles(treeOf({ active: true, versions: [] }, {}));

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing terms and conditions',
              `Error processing ${JSON_FILE}`,
              `  The file ${JSON_FILE} holds no _id that is a text.`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            '500',
            { failRequests: [{ method: 'PUT', path: TERMS_URL }] },
            'Status: 500',
          ],
          [
            '403 with a text',
            {
              answerRequests: [
                {
                  method: 'PUT',
                  path: TERMS_URL,
                  status: 403,
                  body: {
                    code: 403,
                    reason: 'Forbidden',
                    message: 'Access denied',
                  },
                },
              ],
            },
            'Message: Access denied',
          ],
        ])(
          'the tenant answers %s to the write: three nested headers, the status, one request',
          async (_label, options, text) => {
            const started = await none(options);
            writeFiles(FILES);

            const { code, stdout, stderr } = await push(
              'terms-and-conditions',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('Error importing idm config entities\n');
            expect(stderr).toContain(
              `  Error importing idm config entity ${TERMS_ID}\n`
            );
            expect(stderr).toContain(
              `    Error updating config entity ${TERMS_ID}\n`
            );
            expect(stderr).toContain(text);
            noStack(stderr);
            expect(requestsOf(started)).toEqual([PUT]);
          },
          TIMEOUT
        );
      });
    });

    describe('internal-roles', () => {
      const PULL = 'frodo config pull internal-roles';
      const PUSH = 'frodo config push internal-roles';
      const GET = `GET ${ROLE_URL}`;
      const putOf = (id) => `PUT ${ROLE_URL}/${id}`;
      const FIELDS =
        'condition,description,name,privileges,temporalConstraints';
      const LIST_QUERY = `_queryFilter=true&_pageSize=1000&_fields=${FIELDS}`;
      const sorted = (value) =>
        Array.isArray(value)
          ? value.map(sorted)
          : value !== null && typeof value === 'object'
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map((key) => [key, sorted(value[key])])
              )
            : value;
      const PRIVILEGES = [
        {
          path: 'managed/alpha_user',
          actions: ['*'],
          permissions: ['VIEW', 'CREATE'],
          accessFlags: [{ attribute: 'userName', readOnly: false }],
          filter: null,
        },
      ];
      const AUDITOR_ID = '11111111-1111-1111-1111-111111111111';
      const ZETA_ID = '22222222-2222-2222-2222-222222222222';
      // what the tenant holds: the keys out of order, a `_rev` for each, two roles with privileges and two without
      const AUDITOR = {
        name: 'auditor',
        _id: AUDITOR_ID,
        _rev: 'rev-1',
        privileges: PRIVILEGES,
        description: 'Reads users',
        condition: null,
        temporalConstraints: [],
      };
      const ZETA = {
        _id: ZETA_ID,
        _rev: 'rev-2',
        name: 'zeta role',
        description: 'A name with a space',
        condition: '/description co "x"',
        privileges: PRIVILEGES,
        temporalConstraints: [
          { duration: '2026-01-01T00:00:00.000Z/2027-01-01T00:00:00.000Z' },
        ],
      };
      const ADMIN = {
        _id: 'openidm-admin',
        _rev: 'rev-3',
        name: 'openidm-admin',
        description: 'Administrative access',
        condition: null,
        privileges: [],
        temporalConstraints: [],
      };
      const AUTHORIZED = {
        _id: 'openidm-authorized',
        _rev: 'rev-4',
        name: 'openidm-authorized',
        description: 'Basic access',
        condition: null,
        privileges: [],
        temporalConstraints: [],
      };
      const TENANT = [ZETA, ADMIN, AUDITOR, AUTHORIZED];
      // what a pull writes of the two with privileges: `_rev` kept, the keys in order at every depth
      const AUDITOR_FILE = 'internal-roles/auditor.json';
      const ZETA_FILE = 'internal-roles/zeta role.json';
      const FILES = {
        [AUDITOR_FILE]: jsonText(sorted(AUDITOR)),
        [ZETA_FILE]: jsonText(sorted(ZETA)),
      };
      /** What a push sends for the role of a file: no `_rev`, no `_provider`, no empty `temporalConstraints`. */
      const sentOf = (role) => {
        const { _rev, _provider, ...rest } = role;
        if (
          Array.isArray(rest.temporalConstraints) &&
          rest.temporalConstraints.length === 0
        ) {
          delete rest.temporalConstraints;
        }
        return rest;
      };
      const AUDITOR_SENT = sentOf(sorted(AUDITOR));
      const ZETA_SENT = sentOf(sorted(ZETA));
      /** The writes without their order: the files of a folder are read in the order that the disk lists them. */
      const requestsSorted = (started) => requestsOf(started).sort();
      const jsonSorted = (started) =>
        jsonOf(started).sort((a, b) => (`${a._id}` < `${b._id}` ? -1 : 1));
      const holding = (extra = {}) =>
        tenant({ internalRoles: TENANT, ...extra });
      const none = (extra = {}) => tenant({ internalRoles: [], ...extra });
      /** A role with privileges, by id and name. */
      const roleOf = (id, name, rest = {}) => ({
        _id: id,
        name,
        description: 'd',
        condition: null,
        privileges: PRIVILEGES,
        temporalConstraints: [],
        ...rest,
      });
      const fileOf = (role) => JSON.stringify(role);
      const fileOfAny = () => fileOf(roleOf('a1', 'a'));

      describe('pull', () => {
        it(
          'reads the list once, writes a file for each role that has privileges byte for byte, passes over the others without a word, and says nothing else',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            expect(queriesOf(started)).toEqual([LIST_QUERY]);
            for (const { headers } of entriesOf(started)) {
              expect(headers).toEqual({ 'content-type': 'application/json' });
            }
            for (const [relative, text] of Object.entries(FILES)) {
              expect(read(relative)).toBe(text);
            }
            // nothing else is made: no file for the two roles without privileges, no temporary file
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'keeps the _rev and an empty temporalConstraints in the file, and writes the id of the role in it',
          async () => {
            const started = await holding();

            await pull('internal-roles', started);

            const auditor = JSON.parse(read(AUDITOR_FILE));
            expect(auditor._rev).toBe('rev-1');
            expect(auditor._id).toBe(AUDITOR_ID);
            expect(auditor.temporalConstraints).toEqual([]);
            expect(Object.keys(auditor)).toEqual([
              '_id',
              '_rev',
              'condition',
              'description',
              'name',
              'privileges',
              'temporalConstraints',
            ]);
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'pull', 'internal-roles'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'writes below the working directory that -D names, and makes it when it is missing',
          async () => {
            const started = await holding();
            const target = at('deep/er');

            const { code } = await pull('internal-roles', started, [
              '-D',
              target,
            ]);

            expect(code).toBe(0);
            expect(read(AUDITOR_FILE, target)).toBe(FILES[AUDITOR_FILE]);
            expect(listing()).toEqual(
              Object.keys(FILES)
                .map((file) => `deep/er/${file}`)
                .sort()
            );
          },
          TIMEOUT
        );

        it(
          'replaces the file that is there, and leaves every other file alone: the file of a role that the tenant no longer has stays',
          async () => {
            const started = await holding();
            writeFile(AUDITOR_FILE, '{"old":true}');
            writeFile('internal-roles/gone.json', '{"keep":1}');
            writeFile('internal-roles/notes.txt', 'notes');
            writeFile('unrelated.txt', 'unrelated');

            const { code } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(read(AUDITOR_FILE)).toBe(FILES[AUDITOR_FILE]);
            expect(read('internal-roles/gone.json')).toBe('{"keep":1}');
            expect(read('internal-roles/notes.txt')).toBe('notes');
            expect(read('unrelated.txt')).toBe('unrelated');
            expect(listing()).toEqual(
              [
                ...Object.keys(FILES),
                'internal-roles/gone.json',
                'internal-roles/notes.txt',
                'unrelated.txt',
              ].sort()
            );
          },
          TIMEOUT
        );

        it(
          'with --verbose says what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['--verbose']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toMatch(/\nExporting internal roles\n$/);
            expect(count(stderr, 'Exporting internal roles')).toBe(1);
          },
          TIMEOUT
        );

        it(
          'twice writes the same bytes',
          async () => {
            const started = await holding();

            const first = await pull('internal-roles', started);
            const bytes = Object.keys(FILES).map((file) => read(file));
            const second = await pull('internal-roles', started);

            expect([first.code, second.code]).toEqual([0, 0]);
            expect(Object.keys(FILES).map((file) => read(file))).toEqual(bytes);
            expect(requestsOf(started)).toEqual([GET, GET]);
            expect(listing()).toEqual(Object.keys(FILES).sort());
          },
          TIMEOUT
        );

        it(
          'never writes a value for a placeholder: a variable of the process and of -E stay out of the files',
          async () => {
            const marker = 'PULL-MARKER-4c1e-0123456789';
            const started = await holding();

            const { code } = await pull(
              'internal-roles',
              started,
              ['-E', `T_NAME=${marker}`],
              { env: { T_NAME: marker } }
            );

            expect(code).toBe(0);
            for (const file of Object.keys(FILES)) {
              expect(read(file)).not.toContain(marker);
            }
          },
          TIMEOUT
        );

        it(
          'a ${ in what the tenant answers is written escaped, so that a push reads it as text',
          async () => {
            const started = await tenant({
              internalRoles: [
                roleOf('a1', 'plain', {
                  description: 'see ${ref} and ${other}',
                }),
              ],
            });

            const { code } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(read('internal-roles/plain.json')).toContain(
              '"description": "see \\\\${ref} and \\\\${other}"'
            );
          },
          TIMEOUT
        );

        it(
          'a role whose privileges are not a list is passed over, as one whose privileges are null is',
          async () => {
            const started = await tenant({
              internalRoles: [
                roleOf('a1', 'text', { privileges: 'x' }),
                roleOf('a2', 'null', { privileges: null }),
                roleOf('a3', 'object', { privileges: { length: 3 } }),
              ],
            });

            const { code } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(listing()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'no role has privileges: one line, exit code 0, and the folder internal-roles is made, empty',
          async () => {
            const started = await tenant({
              internalRoles: [ADMIN, AUTHORIZED],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'No internal roles with privileges found to export.',
            ]);
            expect(listing()).toEqual([]);
            expect(fs.readdirSync(work)).toEqual(['internal-roles']);
          },
          TIMEOUT
        );

        it(
          'the tenant has no role at all: the same line, exit code 0, the same empty folder',
          async () => {
            const started = await none();

            const { code, stderr } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(linesOf(stderr)).toEqual([
              'No internal roles with privileges found to export.',
            ]);
            expect(fs.readdirSync(work)).toEqual(['internal-roles']);
          },
          TIMEOUT
        );

        it(
          'a role with no name fails on its own, and no file is written for it',
          async () => {
            const started = await tenant({
              internalRoles: [
                { _id: 'a1', description: 'no name', privileges: PRIVILEGES },
              ],
            });

            const { code, stderr } = await pull('internal-roles', started);

            expect(code).toBe(1);
            expect(linesOf(stderr)).toEqual([
              "internal roles 'a1': its name is missing, is not a text or is not a name that a file can have: the file of a role is named after its name",
              '1 of 1 internal role failed:',
              '  - a1: its name is missing, is not a text or is not a name that a file can have: the file of a role is named after its name',
            ]);
            expect(listing()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an id that is not one name of a request (../x, a/b) fails that role on its own, and the other roles are written',
          async () => {
            const started = await tenant({
              internalRoles: [
                roleOf('../x', 'evil'),
                roleOf('a/b', 'slash'),
                roleOf('ok', 'fine'),
              ],
            });

            const { code, stderr } = await pull('internal-roles', started);

            expect(code).toBe(1);
            expect(stderr).toContain('2 of 3 internal roles failed:');
            expect(stderr).toContain(
              "internal roles '../x': its id is not an id of this type"
            );
            expect(stderr).toContain(
              "internal roles 'a/b': its id is not an id of this type"
            );
            expect(listing()).toEqual(['internal-roles/fine.json']);
          },
          TIMEOUT
        );
      });

      describe('pull: the names of the files', () => {
        it.each([
          ['a/b', 'a%2Fb.json'],
          ['C:x', 'C%3Ax.json'],
          ['with space', 'with space.json'],
          ['é', 'é.json'],
          ['a%b', 'a%b.json'],
          ['.hidden', '.hidden.json'],
        ])(
          'a role called %s is a file called %s',
          async (name, file) => {
            const started = await tenant({
              internalRoles: [roleOf('a1', name)],
            });

            const { code } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(JSON.parse(read(`internal-roles/${file}`)).name).toBe(name);
            expect(listing()).toEqual([`internal-roles/${file}`]);
          },
          TIMEOUT
        );

        it.each([['..'], ['.'], ['']])(
          'a role called %j fails on its own: the others are written, one line and one summary name it, exit code 1',
          async (name) => {
            const started = await tenant({
              internalRoles: [roleOf('a1', name), roleOf('a2', 'ok')],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            const line =
              'its name is missing, is not a text or is not a name that a file can have: the file of a role is named after its name';
            expect(linesOf(stderr)).toEqual([
              `internal roles 'a1': ${line}`,
              '1 of 2 internal roles failed:',
              `  - a1: ${line}`,
            ]);
            expect(listing()).toEqual(['internal-roles/ok.json']);
          },
          TIMEOUT
        );

        it(
          '--allow-failures keeps the exit code at 0 for a role that fails, says so, and still names it',
          async () => {
            const started = await tenant({
              internalRoles: [roleOf('a1', '..'), roleOf('a2', 'ok')],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['--allow-failures']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(listing()).toEqual(['internal-roles/ok.json']);
          },
          TIMEOUT
        );

        it(
          'a name of 300 characters is cut to 241 and a checksum of the whole name, and the file keeps the whole name',
          async () => {
            const long = 'x'.repeat(300);
            const file = `${'x'.repeat(241)}~2c19f091.json`;
            const started = await tenant({
              internalRoles: [roleOf('a1', long)],
            });

            const { code } = await pull('internal-roles', started);

            expect(code).toBe(0);
            expect(listing()).toEqual([`internal-roles/${file}`]);
            expect(JSON.parse(read(`internal-roles/${file}`)).name).toBe(long);
          },
          TIMEOUT
        );

        it(
          'two roles with one name: the file holds the one whose id sorts first, and the other fails with a line that names the id that keeps the name',
          async () => {
            const started = await tenant({
              internalRoles: [
                roleOf('a1', 'same', { description: 'first' }),
                roleOf('a2', 'same', { description: 'second' }),
              ],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "internal roles 'a2': another object has the same file name (the name is kept by 'a1')",
              '1 of 2 internal roles failed:',
              '  - a2: another object has the same file name',
            ]);
            expect(
              JSON.parse(read('internal-roles/same.json')).description
            ).toBe('first');
            expect(listing()).toEqual(['internal-roles/same.json']);
          },
          TIMEOUT
        );

        it(
          'two roles whose names differ only in case: the second fails as one that has the same file name, on every disk',
          async () => {
            const started = await tenant({
              internalRoles: [roleOf('a1', 'Auditor'), roleOf('a2', 'auditor')],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              "internal roles 'a2': another object has the same file name (the name is kept by 'a1')"
            );
            expect(listing()).toEqual(['internal-roles/Auditor.json']);
          },
          TIMEOUT
        );
      });

      describe('pull: naming a role', () => {
        it.each([
          ['-n auditor', ['-n', 'auditor']],
          ['--role-name auditor', ['--role-name', 'auditor']],
          ['--role-name=auditor', ['--role-name=auditor']],
          ['--name auditor', ['--name', 'auditor']],
          ['--name=auditor', ['--name=auditor']],
        ])(
          '%s: one read of the whole list, and only the file of that role',
          async (_spelling, extra) => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            expect(queriesOf(started)).toEqual([LIST_QUERY]);
            expect(read(AUDITOR_FILE)).toBe(FILES[AUDITOR_FILE]);
            expect(listing()).toEqual([AUDITOR_FILE]);
          },
          TIMEOUT
        );

        it.each([
          ['-i', ['-i', ZETA_ID]],
          ['--role-id', ['--role-id', ZETA_ID]],
          ['--role-id=', [`--role-id=${ZETA_ID}`]],
        ])(
          '%s with an id: the whole list is read, and only the file of that role is written',
          async (_spelling, extra) => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PULL));
            expect(requestsOf(started)).toEqual([GET]);
            expect(queriesOf(started)).toEqual([LIST_QUERY]);
            expect(read(ZETA_FILE)).toBe(FILES[ZETA_FILE]);
            expect(listing()).toEqual([ZETA_FILE]);
          },
          TIMEOUT
        );

        it(
          'a name with a space is found in the list, and the file is called as the name',
          async () => {
            const started = await holding();

            const { code } = await pull('internal-roles', started, [
              '-n',
              'zeta role',
            ]);

            expect(code).toBe(0);
            expect(queriesOf(started)).toEqual([LIST_QUERY]);
            expect(listing()).toEqual([ZETA_FILE]);
          },
          TIMEOUT
        );

        // a role that has no privileges and is not one of the seven that IDM defines (frodo-lib 5.0.0-65 no longer lists those)
        const EMPTY = roleOf('a9', 'empty', { privileges: [] });

        it.each([
          ['-n', ['-n', 'empty'], 'empty'],
          ['-i', ['-i', 'a9'], 'a9'],
        ])(
          '%s of a role that has no privileges: one line says so, nothing is written, exit code 0, and the list is read once more to tell it from a role that is not there',
          async (_option, extra, shown) => {
            const started = await tenant({ internalRoles: [...TENANT, EMPTY] });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              `Internal role ${shown} has no privileges and is not exported.`,
            ]);
            expect(queriesOf(started)).toEqual([LIST_QUERY, LIST_QUERY]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            '-n',
            ['-n', 'openidm-admin'],
            "Internal role 'openidm-admin' not found.",
          ],
          [
            '-i',
            ['-i', 'openidm-admin'],
            "Internal role with id 'openidm-admin' not found.",
          ],
        ])(
          '%s of one of the seven roles that IDM defines: the library no longer lists them, so the role is not found, exit code 1',
          async (_option, extra, line) => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([line]);
            expect(queriesOf(started)).toEqual([LIST_QUERY, LIST_QUERY]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an id is not a name, and an id is not the start of another id: -i names the role that has the id, -n the role that has the name',
          async () => {
            const started = await tenant({
              internalRoles: [
                roleOf('role-2', 'Auditor'),
                roleOf('role-20', 'Auditor2'),
                // named like the id of another role
                roleOf('role-9', 'role-2'),
              ],
            });

            const byId = await pull('internal-roles', started, [
              '-D',
              at('by-id'),
              '-i',
              'role-2',
            ]);
            const byName = await pull('internal-roles', started, [
              '-D',
              at('by-name'),
              '-n',
              'role-2',
            ]);

            expect([byId.code, byName.code]).toEqual([0, 0]);
            expect(listing(at('by-id'))).toEqual([
              'internal-roles/Auditor.json',
            ]);
            expect(listing(at('by-name'))).toEqual([
              'internal-roles/role-2.json',
            ]);
            expect(
              JSON.parse(read('internal-roles/role-2.json', at('by-name')))._id
            ).toBe('role-9');
          },
          TIMEOUT
        );

        it(
          'a name that no role has: exit code 1, one line, the list was read twice, nothing is written',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['-n', 'nonexist']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "Internal role 'nonexist' not found.",
            ]);
            expect(queriesOf(started)).toEqual([LIST_QUERY, LIST_QUERY]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an id that no role has: exit code 1, one line, the list was read twice, nothing is written',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['-i', 'nonexist']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "Internal role with id 'nonexist' not found.",
            ]);
            expect(queriesOf(started)).toEqual([LIST_QUERY, LIST_QUERY]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['-n', ['-n', 'evil'], [LIST_QUERY, LIST_QUERY]],
          ['-i', ['-i', '../x'], [LIST_QUERY]],
        ])(
          '%s of a role whose id is not one name of a request: the library refuses it, the line says so, exit code 1, nothing is written',
          async (_option, extra, queries) => {
            const started = await tenant({
              internalRoles: [roleOf('../x', 'evil'), roleOf('ok', 'fine')],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "internal roles '../x': its id is not an id of this type"
            );
            expect(stderr).toContain('1 of 1 internal role failed:');
            expect(queriesOf(started)).toEqual(queries);
            expect(listing()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the name that two roles have: the file of the role whose id sorts first is written, and the other fails with the line of the library',
          async () => {
            const started = await tenant({
              internalRoles: [roleOf('a1', 'dup'), roleOf('a2', 'dup')],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['-n', 'dup']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "internal roles 'a2': another object has the same file name (the name is kept by 'a1')",
              '1 of 2 internal roles failed:',
              '  - a2: another object has the same file name',
            ]);
            noStack(stderr);
            expect(listing()).toEqual(['internal-roles/dup.json']);
          },
          TIMEOUT
        );

        it(
          '-i and -n together are refused by the command line, before any request',
          async () => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['-i', AUDITOR_ID, '-n', 'auditor']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "option '-i, --role-id <id>' cannot be used with option '-n, --role-name <name>'"
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['-n', "option '-n, --role-name <name>' argument '' is invalid."],
          ['-i', "option '-i, --role-id <id>' argument '' is invalid."],
        ])(
          'an empty value of %s is refused by the command line, never as all',
          async (option, text) => {
            const started = await holding();

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              [option, '']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(text);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('pull: a failure is exit code 1 with no stack', () => {
        it.each([
          ['', []],
          [
            ' and --allow-failures forgives nothing of it',
            ['--allow-failures'],
          ],
        ])(
          'the tenant refuses the list%s: the header, the status, nothing written',
          async (_label, extra) => {
            const started = await holding({
              failRequests: [{ method: 'GET', path: ROLE_URL }],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting internal roles')).toBe(1);
            expect(stderr).toContain('Error reading internal roles');
            expect(stderr).toContain('Status: 500');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([GET]);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the read of a name: the header, the status, nothing written',
          async () => {
            const started = await holding({
              failRequests: [{ method: 'GET', path: ROLE_URL }],
            });

            const { code, stderr } = await pull('internal-roles', started, [
              '-n',
              'auditor',
            ]);

            expect(code).toBe(1);
            expect(stderr).toContain('Status: 500');
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant answers 403 with a text: the text is in the message, nothing is written',
          async () => {
            const started = await holding({
              answerRequests: [
                {
                  method: 'GET',
                  path: ROLE_URL,
                  status: 403,
                  body: {
                    code: 403,
                    reason: 'Forbidden',
                    message: 'Access denied',
                  },
                },
              ],
            });

            const { code, stderr } = await pull('internal-roles', started);

            expect(code).toBe(1);
            expect(stderr).toContain('Status: 403');
            expect(stderr).toContain('Message: Access denied');
            noStack(stderr);
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          ['an empty answer', { text: '' }],
          ['a list', { body: [] }],
          ['a list with a null in it', { body: { result: [null] } }],
        ])(
          'an answer that is %s: one entry that is not a role fails, with the line of the library, exit code 1, nothing written',
          async (_label, answer) => {
            const started = await holding({
              answerRequests: [{ method: 'GET', path: ROLE_URL, ...answer }],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'internal roles: the entry is not an object that holds an id that is a text',
              '1 of 1 internal role failed:',
              '  - (no id): the entry is not an object that holds an id that is a text',
            ]);
            expect(listing()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the JSON null as the answer: the library fails to read the page, exit code 1',
          async () => {
            const started = await holding({
              answerRequests: [{ method: 'GET', path: ROLE_URL, body: null }],
            });

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('Error reading internal roles');
            expect(stderr).toContain(
              "Cannot read properties of null (reading 'pagedResultsCookie')"
            );
            expect(fs.readdirSync(work)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'internal-roles is a file where the folder belongs: every role fails, one summary names the files, --allow-failures keeps the exit code at 0',
          async () => {
            const started = await holding();
            writeFile('internal-roles', 'not a folder');

            const failed = await pull('internal-roles', started);
            const allowed = await pull('internal-roles', started, [
              '--allow-failures',
            ]);

            expect(failed.code).toBe(1);
            expect(failed.stdout).toBe('');
            expect(failed.stderr).toContain('2 of 2 internal roles failed:');
            expect(failed.stderr).toContain(
              "The path 'internal-roles' is a file, not a folder."
            );
            noStack(failed.stderr);
            expect(allowed.code).toBe(0);
            expect(allowed.stderr).toContain('2 of 2 internal roles failed:');
            expect(allowed.stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(read('internal-roles')).toBe('not a folder');
          },
          TIMEOUT
        );

        it(
          'a folder where one file belongs: that role fails, the other is written, the summary counts one of two',
          async () => {
            const started = await holding();
            writeFile(`${AUDITOR_FILE}/inside`, 'x');

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              "  - internal-roles/auditor.json: The path 'internal-roles/auditor.json' is a folder, not a file."
            );
            noStack(stderr);
            expect(read(ZETA_FILE)).toBe(FILES[ZETA_FILE]);
          },
          TIMEOUT
        );

        it(
          'the working directory is a file: the pull fails as a whole, exit code 1, no summary, nothing is replaced',
          async () => {
            const started = await holding();
            writeFile('a-file', 'x');

            const { code, stdout, stderr } = await pull(
              'internal-roles',
              started,
              ['-D', at('a-file')]
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting internal roles')).toBe(1);
            expect(stderr).toContain('is not a folder.');
            expect(stderr).not.toContain('internal roles failed');
            noStack(stderr);
            expect(read('a-file')).toBe('x');
          },
          TIMEOUT
        );

        itWhenNotRoot(
          'a folder that cannot be made: the pull fails as a whole, exit code 1, no summary',
          async () => {
            const started = await holding();
            const locked = at('locked');
            fs.mkdirSync(locked);
            fs.chmodSync(locked, 0o555);

            try {
              const { code, stdout, stderr } = await pull(
                'internal-roles',
                started,
                ['-D', path.join(locked, 'inside')]
              );

              expect(code).toBe(1);
              expect(stdout).toBe('');
              expect(count(stderr, 'Error exporting internal roles')).toBe(1);
              expect(stderr).not.toContain('internal roles failed');
              noStack(stderr);
              expect(fs.readdirSync(locked)).toEqual([]);
            } finally {
              fs.chmodSync(locked, 0o755);
            }
          },
          TIMEOUT
        );

        it(
          'runs on a ForgeOps tenant too: the same read, the same files',
          async () => {
            const started = await holding({ forgeops: true });

            const { code, stdout } = await pull('internal-roles', started, [], {
              forgeops: true,
            });

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([GET]);
            for (const [relative, text] of Object.entries(FILES)) {
              expect(read(relative)).toBe(text);
            }
          },
          TIMEOUT
        );
      });

      describe('push', () => {
        const PUSH_FILES = {
          [AUDITOR_FILE]: FILES[AUDITOR_FILE],
          [ZETA_FILE]: FILES[ZETA_FILE],
        };

        it(
          'writes one role for each file with its body, and says nothing else',
          async () => {
            const started = await none();
            writeFiles(PUSH_FILES);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsSorted(started)).toEqual(
              [putOf(AUDITOR_ID), putOf(ZETA_ID)].sort()
            );
            expect(jsonSorted(started)).toEqual([AUDITOR_SENT, ZETA_SENT]);
            for (const { headers } of writesOf(started)) {
              expect(headers).toEqual({ 'content-type': 'application/json' });
            }
            // the push does not change the folder
            expect(listing()).toEqual(Object.keys(PUSH_FILES).sort());
            for (const [relative, text] of Object.entries(PUSH_FILES)) {
              expect(read(relative)).toBe(text);
            }
          },
          TIMEOUT
        );

        it(
          'the body is the compact text of the file in the order of the file, without _rev, _provider and an empty temporalConstraints',
          async () => {
            const started = await none();
            writeFile(
              AUDITOR_FILE,
              jsonText({ ...sorted(AUDITOR), _provider: 'x' })
            );

            const { code } = await push('internal-roles', started);

            expect(code).toBe(0);
            expect(bodiesOf(started)).toEqual([JSON.stringify(AUDITOR_SENT)]);
            const body = jsonOf(started)[0];
            for (const member of ['_rev', '_provider', 'temporalConstraints']) {
              expect(Object.hasOwn(body, member)).toBe(false);
            }
          },
          TIMEOUT
        );

        it(
          'a temporalConstraints that holds something is sent as it is',
          async () => {
            const started = await none();
            writeFile(ZETA_FILE, FILES[ZETA_FILE]);

            await push('internal-roles', started);

            expect(jsonOf(started)[0].temporalConstraints).toEqual(
              ZETA.temporalConstraints
            );
          },
          TIMEOUT
        );

        it(
          'through the old name config-manager does the same and adds the notice',
          async () => {
            const started = await none();
            writeFiles(PUSH_FILES);

            const { code, stdout, stderr } = await cli(
              ['config-manager', 'push', 'internal-roles'],
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(ALIAS_NOTICE + experimental(PUSH));
            expect(jsonSorted(started)).toEqual([AUDITOR_SENT, ZETA_SENT]);
          },
          TIMEOUT
        );

        it(
          'reads the folder that -D names',
          async () => {
            const started = await none();
            const source = at('elsewhere');
            writeFiles(PUSH_FILES, source);

            const { code, stderr } = await push('internal-roles', started, [
              '-D',
              source,
            ]);

            expect(code).toBe(0);
            expect(stderr).toBe(experimental(PUSH));
            expect(jsonSorted(started)).toEqual([AUDITOR_SENT, ZETA_SENT]);
          },
          TIMEOUT
        );

        it(
          'with --verbose says what it does on stderr after the login, and still nothing on stdout',
          async () => {
            const started = await none();
            writeFiles(PUSH_FILES);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['--verbose']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toMatch(/\nImporting internal roles\n$/);
            expect(count(stderr, 'Importing internal roles')).toBe(1);
          },
          TIMEOUT
        );

        it(
          'reads only the folder internal-roles: a file beside it with another id sends nothing',
          async () => {
            const started = await none();
            writeFiles(PUSH_FILES);
            writeFile('other/x.json', '{"_id":"managed","a":1}');
            writeFile('x.json', '{"_id":"managed","a":1}');

            const { code } = await push('internal-roles', started);

            expect(code).toBe(0);
            expect(requestsSorted(started)).toEqual(
              [putOf(AUDITOR_ID), putOf(ZETA_ID)].sort()
            );
          },
          TIMEOUT
        );

        it(
          'a role without privileges is sent too: only a pull passes it over',
          async () => {
            const started = await none();
            writeFile(
              'internal-roles/empty.json',
              fileOf(roleOf('a9', 'empty', { privileges: [] }))
            );

            const { code } = await push('internal-roles', started);

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([putOf('a9')]);
            expect(jsonOf(started)[0].privileges).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a file under a shortened name is read for what it holds: the id and the name are those of the file, never the name of the file',
          async () => {
            const long = 'x'.repeat(300);
            const started = await none();
            writeFile(
              `internal-roles/${'x'.repeat(241)}~2c19f091.json`,
              fileOf(roleOf('a1', long))
            );

            const { code, stdout } = await push('internal-roles', started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([putOf('a1')]);
            expect(jsonOf(started)[0].name).toBe(long);
          },
          TIMEOUT
        );

        it(
          'a file that holds one of the seven roles that IDM defines is a failed item with the refusal of the library, nothing is sent for it, the other file is, and nothing is said about skipping',
          async () => {
            const started = await none();
            writeFile(
              'internal-roles/openidm-admin.json',
              fileOf({ ...ADMIN, _rev: undefined })
            );
            writeFile('internal-roles/role-a.json', fileOf(roleOf('a1', 'a')));

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              "  - openidm-admin: Internal role 'openidm-admin' is an internal system role."
            );
            expect(stderr).not.toContain('Skipped');
            expect(requestsOf(started)).toEqual([putOf('a1')]);
          },
          TIMEOUT
        );

        it(
          'pull, push, pull: the roles that went to the tenant are the files without _rev, and the second pull finds the same roles under the same file names',
          async () => {
            const started = await holding();

            const first = await pull('internal-roles', started);
            const pushed = await push('internal-roles', started);
            const second = await pull('internal-roles', started);

            expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
            expect(requestsSorted(started)).toEqual(
              [GET, GET, putOf(AUDITOR_ID), putOf(ZETA_ID)].sort()
            );
            expect(jsonSorted(started)).toEqual([AUDITOR_SENT, ZETA_SENT]);
            expect(listing()).toEqual(Object.keys(FILES).sort());
            for (const [relative, id] of [
              [AUDITOR_FILE, AUDITOR_ID],
              [ZETA_FILE, ZETA_ID],
            ]) {
              const again = JSON.parse(read(relative));
              expect(again._id).toBe(id);
              expect(again.privileges).toEqual(PRIVILEGES);
            }
          },
          TIMEOUT
        );
      });

      describe('push: naming a role', () => {
        const TWO = {
          'internal-roles/auditor.json': FILES[AUDITOR_FILE],
          'internal-roles/zeta role.json': FILES[ZETA_FILE],
        };

        it.each([
          ['-n auditor', ['-n', 'auditor']],
          ['--role-name auditor', ['--role-name', 'auditor']],
          ['--role-name=auditor', ['--role-name=auditor']],
          ['--name auditor', ['--name', 'auditor']],
          ['--name=auditor', ['--name=auditor']],
          ['-i with an id', ['-i', AUDITOR_ID]],
          ['--role-id with an id', ['--role-id', AUDITOR_ID]],
          ['--role-id= with an id', [`--role-id=${AUDITOR_ID}`]],
        ])(
          '%s: only that role is written',
          async (_spelling, extra) => {
            const started = await none();
            writeFiles(TWO);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              extra
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsOf(started)).toEqual([putOf(AUDITOR_ID)]);
            expect(jsonOf(started)).toEqual([AUDITOR_SENT]);
          },
          TIMEOUT
        );

        it(
          'an id is not a name, and an id is not the start of another id: -i names the role that has the id, -n the role that has the name, and no option pushes every role in the order of the ids',
          async () => {
            const started = await none();
            writeFiles({
              'internal-roles/Helpdesk.json': fileOf(
                roleOf('role-1', 'Helpdesk')
              ),
              'internal-roles/Auditor.json': fileOf(
                roleOf('role-2', 'Auditor')
              ),
              'internal-roles/Auditor2.json': fileOf(
                roleOf('role-20', 'Auditor2')
              ),
              // named like the id of another role
              'internal-roles/role-2.json': fileOf(roleOf('role-9', 'role-2')),
            });

            const byId = await push('internal-roles', started, [
              '-i',
              'role-2',
            ]);
            const byName = await push('internal-roles', started, [
              '-n',
              'role-2',
            ]);
            const all = await push('internal-roles', started);

            expect([byId.code, byName.code, all.code]).toEqual([0, 0, 0]);
            expect(requestsOf(started)).toEqual([
              putOf('role-2'),
              putOf('role-9'),
              putOf('role-1'),
              putOf('role-2'),
              putOf('role-20'),
              putOf('role-9'),
            ]);
          },
          TIMEOUT
        );

        it(
          'the name is the name in the file, and the name of the file counts for nothing; two files with one name are both written',
          async () => {
            const started = await none();
            writeFiles({
              'internal-roles/whatever.json': fileOf(roleOf('id-1', 'dup')),
              'internal-roles/other.json': fileOf(roleOf('id-2', 'dup')),
              'internal-roles/dup.json': fileOf(roleOf('id-3', 'not-dup')),
            });

            const { code } = await push('internal-roles', started, [
              '-n',
              'dup',
            ]);

            expect(code).toBe(0);
            expect(requestsSorted(started)).toEqual(
              [putOf('id-1'), putOf('id-2')].sort()
            );
          },
          TIMEOUT
        );

        it(
          'a name that no file holds: exit code 1, one line with the folder, nothing is sent',
          async () => {
            const started = await none();
            writeFiles(TWO);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['-n', 'nonexist']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Internal role nonexist not found in ./internal-roles.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an id that no file holds: exit code 1, one line with the folder, nothing is sent',
          async () => {
            const started = await none();
            writeFiles(TWO);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['-i', 'nonexist']
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              "Internal role with id 'nonexist' not found in ./internal-roles.",
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([['.'], ['..']])(
          'the name %s names no role: refused with the line of a pull, nothing is sent',
          async (name) => {
            const started = await none();
            writeFiles(TWO);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['-n', name]
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error importing internal roles',
              `'${name}' does not name an object: an id or a name is not a path`,
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          '-i and -n together are refused by the command line, before any request',
          async () => {
            const started = await none();
            writeFiles(TWO);

            const { code, stderr } = await push('internal-roles', started, [
              '-i',
              AUDITOR_ID,
              '-n',
              'auditor',
            ]);

            expect(code).toBe(1);
            expect(stderr).toContain(
              "option '-i, --role-id <id>' cannot be used with option '-n, --role-name <name>'"
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([['-n'], ['-i']])(
          'an empty value of %s is refused by the command line, never as all',
          async (option) => {
            const started = await none();
            writeFiles(TWO);

            const { code, stderr } = await push('internal-roles', started, [
              option,
              '',
            ]);

            expect(code).toBe(1);
            expect(stderr).toContain("argument '' is invalid.");
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: a failure is exit code 1 with no stack', () => {
        it(
          'the folder is missing: one line, nothing is sent',
          async () => {
            const started = await none();

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'No internal roles folder found: ./internal-roles does not exist.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the folder is empty: one line, nothing is sent',
          async () => {
            const started = await none();
            fs.mkdirSync(at('internal-roles'));

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'No internal role files found in ./internal-roles.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it.each([
          [
            'a file whose name ends in .JSON',
            'internal-roles/a.JSON',
            fileOfAny,
          ],
          ['a folder called x.json', 'internal-roles/x.json/inside', fileOfAny],
        ])(
          'a folder that holds only %s holds no role file: one line, nothing is sent, exit code 1',
          async (_label, entry, text) => {
            const started = await none();
            writeFile(entry, text());

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'No internal role files found in ./internal-roles.',
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a folder internal-roles that cannot be listed (it is a file): the error of the library is the whole answer, and no line says that the folder holds no role file',
          async () => {
            const started = await none();
            writeFile('internal-roles', 'not a folder');

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error importing internal roles')).toBe(1);
            expect(stderr).not.toContain('No internal role files found');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          '--allow-failures forgives neither a missing folder nor a name that no file holds',
          async () => {
            const started = await none();

            const missing = await push('internal-roles', started, [
              '--allow-failures',
            ]);
            writeFile(AUDITOR_FILE, FILES[AUDITOR_FILE]);
            const named = await push('internal-roles', started, [
              '--allow-failures',
              '-n',
              'nonexist',
            ]);

            expect(missing.code).toBe(1);
            expect(named.code).toBe(1);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a file that is not JSON fails on its own: the other role is sent, one line and one summary name the file, exit code 1',
          async () => {
            const started = await none();
            writeFile('internal-roles/bad.json', 'this is not json');
            writeFile(AUDITOR_FILE, FILES[AUDITOR_FILE]);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(
              count(stderr, 'Error parsing JSON from internal-roles/bad.json')
            ).toBe(1);
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              '  - internal-roles/bad.json: The text is not valid JSON.'
            );
            noStack(stderr);
            expect(requestsOf(started)).toEqual([putOf(AUDITOR_ID)]);
          },
          TIMEOUT
        );

        it(
          '--allow-failures keeps the exit code at 0 for a file that fails, says so, and still names it',
          async () => {
            const started = await none();
            writeFile('internal-roles/bad.json', 'this is not json');
            writeFile(AUDITOR_FILE, FILES[AUDITOR_FILE]);

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['--allow-failures']
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(requestsOf(started)).toEqual([putOf(AUDITOR_ID)]);
          },
          TIMEOUT
        );

        it(
          'only the .json files of the folder are read: a text file and a folder are left alone, and the roles are sent',
          async () => {
            const started = await none();
            writeFiles({
              [AUDITOR_FILE]: FILES[AUDITOR_FILE],
              'internal-roles/notes.txt': 'just text',
              'internal-roles/sub/x.json': FILES[ZETA_FILE],
            });

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(experimental(PUSH));
            expect(requestsOf(started)).toEqual([putOf(AUDITOR_ID)]);
          },
          TIMEOUT
        );

        it(
          'a file that has no id is refused, and nothing is sent for it',
          async () => {
            const started = await none();
            writeFile(
              'internal-roles/a.json',
              '{"name":"noid","privileges":[]}'
            );

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              'The file internal-roles/a.json holds no _id.'
            );
            expect(stderr).toContain('1 of 1 internal role failed:');
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'an id that climbs out of the role, and one with a slash, are refused: nothing is sent, and the refusal does not show the id',
          async () => {
            const started = await none();
            writeFile('internal-roles/a.json', fileOf(roleOf('../x', 'evil')));
            writeFile('internal-roles/b.json', fileOf(roleOf('a/b', 'slash')));

            const { code, stderr } = await push('internal-roles', started);

            expect(code).toBe(1);
            expect(stderr).toContain('2 of 2 internal roles failed:');
            for (const file of ['a', 'b']) {
              expect(stderr).toContain(
                `The file internal-roles/${file}.json does not hold an id of this type`
              );
            }
            expect(stderr).not.toContain('../x');
            expect(stderr).not.toContain('a/b');
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'two files that hold one id: the first is written, the second is refused, and the summary names it',
          async () => {
            const started = await none();
            writeFile(
              'internal-roles/a.json',
              fileOf(roleOf('same', 'one', { description: 'first' }))
            );
            writeFile(
              'internal-roles/b.json',
              fileOf(roleOf('same', 'two', { description: 'second' }))
            );

            const { code, stderr } = await push('internal-roles', started);

            expect(code).toBe(1);
            expect(stderr).toContain(
              '  - internal-roles/b.json: The file internal-roles/b.json holds the same _id as the file internal-roles/a.json.'
            );
            expect(requestsOf(started)).toEqual([putOf('same')]);
            expect(jsonOf(started)[0].name).toBe('one');
          },
          TIMEOUT
        );

        it(
          'the tenant refuses one write: the other role is still written, one summary names the role, exit code 1',
          async () => {
            const started = await none({
              failRequests: [{ method: 'PUT', path: `${ROLE_URL}/id-1` }],
            });
            writeFile('internal-roles/a.json', fileOf(roleOf('id-1', 'one')));
            writeFile('internal-roles/b.json', fileOf(roleOf('id-2', 'two')));

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('Error importing internal roles\n');
            expect(stderr).toContain('Status: 500');
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain('  - id-1: fake tenant operation failed');
            noStack(stderr);
            expect(requestsSorted(started)).toEqual(
              [putOf('id-1'), putOf('id-2')].sort()
            );
          },
          TIMEOUT
        );

        it(
          '--allow-failures keeps the exit code at 0 for a refused write',
          async () => {
            const started = await none({
              failRequests: [{ method: 'PUT', path: `${ROLE_URL}/id-1` }],
            });
            writeFile('internal-roles/a.json', fileOf(roleOf('id-1', 'one')));
            writeFile('internal-roles/b.json', fileOf(roleOf('id-2', 'two')));

            const { code, stderr } = await push('internal-roles', started, [
              '--allow-failures',
            ]);

            expect(code).toBe(0);
            expect(stderr).toContain('1 of 2 internal roles failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
          },
          TIMEOUT
        );

        it(
          'the tenant answers 409 with a text to one write: the text is in the summary',
          async () => {
            const started = await none({
              answerRequests: [
                {
                  method: 'PUT',
                  path: `${ROLE_URL}/id-1`,
                  status: 409,
                  body: { code: 409, reason: 'Conflict', message: 'conflict' },
                },
              ],
            });
            writeFile('internal-roles/a.json', fileOf(roleOf('id-1', 'one')));

            const { code, stderr } = await push('internal-roles', started);

            expect(code).toBe(1);
            expect(stderr).toContain('Status: 409');
            expect(stderr).toContain('1 of 1 internal role failed:');
            expect(stderr).toContain('  - id-1: conflict');
          },
          TIMEOUT
        );

        it(
          'fills a placeholder from -E, from --env-file and from the environment of the process, and a file that has a name without a value fails on its own',
          async () => {
            const started = await none();
            writeFiles({
              'internal-roles/a.json': fileOf(
                roleOf('id-1', 'one', {
                  description: '${T_FLAG}',
                  condition: '${T_FILE}',
                })
              ),
              'internal-roles/b.json': fileOf(
                roleOf('id-2', 'two', { description: '${T_PROCESS}' })
              ),
              'internal-roles/c.json': fileOf(
                roleOf('id-3', 'three', { description: '${T_MISSING}' })
              ),
              'values.env': 'T_FILE=file-value\n',
            });

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['-E', 'T_FLAG=flag-value', '--env-file', at('values.env')],
              { env: { T_PROCESS: 'process-value' } }
            );

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              'No value found for placeholder "T_MISSING"'
            );
            expect(stderr).toContain('1 of 3 internal roles failed:');
            expect(stderr).toContain('  - internal-roles/c.json: ');
            const bodies = jsonSorted(started);
            expect(bodies.map(({ _id }) => _id)).toEqual(['id-1', 'id-2']);
            expect(bodies[0].description).toBe('flag-value');
            expect(bodies[0].condition).toBe('file-value');
            expect(bodies[1].description).toBe('process-value');
          },
          TIMEOUT
        );

        it(
          'sends an escaped placeholder as text',
          async () => {
            const started = await none();
            writeFile(
              'internal-roles/a.json',
              '{"_id":"id-1","name":"one","description":"\\\\${T_TEXT} stays","privileges":[]}'
            );

            const { code } = await push('internal-roles', started);

            expect(code).toBe(0);
            expect(jsonOf(started)[0].description).toBe('${T_TEXT} stays');
          },
          TIMEOUT
        );

        it(
          'the value of a placeholder is in neither stream when the tenant refuses the write',
          async () => {
            const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
            const started = await none({
              failRequests: [{ method: 'PUT', path: ROLE_URL }],
            });
            writeFile(
              'internal-roles/a.json',
              fileOf(roleOf('id-1', 'one', { description: '${T_CANARY}' }))
            );

            const { code, stdout, stderr } = await push(
              'internal-roles',
              started,
              ['-E', `T_CANARY=${marker}`],
              { env: { T_CANARY: marker } }
            );

            expect(code).toBe(1);
            expect(jsonOf(started)[0].description).toBe(marker);
            expect(stdout).not.toContain(marker);
            expect(stderr).not.toContain(marker);
          },
          TIMEOUT
        );

        it(
          'runs on a ForgeOps tenant too: the same writes',
          async () => {
            const started = await none({ forgeops: true });
            writeFiles({
              [AUDITOR_FILE]: FILES[AUDITOR_FILE],
              [ZETA_FILE]: FILES[ZETA_FILE],
            });

            const { code, stdout } = await push('internal-roles', started, [], {
              forgeops: true,
            });

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(jsonSorted(started)).toEqual([AUDITOR_SENT, ZETA_SENT]);
          },
          TIMEOUT
        );
      });
    });

    describe('names: the spellings that the pull of a role, a version and a language met before the move (ported from the old table of hostile names)', () => {
      const NAMES = [
        { label: 'dot dot', value: '..', how: 'noname' },
        { label: 'dot', value: '.', how: 'noname' },
        { label: 'empty', value: '', how: 'noname' },
        { label: 'goes up', value: '../x', how: 'encoded', as: '..%2Fx' },
        {
          label: 'goes up twice',
          value: '../../x',
          how: 'encoded',
          as: '..%2F..%2Fx',
        },
        { label: 'has a slash', value: 'a/b', how: 'encoded', as: 'a%2Fb' },
        {
          label: 'has a backslash',
          value: 'a\\b',
          how: 'encoded',
          as: 'a%5Cb',
        },
        {
          label: 'goes up by backslashes',
          value: '..\\..\\x',
          how: 'encoded',
          as: '..%5C..%5Cx',
        },
        {
          label: 'is absolute',
          value: '/etc/x',
          how: 'encoded',
          as: '%2Fetc%2Fx',
        },
        {
          label: 'has a drive letter',
          value: 'C:\\x',
          how: 'encoded',
          as: 'C%3A%5Cx',
        },
        {
          label: 'hides the way up in C:',
          value: '..C:/x',
          how: 'encoded',
          as: '..C%3A%2Fx',
        },
        { label: 'holds NUL', value: 'a\u0000b', how: 'encoded', as: 'a%00b' },
        {
          label: 'holds a newline',
          value: 'a\nb',
          how: 'encoded',
          as: 'a%0Ab',
        },
        { label: 'holds a tab', value: 'a\tb', how: 'encoded', as: 'a%09b' },
        {
          label: '300 characters',
          value: 'n'.repeat(300),
          how: 'shortened',
          key: 'n300',
        },
        {
          label: '255 bytes',
          value: 'n'.repeat(255),
          how: 'shortened',
          key: 'n255',
        },
        { label: 'is a device name of Windows', value: 'CON', how: 'raw' },
        {
          label: 'is a device name with a suffix',
          value: 'nul.txt',
          how: 'raw',
        },
        { label: 'ends with a dot', value: 'a.', how: 'raw' },
        { label: 'ends with a space', value: 'a ', how: 'raw' },
        { label: 'is %2e%2e', value: '%2e%2e', how: 'raw' },
        { label: 'starts with two dots', value: '..foo', how: 'raw' },
        {
          // the function that makes a file name cuts at 255 bytes before it drops the asterisks: such a name used to be cut silently
          label: 'holds asterisks that make it too long for a file name',
          value: `/${'*'.repeat(200)}${'n'.repeat(100)}`,
          how: 'shortened',
          key: 'stars',
        },
        { label: 'differs in case', value: ['A', 'a'], how: 'pair' },
        {
          // a lone surrogate is written as U+FFFD with the checksum of the id: two of them are two names, not one
          label: 'is two lone surrogates, which are two names now',
          value: ['\ud800', '\ud801'],
          how: 'distinct',
        },
        {
          label: 'is two lone low surrogates',
          value: ['\udc00', '\udc01'],
          how: 'distinct',
        },
        {
          label: 'is a lone high and a lone low surrogate',
          value: ['\ud800', '\udc00'],
          how: 'distinct',
        },
        {
          // the families whose id is split at the first `/` have no row for `a/b`: this pair holds a backslash
          label: 'is the same name once encoded (a backslash)',
          value: ['a\\b', 'a%5Cb'],
          how: 'pair',
          pairAs: ['a%5Cb', 'a%5Cb'],
        },
        {
          label: 'is the same name once encoded',
          value: ['a/b', 'a%2Fb'],
          how: 'pair',
          pairAs: ['a%2Fb', 'a%2Fb'],
        },
        {
          label: 'differs in Unicode form',
          value: ['\u00e9', 'e\u0301'],
          how: 'pair',
        },
      ];

      /**
       * Names that Windows reads as other names (a device name, a trailing dot or space): the rows for them expect what a file
       * system of macOS or Linux does, so they are not run on Windows.
       */
      const WINDOWS_READS_OTHERWISE = ['CON', 'nul.txt', 'a.', 'a '];
      const onWindows = process.platform === 'win32';

      const ORDINARY = [
        'Login',
        'My Theme',
        'alpha_user',
        'a b',
        'ünï',
        'a:b',
        'Login:SSO',
        '..foo',
        '.hidden',
        'a.b',
        '-x',
      ];

      /** What a name that does not fit is written as: the start of the name, `~` and the first 8 characters of the checksum of the whole name (made by the independent implementation of FileNameVectors.js, not by the code under test). */
      const SHORTENED = {
        n300: 'n'.repeat(241) + '~cd5124b3',
        n255: 'n'.repeat(241) + '~411f8937',
        // the encoded name is cut at 255 bytes before the asterisks are taken out: the id does not fit
        stars: '%2F' + 'n'.repeat(52) + '~8c43b367',
      };

      const SURROGATE_NAMES = {
        '\ud800': '\ufffd~205022e3',
        '\ud801': '\ufffd~4a986896',
        '\udc00': '\ufffd~d63ddb2b',
        '\udc01': '\ufffd~2e350f8e',
      };

      const valuesOf = (value) => (Array.isArray(value) ? value : [value]);
      const normalized = (files) =>
        files.map((file) => file.normalize('NFC')).sort();
      const TEXT = '<p>terms</p>';
      const PRIVILEGES_OF_A_ROLE = [
        { path: 'a', actions: ['*'], permissions: [], accessFlags: [] },
      ];
      const roleNamed = (id, name) => ({
        _id: id,
        name,
        description: 'd',
        condition: null,
        privileges: PRIVILEGES_OF_A_ROLE,
        temporalConstraints: [],
      });
      const termsOf = (versions) => ({
        _id: TERMS_ID,
        active: true,
        versions,
      });

      /**
       * The three families that ran this table. `arrange` makes the tenant, `files` says which files a written name has
       * (`as` is the file name of the name, `stem` the same with a leading drive letter written as `%3A`, the form of a
       * folder), `refusal` is what the first line says about a name that leaves no name or a file name that another has.
       */
      const FAMILIES = [
        {
          family: 'internal roles',
          type: 'internal-roles',
          arrange: (values) =>
            tenant({
              internalRoles: [
                ...values.map((name, index) => roleNamed(`id-${index}`, name)),
                roleNamed('id-z', 'ok-role'),
              ],
            }),
          files: (as) => [`internal-roles/${as}.json`],
          others: ['internal-roles/ok-role.json'],
        },
        {
          family: 'terms and conditions (a version)',
          type: 'terms-and-conditions',
          arrange: (values) =>
            tenant({
              idmEntities: {
                [TERMS_ID]: termsOf(
                  values.map((name) => ({
                    version: name,
                    termsTranslations: { en: TEXT },
                  }))
                ),
              },
            }),
          files: (as, stem = as) => [`terms-conditions/${stem}/en.html`],
          whole: true,
        },
        {
          family: 'terms and conditions (a language)',
          type: 'terms-and-conditions',
          arrange: (values) =>
            tenant({
              idmEntities: {
                [TERMS_ID]: termsOf([
                  {
                    version: '1.0',
                    termsTranslations: Object.fromEntries(
                      values.map((language) => [language, TEXT])
                    ),
                  },
                ]),
              },
            }),
          files: (as) => [`terms-conditions/1.0/${as}.html`],
          whole: true,
        },
      ];

      // the pull writes into a folder three levels deep, with a decoy file at each level above it: whatever a name does, nothing
      // outside the folder of the type is created, changed or removed
      const TREE = 'a/b/tree';
      const DECOYS = ['a/b/DECOY.json', 'a/DECOY.json', 'DECOY.json'];
      const DECOY_TEXT = '{"decoy":true}';
      const withDecoys = () => {
        for (const decoy of DECOYS) writeFile(decoy, DECOY_TEXT);
      };
      const insideTree = () =>
        fs.existsSync(at(TREE)) ? normalized(listing(at(TREE))) : [];
      const outsideTree = () =>
        normalized(listing().filter((file) => !file.startsWith(`${TREE}/`)));
      const nothingOutside = () => {
        expect(outsideTree()).toEqual(normalized(DECOYS));
        for (const decoy of DECOYS) expect(read(decoy)).toBe(DECOY_TEXT);
      };

      describe.each(FAMILIES)(
        'pull $family: the names of a tenant',
        (family) => {
          const rows = NAMES.filter(
            (name) =>
              !(onWindows && WINDOWS_READS_OTHERWISE.includes(name.value))
          );

          it.each(rows.map((name) => [name.label, name]))(
            'a name that %s',
            async (_label, name) => {
              const values = valuesOf(name.value);
              const started = await family.arrange(values);
              withDecoys();

              const { code, stdout, stderr } = await pull(
                family.type,
                started,
                ['-D', at(TREE)]
              );

              expect(stdout).toBe('');
              nothingOutside();
              const written = insideTree();
              // nothing is written outside the folder of the type, and no part of a path is longer than 255 bytes
              for (const file of written) {
                expect(
                  file.startsWith(
                    `${family.type === 'internal-roles' ? 'internal-roles' : 'terms-conditions'}/`
                  )
                ).toBe(true);
                for (const part of file.split('/')) {
                  expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
                }
              }
              const wanted = (as) =>
                normalized(
                  family.files(as, as.replace(/^([A-Za-z]):/, '$1%3A'))
                );
              if (name.how === 'raw' || name.how === 'encoded') {
                expect(code).toBe(0);
                for (const file of wanted(
                  name.how === 'raw' ? name.value : name.as
                )) {
                  expect(written).toContain(file);
                }
              } else if (name.how === 'shortened') {
                expect(code).toBe(0);
                for (const file of wanted(SHORTENED[name.key])) {
                  expect(written).toContain(file);
                }
              } else if (name.how === 'distinct') {
                // two names that are not text are two names: each is written as U+FFFD and its own checksum
                expect(code).toBe(0);
                expect(stderr).not.toMatch(
                  /same file name|file name of another/
                );
                for (const value of values) {
                  for (const file of wanted(SURROGATE_NAMES[value])) {
                    expect(written).toContain(file);
                  }
                }
              } else if (name.how === 'noname') {
                expect(code).toBe(1);
                expect(stderr).toMatch(
                  /is not a name that a file can have|has no name that is a text|its name is missing/
                );
                if (family.whole) expect(written).toEqual([]);
                else expect(written).toEqual(normalized(family.others));
              } else {
                // two names that one file name stands for
                expect(code).toBe(1);
                expect(stderr).toMatch(
                  /would have the file name of another text|another object has the same file name/
                );
                if (family.whole) {
                  expect(written).toEqual([]);
                } else {
                  // the role whose id sorts first keeps the name
                  expect(written).toContain(
                    normalized(
                      family.files(name.pairAs?.[0] ?? valuesOf(name.value)[0])
                    )[0]
                  );
                }
              }
            },
            TIMEOUT
          );

          it.each(ORDINARY.map((value) => [value]))(
            'the name %j is written as it always was',
            async (value) => {
              const started = await family.arrange([value]);
              withDecoys();

              const { code } = await pull(family.type, started, [
                '-D',
                at(TREE),
              ]);

              expect(code).toBe(0);
              nothingOutside();
              const written = insideTree();
              for (const file of normalized(
                family.files(value, value.replace(/^([A-Za-z]):/, '$1%3A'))
              )) {
                expect(written).toContain(file);
              }
            },
            TIMEOUT
          );
        }
      );
    });

    describe('the steps of the three in config pull all, config pull all-static and config push all-static', () => {
      const GET_ENFORCED = `GET ${CSP_URL}/enforced`;
      const GET_REPORT_ONLY = `GET ${CSP_URL}/report-only`;
      const PUT_ENFORCED = `PUT ${CSP_URL}/enforced`;
      const PUT_REPORT_ONLY = `PUT ${CSP_URL}/report-only`;
      const GET_TERMS = `GET ${TERMS_URL}`;
      const PUT_TERMS = `PUT ${TERMS_URL}`;
      const GET_ROLES = `GET ${ROLE_URL}`;
      const ROLES_QUERY =
        '_queryFilter=true&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints';

      const TERMS_ENTITY = {
        _id: TERMS_ID,
        active: true,
        versions: [{ version: '0.1', termsTranslations: { en: 'Terms' } }],
      };
      const TERMS_JSON = {
        _id: TERMS_ID,
        active: true,
        versions: [
          {
            termsTranslations: { en: { file: '0.1/en.html' } },
            version: '0.1',
          },
        ],
      };
      const ROLE = {
        _id: '11111111-1111-1111-1111-111111111111',
        _rev: 'rev-1',
        name: 'auditor',
        description: 'Reads users',
        condition: null,
        privileges: [
          {
            path: 'managed/alpha_user',
            actions: ['*'],
            permissions: ['VIEW'],
            accessFlags: [],
          },
        ],
        temporalConstraints: [],
      };
      // a tenant that holds the three and answers an empty collection to every list that nothing else serves, so that the
      // other steps of an aggregate run through (most of them fail on this tenant, which is not what these rows look at)
      const EVERYTHING = {
        contentSecurityPolicy: CSP_TENANT,
        idmEntities: { [TERMS_ID]: TERMS_ENTITY },
        internalRoles: [ROLE],
        emptyCollections: true,
        realms: ['alpha', 'bravo'],
      };
      const FILES = {
        'csp/csp.json': CSP_TEXT,
        'terms-conditions/terms-conditions.json': jsonText(TERMS_JSON),
        'terms-conditions/0.1/en.html': 'Terms\n',
      };

      /** The names that the summary of an aggregate lists as failed steps. */
      const stepsFailed = (text) => {
        const lines = text.split('\n');
        const from = lines.findIndex((line) =>
          /^\d+ of \d+ steps? failed:$/.test(line)
        );
        if (from === -1) return [];
        const names = [];
        for (const line of lines.slice(from + 1)) {
          const match = line.match(/^ {2}- (\S+)$/);
          if (!match) break;
          names.push(match[1]);
        }
        return names;
      };
      /** Whether the requests that are asked for come in that order, with others between them. */
      const inOrder = (requests, wanted) => {
        let next = 0;
        for (const request of requests) {
          if (request === wanted[next]) next += 1;
        }
        return next === wanted.length;
      };
      const configFolder = (files = { 'x.txt': 'x' }) => {
        writeFiles(
          Object.fromEntries(
            Object.entries(files).map(([name, text]) => [`cfg/${name}`, text])
          )
        );
        return at('cfg');
      };
      const pullAll = (started, folder, extra = [], options) =>
        cli(
          ['config', 'pull', 'all', '-C', folder, '-D', at('out'), ...extra],
          started,
          options
        );
      const pullAllStatic = (started, extra = [], options) =>
        cli(
          ['config', 'pull', 'all-static', '-D', at('out'), ...extra],
          started,
          options
        );
      const pushAllStatic = (started, extra = [], options) =>
        cli(['config', 'push', 'all-static', '-y', ...extra], started, options);

      describe('pull all-static', () => {
        it(
          'a Cloud tenant: the csp step reads both policies and the terms step the entity, each writes its files, and neither is a failed step',
          async () => {
            const started = await tenant(EVERYTHING);

            const { code, stdout, stderr } = await pullAllStatic(started);

            // other steps fail against this tenant: that is not what is looked at
            expect(code).toBe(1);
            expect(stdout).toBe('');
            const requests = requestsOf(started);
            expect(
              inOrder(requests, [GET_ENFORCED, GET_REPORT_ONLY, GET_TERMS])
            ).toBe(true);
            expect(
              requests.filter((request) => request === GET_ENFORCED)
            ).toHaveLength(1);
            expect(
              requests.filter((request) => request === GET_TERMS)
            ).toHaveLength(1);
            // the internal roles are dynamic: no static list reads them
            expect(requests).not.toContain(GET_ROLES);
            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
            expect(read('out/terms-conditions/terms-conditions.json')).toBe(
              FILES['terms-conditions/terms-conditions.json']
            );
            expect(read('out/terms-conditions/0.1/en.html')).toBe('Terms\n');
            expect(
              listing(at('out')).filter((file) =>
                file.startsWith('internal-roles')
              )
            ).toEqual([]);
            const failed = stepsFailed(`${stdout}${stderr}`);
            expect(failed).not.toContain('csp');
            expect(failed).not.toContain('terms-and-conditions');
            expect(failed).not.toContain('internal-roles');
          },
          TIMEOUT
        );

        it(
          'the csp step reads no override file: an aggregate that has no config folder writes the policies as the tenant has them',
          async () => {
            const started = await tenant(EVERYTHING);
            writeFile(
              'csp-overrides.json',
              JSON.stringify({ enforced: { active: false } })
            );

            await pullAllStatic(started);

            expect(JSON.parse(read('out/csp/csp.json')).enforced.active).toBe(
              true
            );
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the enforced policy: the csp step fails, is named in the summary, and the terms are still written',
          async () => {
            const started = await tenant({
              ...EVERYTHING,
              failRequests: [{ method: 'GET', path: `${CSP_URL}/enforced` }],
            });

            const { code, stdout, stderr } = await pullAllStatic(started);

            expect(code).toBe(1);
            const text = `${stdout}${stderr}`;
            expect(text).toContain(
              'Error reading enforced content security policy'
            );
            expect(stepsFailed(text)).toContain('csp');
            expect(stepsFailed(text)).not.toContain('terms-and-conditions');
            expect(requestsOf(started)).toContain(GET_TERMS);
            expect(fs.existsSync(at('out/csp/csp.json'))).toBe(false);
            expect(read('out/terms-conditions/0.1/en.html')).toBe('Terms\n');
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the terms: the terms step fails, is named in the summary, and the policies are still written',
          async () => {
            const started = await tenant({
              ...EVERYTHING,
              failRequests: [{ method: 'GET', path: TERMS_URL }],
            });

            const { code, stdout, stderr } = await pullAllStatic(started);

            expect(code).toBe(1);
            const text = `${stdout}${stderr}`;
            expect(text).toContain(`Error reading config entity ${TERMS_ID}`);
            expect(stepsFailed(text)).toContain('terms-and-conditions');
            expect(stepsFailed(text)).not.toContain('csp');
            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
            expect(fs.existsSync(at('out/terms-conditions'))).toBe(false);
          },
          TIMEOUT
        );

        it(
          'a ForgeOps tenant: no csp step (not one request for the policies), and the terms are written',
          async () => {
            const started = await tenant({ ...EVERYTHING, forgeops: true });

            const { stdout, stderr } = await pullAllStatic(started, [], {
              forgeops: true,
            });

            const requests = requestsOf(started);
            expect(requests).toContain(GET_TERMS);
            expect(
              requests.filter((request) =>
                request.includes('content-security-policy')
              )
            ).toEqual([]);
            expect(fs.existsSync(at('out/csp'))).toBe(false);
            expect(read('out/terms-conditions/0.1/en.html')).toBe('Terms\n');
            expect(stepsFailed(`${stdout}${stderr}`)).not.toContain(
              'terms-and-conditions'
            );
          },
          TIMEOUT
        );
      });

      describe('pull all', () => {
        it(
          'a Cloud tenant: csp, internal roles and terms are read in that order, each writes its files, and none is a failed step',
          async () => {
            const started = await tenant(EVERYTHING);
            const folder = configFolder();

            const { code, stdout, stderr } = await pullAll(started, folder);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            const requests = requestsOf(started);
            expect(
              inOrder(requests, [
                GET_ENFORCED,
                GET_REPORT_ONLY,
                GET_ROLES,
                GET_TERMS,
              ])
            ).toBe(true);
            // the whole list of the roles, one read
            expect(
              queriesOf(started).filter(
                (query) =>
                  query.includes('/internal/role') || query === ROLES_QUERY
              )
            ).toEqual([ROLES_QUERY]);
            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
            expect(
              JSON.parse(read('out/internal-roles/auditor.json'))._id
            ).toBe(ROLE._id);
            expect(read('out/terms-conditions/0.1/en.html')).toBe('Terms\n');
            const failed = stepsFailed(`${stdout}${stderr}`);
            for (const step of [
              'csp',
              'internal-roles',
              'terms-and-conditions',
            ]) {
              expect(failed).not.toContain(step);
            }
          },
          TIMEOUT
        );

        it(
          'the csp step merges csp-overrides.json of the config folder over the policies',
          async () => {
            const started = await tenant(EVERYTHING);
            const folder = configFolder({
              'csp-overrides.json': JSON.stringify({
                enforced: {
                  directives: {
                    'script-src': ['https://override.example.com'],
                  },
                },
                'report-only': { active: { $bool: '${CSP_REPORT_ONLY}' } },
              }),
            });

            await pullAll(started, folder);

            const written = JSON.parse(read('out/csp/csp.json'));
            expect(written.enforced.directives['script-src']).toEqual([
              'https://override.example.com',
              'https://cdn.example.com',
            ]);
            expect(written['report-only'].active).toEqual({
              $bool: '${CSP_REPORT_ONLY}',
            });
          },
          TIMEOUT
        );

        it(
          'a config folder without csp-overrides.json: the policies as the tenant has them',
          async () => {
            const started = await tenant(EVERYTHING);
            const folder = configFolder();

            await pullAll(started, folder);

            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
          },
          TIMEOUT
        );

        it(
          'a csp-overrides.json that is not JSON: no policy is read, the csp step fails and is named, nothing is written for it, the roles and the terms are written',
          async () => {
            const started = await tenant(EVERYTHING);
            const folder = configFolder({ 'csp-overrides.json': 'not json' });

            const { code, stdout, stderr } = await pullAll(started, folder);

            expect(code).toBe(1);
            const text = `${stdout}${stderr}`;
            expect(stepsFailed(text)).toContain('csp');
            expect(requestsOf(started)).not.toContain(GET_ENFORCED);
            expect(requestsOf(started)).not.toContain(GET_REPORT_ONLY);
            expect(fs.existsSync(at('out/csp/csp.json'))).toBe(false);
            expect(fs.existsSync(at('out/internal-roles/auditor.json'))).toBe(
              true
            );
            expect(
              fs.existsSync(at('out/terms-conditions/terms-conditions.json'))
            ).toBe(true);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the list of the roles: the internal-roles step fails and is named, and the policies and the terms are written',
          async () => {
            const started = await tenant({
              ...EVERYTHING,
              failRequests: [{ method: 'GET', path: ROLE_URL }],
            });
            const folder = configFolder();

            const { code, stdout, stderr } = await pullAll(started, folder);

            expect(code).toBe(1);
            const text = `${stdout}${stderr}`;
            expect(text).toContain('Error reading internal roles');
            expect(stepsFailed(text)).toContain('internal-roles');
            expect(stepsFailed(text)).not.toContain('csp');
            expect(stepsFailed(text)).not.toContain('terms-and-conditions');
            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
            expect(fs.existsSync(at('out/internal-roles'))).toBe(false);
          },
          TIMEOUT
        );

        it(
          '--allow-failures keeps the exit code at 0 and still names the failed steps, and the three still write their files',
          async () => {
            const started = await tenant(EVERYTHING);
            const folder = configFolder();

            const { code, stdout, stderr } = await pullAll(started, folder, [
              '--allow-failures',
            ]);

            expect(code).toBe(0);
            const text = `${stdout}${stderr}`;
            expect(text).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(stepsFailed(text).length).toBeGreaterThan(0);
            expect(read('out/csp/csp.json')).toBe(CSP_TEXT);
            expect(fs.existsSync(at('out/internal-roles/auditor.json'))).toBe(
              true
            );
          },
          TIMEOUT
        );

        it(
          'a ForgeOps tenant: no csp step, the internal roles and the terms are written',
          async () => {
            const started = await tenant({ ...EVERYTHING, forgeops: true });
            const folder = configFolder();

            const { stdout, stderr } = await pullAll(started, folder, [], {
              forgeops: true,
            });

            const requests = requestsOf(started);
            expect(inOrder(requests, [GET_ROLES, GET_TERMS])).toBe(true);
            expect(
              requests.filter((request) =>
                request.includes('content-security-policy')
              )
            ).toEqual([]);
            expect(fs.existsSync(at('out/csp'))).toBe(false);
            expect(fs.existsSync(at('out/internal-roles/auditor.json'))).toBe(
              true
            );
            expect(read('out/terms-conditions/0.1/en.html')).toBe('Terms\n');
            const failed = stepsFailed(`${stdout}${stderr}`);
            expect(failed).not.toContain('internal-roles');
            expect(failed).not.toContain('terms-and-conditions');
          },
          TIMEOUT
        );
      });

      describe('push all-static', () => {
        const POLICIES = {
          enforced: { active: true, directives: {} },
          'report-only': { active: false, directives: {} },
        };
        const policyFiles = { 'csp/csp.json': JSON.stringify(POLICIES) };
        const termsFiles = {
          'terms-conditions/terms-conditions.json': JSON.stringify(TERMS_JSON),
          'terms-conditions/0.1/en.html': 'Terms',
        };

        it(
          'a Cloud tree with only the policies writes the enforced and then the report-only policy, and says that the terms are not there',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: {},
              idmEntities: {},
            });
            writeFiles(policyFiles);

            const { code, stdout, stderr } = await pushAllStatic(started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
            expect(bodiesOf(started)).toEqual([
              JSON.stringify(POLICIES.enforced),
              JSON.stringify(POLICIES['report-only']),
            ]);
            expect(stderr).toContain(
              "Skipping terms-and-conditions: 'terms-conditions/terms-conditions.json' not found in '.'."
            );
            expect(stderr).not.toContain('Skipping csp');
            expect(stepsFailed(stderr)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a Cloud tree with the policies and the terms writes the policies first and then the terms',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: {},
              idmEntities: {},
            });
            writeFiles({ ...policyFiles, ...termsFiles });

            const { code, stdout } = await pushAllStatic(started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
              PUT_TERMS,
            ]);
            expect(jsonOf(started)[2].versions[0].termsTranslations.en).toBe(
              'Terms'
            );
          },
          TIMEOUT
        );

        it(
          'a Cloud tree with only the terms writes the entity, and says that the policies are not there',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: {},
              idmEntities: {},
            });
            writeFiles(termsFiles);

            const { code, stderr } = await pushAllStatic(started);

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([PUT_TERMS]);
            expect(stderr).toContain(
              "Skipping csp: 'csp/csp.json' not found in '.'."
            );
          },
          TIMEOUT
        );

        it(
          'a ForgeOps tree with only the terms writes the entity, and a ForgeOps tree has no csp step at all',
          async () => {
            const started = await tenant({ idmEntities: {}, forgeops: true });
            writeFiles(termsFiles);

            const { code, stderr } = await pushAllStatic(started, [], {
              forgeops: true,
            });

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([PUT_TERMS]);
            expect(stderr).not.toContain('csp');
          },
          TIMEOUT
        );

        it(
          'a ForgeOps tree with only the policies: the folder is not one of the static folders of that deployment, nothing is sent',
          async () => {
            const started = await tenant({ idmEntities: {}, forgeops: true });
            writeFiles(policyFiles);

            const { code, stdout, stderr } = await pushAllStatic(started, [], {
              forgeops: true,
            });

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr).at(-1)).toBe(
              "Nothing to push: none of the static configuration folders was found in '.'."
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a tree with only the internal roles: they are not static, nothing is sent',
          async () => {
            const started = await tenant({
              internalRoles: [],
              idmEntities: {},
            });
            writeFile('internal-roles/a.json', JSON.stringify(roleSent()));

            const { code, stdout, stderr } = await pushAllStatic(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr).at(-1)).toBe(
              "Nothing to push: none of the static configuration folders was found in '.'."
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the report-only policy: the step csp fails and is named, both writes were sent, --allow-failures keeps the exit code at 0',
          async () => {
            const started = await tenant({
              contentSecurityPolicy: {},
              failRequests: [{ method: 'PUT', path: `${CSP_URL}/report-only` }],
            });
            writeFiles(policyFiles);

            const failed = await pushAllStatic(started);
            const allowed = await pushAllStatic(started, ['--allow-failures']);

            expect(failed.code).toBe(1);
            expect(stepsFailed(failed.stderr)).toEqual(['csp']);
            expect(failed.stderr).toContain('1 of 2 policies failed:');
            expect(failed.stderr).toContain('1 of 1 step failed:');
            expect(allowed.code).toBe(0);
            expect(allowed.stderr).toContain('1 of 1 step failed:');
            expect(allowed.stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(requestsOf(started)).toEqual([
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
              PUT_ENFORCED,
              PUT_REPORT_ONLY,
            ]);
          },
          TIMEOUT
        );

        it(
          'a policies file that is not JSON fails the step csp: nothing is sent',
          async () => {
            const started = await tenant({ contentSecurityPolicy: {} });
            writeFile('csp/csp.json', 'not json');

            const { code, stderr } = await pushAllStatic(started);

            expect(code).toBe(1);
            expect(stderr).toContain('Error parsing JSON from csp/csp.json');
            expect(stepsFailed(stderr)).toEqual(['csp']);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a text of the terms that is not there fails the step terms-and-conditions: nothing is sent, --allow-failures keeps the exit code at 0',
          async () => {
            const started = await tenant({ idmEntities: {} });
            writeFile(
              'terms-conditions/terms-conditions.json',
              JSON.stringify(TERMS_JSON)
            );

            const failed = await pushAllStatic(started);
            const allowed = await pushAllStatic(started, ['--allow-failures']);

            expect(failed.code).toBe(1);
            expect(failed.stderr).toContain(
              'The file of the text "en" of the version "0.1" does not exist.'
            );
            expect(stepsFailed(failed.stderr)).toEqual([
              'terms-and-conditions',
            ]);
            expect(allowed.code).toBe(0);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'the tenant refuses the terms: the step terms-and-conditions fails and is named, --allow-failures keeps the exit code at 0',
          async () => {
            const started = await tenant({
              idmEntities: {},
              failRequests: [{ method: 'PUT', path: TERMS_URL }],
            });
            writeFiles(termsFiles);

            const failed = await pushAllStatic(started);
            const allowed = await pushAllStatic(started, ['--allow-failures']);

            expect(failed.code).toBe(1);
            expect(stepsFailed(failed.stderr)).toEqual([
              'terms-and-conditions',
            ]);
            expect(allowed.code).toBe(0);
            expect(allowed.stderr).toContain('1 of 1 step failed:');
            expect(requestsOf(started)).toEqual([PUT_TERMS, PUT_TERMS]);
          },
          TIMEOUT
        );
      });

      /** A role as a file of the internal roles holds it. */
      function roleSent() {
        return { _id: 'id-1', name: 'one', privileges: ROLE.privileges };
      }
    });
  }
);
