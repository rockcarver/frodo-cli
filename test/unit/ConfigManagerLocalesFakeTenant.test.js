import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';
import { ignoresCase } from './FsFileSetFixtures.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `frodo config pull locales` and `frodo config push locales`, the REAL CLI of this checkout against a fake AM
 * (test/utils/FakeAm.mjs, in a separate process), through the real library. The log of the requests that the tenant
 * received and the bytes of the files say what the two commands do: the first part of this file is the
 * characterization of the UI locales, written before the commands moved onto the file-set functions of the
 * library, so that the move is measured against the behaviour and not against the code. The second part, "what the
 * move onto the library changed", holds the rows that the move changes on purpose (each is in MIGRATION.md) and the
 * rows for the findings of a pull, which the commands of the first list type are the first to meet; every row of the
 * first part was green on the code before the move.
 *
 * Pull: one read of the list `GET /openidm/config?_queryFilter=_id sw 'uilocale'` and nothing else, one file
 * `locales/<name>.json` for each locale below the working directory (`-D`), which is made when it is missing (the keys in
 * order, a final newline, no modified properties, `_rev` kept); a file that is already there is replaced and no other
 * file is touched. Push: one write `PUT /openidm/config/uilocale/<name>` for each file, with the body of the file. A
 * locale can be named (`-i`, `-n`): then only its file is written and only its entity is sent. A failure is exit code
 * 1, one summary of the locales that failed, and `--allow-failures` keeps the exit code at 0.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory keep it away from real
 * profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const itWhenNotRoot =
  typeof process.getuid === 'function' && process.getuid() === 0 ? it.skip : it;

// the rows about a name under another spelling need a disk that ignores case (the default disk of macOS and Windows)
const itOnCaseFoldingDisk = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-locales-probe-'));
  try {
    return ignoresCase(folder) ? it : it.skip;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
})();

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const ALIAS_NOTICE =
  "'config-manager' is now called 'config'. The old name still works and will be removed in a future major release.\n";
const EXPERIMENTAL_PULL =
  "Experimental feature in use: 'frodo config pull locales'. This feature may change without notice.\n";
const EXPERIMENTAL_PUSH =
  "Experimental feature in use: 'frodo config push locales'. This feature may change without notice.\n";

/** The requests of a login and a logout: what a run sends before and after its own work. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const GET_LIST = 'GET /openidm/config';
const put = (name) => `PUT /openidm/config/uilocale/${name}`;

/** What the tenant holds: the keys out of order, a `_rev`, modified properties and text in three languages. */
const FR = {
  zeta: { b: 'B', a: 'À' },
  title: 'Bonjour le monde',
  alpha: [{ z: 1, a: 2 }],
  lastModifiedDate: '2026-01-01T00:00:00.000Z',
  modifiedDate: '2026-01-02',
  _rev: '00000000-0000-0000-0000-000000000042',
  _id: 'uilocale/fr',
};
const KO = { title: '안녕하세요', aa: 1, _id: 'uilocale/ko' };
const EN = { title: 'Hello', list: [1, true, null], _id: 'uilocale/en-US' };
const TENANT = {
  'uilocale/fr': FR,
  'uilocale/ko': KO,
  'uilocale/en-US': EN,
};

/** What a pull writes of each, byte for byte: the keys in order at every depth, `_rev` kept, no modified property. */
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
const FR_FILE = {
  _id: 'uilocale/fr',
  _rev: '00000000-0000-0000-0000-000000000042',
  alpha: [{ a: 2, z: 1 }],
  title: 'Bonjour le monde',
  zeta: { a: 'À', b: 'B' },
};
const KO_FILE = { _id: 'uilocale/ko', aa: 1, title: '안녕하세요' };
const EN_FILE = {
  _id: 'uilocale/en-US',
  list: [1, true, null],
  title: 'Hello',
};
const FILES = {
  'locales/en-US.json': jsonText(EN_FILE),
  'locales/fr.json': jsonText(FR_FILE),
  'locales/ko.json': jsonText(KO_FILE),
};

/** The files of a push: one for each of three locales. */
const pushed = (name, title) => ({ _id: `uilocale/${name}`, title });
const PUSH_FILES = {
  'locales/en-US.json': jsonText(pushed('en-US', 'Hi')),
  'locales/fr.json': jsonText(pushed('fr', 'Bonjour')),
  'locales/ko.json': jsonText(pushed('ko', '안녕')),
};

