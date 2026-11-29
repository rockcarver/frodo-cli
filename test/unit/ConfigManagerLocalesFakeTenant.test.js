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
  }
);
