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
 * `frodo config pull kba` and `frodo config push kba`, the REAL CLI of this checkout against a fake AM
 * (test/utils/FakeAm.mjs, in a separate process), through the real library. The log of the requests that the
 * tenant received and the bytes of the file say what the two commands do: this is the characterization of the
 * KBA configuration, written before the commands moved onto the file-set functions of the library, so that
 * the move is measured against the behaviour and not against the code. The rows that the move changes on
 * purpose are in the last block (each is in MIGRATION.md); every other row was green on the code before the move.
 *
 * Pull: one read of the config entity `selfservice.kba` and nothing else, one file `kba/selfservice.kba.json`
 * (no `_rev`, no modified properties, the keys in order, a final newline) below the working directory (`-D`),
 * which is made when it is missing; a file that is already there is replaced and no other file is touched.
 * Push: one write of the same entity with the body of the file. A failure is exit code 1 and one header.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory keep it away
 * from real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const itWhenNotRoot =
  typeof process.getuid === 'function' && process.getuid() === 0 ? it.skip : it;

// the rows about a name under another spelling need a disk that ignores case (the default disk of macOS and Windows)
const itOnCaseFoldingDisk = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-kba-probe-'));
  try {
    return ignoresCase(folder) ? it : it.skip;
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
})();

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const GET_KBA = 'GET /openidm/config/selfservice.kba';
const PUT_KBA = 'PUT /openidm/config/selfservice.kba';
const EXPERIMENTAL_PULL =
  "Experimental feature in use: 'frodo config pull kba'. This feature may change without notice.\n";
const EXPERIMENTAL_PUSH =
  "Experimental feature in use: 'frodo config push kba'. This feature may change without notice.\n";
const ALIAS_NOTICE =
  "'config-manager' is now called 'config'. The old name still works and will be removed in a future major release.\n";

/** What the tenant holds: the keys out of order, a `_rev`, modified properties, and text in three languages. */
const TENANT_ENTITY = {
  questions: {
    10: {
      en: 'What was the name of your first pet?',
      fr: 'Quel était le nom de votre premier animal ?',
      ja: '最初のペットの名前は何ですか？',
      createdBy: 'a-creator',
    },
    2: { en: 'In which city were you born?' },
    1: {
      en: 'What is your favorite color?',
      fr: 'Quelle est votre couleur préférée ?',
    },
  },
  minimumAnswersToVerify: 1,
  minimumAnswersToDefine: 2,
  lastModifiedDate: '2026-01-01T00:00:00.000Z',
  kbaPropertyName: 'kbaInfo',
  _rev: '00000000-0000-0000-0000-000000000042',
  _id: 'selfservice.kba',
};

/** What a pull writes of it, byte for byte. */
const FILE_TEXT = `{
  "_id": "selfservice.kba",
  "kbaPropertyName": "kbaInfo",
  "minimumAnswersToDefine": 2,
  "minimumAnswersToVerify": 1,
  "questions": {
    "1": {
      "en": "What is your favorite color?",
      "fr": "Quelle est votre couleur préférée ?"
    },
    "2": {
      "en": "In which city were you born?"
    },
    "10": {
      "en": "What was the name of your first pet?",
      "fr": "Quel était le nom de votre premier animal ?",
      "ja": "最初のペットの名前は何ですか？"
    }
  }
}
`;