suite(
  'config pull locales and config push locales against a fake tenant',
  () => {
    let home;
    let work;
    let fakes;
    let counter;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-locales-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-locales-work-'));
      fakes = [];
      counter = 0;
    });

    afterEach(() => {
      for (const { fake } of fakes) fake.stop();
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Starts a fake tenant that holds the config entities (by config id) and whose log is a file of its own. */
    async function tenant({ entities = TENANT, failRequests } = {}) {
      counter += 1;
      const record = path.join(home, `requests-${counter}.jsonl`);
      const fake = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        idmEntities: structuredClone(entities),
        ...(failRequests ? { failRequests } : {}),
      });
      const started = { fake, record };
      fakes.push(started);
      return started;
    }

    /** Runs the CLI once against a tenant, without a terminal. */
    function cli(args, { fake }, { env = {}, cwd = work } = {}) {
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            args[0],
            args[1],
            args[2],
            `http://127.0.0.1:${fake.port}/am`,
            '--type',
            'cloud',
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
              FRODO_SA_ID: 'test-account',
              FRODO_SA_JWK: serviceAccountJwk,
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

    const pull = (started, extra = [], options) =>
      cli(['config', 'pull', 'locales', ...extra], started, options);
    const push = (started, extra = [], options) =>
      cli(['config', 'push', 'locales', ...extra], started, options);
    const pushAllStatic = (started, extra = [], options) =>
      cli(['config', 'push', 'all-static', ...extra], started, options);

    /** Every request of a run besides the login and the logout, as `METHOD path`, in the order the tenant got them. */
    const requestsOf = ({ record }) =>
      readRequests(record)
        .filter(({ url }) => !LOGIN.test(url))
        .map(
          ({ method, url }) =>
            `${method} ${decodeURIComponent(url.split('?')[0])}`
        );
    /** The same without the order of the writes: the files of a push may be read in the order of the directory. */
    const requestsSorted = (started) => requestsOf(started).sort();
    /** The queries of the reads of the list, as the tenant got them. */
    const queriesOf = ({ record }) =>
      readRequests(record)
        .filter(({ method, url }) => method === 'GET' && !LOGIN.test(url))
        .map(({ url }) => decodeURIComponent(url.split('?')[1] ?? ''));
    /** The bodies of the writes, in the order the tenant got them. */
    const bodiesOf = ({ record }) =>
      readRequests(record)
        .filter(({ method, url }) => method === 'PUT' && !LOGIN.test(url))
        .map(({ body }) => JSON.parse(body));
    const bodiesSorted = (started) =>
      bodiesOf(started).sort((a, b) => (a._id < b._id ? -1 : 1));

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
    const lines = (text) => text.split('\n').slice(0, -1);
    /** The lines of a run without the line that says that the feature is experimental. */
    const linesOf = (stderr) => lines(stderr).slice(1);
    const hasControlOrFormat = (text) => /[\p{Cc}\p{Cf}]/u.test(text);

    describe('pull', () => {
      it(
        'reads the list once, writes one file for each locale byte for byte, and says nothing else',
        async () => {
          const started = await tenant();

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(EXPERIMENTAL_PULL);
          expect(requestsOf(started)).toEqual([GET_LIST]);
          expect(queriesOf(started)).toEqual([
            "_queryFilter=_id sw 'uilocale'",
          ]);
          for (const [relative, text] of Object.entries(FILES)) {
            expect(read(relative)).toBe(text);
          }
          // nothing else is made: no other file, no temporary file left behind
          expect(listing()).toEqual(Object.keys(FILES));
        },
        TIMEOUT
      );

      it(
        'through the old name config-manager does the same and adds the notice',
        async () => {
          const started = await tenant();

          const { code, stdout, stderr } = await cli(
            ['config-manager', 'pull', 'locales'],
            started
          );

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(ALIAS_NOTICE + EXPERIMENTAL_PULL);
          expect(requestsOf(started)).toEqual([GET_LIST]);
          expect(listing()).toEqual(Object.keys(FILES));
        },
        TIMEOUT
      );

      it(
        'writes below the working directory that -D names, and makes it when it is missing',
        async () => {
          const started = await tenant();
          const target = path.join(work, 'deep', 'er');

          const { code } = await pull(started, ['-D', target]);

          expect(code).toBe(0);
          expect(read('locales/fr.json', target)).toBe(
            FILES['locales/fr.json']
          );
          expect(listing()).toEqual(
            Object.keys(FILES).map((file) => `deep/er/${file}`)
          );
        },
        TIMEOUT
      );

      it(
        'replaces the file that is there, and leaves every other file of the folder alone',
        async () => {
          const started = await tenant();
          writeFile('locales/fr.json', '{"old":true}');
          writeFile('locales/old.json', '{"keep":1}');
          writeFile('unrelated.txt', 'unrelated');

          const { code } = await pull(started);

          expect(code).toBe(0);
          expect(read('locales/fr.json')).toBe(FILES['locales/fr.json']);
          expect(read('locales/old.json')).toBe('{"keep":1}');
          expect(read('unrelated.txt')).toBe('unrelated');
          expect(listing()).toEqual(
            [...Object.keys(FILES), 'locales/old.json', 'unrelated.txt'].sort()
          );
        },
        TIMEOUT
      );

      it(
        'with --verbose says what it does on stderr, and still nothing on stdout',
        async () => {
          const started = await tenant();

          const { code, stdout, stderr } = await pull(started, ['--verbose']);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          // the line of the command comes after the login and is the last
          expect(stderr).toMatch(/\nExporting locales\.\.\.\n$/);
          expect(count(stderr, 'Exporting locales...')).toBe(1);
          expect(listing()).toEqual(Object.keys(FILES));
        },
        TIMEOUT
      );

      it(
        'twice writes the same bytes',
        async () => {
          const started = await tenant();

          const first = await pull(started);
          const bytes = Object.keys(FILES).map((file) => read(file));
          const second = await pull(started);

          expect([first.code, second.code]).toEqual([0, 0]);
          expect(Object.keys(FILES).map((file) => read(file))).toEqual(bytes);
          expect(requestsOf(started)).toEqual([GET_LIST, GET_LIST]);
          expect(listing()).toEqual(Object.keys(FILES));
        },
        TIMEOUT
      );

      it(
        'never writes a value for a placeholder: a variable of the process and of -E stay out of the files',
        async () => {
          const marker = 'PULL-MARKER-4c1e-0123456789';
          const started = await tenant({
            entities: { 'uilocale/fr': { _id: 'uilocale/fr', note: 'plain' } },
          });

          const { code } = await pull(started, ['-E', `LOC_NAME=${marker}`], {
            env: { LOC_NAME: marker },
          });

          expect(code).toBe(0);
          expect(read('locales/fr.json')).not.toContain(marker);
        },
        TIMEOUT
      );
    });

    describe('pull: naming a locale', () => {
      it.each([
        ['-i fr', ['-i', 'fr']],
        ['--locale-id fr', ['--locale-id', 'fr']],
        ['--locale-id=fr', ['--locale-id=fr']],
        ['-n fr', ['-n', 'fr']],
        ['--name fr', ['--name', 'fr']],
        ['--name=fr', ['--name=fr']],
      ])(
        '%s: one read of the list, and only the file of that locale',
        async (_spelling, extra) => {
          const started = await tenant();

          const { code, stdout, stderr } = await pull(started, extra);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(EXPERIMENTAL_PULL);
          expect(requestsOf(started)).toEqual([GET_LIST]);
          expect(read('locales/fr.json')).toBe(FILES['locales/fr.json']);
          expect(listing()).toEqual(['locales/fr.json']);
        },
        TIMEOUT
      );

      it(
        'a locale that the tenant does not have is exit code 1 with one plain line, and nothing is written',
        async () => {
          const started = await tenant();

          const { code, stdout, stderr } = await pull(started, ['-n', 'zzz']);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toBe(EXPERIMENTAL_PULL + "Locale 'zzz' not found.\n");
          expect(requestsOf(started)).toEqual([GET_LIST]);
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('pull: a failure is exit code 1 with no stack', () => {
      it.each([
        ['', []],
        [' and --allow-failures says nothing to it', ['--allow-failures']],
      ])(
        'the tenant refuses the list%s: the header, the status, nothing written',
        async (_label, extra) => {
          const started = await tenant({
            failRequests: [{ method: 'GET', path: '/openidm/config' }],
          });

          const { code, stdout, stderr } = await pull(started, extra);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(count(stderr, 'Error exporting locales')).toBe(1);
          expect(stderr).toContain('Status: 500');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([GET_LIST]);
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a file where the folder belongs: every locale fails, one summary says so, and --allow-failures keeps the exit code at 0',
        async () => {
          const started = await tenant();
          writeFile('locales', 'not a folder');

          const failed = await pull(started);
          const allowed = await pull(started, ['--allow-failures']);

          expect(failed.code).toBe(1);
          expect(failed.stdout).toBe('');
          expect(failed.stderr).toContain('3 of 3 locales failed:');
          noStack(failed.stderr);
          expect(allowed.code).toBe(0);
          expect(allowed.stderr).toContain('3 of 3 locales failed:');
          expect(allowed.stderr).toContain(
            'The exit code stays 0 because --allow-failures was given.'
          );
          expect(read('locales')).toBe('not a folder');
        },
        TIMEOUT
      );

      it(
        'a folder where one file belongs: that locale fails, the others are written, and the summary counts one of three',
        async () => {
          const started = await tenant();
          fs.mkdirSync(at('locales/fr.json'), { recursive: true });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toContain('1 of 3 locales failed:');
          noStack(stderr);
          expect(read('locales/ko.json')).toBe(FILES['locales/ko.json']);
          expect(read('locales/en-US.json')).toBe(FILES['locales/en-US.json']);
          expect(fs.statSync(at('locales/fr.json')).isDirectory()).toBe(true);
        },
        TIMEOUT
      );

      it(
        'the working directory is a file: exit code 1, nothing is replaced',
        async () => {
          const started = await tenant();
          writeFile('a-file', 'x');

          const { code, stdout, stderr } = await pull(started, [
            '-D',
            at('a-file'),
          ]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          noStack(stderr);
          expect(read('a-file')).toBe('x');
        },
        TIMEOUT
      );

      itWhenNotRoot(
        'a folder that cannot be made: every locale fails, one summary says so',
        async () => {
          const started = await tenant();
          const locked = at('locked');
          fs.mkdirSync(locked);
          fs.chmodSync(locked, 0o555);

          try {
            const { code, stdout, stderr } = await pull(started, [
              '-D',
              locked,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain('3 of 3 locales failed:');
            noStack(stderr);
            expect(fs.readdirSync(locked)).toEqual([]);
          } finally {
            fs.chmodSync(locked, 0o755);
          }
        },
        TIMEOUT
      );
    });

    describe('push', () => {
      it(
        'sends one write for each file with its body, and says only that it is updating',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locales\n`);
          expect(requestsSorted(started)).toEqual([
            put('en-US'),
            put('fr'),
            put('ko'),
          ]);
          expect(bodiesSorted(started)).toEqual([
            pushed('en-US', 'Hi'),
            pushed('fr', 'Bonjour'),
            pushed('ko', '안녕'),
          ]);
          // the push does not change the folder
          expect(listing()).toEqual(Object.keys(PUSH_FILES));
          for (const [relative, text] of Object.entries(PUSH_FILES)) {
            expect(read(relative)).toBe(text);
          }
        },
        TIMEOUT
      );

      it(
        'through the old name config-manager does the same and adds the notice',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await cli(
            ['config-manager', 'push', 'locales'],
            started
          );

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(
            `${ALIAS_NOTICE}${EXPERIMENTAL_PUSH}Updating locales\n`
          );
          expect(requestsSorted(started)).toEqual([
            put('en-US'),
            put('fr'),
            put('ko'),
          ]);
        },
        TIMEOUT
      );

      it(
        'reads the folder that -D names',
        async () => {
          const started = await tenant({ entities: {} });
          const source = at('elsewhere');
          writeFiles(PUSH_FILES, source);

          const { code } = await push(started, ['-D', source]);

          expect(code).toBe(0);
          expect(requestsSorted(started)).toEqual([
            put('en-US'),
            put('fr'),
            put('ko'),
          ]);
        },
        TIMEOUT
      );

      it(
        'reads only the folder locales: a file beside it with another id sends nothing',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);
          writeFile('other/x.json', '{"_id":"managed","a":1}');
          writeFile('x.json', '{"_id":"managed","a":1}');

          const { code } = await push(started);

          expect(code).toBe(0);
          expect(requestsSorted(started)).toEqual([
            put('en-US'),
            put('fr'),
            put('ko'),
          ]);
        },
        TIMEOUT
      );

      it(
        'pull, push, pull: the second pull writes the bytes of the first, and the tenant holds what it held',
        async () => {
          const started = await tenant();

          const first = await pull(started);
          const bytes = Object.keys(FILES).map((file) => read(file));
          const pushedRun = await push(started);
          const second = await pull(started);

          expect([first.code, pushedRun.code, second.code]).toEqual([0, 0, 0]);
          expect(Object.keys(FILES).map((file) => read(file))).toEqual(bytes);
          expect(bytes).toEqual(Object.values(FILES));
          expect(requestsSorted(started)).toEqual(
            [GET_LIST, GET_LIST, put('en-US'), put('fr'), put('ko')].sort()
          );
          // what was pushed is what the tenant gave, as the files hold it
          expect(bodiesSorted(started)).toEqual([EN_FILE, FR_FILE, KO_FILE]);
        },
        TIMEOUT
      );

      it(
        'fills a placeholder from -E, from --env-file and from the environment of the process',
        async () => {
          const started = await tenant({ entities: {} });
          writeFile(
            'locales/fr.json',
            jsonText({
              _id: 'uilocale/fr',
              fromFlag: '${LOC_FLAG}',
              fromFile: '${LOC_FILE}',
              fromProcess: '${LOC_PROCESS}',
            })
          );
          writeFile('values.env', 'LOC_FILE=file-value\n');

          const { code } = await push(
            started,
            ['-E', 'LOC_FLAG=flag-value', '--env-file', at('values.env')],
            { env: { LOC_PROCESS: 'process-value' } }
          );

          expect(code).toBe(0);
          expect(bodiesOf(started)).toEqual([
            {
              _id: 'uilocale/fr',
              fromFlag: 'flag-value',
              fromFile: 'file-value',
              fromProcess: 'process-value',
            },
          ]);
        },
        TIMEOUT
      );

      it(
        'with --verbose says what it does on stderr, and still nothing on stdout',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await push(started, ['--verbose']);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toMatch(
            /\nImporting config entity locales\nUpdating locales\n$/
          );
          expect(count(stderr, 'Importing config entity locales')).toBe(1);
          expect(requestsSorted(started)).toHaveLength(3);
        },
        TIMEOUT
      );
    });

    describe('push: naming a locale', () => {
      it.each([
        ['-i fr', ['-i', 'fr']],
        ['--locale-id fr', ['--locale-id', 'fr']],
        ['--locale-id=fr', ['--locale-id=fr']],
        ['-n fr', ['-n', 'fr']],
        ['--name fr', ['--name', 'fr']],
        ['--name=fr', ['--name=fr']],
      ])(
        '%s: one write, the body of that file, and the line that says which locale',
        async (_spelling, extra) => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await push(started, extra);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locale fr\n`);
          expect(requestsOf(started)).toEqual([put('fr')]);
          expect(bodiesOf(started)).toEqual([pushed('fr', 'Bonjour')]);
        },
        TIMEOUT
      );

      it(
        'the locale is found by the id in the file, not by the name of the file',
        async () => {
          const started = await tenant({ entities: {} });
          writeFile('locales/anything.json', jsonText(pushed('fr', 'Salut')));
          writeFile('locales/fr.json', jsonText(pushed('ko', 'x')));

          const { code } = await push(started, ['-n', 'fr']);

          expect(code).toBe(0);
          expect(requestsOf(started)).toEqual([put('fr')]);
          expect(bodiesOf(started)).toEqual([pushed('fr', 'Salut')]);
        },
        TIMEOUT
      );

      it(
        'a file with another id, or with none, is skipped, and the run still succeeds',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);
          writeFile('locales/x.json', '{"_id":"access","a":1}');
          writeFile('locales/y.json', '{"a":1}');

          const { code, stderr } = await push(started, ['-n', 'fr']);

          expect(code).toBe(0);
          expect(stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locale fr\n`);
          expect(requestsOf(started)).toEqual([put('fr')]);
        },
        TIMEOUT
      );

      it(
        'a locale that has no file is exit code 1 with one plain line, and nothing is sent',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await push(started, [
            '-n',
            'zzz',
            '-D',
            work,
          ]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toBe(
            `${EXPERIMENTAL_PUSH}Updating locale zzz\nLocale 'zzz' not found in ${work}/locales\n`
          );
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it.each(['.', '..'])(
        'a locale named %s is refused before anything is sent: an id or a name is not a path',
        async (name) => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);

          const { code, stdout, stderr } = await push(started, ['-n', name]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toContain('Error importing locales');
          expect(stderr).toContain(
            'does not name an object: an id or a name is not a path'
          );
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a file next to the named one that is not JSON still fails the run, and the named locale is sent',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);
          writeFile('locales/bad.json', 'this is not json');

          const { code, stderr } = await push(started, ['-n', 'fr']);

          expect(code).toBe(1);
          expect(stderr).toContain('1 of 2 locales failed:');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([put('fr')]);
        },
        TIMEOUT
      );
    });

    describe('push: a failure is exit code 1 with no stack', () => {
      it(
        'the folder locales is not there: one plain line, nothing is sent, and --allow-failures does not change it',
        async () => {
          const started = await tenant({ entities: {} });

          const failed = await push(started, ['-D', work]);
          const allowed = await push(started, ['-D', work, '--allow-failures']);

          for (const { code, stdout, stderr } of [failed, allowed]) {
            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toBe(
              `${EXPERIMENTAL_PUSH}Updating locales\nLocales folder not found: ${work}/locales\n`
            );
          }
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'the tenant refuses one write: the others are sent, one summary names the failed one, and --allow-failures keeps the exit code at 0',
        async () => {
          const started = await tenant({
            entities: {},
            failRequests: [
              { method: 'PUT', path: '/openidm/config/uilocale/ko' },
            ],
          });
          writeFiles(PUSH_FILES);

          const failed = await push(started);
          const allowed = await push(started, ['--allow-failures']);

          expect(failed.code).toBe(1);
          expect(failed.stdout).toBe('');
          expect(failed.stderr).toContain('1 of 3 locales failed:');
          expect(failed.stderr).toContain('Status: 500');
          noStack(failed.stderr);
          expect(allowed.code).toBe(0);
          expect(allowed.stderr).toContain('1 of 3 locales failed:');
          expect(allowed.stderr).toContain(
            'The exit code stays 0 because --allow-failures was given.'
          );
          // every file was sent both times, the one that fails too
          expect(requestsSorted(started)).toEqual(
            [put('en-US'), put('fr'), put('ko')]
              .flatMap((one) => [one, one])
              .sort()
          );
        },
        TIMEOUT
      );

      it(
        'a file that is not JSON is one failed locale, and the others are sent',
        async () => {
          const started = await tenant({ entities: {} });
          writeFiles(PUSH_FILES);
          writeFile('locales/bad.json', 'this is not json');

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toContain('1 of 4 locales failed:');
          noStack(stderr);
          expect(requestsSorted(started)).toEqual([
            put('en-US'),
            put('fr'),
            put('ko'),
          ]);
        },
        TIMEOUT
      );

      it(
        'no file can be parsed: every one is a failed locale, nothing is sent, and --allow-failures keeps the exit code at 0',
        async () => {
          const started = await tenant({ entities: {} });
          for (const name of ['a', 'b', 'c']) {
            writeFile(`locales/${name}.json`, '{ not json');
          }

          const failed = await push(started);
          const allowed = await push(started, ['--allow-failures']);

          expect(failed.code).toBe(1);
          expect(failed.stderr).toContain('3 of 3 locales failed:');
          expect(allowed.code).toBe(0);
          expect(allowed.stderr).toContain('3 of 3 locales failed:');
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      // changed with frodo-lib 5.0.0-90: before, a file whose id a placeholder made was refused
      it(
        'a placeholder makes the id of a locale: the locale of the filled id is written',
        async () => {
          const started = await tenant({ entities: {} });
          writeFile('locales/fr.json', '{"_id":"uilocale/${LOC}","a":1}');

          const { code, stderr } = await push(started, ['-E', 'LOC=fr-zion']);

          expect(code).toBe(0);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([put('fr-zion')]);
        },
        TIMEOUT
      );

      it(
        'a placeholder has no value: that file is a failed locale, and nothing is sent for it',
        async () => {
          const started = await tenant({ entities: {} });
          writeFile(
            'locales/fr.json',
            '{"_id":"uilocale/fr","a":"${LOC_NO_VALUE}"}'
          );

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toContain('LOC_NO_VALUE');
          expect(stderr).toContain('1 of 1 locale failed:');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'the folder locales is a file: the push cannot read what there is to do, and --allow-failures does not change it',
        async () => {
          const started = await tenant({ entities: {} });
          writeFile('locales', 'not a folder');

          const failed = await push(started);
          const allowed = await push(started, ['--allow-failures']);

          for (const { code, stdout, stderr } of [failed, allowed]) {
            expect(code).toBe(1);
            expect(stdout).toBe('');
            noStack(stderr);
            expect(stderr).not.toContain('of 1 locale failed');
          }
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'the value of a placeholder is in neither stream when the tenant refuses the write',
        async () => {
          const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
          const started = await tenant({
            entities: {},
            failRequests: [
              { method: 'PUT', path: '/openidm/config/uilocale/fr' },
            ],
          });
          writeFile(
            'locales/fr.json',
            '{"_id":"uilocale/fr","other":"${LOC_CANARY}"}'
          );

          const { code, stdout, stderr } = await push(
            started,
            ['-E', `LOC_CANARY=${marker}`],
            { env: { LOC_CANARY: marker } }
          );

          // the value did go into the request (the placeholder was filled), and the run failed
          expect(code).toBe(1);
          expect(bodiesOf(started)).toEqual([
            { _id: 'uilocale/fr', other: marker },
          ]);
          expect(stdout).not.toContain(marker);
          expect(stderr).not.toContain(marker);
        },
        TIMEOUT
      );
    });

    // ------------------------------------------------------------------------------------------------------------
    // what the move onto the library changed (MIGRATION.md): each row was red on the code before the move
    // ------------------------------------------------------------------------------------------------------------
    describe('what the move onto the library changed (MIGRATION.md)', () => {
      /** The text of the library about an id that is not an id of the type, as a line of a finding or an outcome holds it. */
      const NOT_AN_ID = 'its id is not an id of this type';
      const NOT_IN_FILE = 'does not hold an id of this type';
      const TAKEN = 'another object has the same file name';
      const NOT_A_TEXT =
        'the entry is not an object that holds an id that is a text';
      const NOT_OF_TYPE =
        'its id does not start with the prefix: not an object of this type';

      /** The tenant of every finding at once: a good locale or two, and one entry for each reason that a pull leaves one out. */
      const GOOD = { 'uilocale/en-US': EN, 'uilocale/ko': KO };
      const FINDINGS = {
        ...GOOD,
        'uilocale/Fr': { _id: 'uilocale/Fr', t: 1 },
        'uilocale/fr': { _id: 'uilocale/fr', t: 2 },
        'uilocale/a/b': { _id: 'uilocale/a/b', t: 3 },
        'uilocale/..': { _id: 'uilocale/..', t: 4 },
        // the fake tenant lets the id of the entity win over the id of its key
        'uilocale/e': { _id: null, t: 5 },
        'uilocale/e2': { _id: '', t: 6 },
        'uilocale/z': { _id: 'uilocale/ko', t: 7 },
        uilocale: { _id: 'uilocale', t: 8 },
        'uilocalefoo/x': { _id: 'uilocalefoo/x', t: 9 },
      };
      const GOOD_FILES = ['locales/en-US.json', 'locales/ko.json'];

      describe('pull: a finding for each entry that is not written', () => {
        // before: a collision on a file system that ignores case failed that file, an id with a slash was cut to its first
        // name, a bare `uilocale` was written as `locales/undefined.json`, and an entry without an id stopped the whole pull
        // with a TypeError and wrote nothing
        it.each([
          [
            'a collision',
            {
              'uilocale/Fr': { _id: 'uilocale/Fr' },
              'uilocale/fr': { _id: 'uilocale/fr' },
            },
            1,
            `locales 'uilocale/fr': ${TAKEN} (the name is kept by 'uilocale/Fr')`,
            [...GOOD_FILES, 'locales/Fr.json'],
          ],
          [
            'a refused id',
            { 'uilocale/a/b': { _id: 'uilocale/a/b' } },
            1,
            `locales 'uilocale/a/b': ${NOT_AN_ID}`,
            GOOD_FILES,
          ],
          [
            'an entry that holds no id that is a text',
            { 'uilocale/e': { _id: null } },
            1,
            `locales: ${NOT_A_TEXT}`,
            GOOD_FILES,
          ],
          [
            'an entry that is not a locale (a notice)',
            { uilocale: { _id: 'uilocale' } },
            0,
            `locales 'uilocale': ${NOT_OF_TYPE}`,
            GOOD_FILES,
          ],
        ])(
          '%s alone: one line, the good files are written, and the exit code follows the reason',
          async (_reason, entry, exit, line, files) => {
            const started = await tenant({ entities: { ...GOOD, ...entry } });

            const { code, stdout, stderr } = await pull(started);

            expect(stdout).toBe('');
            expect(code).toBe(exit);
            const found = linesOf(stderr).filter((one) =>
              one.startsWith('locales')
            );
            expect(found).toHaveLength(1);
            expect(found[0]).toContain(line);
            expect(requestsOf(started)).toEqual([GET_LIST]);
            expect(listing()).toEqual([...files].sort());
          },
          TIMEOUT
        );

        it(
          'every reason at once: the exit code is 1, every good file is written, and nothing is written for an entry that is left out',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            const found = linesOf(stderr).filter((line) =>
              line.startsWith('locales')
            );
            // two entries without an id, `uilocale`, `..`, `a/b`, `fr` (taken by `Fr`), `ko` (the id twice), `uilocalefoo/x`
            expect(found).toHaveLength(8);
            expect(
              found.filter((line) => line.includes(NOT_A_TEXT))
            ).toHaveLength(2);
            expect(
              found.filter((line) => line.includes(NOT_AN_ID))
            ).toHaveLength(2);
            expect(found.filter((line) => line.includes(TAKEN))).toHaveLength(
              2
            );
            expect(
              found.filter((line) => line.includes(NOT_OF_TYPE))
            ).toHaveLength(2);
            expect(stderr).toContain('6 of 9 locales failed:');
            noStack(stderr);
            expect(listing()).toEqual([
              'locales/Fr.json',
              'locales/en-US.json',
              'locales/ko.json',
            ]);
          },
          TIMEOUT
        );

        it(
          'a notice is not counted: one line, exit code 0, and no summary',
          async () => {
            const started = await tenant({
              entities: { ...GOOD, uilocale: { _id: 'uilocale' } },
            });

            const { code, stderr } = await pull(started);

            expect(code).toBe(0);
            expect(linesOf(stderr)).toEqual([
              `locales 'uilocale': ${NOT_OF_TYPE}`,
            ]);
          },
          TIMEOUT
        );

        it(
          'with --allow-failures the summary stays and the exit code is 0',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stderr } = await pull(started, ['--allow-failures']);

            expect(code).toBe(0);
            expect(stderr).toContain('6 of 9 locales failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(listing()).toEqual([
              'locales/Fr.json',
              'locales/en-US.json',
              'locales/ko.json',
            ]);
          },
          TIMEOUT
        );

        it(
          'the findings are printed before the write: a file where the folder belongs shows them first, then the errors of the write',
          async () => {
            const started = await tenant({ entities: FINDINGS });
            writeFile('locales', 'not a folder');

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            const out = linesOf(stderr);
            const finding = out.findIndex((line) => line.includes(NOT_AN_ID));
            const header = out.indexOf('Error exporting locales');
            expect(finding).toBeGreaterThanOrEqual(0);
            expect(header).toBeGreaterThan(finding);
            expect(stderr).toContain('Error writing locales/en-US.json');
            // a finding that fails is a failed locale and so is each file: 6 findings and 3 files, 9 of 9
            expect(stderr).toContain('9 of 9 locales failed:');
          },
          TIMEOUT
        );

        it(
          'an id that holds a text direction control is shown written out, and no raw control or format character is printed',
          async () => {
            const started = await tenant({
              entities: {
                ...GOOD,
                'uilocale/a/\u202eb': { _id: 'uilocale/a/\u202eb' },
              },
            });

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stderr).toContain(
              `locales 'uilocale/a/\\u202eb': ${NOT_AN_ID}`
            );
            expect(stderr).toContain('  - uilocale/a/\\u202eb: ');
            expect(hasControlOrFormat(stdout)).toBe(false);
            expect(hasControlOrFormat(stderr.replaceAll('\n', ''))).toBe(false);
          },
          TIMEOUT
        );

        it(
          'a locale whose file cannot be written shows its path written out: a name with a text direction control is no raw character',
          async () => {
            const started = await tenant({
              entities: { 'uilocale/a\u202eb': { _id: 'uilocale/a\u202eb' } },
            });
            writeFile('locales', 'not a folder');

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stderr).toContain('Error writing locales/a\\u202eb.json');
            expect(stderr).toContain('1 of 1 locale failed:');
            expect(hasControlOrFormat(stdout)).toBe(false);
            expect(hasControlOrFormat(stderr.replaceAll('\n', ''))).toBe(false);
          },
          TIMEOUT
        );
      });

      describe('pull: naming a locale shows the findings of that locale only', () => {
        it(
          'a locale that is fine: its file only, no line of any other entry, exit code 0',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stderr } = await pull(started, ['-n', 'en-US']);

            expect(code).toBe(0);
            expect(stderr).toBe(EXPERIMENTAL_PULL);
            expect(listing()).toEqual(['locales/en-US.json']);
          },
          TIMEOUT
        );

        it(
          'an id that is refused: the line of that id, exit code 1, nothing written',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stderr } = await pull(started, ['-n', 'a/b']);

            expect(code).toBe(1);
            expect(linesOf(stderr)[0]).toContain(
              `locales 'uilocale/a/b': ${NOT_AN_ID}`
            );
            expect(stderr).toContain('1 of 1 locale failed:');
            expect(fs.readdirSync(work)).toEqual([]);
            // the entry is there, so the locale is not "not found": the finding is the whole answer
            expect(stderr).not.toContain('not found');
          },
          TIMEOUT
        );

        it(
          'an id that the answer holds twice: the line of that id, the file of the first, exit code 1',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stderr } = await pull(started, ['-n', 'ko']);

            expect(code).toBe(1);
            expect(stderr).toContain(`locales 'uilocale/ko': ${TAKEN}`);
            expect(stderr).toContain('1 of 2 locales failed:');
            expect(listing()).toEqual(['locales/ko.json']);
          },
          TIMEOUT
        );

        it(
          'the name that a collision kept is written, and the name that lost is the finding',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const kept = await pull(started, ['-n', 'Fr']);
            const lost = await pull(started, ['-n', 'fr']);

            expect(kept.code).toBe(0);
            expect(kept.stderr).toBe(EXPERIMENTAL_PULL);
            expect(lost.code).toBe(1);
            expect(lost.stderr).toContain(`locales 'uilocale/fr': ${TAKEN}`);
            expect(listing()).toEqual(['locales/Fr.json']);
          },
          TIMEOUT
        );
      });

      describe('pull: the ids that a name can be made of', () => {
        // before: the id was cut at its first `/`, a name with `\`, `?`, `#`, `%` or a blank at an end was written as a file
        // name, and the first of two ids that share a file name was the first in the answer of the tenant
        it.each([
          ['a/b'],
          ['..'],
          ['.'],
          ['a\\b'],
          ['C:\\x'],
          ['a?b'],
          ['a#b'],
          ['a%b'],
          ['%2e%2e'],
          [' a'],
          ['a '],
          [';x'],
          ['a\u0007b'],
          ['a\tb'],
        ])(
          'the id uilocale/%j is refused: exit code 1, the good locales are written, and nothing lies outside the folder locales',
          async (name) => {
            const started = await tenant({
              entities: {
                ...GOOD,
                [`uilocale/${name}`]: { _id: `uilocale/${name}` },
              },
            });
            writeFile('DECOY.json', '{"decoy":true}');

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(NOT_AN_ID);
            expect(stderr).toContain('1 of 3 locales failed:');
            noStack(stderr);
            expect(listing()).toEqual([...GOOD_FILES, 'DECOY.json'].sort());
            expect(read('DECOY.json')).toBe('{"decoy":true}');
          },
          TIMEOUT
        );

        it.each([
          ['..foo', '..foo.json'],
          ['CON', 'CON.json'],
          ['nul.txt', 'nul.txt.json'],
          ['a.', 'a..json'],
          ['a:b', 'a:b.json'],
          ['Login:SSO', 'Login:SSO.json'],
          ['a b', 'a b.json'],
          ['é', 'é.json'],
          ['a;b', 'a;b.json'],
          ['en-US', 'en-US.json'],
        ])(
          'the id uilocale/%j is a name: it is written as %j, and a push sends it back',
          async (name, file) => {
            const entity = { _id: `uilocale/${name}`, v: 1 };
            const started = await tenant({
              entities: { [`uilocale/${name}`]: entity },
            });

            const pulled = await pull(started);
            const sent = await push(started);

            expect(pulled.code).toBe(0);
            expect(pulled.stderr).toBe(EXPERIMENTAL_PULL);
            expect(listing()).toEqual([`locales/${file}`]);
            expect(read(`locales/${file}`)).toBe(jsonText(entity));
            expect(sent.code).toBe(0);
            expect(requestsOf(started)).toEqual([
              GET_LIST,
              `PUT /openidm/config/uilocale/${name}`,
            ]);
            expect(bodiesOf(started)).toEqual([entity]);
          },
          TIMEOUT
        );

        it.each([[255], [300]])(
          'an id of %i characters is written under a shortened name that ends with a checksum, and a push sends it back',
          async (length) => {
            const name = 'n'.repeat(length);
            const entity = { _id: `uilocale/${name}`, v: 1 };
            const started = await tenant({
              entities: { [`uilocale/${name}`]: entity },
            });

            const pulled = await pull(started);
            const sent = await push(started);

            expect(pulled.code).toBe(0);
            const [file] = listing();
            expect(file).toMatch(/^locales\/n+~[0-9a-f]{8}\.json$/);
            expect(Buffer.byteLength(file.split('/')[1])).toBeLessThanOrEqual(
              255
            );
            expect(read(file)).toBe(jsonText(entity));
            expect(sent.code).toBe(0);
            expect(bodiesOf(started)).toEqual([entity]);
          },
          TIMEOUT
        );

        it(
          'two ids that share one file name on any disk: the id that sorts first is written, the other is a finding',
          async () => {
            const first = `${'a'.repeat(300)}22501`;
            const second = `${'a'.repeat(300)}7449`;
            const started = await tenant({
              entities: {
                [`uilocale/${second}`]: { _id: `uilocale/${second}`, v: 2 },
                [`uilocale/${first}`]: { _id: `uilocale/${first}`, v: 1 },
              },
            });

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stderr).toContain(TAKEN);
            expect(stderr).toContain(
              `(the name is kept by 'uilocale/${first}')`
            );
            // the pair was found by trying: both ids have the checksum 5b2c45dc
            expect(listing()).toEqual([
              `locales/${'a'.repeat(241)}~5b2c45dc.json`,
            ]);
            expect(read(listing()[0])).toBe(
              jsonText({ _id: `uilocale/${first}`, v: 1 })
            );
          },
          TIMEOUT
        );

        it.each([[['A', 'a']], [['\u00e9', 'e\u0301']]])(
          'the ids %j: they differ only as a file system may read them, so the one that sorts first is written and the other is a finding',
          async (names) => {
            const entities = Object.fromEntries(
              names.map((name) => [
                `uilocale/${name}`,
                { _id: `uilocale/${name}` },
              ])
            );
            const started = await tenant({ entities });

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stderr).toContain(TAKEN);
            expect(listing()).toHaveLength(1);
          },
          TIMEOUT
        );

        it(
          'the files of a round trip hold the ids as the tenant gave them, and a push sends every one that is a name',
          async () => {
            const names = ['a:b', 'Login:SSO', 'é', 'a b', '..foo', 'en-US'];
            const started = await tenant({
              entities: Object.fromEntries(
                names.map((name) => [
                  `uilocale/${name}`,
                  { _id: `uilocale/${name}`, name },
                ])
              ),
            });

            const pulled = await pull(started);
            const sent = await push(started);

            expect(pulled.code).toBe(0);
            expect(sent.code).toBe(0);
            expect(listing()).toHaveLength(names.length);
            expect(requestsSorted(started)).toEqual(
              [
                GET_LIST,
                ...names.map((name) => `PUT /openidm/config/uilocale/${name}`),
              ].sort()
            );
          },
          TIMEOUT
        );
      });

      describe('pull: ${ is written escaped, and a push reads it back as text', () => {
        const TEXTS = {
          _id: 'uilocale/fr',
          note: 'a ${LOC_TEXT} b',
          price: '$5 {x}',
        };

        it(
          'the file holds \\${NAME}, and a push sends the text',
          async () => {
            const started = await tenant({
              entities: { 'uilocale/fr': TEXTS },
            });

            const pulled = await pull(started);

            expect(pulled.code).toBe(0);
            expect(read('locales/fr.json')).toBe(
              '{\n  "_id": "uilocale/fr",\n  "note": "a \\\\${LOC_TEXT} b",\n  "price": "$5 {x}"\n}\n'
            );
            const sent = await push(started);
            expect(sent.code).toBe(0);
            expect(sent.stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locales\n`);
            expect(bodiesOf(started)).toEqual([TEXTS]);
          },
          TIMEOUT
        );

        it(
          'a name that -E, --env-file or the environment of the process holds a value for stays text',
          async () => {
            const started = await tenant({
              entities: { 'uilocale/fr': TEXTS },
            });
            writeFile('values.env', 'LOC_TEXT=from-file\n');
            await pull(started);

            const withFlag = await push(started, ['-E', 'LOC_TEXT=from-flag']);
            const withFile = await push(started, [
              '--env-file',
              at('values.env'),
            ]);
            const withProcess = await push(started, [], {
              env: { LOC_TEXT: 'from-process' },
            });

            expect([withFlag.code, withFile.code, withProcess.code]).toEqual([
              0, 0, 0,
            ]);
            expect(bodiesOf(started).map((body) => body.note)).toEqual([
              'a ${LOC_TEXT} b',
              'a ${LOC_TEXT} b',
              'a ${LOC_TEXT} b',
            ]);
          },
          TIMEOUT
        );

        it(
          'an id that holds ${ is refused, and nothing is written for it',
          async () => {
            const started = await tenant({
              entities: {
                ...GOOD,
                'uilocale/a${x}': { _id: 'uilocale/a${x}' },
              },
            });

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stderr).toContain("locales 'uilocale/a${x}': ");
            expect(listing()).toEqual(GOOD_FILES);
          },
          TIMEOUT
        );
      });

      describe('pull: no locale', () => {
        it(
          'makes the folder locales, prints nothing and succeeds',
          async () => {
            const started = await tenant({ entities: {} });

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(EXPERIMENTAL_PULL);
            expect(requestsOf(started)).toEqual([GET_LIST]);
            expect(fs.readdirSync(work)).toEqual(['locales']);
            expect(fs.readdirSync(at('locales'))).toEqual([]);
          },
          TIMEOUT
        );

        // before: nothing was made when there was nothing to write, and the pull said so
        it(
          'makes the -D folder too, which was not there',
          async () => {
            const started = await tenant({ entities: {} });
            const target = at('deep/er');

            const { code, stdout, stderr } = await pull(started, [
              '-D',
              target,
            ]);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(EXPERIMENTAL_PULL);
            expect(fs.readdirSync(target)).toEqual(['locales']);
          },
          TIMEOUT
        );

        it(
          'a locale that the tenant does not have makes the -D folder too, writes nothing into it, and fails with the same line',
          async () => {
            const started = await tenant();
            const target = at('deep/er');

            const { code, stderr } = await pull(started, [
              '-n',
              'zzz',
              '-D',
              target,
            ]);

            expect(code).toBe(1);
            expect(stderr).toBe(
              EXPERIMENTAL_PULL + "Locale 'zzz' not found.\n"
            );
            expect(fs.readdirSync(target)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: naming a locale that no .json file holds', () => {
        const NOT_FOUND = (dir) => `Locale 'fr' not found in ${dir}/locales`;

        // before: every entry of the folder was read, so a copy of the locale in `fr.json.bak` was found and sent
        it(
          'a copy in a file of another sort is not found: exit code 1, one plain line, nothing is sent',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/fr.json.bak', '{"_id":"uilocale/fr","a":1}');
            writeFile('locales/ko.json', jsonText(pushed('ko', 'x')));

            const { code, stdout, stderr } = await push(started, [
              '-n',
              'fr',
              '-D',
              work,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toBe(
              `${EXPERIMENTAL_PUSH}Updating locale fr\n${NOT_FOUND(work)}\n`
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a folder that is called fr.json is not found either: exit code 1, one plain line, nothing is sent',
          async () => {
            const started = await tenant({ entities: {} });
            fs.mkdirSync(at('locales/fr.json'), { recursive: true });

            const { code, stdout, stderr } = await push(started, [
              '-n',
              'fr',
              '-D',
              work,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toBe(
              `${EXPERIMENTAL_PUSH}Updating locale fr\n${NOT_FOUND(work)}\n`
            );
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        // before: the error of the folder that cannot be listed was the whole answer
        it(
          'a folder locales that is a file: the error of the library is the whole answer, and nothing is "not found"',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales', 'not a folder');

            const { code, stdout, stderr } = await push(started, [
              '-n',
              'fr',
              '-D',
              work,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Updating locale fr',
              'Error importing locales',
              'Error listing the folder locales',
              "  The path 'locales' is a file, not a directory.",
            ]);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('--allow-failures forgives a locale that fails, and never the run', () => {
        it(
          'a pull with a refused id, a collision and an entry without an id: exit code 0, the summary, nothing written for them',
          async () => {
            const started = await tenant({ entities: FINDINGS });

            const { code, stderr } = await pull(started, ['--allow-failures']);

            expect(code).toBe(0);
            expect(stderr).toContain('6 of 9 locales failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(listing()).toEqual([
              'locales/Fr.json',
              'locales/en-US.json',
              'locales/ko.json',
            ]);
          },
          TIMEOUT
        );

        it(
          'a push with a file that the library refuses: exit code 0, the summary, nothing sent for that file, the others sent',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/fr.json', jsonText(pushed('fr', 'x')));
            writeFile('locales/x.json', '{"_id":"access","a":1}');

            const { code, stderr } = await push(started, ['--allow-failures']);

            expect(code).toBe(0);
            expect(stderr).toContain('1 of 2 locales failed:');
            expect(stderr).toContain(
              'The exit code stays 0 because --allow-failures was given.'
            );
            expect(requestsOf(started)).toEqual([put('fr')]);
          },
          TIMEOUT
        );

        it(
          'a locale that is not there is exit code 1 on a pull and on a push',
          async () => {
            const pulling = await tenant();
            const pushing = await tenant({ entities: {} });
            writeFiles(PUSH_FILES);

            const pulled = await pull(pulling, [
              '-n',
              'zzz',
              '--allow-failures',
            ]);
            const sent = await push(pushing, ['-n', 'zzz', '--allow-failures']);

            expect(pulled.code).toBe(1);
            expect(pulled.stderr).toContain("Locale 'zzz' not found.");
            expect(sent.code).toBe(1);
            expect(sent.stderr).toContain("Locale 'zzz' not found in ");
            expect(requestsOf(pushing)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: a file that the library refuses is one failed locale, and nothing is sent for it', () => {
        // before: the entity named by the `_id` of the file was written (`access`, `a/b` and `../managed/x` went into the path)
        it.each([
          ['another id', { _id: 'access', a: 1 }, NOT_IN_FILE],
          ['an id with a slash', { _id: 'uilocale/a/b', a: 1 }, NOT_IN_FILE],
          [
            'an id that climbs out of the config path',
            { _id: '../managed/x', a: 1 },
            NOT_IN_FILE,
          ],
          [
            'an id that is `uilocale/..`',
            { _id: 'uilocale/..', a: 1 },
            NOT_IN_FILE,
          ],
          // changed with frodo-lib 5.0.0-90: a placeholder can make an id, so the opener has to be escaped to stay in it
          [
            'an id that holds ${ once filled',
            { _id: 'uilocale/a\\${x}', a: 1 },
            'holds an _id with a placeholder opener',
          ],
          [
            'an id that is made by a placeholder without a value',
            { _id: 'uilocale/a${x}', a: 1 },
            'No value found for placeholder "x"',
          ],
          ['no id', { a: 1 }, 'holds no _id'],
        ])(
          'a file with %s: exit code 1, one header, the good file is sent',
          async (_label, content, reason) => {
            const started = await tenant({ entities: {} });
            writeFile('locales/fr.json', jsonText(pushed('fr', 'x')));
            writeFile('locales/x.json', jsonText(content));

            const { code, stdout, stderr } = await push(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error importing locales')).toBe(1);
            expect(stderr).toContain('Error processing locales/x.json');
            expect(stderr).toContain(reason);
            expect(stderr).toContain('1 of 2 locales failed:');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([put('fr')]);
          },
          TIMEOUT
        );

        it(
          'two files with one id: the later one is refused, the first is sent',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/fr.json', jsonText(pushed('fr', 'first')));
            writeFile('locales/zz.json', jsonText(pushed('fr', 'second')));

            const { code, stderr } = await push(started);

            expect(code).toBe(1);
            expect(stderr).toContain(
              'The file locales/zz.json holds the same _id as the file locales/fr.json.'
            );
            expect(bodiesOf(started)).toEqual([pushed('fr', 'first')]);
          },
          TIMEOUT
        );

        it(
          'push all-static: a file that holds another id fails the step, and nothing is sent; --allow-failures keeps the exit code 0',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/x.json', '{"_id":"access","a":1}');

            const failed = await pushAllStatic(started, ['-D', work]);
            const allowed = await pushAllStatic(started, [
              '-D',
              work,
              '--allow-failures',
            ]);

            expect(failed.code).toBe(1);
            expect(`${failed.stdout}${failed.stderr}`).toMatch(
              /1 of 1 steps? failed:\n\s+- locales\b/
            );
            expect(allowed.code).toBe(0);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'one tree with every sort of file: one header for each failed file, and only the good file is sent',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/fr.json', jsonText(pushed('fr', 'x')));
            writeFile('locales/access.json', '{"_id":"access","a":1}');
            writeFile('locales/dup.json', jsonText(pushed('fr', 'second')));
            writeFile('locales/noid.json', '{"a":1}');
            writeFile('locales/bad.json', 'not json');
            writeFile('locales/.DS_Store', 'x');

            const { code, stdout, stderr } = await push(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error importing locales')).toBe(4);
            expect(stderr).toContain('4 of 5 locales failed:');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([put('fr')]);
          },
          TIMEOUT
        );

        it(
          'a file that is not valid UTF-8 is refused, and nothing is sent',
          async () => {
            const started = await tenant({ entities: {} });
            fs.mkdirSync(at('locales'));
            fs.writeFileSync(
              at('locales/fr.json'),
              Buffer.concat([
                Buffer.from('{"_id":"uilocale/fr","a":"'),
                Buffer.from([0xff, 0xfe]),
                Buffer.from('"}'),
              ])
            );

            const { code, stdout, stderr } = await push(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error importing locales')).toBe(1);
            expect(stderr).toContain('not valid UTF-8');
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });

      describe('push: which files are read, and in which order they are sent', () => {
        // before: every entry of the folder was read, so a file that is no locale failed the run
        it(
          'only the .json files are read: a file of another sort beside them is ignored',
          async () => {
            const started = await tenant({ entities: {} });
            writeFiles(PUSH_FILES);
            writeFile('locales/notes.txt', 'notes');
            writeFile('locales/.DS_Store', 'x');
            writeFile('locales/fr.json.bak', 'not json');
            fs.mkdirSync(at('locales/sub'));

            const { code, stderr } = await push(started);

            expect(code).toBe(0);
            expect(stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locales\n`);
            expect(requestsSorted(started)).toEqual([
              put('en-US'),
              put('fr'),
              put('ko'),
            ]);
          },
          TIMEOUT
        );

        // before: the order of the files of the directory
        it(
          'the writes go in the order of the ids, whatever the names of the files are',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/b.json', jsonText({ _id: 'uilocale/a' }));
            writeFile('locales/a.json', jsonText({ _id: 'uilocale/b' }));
            writeFile('locales/c.json', jsonText({ _id: 'uilocale/Z' }));

            const { code } = await push(started);

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([put('Z'), put('a'), put('b')]);
          },
          TIMEOUT
        );

        it(
          'an empty folder prints nothing beyond the line that says it is updating, and succeeds',
          async () => {
            const started = await tenant({ entities: {} });
            fs.mkdirSync(at('locales'));

            const { code, stdout, stderr } = await push(started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(`${EXPERIMENTAL_PUSH}Updating locales\n`);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a push sends the body that the file holds and not a body that the id of its name would give',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile(
              'locales/fr.json',
              jsonText(pushed('ko', 'in a file named fr'))
            );

            const { code } = await push(started);

            expect(code).toBe(0);
            expect(requestsOf(started)).toEqual([put('ko')]);
          },
          TIMEOUT
        );
      });

      describe('the text of an error', () => {
        // before: a failed pull of one locale began with `Error exporting locale <name>`, a failed push of one with the
        // error of the library (`Error importing idm config entity uilocale/ko`) or `Error reading locale file <file>`
        it(
          'pull: a file that cannot be written begins with the header, then the file and its cause, and the summary names the path',
          async () => {
            const started = await tenant();
            fs.mkdirSync(at('locales/fr.json'), { recursive: true });

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(linesOf(stderr)).toEqual([
              'Error exporting locales',
              'Error writing locales/fr.json',
              "  The path 'locales/fr.json' is a folder, not a file.",
              '1 of 3 locales failed:',
              "  - locales/fr.json: The path 'locales/fr.json' is a folder, not a file.",
            ]);
          },
          TIMEOUT
        );

        it(
          'pull: a file where the folder belongs fails each file and the folder, each with its cause, and the summary names the files',
          async () => {
            const started = await tenant();
            writeFile('locales', 'not a folder');

            const { code, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(linesOf(stderr)).toEqual([
              'Error exporting locales',
              'Error writing locales/en-US.json',
              "  The path 'locales' is a file, not a folder.",
              'Error writing locales/fr.json',
              "  The path 'locales' is a file, not a folder.",
              'Error writing locales/ko.json',
              "  The path 'locales' is a file, not a folder.",
              'Error creating the folder locales',
              "  The path 'locales' is a file, not a folder.",
              '3 of 3 locales failed:',
              "  - locales/en-US.json: The path 'locales' is a file, not a folder.",
              "  - locales/fr.json: The path 'locales' is a file, not a folder.",
              "  - locales/ko.json: The path 'locales' is a file, not a folder.",
            ]);
          },
          TIMEOUT
        );

        it(
          'pull: a working directory that is a file fails whatever --allow-failures says, where each locale used to fail on its own',
          async () => {
            const started = await tenant();
            writeFile('a-file', 'x');

            const { code, stdout, stderr } = await pull(started, [
              '-D',
              at('a-file'),
              '--allow-failures',
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting locales')).toBe(1);
            expect(stderr).not.toContain('locales failed:');
            noStack(stderr);
            expect(read('a-file')).toBe('x');
          },
          TIMEOUT
        );

        itWhenNotRoot(
          'pull: a working directory that cannot be made fails whatever --allow-failures says, too',
          async () => {
            const started = await tenant();
            const locked = at('locked');
            fs.mkdirSync(locked);
            fs.chmodSync(locked, 0o555);

            try {
              const { code, stdout, stderr } = await pull(started, [
                '-D',
                at('locked/inside'),
                '--allow-failures',
              ]);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              expect(count(stderr, 'Error exporting locales')).toBe(1);
              expect(stderr).toContain('EACCES');
              expect(stderr).not.toContain('locales failed:');
              noStack(stderr);
              expect(fs.readdirSync(locked)).toEqual([]);
            } finally {
              fs.chmodSync(locked, 0o755);
            }
          },
          TIMEOUT
        );

        it(
          'push: the tenant refuses one write: the header, the outcome that names the id, and the summary names the id',
          async () => {
            const started = await tenant({
              entities: {},
              failRequests: [
                { method: 'PUT', path: '/openidm/config/uilocale/ko' },
              ],
            });
            writeFiles(PUSH_FILES);

            const { code, stderr } = await push(started);

            expect(code).toBe(1);
            const out = linesOf(stderr);
            expect(out[0]).toBe('Updating locales');
            expect(out[1]).toBe('Error importing locales');
            expect(out[2]).toBe('Error processing uilocale/ko');
            expect(count(stderr, 'Error importing locales')).toBe(1);
            expect(stderr).toContain(
              '1 of 3 locales failed:\n  - uilocale/ko: '
            );
          },
          TIMEOUT
        );

        it(
          'push: a file that is not JSON begins with the header, then the path of the file, and the summary names the path',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('locales/bad.json', 'this is not json');

            const { code, stderr } = await push(started);

            expect(code).toBe(1);
            const out = linesOf(stderr);
            expect(out[0]).toBe('Updating locales');
            expect(out[1]).toBe('Error importing locales');
            expect(out[2]).toBe('Error processing locales/bad.json');
            expect(stderr).toContain(
              '1 of 1 locale failed:\n  - locales/bad.json: '
            );
          },
          TIMEOUT
        );

        it(
          'push: a file that holds a placeholder without a value fails that file with the same header',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile(
              'locales/fr.json',
              '{"_id":"uilocale/fr","a":"${LOC_NO_VALUE}"}'
            );

            const { stderr } = await push(started);

            expect(linesOf(stderr)[1]).toBe('Error importing locales');
            expect(linesOf(stderr)[2]).toBe('Error processing locales/fr.json');
          },
          TIMEOUT
        );
      });

      // what the file-set functions of the CLI (the writer and the reader of the working directory) do besides the text of the
      // file, as MIGRATION.md names it: each row was red on the code before the move
      describe('how the files are written and read (MIGRATION.md)', () => {
        const leads = (folder) =>
          `The link '${folder}' leads out of the folder of the file set.`;

        // before: a file that was read-only could not be opened for writing, and the pull failed with EACCES
        it(
          'pull: a read-only file at the place is replaced, and keeps its mode',
          async () => {
            const started = await tenant();
            writeFile('locales/fr.json', '{"ro":true}');
            fs.chmodSync(at('locales/fr.json'), 0o444);

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(EXPERIMENTAL_PULL);
            expect(read('locales/fr.json')).toBe(FILES['locales/fr.json']);
            expect(fs.statSync(at('locales/fr.json')).mode & 0o777).toBe(0o444);
            expect(listing()).toEqual(Object.keys(FILES));
          },
          TIMEOUT
        );

        // before: the file was written through the link, into the file that it leads to
        it(
          'pull: a link at the place of a file is replaced, and the file that it led to is left alone',
          async () => {
            const started = await tenant();
            const root = at('root');
            const target = at('outside/target.json');
            writeFile('outside/target.json', '{"target":1}');
            fs.mkdirSync(at('locales', root), { recursive: true });
            fs.symlinkSync(target, at('locales/fr.json', root));

            const { code } = await pull(started, ['-D', root]);

            expect(code).toBe(0);
            expect(
              fs.lstatSync(at('locales/fr.json', root)).isSymbolicLink()
            ).toBe(false);
            expect(read('locales/fr.json', root)).toBe(
              FILES['locales/fr.json']
            );
            expect(fs.readFileSync(target, 'utf8')).toBe('{"target":1}');
          },
          TIMEOUT
        );

        // before: the file was written through the link, into the other folder, and the pull succeeded
        it(
          'pull: a folder locales that is a link leaving the working folder fails, and nothing is written behind it',
          async () => {
            const started = await tenant();
            const root = at('root');
            fs.mkdirSync(root);
            fs.mkdirSync(at('elsewhere'));
            fs.writeFileSync(at('elsewhere/x.json'), '{}');
            fs.symlinkSync('../elsewhere', at('locales', root));

            const { code, stdout, stderr } = await pull(started, ['-D', root]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(linesOf(stderr)).toEqual([
              'Error exporting locales',
              ...['en-US', 'fr', 'ko'].flatMap((name) => [
                `Error writing locales/${name}.json`,
                `  ${leads('locales')}`,
              ]),
              'Error creating the folder locales',
              `  ${leads('locales')}`,
              '3 of 3 locales failed:',
              ...['en-US', 'fr', 'ko'].map(
                (name) => `  - locales/${name}.json: ${leads('locales')}`
              ),
            ]);
            noStack(stderr);
            expect(fs.readdirSync(at('elsewhere'))).toEqual(['x.json']);
            expect(fs.lstatSync(at('locales', root)).isSymbolicLink()).toBe(
              true
            );
          },
          TIMEOUT
        );

        // before: the folder was looked up as the disk looks it up, so a folder under another spelling received the files
        itOnCaseFoldingDisk(
          'pull: a folder under another spelling fails the files, and nothing is written into it',
          async () => {
            const started = await tenant();
            fs.mkdirSync(at('LOCALES'));

            const { code, stdout, stderr } = await pull(started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error exporting locales')).toBe(1);
            expect(stderr).toContain(
              "The folder 'locales' is there under another spelling, 'LOCALES'."
            );
            expect(stderr).toContain('3 of 3 locales failed:');
            expect(listing()).toEqual([]);
          },
          TIMEOUT
        );

        // before: the folders on the way were made before the path was resolved, so `a` was left behind
        it(
          'pull: -D with a .. in it does not leave the folder before the .. behind',
          async () => {
            const started = await tenant();

            // written as text: `path.join` would take the `..` out before the CLI saw it
            const { code } = await pull(started, ['-D', `${work}/a/../b`]);

            expect(code).toBe(0);
            expect(listing()).toEqual(
              Object.keys(FILES).map((file) => `b/${file}`)
            );
            expect(fs.existsSync(at('a'))).toBe(false);
          },
          TIMEOUT
        );

        // before: the debug line of the library said that the folder was made
        it(
          'pull: with --debug the line that the folder was made is not there any more',
          async () => {
            const started = await tenant();

            const { code, stderr } = await pull(started, ['--debug']);

            expect(code).toBe(0);
            expect(stderr).not.toContain('creating directory');
            expect(read('locales/fr.json')).toBe(FILES['locales/fr.json']);
          },
          TIMEOUT
        );

        // before: the push read the file through the link and sent it
        it(
          'push: a link that leaves the folder is not read, and nothing is sent',
          async () => {
            const started = await tenant({ entities: {} });
            const root = at('root');
            writeFile('outside/target.json', jsonText(pushed('fr', 'x')));
            fs.mkdirSync(at('locales', root), { recursive: true });
            fs.symlinkSync(
              at('outside/target.json'),
              at('locales/fr.json', root)
            );

            const { code, stdout, stderr } = await push(started, ['-D', root]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(count(stderr, 'Error importing locales')).toBe(1);
            expect(stderr).toContain(leads('locales/fr.json'));
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        // before: the name was looked up as the disk looks it up, so a folder under another spelling was read and sent
        itOnCaseFoldingDisk(
          'push: a folder under another spelling is not read, and nothing is sent',
          async () => {
            const started = await tenant({ entities: {} });
            writeFile('LOCALES/fr.json', jsonText(pushed('fr', 'x')));

            const { code, stdout, stderr } = await push(started, ['-D', work]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(stderr).toContain(
              "The folder 'LOCALES' is spelled otherwise than 'locales', which is what is read: rename it."
            );
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });
    });
  }
);