/** The requests of a login and a logout: what a run sends before and after its own work. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout/;

suite('config pull kba and config push kba against a fake tenant', () => {
  let home;
  let work;
  let fakes;
  let counter;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-kba-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-kba-work-'));
    fakes = [];
    counter = 0;
  });

  afterEach(() => {
    for (const { fake } of fakes) fake.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Starts a fake tenant that holds the entity (or none) and whose log is a file of its own. */
  async function tenant({ entity = TENANT_ENTITY, failRequests } = {}) {
    counter += 1;
    const record = path.join(home, `requests-${counter}.jsonl`);
    const fake = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: entity === null ? {} : { 'selfservice.kba': entity },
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
    cli(['config', 'pull', 'kba', ...extra], started, options);
  // -y for the push, which asks before it deletes: the requests that these tests count are the ones of the push (the question
  // and what it reads are ListReplacementGuardFakeTenant.test.js)
  const push = (started, extra = [], options) =>
    cli(['config', 'push', 'kba', '-y', ...extra], started, options);

  /** Every request of a run besides the login and the logout, as `METHOD path`. */
  const requestsOf = ({ record }) =>
    readRequests(record)
      .filter(({ url }) => !LOGIN.test(url))
      .map(({ method, url }) => `${method} ${url.split('?')[0]}`);
  /** The bodies of the requests that changed the tenant. */
  const bodiesOf = ({ record }) =>
    readRequests(record)
      .filter(({ method, url }) => method === 'PUT' && !LOGIN.test(url))
      .map(({ body }) => JSON.parse(body));

  const fileOf = (folder = work) =>
    path.join(folder, 'kba', 'selfservice.kba.json');
  const writeFile = (text, folder = work) => {
    fs.mkdirSync(path.dirname(fileOf(folder)), { recursive: true });
    fs.writeFileSync(fileOf(folder), text);
  };
  /** Every file below a folder, relative, sorted. */
  const listing = (folder) => {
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
  const noStack = (text) => expect(text).not.toMatch(/\n\s+at \S/);
  const headers = (text, header) => text.split(header).length - 1;

  describe('pull', () => {
    it(
      'reads the one config entity, writes one file byte for byte, and says nothing else',
      async () => {
        const started = await tenant();

        const { code, stdout, stderr } = await pull(started);

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toBe(EXPERIMENTAL_PULL);
        expect(requestsOf(started)).toEqual([GET_KBA]);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
        // nothing else is made: no other file, no temporary file left behind
        expect(listing(work)).toEqual(['kba/selfservice.kba.json']);
      },
      TIMEOUT
    );

    it(
      'through the old name config-manager does the same and adds the notice',
      async () => {
        const started = await tenant();

        const { code, stdout, stderr } = await cli(
          ['config-manager', 'pull', 'kba'],
          started
        );

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toBe(ALIAS_NOTICE + EXPERIMENTAL_PULL);
        expect(requestsOf(started)).toEqual([GET_KBA]);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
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
        expect(fs.readFileSync(fileOf(target), 'utf8')).toBe(FILE_TEXT);
        expect(listing(work)).toEqual(['deep/er/kba/selfservice.kba.json']);
      },
      TIMEOUT
    );

    it(
      'replaces the file that is there, and leaves every other file of the folder alone',
      async () => {
        const started = await tenant();
        writeFile('{"old":true}');
        fs.writeFileSync(path.join(work, 'kba', 'other.json'), '{"keep":1}');
        fs.writeFileSync(path.join(work, 'unrelated.txt'), 'unrelated');

        const { code } = await pull(started);

        expect(code).toBe(0);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
        expect(
          fs.readFileSync(path.join(work, 'kba', 'other.json'), 'utf8')
        ).toBe('{"keep":1}');
        expect(fs.readFileSync(path.join(work, 'unrelated.txt'), 'utf8')).toBe(
          'unrelated'
        );
        expect(listing(work)).toEqual([
          'kba/other.json',
          'kba/selfservice.kba.json',
          'unrelated.txt',
        ]);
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
        expect(stderr).toMatch(/\nExporting KBA\.\.\.\n$/);
        expect(
          stderr.split('\n').filter((line) => line === 'Exporting KBA...')
        ).toHaveLength(1);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
      },
      TIMEOUT
    );

    it(
      'twice writes the same bytes',
      async () => {
        const started = await tenant();

        const first = await pull(started);
        const bytes = fs.readFileSync(fileOf(), 'utf8');
        const second = await pull(started);

        expect([first.code, second.code]).toEqual([0, 0]);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(bytes);
        expect(requestsOf(started)).toEqual([GET_KBA, GET_KBA]);
        expect(listing(work)).toEqual(['kba/selfservice.kba.json']);
      },
      TIMEOUT
    );

    it(
      'never writes a value for a placeholder: a variable of the process and of -E stay out of the file',
      async () => {
        const marker = 'PULL-MARKER-4c1e-0123456789';
        const started = await tenant({
          entity: { _id: 'selfservice.kba', note: 'plain' },
        });

        const { code } = await pull(started, ['-E', `KBA_NAME=${marker}`], {
          env: { KBA_NAME: marker },
        });

        expect(code).toBe(0);
        expect(fs.readFileSync(fileOf(), 'utf8')).not.toContain(marker);
      },
      TIMEOUT
    );
  });

  describe('push', () => {
    it(
      'sends one write of the entity with the body of the file, and says nothing else',
      async () => {
        const started = await tenant({ entity: null });
        writeFile(FILE_TEXT);

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toBe(EXPERIMENTAL_PUSH);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
        expect(bodiesOf(started)).toEqual([JSON.parse(FILE_TEXT)]);
        // the push does not change the folder
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
        expect(listing(work)).toEqual(['kba/selfservice.kba.json']);
      },
      TIMEOUT
    );

    it(
      'through the old name config-manager does the same and adds the notice',
      async () => {
        const started = await tenant({ entity: null });
        writeFile(FILE_TEXT);

        const { code, stdout, stderr } = await cli(
          ['config-manager', 'push', 'kba', '-y'],
          started
        );

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toBe(ALIAS_NOTICE + EXPERIMENTAL_PUSH);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
        expect(bodiesOf(started)).toEqual([JSON.parse(FILE_TEXT)]);
      },
      TIMEOUT
    );

    it(
      'reads the folder that -D names',
      async () => {
        const started = await tenant({ entity: null });
        const source = path.join(work, 'elsewhere');
        writeFile(FILE_TEXT, source);

        const { code } = await push(started, ['-D', source]);

        expect(code).toBe(0);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
        expect(bodiesOf(started)).toEqual([JSON.parse(FILE_TEXT)]);
      },
      TIMEOUT
    );

    it(
      'never reads any file of the folder but the one: a stray file with another id sends nothing',
      async () => {
        const started = await tenant({ entity: null });
        writeFile(FILE_TEXT);
        fs.writeFileSync(
          path.join(work, 'kba', 'other.json'),
          '{"_id":"managed","a":1}'
        );

        const { code } = await push(started);

        expect(code).toBe(0);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
      },
      TIMEOUT
    );

    it(
      'pull, push, pull: the second pull writes the bytes of the first, and the tenant holds what it held',
      async () => {
        const started = await tenant();

        const first = await pull(started);
        const bytes = fs.readFileSync(fileOf(), 'utf8');
        const pushed = await push(started);
        const second = await pull(started);

        expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(bytes);
        expect(bytes).toBe(FILE_TEXT);
        expect(requestsOf(started)).toEqual([GET_KBA, PUT_KBA, GET_KBA]);
        expect(bodiesOf(started)).toEqual([JSON.parse(FILE_TEXT)]);
      },
      TIMEOUT
    );

    it(
      'fills a placeholder from -E, and from the environment of the process when -E has no value for it',
      async () => {
        const started = await tenant({ entity: null });
        writeFile(
          JSON.stringify({
            _id: 'selfservice.kba',
            fromFlag: '${KBA_FLAG}',
            fromProcess: '${KBA_PROCESS}',
          })
        );

        const { code } = await push(started, ['-E', 'KBA_FLAG=flag-value'], {
          env: { KBA_PROCESS: 'process-value' },
        });

        expect(code).toBe(0);
        expect(bodiesOf(started)).toEqual([
          {
            _id: 'selfservice.kba',
            fromFlag: 'flag-value',
            fromProcess: 'process-value',
          },
        ]);
      },
      TIMEOUT
    );

    it(
      'sends an escaped placeholder as text',
      async () => {
        const started = await tenant({ entity: null });
        writeFile('{"_id":"selfservice.kba","a":"\\\\${KBA_TEXT} stays"}');

        const { code } = await push(started);

        expect(code).toBe(0);
        expect(bodiesOf(started)).toEqual([
          { _id: 'selfservice.kba', a: '${KBA_TEXT} stays' },
        ]);
      },
      TIMEOUT
    );

    it(
      'with --verbose says what it does on stderr, and still nothing on stdout',
      async () => {
        const started = await tenant({ entity: null });
        writeFile(FILE_TEXT);

        const { code, stdout, stderr } = await push(started, ['--verbose']);

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toMatch(/\nImporting kba configuration\.\n$/);
        expect(
          stderr
            .split('\n')
            .filter((line) => line === 'Importing kba configuration.')
        ).toHaveLength(1);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
      },
      TIMEOUT
    );
  });

  describe('a failure is exit code 1 with one header and no stack', () => {
    it(
      'pull: the tenant answers 500 to the read, and nothing is written',
      async () => {
        const started = await tenant({
          failRequests: [
            { method: 'GET', path: '/openidm/config/selfservice.kba' },
          ],
        });

        const { code, stdout, stderr } = await pull(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error exporting KBA')).toBe(1);
        expect(stderr).toContain('Status: 500');
        noStack(stderr);
        expect(requestsOf(started)).toEqual([GET_KBA]);
        expect(fs.readdirSync(work)).toEqual([]);
      },
      TIMEOUT
    );

    itWhenNotRoot(
      'pull: the folder cannot be made',
      async () => {
        const started = await tenant();
        const locked = path.join(work, 'locked');
        fs.mkdirSync(locked);
        fs.chmodSync(locked, 0o555);

        try {
          const { code, stdout, stderr } = await pull(started, [
            '-D',
            path.join(locked, 'inside'),
          ]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, 'Error exporting KBA')).toBe(1);
          noStack(stderr);
          expect(fs.readdirSync(locked)).toEqual([]);
        } finally {
          fs.chmodSync(locked, 0o755);
        }
      },
      TIMEOUT
    );

    it(
      'pull: the working directory is a file',
      async () => {
        const started = await tenant();
        const blocker = path.join(work, 'a-file');
        fs.writeFileSync(blocker, 'x');

        const { code, stdout, stderr } = await pull(started, ['-D', blocker]);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error exporting KBA')).toBe(1);
        noStack(stderr);
        expect(fs.readFileSync(blocker, 'utf8')).toBe('x');
      },
      TIMEOUT
    );

    it(
      'pull: a folder where the file belongs',
      async () => {
        const started = await tenant();
        fs.mkdirSync(fileOf(), { recursive: true });

        const { code, stdout, stderr } = await pull(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error exporting KBA')).toBe(1);
        noStack(stderr);
        expect(fs.statSync(fileOf()).isDirectory()).toBe(true);
      },
      TIMEOUT
    );

    it(
      'push: the file is missing, and nothing is sent',
      async () => {
        const started = await tenant({ entity: null });

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
      },
      TIMEOUT
    );

    it(
      'push: the file is not JSON, and nothing is sent',
      async () => {
        const started = await tenant({ entity: null });
        writeFile('this is not json');

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
      },
      TIMEOUT
    );

    it(
      'push: a placeholder has no value, and nothing is sent',
      async () => {
        const started = await tenant({ entity: null });
        writeFile('{"_id":"selfservice.kba","a":"${KBA_NO_VALUE}"}');

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        expect(stderr).toContain('KBA_NO_VALUE');
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
      },
      TIMEOUT
    );

    it(
      'push: the tenant answers 500 to the write',
      async () => {
        const started = await tenant({
          entity: null,
          failRequests: [
            { method: 'PUT', path: '/openidm/config/selfservice.kba' },
          ],
        });
        writeFile(FILE_TEXT);

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        expect(stderr).toContain('Status: 500');
        noStack(stderr);
        expect(requestsOf(started)).toEqual([PUT_KBA]);
      },
      TIMEOUT
    );

    it(
      'push: the value of a placeholder is in neither stream when the tenant refuses the write',
      async () => {
        const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
        const started = await tenant({
          entity: null,
          failRequests: [
            { method: 'PUT', path: '/openidm/config/selfservice.kba' },
          ],
        });
        writeFile('{"_id":"selfservice.kba","other":"${KBA_CANARY}"}');

        const { code, stdout, stderr } = await push(
          started,
          ['-E', `KBA_CANARY=${marker}`],
          { env: { KBA_CANARY: marker } }
        );

        // the value did go into the request (the placeholder was filled), and the run failed
        expect(code).toBe(1);
        expect(bodiesOf(started)).toEqual([
          { _id: 'selfservice.kba', other: marker },
        ]);
        expect(stdout).not.toContain(marker);
        expect(stderr).not.toContain(marker);
      },
      TIMEOUT
    );
  });

  describe('what the move onto the library changed (MIGRATION.md)', () => {
    // before: the push wrote the entity of the id that the file held (none: the word `undefined`)
    it.each([
      ['another id', '{"_id":"managed","a":1}'],
      ['no id', '{"a":1}'],
      [
        'an id that climbs out of the config path',
        '{"_id":"../managed/x","a":1}',
      ],
    ])(
      'push: a file with %s is refused, and nothing is sent',
      async (_label, text) => {
        const started = await tenant({ entity: null });
        writeFile(text);

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        expect(stderr).toContain('Error processing kba/selfservice.kba.json');
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
      },
      TIMEOUT
    );

    // before: the file was read with replacement characters and the entity was written with them
    it(
      'push: a file that is not valid UTF-8 is refused, and nothing is sent',
      async () => {
        const started = await tenant({ entity: null });
        fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
        fs.writeFileSync(
          fileOf(),
          Buffer.concat([
            Buffer.from('{"_id":"selfservice.kba","a":"'),
            Buffer.from([0xff, 0xfe]),
            Buffer.from('"}'),
          ])
        );

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        expect(stderr).toContain('not valid UTF-8');
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
      },
      TIMEOUT
    );

    // before: one line with the cause. Now the file and the folder that it needs are two entries of the writer, one cause
    it(
      'pull: a file where the folder belongs fails the file and the folder, each with its cause',
      async () => {
        const started = await tenant();
        fs.writeFileSync(path.join(work, 'kba'), 'not a folder');

        const { code, stdout, stderr } = await pull(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(
          EXPERIMENTAL_PULL +
            'Error exporting KBA\n' +
            "Error writing kba/selfservice.kba.json\n  The path 'kba' is a file, not a folder.\n" +
            "Error creating the folder kba\n  The path 'kba' is a file, not a folder.\n"
        );
        expect(fs.readFileSync(path.join(work, 'kba'), 'utf8')).toBe(
          'not a folder'
        );
      },
      TIMEOUT
    );

    itWhenNotRoot(
      'pull: a folder that cannot be made fails the file and the folder, each with its cause',
      async () => {
        const started = await tenant();
        const locked = path.join(work, 'locked');
        fs.mkdirSync(locked);
        fs.chmodSync(locked, 0o555);

        try {
          const { code, stdout, stderr } = await pull(started, ['-D', locked]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, 'Error exporting KBA')).toBe(1);
          expect(
            headers(stderr, 'Error writing kba/selfservice.kba.json')
          ).toBe(1);
          expect(headers(stderr, 'Error creating the folder kba')).toBe(1);
          expect(headers(stderr, 'EACCES')).toBe(2);
          expect(fs.readdirSync(locked)).toEqual([]);
        } finally {
          fs.chmodSync(locked, 0o755);
        }
      },
      TIMEOUT
    );

    // before: a file that was read-only could not be opened for writing, and the pull failed with EACCES
    it(
      'pull: a read-only file at the place is replaced, and keeps its mode',
      async () => {
        const started = await tenant();
        writeFile('{"ro":true}');
        fs.chmodSync(fileOf(), 0o444);

        const { code, stdout, stderr } = await pull(started);

        expect(code).toBe(0);
        expect(stdout).toBe('');
        expect(stderr).toBe(EXPERIMENTAL_PULL);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
        expect(fs.statSync(fileOf()).mode & 0o777).toBe(0o444);
        expect(listing(work)).toEqual(['kba/selfservice.kba.json']);
      },
      TIMEOUT
    );

    // before: the file was written through the link, into the other folder, and the pull succeeded
    it(
      'pull: a kba folder that is a link leaving the working folder fails, and nothing is written behind it',
      async () => {
        const started = await tenant();
        const root = path.join(work, 'root');
        const elsewhere = path.join(work, 'elsewhere');
        fs.mkdirSync(root);
        fs.mkdirSync(elsewhere);
        fs.writeFileSync(path.join(elsewhere, 'x.json'), '{}');
        fs.symlinkSync('../elsewhere', path.join(root, 'kba'));

        const { code, stdout, stderr } = await pull(started, ['-D', root]);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error exporting KBA')).toBe(1);
        expect(
          headers(
            stderr,
            "The link 'kba' leads out of the folder of the file set."
          )
        ).toBe(2);
        noStack(stderr);
        expect(fs.readdirSync(elsewhere)).toEqual(['x.json']);
        expect(fs.lstatSync(path.join(root, 'kba')).isSymbolicLink()).toBe(
          true
        );
      },
      TIMEOUT
    );

    // before: the name was looked up as the disk looks it up, so a folder or a file under another spelling was read and sent
    itOnCaseFoldingDisk.each([
      // the folder is the first folder of the path, which the reader of the command line refuses in another spelling
      [
        'a folder under another spelling',
        'KBA',
        'selfservice.kba.json',
        "The folder 'KBA' is spelled otherwise than 'kba', which is what is read: rename it.",
      ],
      [
        'a file under another spelling',
        'kba',
        'Selfservice.KBA.json',
        'The file kba/selfservice.kba.json does not exist.',
      ],
    ])(
      'push: %s is not read, and nothing is sent',
      async (_label, folder, name, said) => {
        const started = await tenant({ entity: null });
        fs.mkdirSync(path.join(work, folder), { recursive: true });
        fs.writeFileSync(path.join(work, folder, name), FILE_TEXT);

        const { code, stdout, stderr } = await push(started);

        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(headers(stderr, 'Error importing KBA')).toBe(1);
        expect(stderr).toContain(said);
        noStack(stderr);
        expect(requestsOf(started)).toEqual([]);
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
        expect(listing(work)).toEqual(['b/kba/selfservice.kba.json']);
        expect(fs.existsSync(path.join(work, 'a'))).toBe(false);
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
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(FILE_TEXT);
      },
      TIMEOUT
    );

    // before: a pull wrote the text as the tenant has it, and a push of it found no value for the name
    it(
      'pull: the text ${NAME} is written escaped, and a push sends it back as text',
      async () => {
        const started = await tenant({
          entity: {
            _id: 'selfservice.kba',
            note: 'a ${KBA_TEXT} b',
            price: '$5 {x}',
          },
        });

        const pulled = await pull(started);

        expect(pulled.code).toBe(0);
        expect(fs.readFileSync(fileOf(), 'utf8')).toBe(
          '{\n  "_id": "selfservice.kba",\n  "note": "a \\\\${KBA_TEXT} b",\n  "price": "$5 {x}"\n}\n'
        );
        const pushed = await push(started);
        expect(pushed.code).toBe(0);
        expect(pushed.stderr).toBe(EXPERIMENTAL_PUSH);
        expect(requestsOf(started)).toEqual([GET_KBA, PUT_KBA]);
        expect(bodiesOf(started)).toEqual([
          { _id: 'selfservice.kba', note: 'a ${KBA_TEXT} b', price: '$5 {x}' },
        ]);
      },
      TIMEOUT
    );

    it(
      'pull then push with -E: the name that has a value stays text',
      async () => {
        const started = await tenant({
          entity: { _id: 'selfservice.kba', note: 'a ${KBA_TEXT} b' },
        });

        await pull(started);
        const pushed = await push(started, ['-E', 'KBA_TEXT=filled']);

        expect(pushed.code).toBe(0);
        expect(bodiesOf(started)).toEqual([
          { _id: 'selfservice.kba', note: 'a ${KBA_TEXT} b' },
        ]);
      },
      TIMEOUT
    );
  });
});
