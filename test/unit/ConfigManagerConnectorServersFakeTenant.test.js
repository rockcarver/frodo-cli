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
 * `frodo config pull connector-servers` and `frodo config push connector-servers` (the transition alias is
 * `remote-servers`), the REAL CLI of this checkout against a fake AM (test/utils/FakeAm.mjs, in a separate process),
 * through the real library. The log of the requests that the tenant received and the bytes of the file say what the
 * commands do: this is the characterization of the type, written before it moved onto the file-set functions of the
 * library, so that the move is measured against the behaviour and not against the code. The rows that the move changes
 * on purpose are in the blocks that follow the characterization (each is in MIGRATION.md); every other row was green on
 * the code before the move.
 *
 * Pull: one read of the config entity `provisioner.openicf.connectorinfoprovider` and nothing else, one file below the
 * working directory (`-D`), which is made when it is missing, with the keys in order, a final newline, no modified
 * properties and no `_rev`; a file that is already there is replaced and no other file is touched. Push: one write of the
 * same entity with the body of the file. A failure is exit code 1, no stack, and the value of a placeholder is in no
 * output.
 *
 * Every key below is a stand-in made of a marker text, and the encrypted values are made-up bytes: no tenant, no secret,
 * no master key, no terminal. A temporary HOME and working directory keep it away from real profiles and files. Skipped on
 * Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const itWhenNotRoot =
  typeof process.getuid === 'function' && process.getuid() === 0 ? it.skip : it;

// the rows about a name under another spelling need a disk that ignores case (the default disk of macOS and Windows)
const itOnCaseFoldingDisk = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-rcs-probe-'));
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
const REMOTE_NOTICE =
  "'remote-servers' is now called 'connector-servers'. The old name still works and will be removed in a future major release.\n";
const experimental = (command) =>
  `Experimental feature in use: '${command}'. This feature may change without notice.\n`;

/**
 * The requests of a login and a logout: what a run sends before and after its own work. The two reads of the ESV lists
 * are here too: the push of a file that names `&{esv.rcs.key}` makes them once, before its write, to find out whether the
 * tenant holds that ESV (core 0030), and they are not what these tests are about.
 */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?|\/environment\/(variables|secrets)/;

const ID = 'provisioner.openicf.connectorinfoprovider';
const FOLDER = 'sync/rcs';
const FILE = `${FOLDER}/${ID}.json`;
const PULL = 'frodo config pull connector-servers';
const PUSH = 'frodo config push connector-servers';
const VERBOSE_PULL = 'Exporting RCS server configurations...';
const VERBOSE_PUSH = 'Import RCS config.';

/** What the tenant holds: the keys out of order, a `_rev`, modified properties, and no key that is in the clear. */
const MODIFIED = '2026-01-01T00:00:00.000Z';
const REV = '00000000-0000-0000-0000-000000000042';

/** The key of a connector server as IDM writes it once it is encrypted: made-up bytes, never a clear text. */
const ENCRYPTED_KEY = {
  $crypto: {
    type: 'x-simple-encryption',
    value: {
      cipher: 'AES/CBC/PKCS5Padding',
      stableId: 'openidm-sym-default',
      salt: 'c2FsdC1zYW1wbGU=',
      data: 'ZGF0YS1zYW1wbGU=',
      keySize: 16,
      purpose: 'idm.config.encryption',
      iv: 'aXYtc2FtcGxl',
      mac: 'bWFjLXNhbXBsZQ==',
    },
  },
};

/**
 * A stand-in for a key that is in the clear: a made-up text, never a real key. A test that must see that a value never
 * reaches an output or a file looks for it by this text.
 */
const MARKER = 'CLEAR-RCS-KEY-MARKER-5e1c-9f0a77b3';
/** A whole variable of the connector servers, as a pull writes it. */
const VARIABLE = /^\$\{CONNECTOR_SERVERS_[A-Z0-9_]+\}$/;
/** The warning line of a variable that a pull wrote for the place, as the library words it. */
const replacedLine = (place) =>
  new RegExp(
    `^connector servers '${ID}': The value of ${place.replace(/[[\]().$]/g, '\\$&')} is not written: the file has \\$\\{CONNECTOR_SERVERS_[A-Z0-9_]+\\} in its place, and a push fills it from the variable of that name\\.$`
  );

const ENTITY = {
  remoteConnectorServersGroups: [
    {
      name: 'matrix-group',
      algorithm: 'roundrobin',
      servers: [{ name: 'matrix-rcs' }, { name: 'zion-rcs' }],
    },
  ],
  remoteConnectorServers: [
    {
      name: 'matrix-rcs',
      host: 'rcs-matrix.example.com',
      port: 8759,
      useSSL: true,
      timeout: 0,
      protocolVersion: 'V1',
      // a reference to a secret of the tenant: text, and it stays as it is
      key: '&{esv.rcs.key}',
    },
    {
      name: 'zion-rcs',
      host: 'rcs-zion.example.com',
      port: 8759,
      useSSL: true,
      key: ENCRYPTED_KEY,
    },
    // a server that has no key
    {
      name: 'plain-rcs',
      host: 'rcs-plain.example.com',
      port: 8759,
      useSSL: false,
    },
  ],
  remoteConnectorClients: [
    { name: 'rcs', enabled: false, useSSL: true, clientId: 'rcs' },
  ],
  remoteConnectorClientsGroups: [],
  connectorsLocation: 'connectors',
  _rev: REV,
  lastModifiedDate: MODIFIED,
  _id: ID,
};

const ENTITY_TEXT = `{
  "_id": "provisioner.openicf.connectorinfoprovider",
  "connectorsLocation": "connectors",
  "remoteConnectorClients": [
    {
      "clientId": "rcs",
      "enabled": false,
      "name": "rcs",
      "useSSL": true
    }
  ],
  "remoteConnectorClientsGroups": [],
  "remoteConnectorServers": [
    {
      "host": "rcs-matrix.example.com",
      "key": "&{esv.rcs.key}",
      "name": "matrix-rcs",
      "port": 8759,
      "protocolVersion": "V1",
      "timeout": 0,
      "useSSL": true
    },
    {
      "host": "rcs-zion.example.com",
      "key": {
        "$crypto": {
          "type": "x-simple-encryption",
          "value": {
            "cipher": "AES/CBC/PKCS5Padding",
            "data": "ZGF0YS1zYW1wbGU=",
            "iv": "aXYtc2FtcGxl",
            "keySize": 16,
            "mac": "bWFjLXNhbXBsZQ==",
            "purpose": "idm.config.encryption",
            "salt": "c2FsdC1zYW1wbGU=",
            "stableId": "openidm-sym-default"
          }
        }
      },
      "name": "zion-rcs",
      "port": 8759,
      "useSSL": true
    },
    {
      "host": "rcs-plain.example.com",
      "name": "plain-rcs",
      "port": 8759,
      "useSSL": false
    }
  ],
  "remoteConnectorServersGroups": [
    {
      "algorithm": "roundrobin",
      "name": "matrix-group",
      "servers": [
        {
          "name": "matrix-rcs"
        },
        {
          "name": "zion-rcs"
        }
      ]
    }
  ]
}
`;

suite(
  'config pull and config push of the connector servers against a fake tenant',
  () => {
    let home;
    let work;
    let fakes;
    let counter;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-rcs-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-rcs-work-'));
      fakes = [];
      counter = 0;
    });

    afterEach(() => {
      for (const { fake } of fakes) fake.stop();
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Starts a fake tenant that holds the entity (or none) and whose log is a file of its own. */
    async function tenant({ entity = ENTITY, failRequests } = {}) {
      counter += 1;
      const record = path.join(home, `requests-${counter}.jsonl`);
      const fake = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        idmEntities: entity === null ? {} : { [ID]: entity },
        // the ESV that the file of the entity names (`&{esv.rcs.key}`), so that the push of it is not refused
        variables: ['esv-rcs-key'],
        secrets: [],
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
      cli(['config', 'pull', 'connector-servers', ...extra], started, options);
    // -y for the pushes, which ask before they delete: the requests that these tests count are the ones of the push (the
    // question and what it reads are ListReplacementGuardFakeTenant.test.js)
    const push = (started, extra = [], options) =>
      cli(
        ['config', 'push', 'connector-servers', '-y', ...extra],
        started,
        options
      );
    const pushAllStatic = (started, extra = [], options) =>
      cli(['config', 'push', 'all-static', '-y', ...extra], started, options);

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

    /** The entity of the tenant with the given entries as its remote connector servers. */
    const entityWith = (servers, rest = {}) => ({
      _id: ID,
      remoteConnectorServers: servers,
      ...rest,
    });
    /** Every file below the folders, as `[path, text]`: the places that a value could be written to. */
    const filesUnder = (...folders) =>
      folders.flatMap((folder) =>
        listing(folder).map((relative) => [
          path.join(folder, relative),
          fs.readFileSync(path.join(folder, relative), 'utf8'),
        ])
      );
    /** The files below the folders that hold the text. */
    const filesHolding = (text, ...folders) =>
      filesUnder(...folders)
        .filter(([, content]) => content.includes(text))
        .map(([file]) => file);

    const GET = `GET /openidm/config/${ID}`;
    const PUT = `PUT /openidm/config/${ID}`;
    /** The options of a fake tenant that answers 500 to the read of the entity, and to its write. */
    const failingRead = {
      failRequests: [{ method: 'GET', path: `/openidm/config/${ID}` }],
    };
    const failingWrite = {
      entity: null,
      failRequests: [{ method: 'PUT', path: `/openidm/config/${ID}` }],
    };
    const fileOf = (folder = work) => path.join(folder, ...FILE.split('/'));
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
          expect(stderr).toBe(experimental(PULL));
          expect(requestsOf(started)).toEqual([GET]);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
          // nothing else is made: no other file, no temporary file left behind
          expect(listing(work)).toEqual([FILE]);
        },
        TIMEOUT
      );

      it(
        'through the old names config-manager and remote-servers does the same and adds the notices',
        async () => {
          const started = await tenant();

          const { code, stdout, stderr } = await cli(
            ['config-manager', 'pull', 'remote-servers'],
            started
          );

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(
            ALIAS_NOTICE + REMOTE_NOTICE + experimental(PULL)
          );
          expect(requestsOf(started)).toEqual([GET]);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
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
          expect(fs.readFileSync(fileOf(target), 'utf8')).toBe(ENTITY_TEXT);
          expect(listing(work)).toEqual([`deep/er/${FILE}`]);
        },
        TIMEOUT
      );

      it(
        'replaces the file that is there, and leaves every other file of the folder and of the neighbour folders alone',
        async () => {
          const started = await tenant();
          writeFile('{"old":true}');
          fs.writeFileSync(path.join(work, FOLDER, 'other.json'), '{"keep":1}');
          // `sync/connectors` and `sync/mappings` belong to other types
          fs.mkdirSync(path.join(work, 'sync', 'connectors'), {
            recursive: true,
          });
          fs.writeFileSync(
            path.join(work, 'sync', 'connectors', 'zion.json'),
            '{"c":1}'
          );
          fs.mkdirSync(path.join(work, 'sync', 'mappings'), {
            recursive: true,
          });
          fs.writeFileSync(
            path.join(work, 'sync', 'mappings', 'zion.json'),
            '{"m":1}'
          );
          fs.writeFileSync(path.join(work, 'unrelated.txt'), 'unrelated');

          const { code } = await pull(started);

          expect(code).toBe(0);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
          expect(listing(work)).toEqual(
            [
              `${FOLDER}/other.json`,
              FILE,
              'sync/connectors/zion.json',
              'sync/mappings/zion.json',
              'unrelated.txt',
            ].sort()
          );
          expect(
            fs.readFileSync(path.join(work, FOLDER, 'other.json'), 'utf8')
          ).toBe('{"keep":1}');
          expect(
            fs.readFileSync(
              path.join(work, 'sync', 'connectors', 'zion.json'),
              'utf8'
            )
          ).toBe('{"c":1}');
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
          // the line of the command comes after the login
          expect(stderr).toContain(`\n${VERBOSE_PULL}\n`);
          expect(
            stderr.split('\n').filter((line) => line === VERBOSE_PULL)
          ).toHaveLength(1);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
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
          expect(requestsOf(started)).toEqual([GET, GET]);
          expect(listing(work)).toEqual([FILE]);
        },
        TIMEOUT
      );

      it(
        'never writes a value for a placeholder: a variable of the process and of -E stay out of the file',
        async () => {
          const marker = 'PULL-MARKER-4c1e-0123456789';
          const started = await tenant();

          const { code } = await pull(started, ['-E', `T_NAME=${marker}`], {
            env: { T_NAME: marker },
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
          writeFile(ENTITY_TEXT);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(experimental(PUSH));
          expect(requestsOf(started)).toEqual([PUT]);
          expect(bodiesOf(started)).toEqual([JSON.parse(ENTITY_TEXT)]);
          // the push does not change the folder
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
          expect(listing(work)).toEqual([FILE]);
        },
        TIMEOUT
      );

      it(
        'through the old names config-manager and remote-servers does the same and adds the notices',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(ENTITY_TEXT);

          const { code, stdout, stderr } = await cli(
            ['config-manager', 'push', 'remote-servers', '-y'],
            started
          );

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(
            ALIAS_NOTICE +
              "'remote-servers' is now called 'connector-servers'. The old name still works and will be removed in a future major release.\n" +
              experimental(PUSH)
          );
          expect(requestsOf(started)).toEqual([PUT]);
          expect(bodiesOf(started)).toEqual([JSON.parse(ENTITY_TEXT)]);
        },
        TIMEOUT
      );

      it(
        'reads the folder that -D names',
        async () => {
          const started = await tenant({ entity: null });
          const source = path.join(work, 'elsewhere');
          writeFile(ENTITY_TEXT, source);

          const { code } = await push(started, ['-D', source]);

          expect(code).toBe(0);
          expect(requestsOf(started)).toEqual([PUT]);
          expect(bodiesOf(started)).toEqual([JSON.parse(ENTITY_TEXT)]);
        },
        TIMEOUT
      );

      it(
        'never reads any file of the folder but the one: a stray file with another id sends nothing',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(ENTITY_TEXT);
          fs.writeFileSync(
            path.join(work, FOLDER, 'other.json'),
            '{"_id":"managed","a":1}'
          );

          const { code } = await push(started);

          expect(code).toBe(0);
          expect(requestsOf(started)).toEqual([PUT]);
        },
        TIMEOUT
      );

      it(
        'pull, push, pull: the second pull writes the bytes of the first, the tenant holds what it held, and the keys survive as they are',
        async () => {
          const started = await tenant();

          const first = await pull(started);
          const bytes = fs.readFileSync(fileOf(), 'utf8');
          const pushed = await push(started);
          const second = await pull(started);

          expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(bytes);
          expect(bytes).toBe(ENTITY_TEXT);
          expect(requestsOf(started)).toEqual([GET, PUT, GET]);
          const [body] = bodiesOf(started);
          expect(body).toEqual(JSON.parse(ENTITY_TEXT));
          // the reference and the encrypted key go back as they came, and no clear text is added
          expect(body.remoteConnectorServers[0].key).toBe('&{esv.rcs.key}');
          expect(body.remoteConnectorServers[1].key).toEqual(ENCRYPTED_KEY);
          expect(Object.hasOwn(body.remoteConnectorServers[2], 'key')).toBe(
            false
          );
          expect(JSON.stringify(body)).not.toMatch(/clear/i);
          expect(Object.hasOwn(body, '_rev')).toBe(false);
        },
        TIMEOUT
      );

      it(
        'fills a placeholder that the file holds from -E',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(
            JSON.stringify({
              _id: ID,
              fromFlag: '${T_FLAG}',
            })
          );

          const { code } = await push(started, ['-E', 'T_FLAG=flag-value']);

          expect(code).toBe(0);
          expect(bodiesOf(started)).toEqual([
            { _id: ID, fromFlag: 'flag-value' },
          ]);
        },
        TIMEOUT
      );

      it(
        'with --verbose says what it does on stderr, and still nothing on stdout',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(ENTITY_TEXT);

          const { code, stdout, stderr } = await push(started, ['--verbose']);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toContain(`\n${VERBOSE_PUSH}\n`);
          expect(
            stderr.split('\n').filter((line) => line === VERBOSE_PUSH)
          ).toHaveLength(1);
          expect(requestsOf(started)).toEqual([PUT]);
        },
        TIMEOUT
      );
    });

    describe('a failure is exit code 1 with no stack', () => {
      it(
        'pull: the tenant answers 500 to the read, and nothing is written',
        async () => {
          const started = await tenant(failingRead);

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toMatch(/Error exporting /);
          expect(stderr).toContain('Status: 500');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([GET]);
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'pull: the tenant holds no such entity, and nothing is written',
        async () => {
          const started = await tenant({ entity: null });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toMatch(/Error exporting /);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([GET]);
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
            expect(stderr).toMatch(/Error exporting /);
            noStack(stderr);
            expect(fs.readdirSync(locked)).toEqual([]);
          } finally {
            fs.chmodSync(locked, 0o755);
          }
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
          expect(stderr).toMatch(/Error importing /);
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
          expect(stderr).toMatch(/Error importing /);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'push: a placeholder has no value, and nothing is sent',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(`{"_id":"${ID}","a":"\${T_NO_VALUE}"}`);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toMatch(/Error importing /);
          expect(stderr).toContain('T_NO_VALUE');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'push: the tenant answers 500 to the write',
        async () => {
          const started = await tenant(failingWrite);
          writeFile(ENTITY_TEXT);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toMatch(/Error importing /);
          expect(stderr).toContain('Status: 500');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([PUT]);
        },
        TIMEOUT
      );

      it(
        'push: the value of a placeholder is in neither stream when the tenant refuses the write',
        async () => {
          const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
          const started = await tenant(failingWrite);
          writeFile(`{"_id":"${ID}","other":"\${T_CANARY}"}`);

          const { code, stdout, stderr } = await push(
            started,
            ['-E', `T_CANARY=${marker}`],
            { env: { T_CANARY: marker } }
          );

          // the value did go into the request (the placeholder was filled), and the run failed
          expect(code).toBe(1);
          expect(bodiesOf(started)).toEqual([{ _id: ID, other: marker }]);
          expect(stdout).not.toContain(marker);
          expect(stderr).not.toContain(marker);
        },
        TIMEOUT
      );
    });

    describe('push all-static', () => {
      it(
        'a tree that holds only the file of the type writes that one entity, and nothing else',
        async () => {
          const started = await tenant({ entity: null });
          writeFile(ENTITY_TEXT);

          const { code, stdout } = await pushAllStatic(started, ['-D', work]);

          expect(code).toBe(0);
          expect(stdout).not.toContain('steps failed');
          expect(requestsOf(started)).toEqual([PUT]);
          expect(bodiesOf(started)).toEqual([JSON.parse(ENTITY_TEXT)]);
          expect(listing(work)).toEqual([FILE]);
        },
        TIMEOUT
      );
    });
    describe('a value that stands for a key in the clear', () => {
      /** The output flags that show most: nothing of a key may be in what they print. */
      const LOUD = ['--verbose', '--debug', '--curlirize'];
      it(
        'pull: a key in the clear in the remote connector clients or in the groups gets a variable, told by its place',
        async () => {
          // the whole entity is looked at, not only the entries of remoteConnectorServers: the keys of the other lists get a
          // variable as well
          const started = await tenant({
            entity: entityWith(
              [{ name: 'matrix-rcs', key: '&{esv.rcs.key}' }],
              {
                remoteConnectorClients: [{ name: 'rcs', key: MARKER }],
                remoteConnectorServersGroups: [
                  { name: 'matrix-group', key: MARKER },
                ],
              }
            ),
          });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          expect(lines.slice(1, -1).sort()).toEqual([
            expect.stringMatching(replacedLine('remoteConnectorClients[0].key')),
            expect.stringMatching(
              replacedLine('remoteConnectorServersGroups[0].key')
            ),
          ]);
          expect(stderr).not.toContain(MARKER);
          expect(requestsOf(started)).toEqual([GET]);
          const written = fs.readFileSync(fileOf(), 'utf8');
          expect(written).not.toContain(MARKER);
          expect(JSON.parse(written).remoteConnectorClients[0].key).toMatch(
            VARIABLE
          );
        },
        TIMEOUT
      );

      it(
        'pull: the key of a server is on neither stream, also with --verbose --debug --curlirize',
        async () => {
          const started = await tenant({
            entity: entityWith([{ name: 'matrix-rcs', key: MARKER }]),
          });

          const quiet = await pull(started);
          const loud = await pull(started, LOUD);

          for (const { stdout, stderr } of [quiet, loud]) {
            expect(stdout).not.toContain(MARKER);
            expect(stderr).not.toContain(MARKER);
          }
        },
        TIMEOUT
      );

      it(
        'push: a file that holds a key is sent as the file holds it, and a refused write prints no key on either stream with --verbose --debug',
        async () => {
          const text = JSON.stringify({
            _id: ID,
            remoteConnectorServers: [{ name: 'matrix-rcs', key: MARKER }],
          });
          const accepted = await tenant({ entity: null });
          writeFile(text);

          const sent = await push(accepted);

          // the push does not look at the keys: a person may write one to be set
          expect(sent.code).toBe(0);
          expect(bodiesOf(accepted)).toEqual([JSON.parse(text)]);
          expect(sent.stdout).not.toContain(MARKER);
          expect(sent.stderr).not.toContain(MARKER);

          const refused = await tenant(failingWrite);
          const failed = await push(refused, ['--verbose', '--debug']);

          expect(failed.code).toBe(1);
          expect(failed.stdout).not.toContain(MARKER);
          expect(failed.stderr).not.toContain(MARKER);
        },
        TIMEOUT
      );
    });
    // what the move onto the library changed, one row for each difference that MIGRATION.md names; every one of them was red
    // on the code before the type moved, except where a row says that it holds on both
    describe('a key in the clear is never written (a pull writes a variable in its place)', () => {
      /** The line of a pull that writes no file for a number: no variable can stand for one. */
      const numberLine = (place = 'remoteConnectorServers[0].key') =>
        new RegExp(
          `^connector servers '${ID}': No file is written for it: the value of ${place.replace(/[[\]().$]/g, '\\$&')}\\S* is a number, and a variable cannot stand for a secret that is a number\\.$`
        );
      /** The flags that print most: nothing of a key may be in what they print. */
      const LOUD = ['--verbose', '--debug', '--curlirize'];
      /** A key that is a number, which a search for the marker text cannot find: its digits are looked for instead. */
      const NUMBER = 424242424242;
      /** What is in the first column is what the key of the entry is: a text that a variable stands for, or a value that holds one. */
      const REPLACED = [
        ['a clear text', MARKER, MARKER],
        ['an empty reference', '&{}', undefined],
        [
          'a reference with a default that holds a text',
          `&{a|${MARKER}}`,
          MARKER,
        ],
        ['a reference with a blank in front', ` &{a-${MARKER}}`, MARKER],
        ['a reference with a blank behind', `&{a-${MARKER}} `, MARKER],
        ['a reference with a line feed behind', `&{a-${MARKER}}\n`, MARKER],
        ['text in front of a reference', `${MARKER}&{a}`, MARKER],
        ['text behind a reference', `&{a}${MARKER}`, MARKER],
        ['a reference with a blank inside', '&{a b}', undefined],
        ['a list', [MARKER], MARKER],
        ['an object that is not an encrypted value', { clear: MARKER }, MARKER],
        ['$crypto that is a text', { $crypto: MARKER }, MARKER],
        [
          '$crypto with an empty type',
          { $crypto: { type: '', value: { data: MARKER } } },
          MARKER,
        ],
        [
          '$crypto with a value that is a list',
          { $crypto: { type: 'x-simple-encryption', value: [MARKER] } },
          MARKER,
        ],
        [
          '$crypto beside another key',
          {
            $crypto: {
              type: 'x-simple-encryption',
              value: { data: 'ZGF0YQ==' },
            },
            clear: MARKER,
          },
          MARKER,
        ],
        [
          '$crypto with a member beside type and value',
          {
            $crypto: {
              type: 'x-simple-encryption',
              value: { data: 'ZGF0YQ==' },
              clear: MARKER,
            },
          },
          MARKER,
        ],
        [
          '$crypto with a type that holds a blank',
          { $crypto: { type: 'x simple', value: { data: 'ZGF0YQ==' } } },
          undefined,
        ],
        [
          '$crypto with a value that holds no data',
          { $crypto: { type: 'x-simple-encryption', value: { iv: 'aXY=' } } },
          undefined,
        ],
        [
          '$crypto with a data that is an empty text',
          { $crypto: { type: 'x-simple-encryption', value: { data: '' } } },
          undefined,
        ],
        [
          '$crypto with a member of the value that is an object',
          {
            $crypto: {
              type: 'x-simple-encryption',
              value: { data: 'ZGF0YQ==', clear: { text: MARKER } },
            },
          },
          MARKER,
        ],
      ];
      /** The keys that are or hold a number: no variable can stand for one. */
      const REFUSED = [
        ['a number', NUMBER, String(NUMBER)],
        [
          '$crypto with a type that is a number',
          { $crypto: { type: 7, value: { data: MARKER } } },
          MARKER,
        ],
        [
          '$crypto with a data that is a number',
          { $crypto: { type: 'x-simple-encryption', value: { data: 5 } } },
          undefined,
        ],
      ];
      const entityOf = (key) =>
        entityWith([
          { name: 'matrix-rcs', host: 'rcs-matrix.example.com', key },
        ]);

      // before: the key was written to the file
      it.each(REPLACED)(
        'pull: %s as the key of a server writes a variable in its place, warns with the place, and exits 0',
        async (_label, key, leak) => {
          const started = await tenant({ entity: entityOf(key) });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          const warnings = lines.slice(1, -1);
          expect(warnings.length).toBeGreaterThan(0);
          for (const line of warnings) {
            expect(line).toMatch(
              /: The value of remoteConnectorServers\[0\]\.key\S* is not written: the file has \$\{CONNECTOR_SERVERS_[A-Z0-9_]+\} in its place/
            );
          }
          expect(requestsOf(started)).toEqual([GET]);
          const written = fs.readFileSync(fileOf(), 'utf8');
          expect(written).toContain('${CONNECTOR_SERVERS_');
          if (leak !== undefined) {
            expect(written).not.toContain(leak);
            expect(stderr).not.toContain(leak);
          }
        },
        TIMEOUT
      );

      it.each(REPLACED.filter(([, , leak]) => leak !== undefined))(
        'pull: %s as the key is in no stream, also with --verbose --debug --curlirize, and in no file under HOME or the folder',
        async (_label, key, leak) => {
          const started = await tenant({ entity: entityOf(key) });

          const quiet = await pull(started);
          const loud = await pull(started, LOUD);

          expect([quiet.code, loud.code]).toEqual([0, 0]);
          for (const { stdout, stderr } of [quiet, loud]) {
            expect(stdout).not.toContain(leak);
            expect(stderr).not.toContain(leak);
          }
          expect(filesHolding(leak, home, work)).toEqual([]);
        },
        TIMEOUT
      );

      it.each(REFUSED)(
        'pull: %s as the key of a server writes no file, prints one line that names the place, and exits 1',
        async (_label, key, leak) => {
          const started = await tenant({ entity: entityOf(key) });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          expect(lines[1]).toMatch(numberLine());
          expect(lines.slice(2)).toEqual(['']);
          if (leak !== undefined) expect(stderr).not.toContain(leak);
          expect(requestsOf(started)).toEqual([GET]);
          // no file and no folder
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'pull then push with the variable in -E sends the key that the tenant held',
        async () => {
          const started = await tenant({ entity: entityOf(MARKER) });
          const pulled = await pull(started);
          expect(pulled.code).toBe(0);
          const [variable] = fs
            .readFileSync(fileOf(), 'utf8')
            .match(/CONNECTOR_SERVERS_[A-Z0-9_]+/);

          const accepted = await tenant({ entity: null });
          const sent = await push(accepted, ['-E', `${variable}=${MARKER}`]);

          expect(sent.code).toBe(0);
          expect(bodiesOf(accepted)[0].remoteConnectorServers[0].key).toBe(
            MARKER
          );
          expect(`${sent.stdout}${sent.stderr}`).not.toContain(MARKER);
        },
        TIMEOUT
      );

      // these hold before and after: the keys that may be written
      it.each([
        ['absent', undefined],
        ['null', null],
        ['an empty text', ''],
        [
          'a reference of letters, digits, a dot, a hyphen and an underscore',
          '&{a_b-c.d}',
        ],
        ['an encrypted value', ENCRYPTED_KEY],
        ['the stock reference of ForgeOps', '&{rs.client.secret|password}'],
        ['true', true],
      ])(
        'pull: %s as the key is written as the tenant has it, exit 0',
        async (_label, key) => {
          const started = await tenant({ entity: entityOf(key) });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(experimental(PULL));
          const written = JSON.parse(fs.readFileSync(fileOf(), 'utf8'));
          expect(written.remoteConnectorServers).toEqual([
            {
              host: 'rcs-matrix.example.com',
              name: 'matrix-rcs',
              ...(key === undefined ? {} : { key }),
            },
          ]);
        },
        TIMEOUT
      );

      it(
        'pull: each key in the clear gets a variable of its own, and what is no secret stays',
        async () => {
          const started = await tenant({
            entity: entityWith([
              { name: 'fine-rcs', key: '&{esv.rcs.key}' },
              { name: 'first-rcs', key: MARKER },
              { name: 'second-rcs', key: `${MARKER}-2` },
              { name: 'third-rcs', key: true },
            ]),
          });

          const { code, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stderr).not.toContain(MARKER);
          const keys = JSON.parse(
            fs.readFileSync(fileOf(), 'utf8')
          ).remoteConnectorServers.map((server) => server.key);
          expect(keys[0]).toBe('&{esv.rcs.key}');
          expect(keys[1]).toMatch(VARIABLE);
          expect(keys[2]).toMatch(VARIABLE);
          expect(keys[2]).not.toBe(keys[1]);
          expect(keys[3]).toBe(true);
        },
        TIMEOUT
      );

      it(
        'pull: an entry that has no name gets a variable too',
        async () => {
          const started = await tenant({
            entity: entityWith([
              { key: MARKER },
              { name: 'second-rcs', key: false },
            ]),
          });

          const { code, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stderr.split('\n')[1]).toMatch(
            replacedLine('remoteConnectorServers[0].key')
          );
          expect(stderr).not.toContain(MARKER);
        },
        TIMEOUT
      );

      // the name of an entry comes from the tenant: it reaches a terminal only written out, and cut
      it.each([
        ['a bidirectional control', 'a\u202eb'],
        ['an escape', 'a\u001b[31mb'],
        ['a line feed', 'a\nb'],
        ['a zero-width character', 'a\u200bb'],
        ['a quote', 'a"b'],
        ['a backslash', 'a\\b'],
        ['100 characters', 'n'.repeat(100)],
      ])(
        'pull: the key of an entry named with %s gets a variable, and no raw character of the name reaches either stream',
        async (_label, name) => {
          const started = await tenant({
            entity: entityWith([{ name, key: MARKER }]),
          });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stderr.split('\n')[1]).toMatch(
            replacedLine('remoteConnectorServers[0].key')
          );
          // a line feed that is not between two lines, an escape, a bidirectional control, a zero-width character
          for (const text of [stdout, stderr]) {
            expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u202e]/);
          }
          expect(stderr.split('\n')).toHaveLength(3);
          expect(stderr).not.toContain(MARKER);
          expect(
            JSON.parse(fs.readFileSync(fileOf(), 'utf8'))
              .remoteConnectorServers[0].name
          ).toBe(name);
        },
        TIMEOUT
      );

      // the rule goes by the whole name of a member, and an encrypted value is looked at for its shape only; since
      // frodo-lib 5.0.0-83 the names are twelve, so `privateKey` and `token` are refused (see the rows of the table below)
      // and a name that merely starts with one of them (`privateKeyId`, `tokenEndpoint`) is written as the tenant has it
      it(
        'pull: other member names, and what an encrypted value holds beyond its shape, are written as the tenant has them, exit 0',
        async () => {
          const closed = {
            $crypto: {
              type: 'x-simple-encryption',
              value: { data: MARKER, iv: 'aXY=' },
            },
          };
          const started = await tenant({
            entity: entityWith(
              [
                {
                  name: 'matrix-rcs',
                  key: closed,
                  keyAlias: 'alias',
                  privateKeyId: 'not-a-listed-name',
                  tokenEndpoint: 'not-a-listed-name',
                },
              ],
              { keys: [], passwordPolicy: { minLength: 8 } }
            ),
          });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(experimental(PULL));
          const written = JSON.parse(fs.readFileSync(fileOf(), 'utf8'));
          expect(written.remoteConnectorServers).toEqual([
            {
              key: closed,
              keyAlias: 'alias',
              name: 'matrix-rcs',
              privateKeyId: 'not-a-listed-name',
              tokenEndpoint: 'not-a-listed-name',
            },
          ]);
          expect(written.passwordPolicy).toEqual({ minLength: 8 });
        },
        TIMEOUT
      );

      // the whole entity is looked at, by the name of a member (any case, with or without `_` and `-`), at any depth
      it.each([
        [
          'a password inside a server',
          entityWith([
            { name: 'matrix-rcs', proxy: { password: MARKER, port: 1 } },
          ]),
          'remoteConnectorServers[0].proxy.password',
        ],
        [
          'a sharedKey at the top of the entity',
          entityWith([{ name: 'matrix-rcs' }], { sharedKey: MARKER }),
          'sharedKey',
        ],
        [
          'a Client_Secret (another case, with an underscore) of a group',
          entityWith([{ name: 'matrix-rcs' }], {
            remoteConnectorServersGroups: [
              { name: 'g', Client_Secret: MARKER },
            ],
          }),
          'remoteConnectorServersGroups[0].Client_Secret',
        ],
        [
          'a secret of the groups of the clients',
          entityWith([{ name: 'matrix-rcs' }], {
            remoteConnectorClientsGroups: [{ name: 'g', secret: MARKER }],
          }),
          'remoteConnectorClientsGroups[0].secret',
        ],
        // the two names that frodo-lib 5.0.0-83 added and that this suite wrote as the tenant has them before
        [
          'a privateKey inside a server',
          entityWith([{ name: 'matrix-rcs', privateKey: MARKER }]),
          'remoteConnectorServers[0].privateKey',
        ],
        [
          'a token inside a server',
          entityWith([{ name: 'matrix-rcs', token: MARKER }]),
          'remoteConnectorServers[0].token',
        ],
      ])(
        'pull: %s gets a variable, and the line tells the place by its path',
        async (_label, entity, place) => {
          const started = await tenant({ entity });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          expect(lines[1]).toMatch(replacedLine(place));
          expect(lines.slice(2)).toEqual(['']);
          expect(stderr).not.toContain(MARKER);
          expect(requestsOf(started)).toEqual([GET]);
          expect(fs.readFileSync(fileOf(), 'utf8')).not.toContain(MARKER);
        },
        TIMEOUT
      );

      it(
        'pull: a member called password that is an object with a number writes no file',
        async () => {
          const started = await tenant({
            entity: entityWith([{ name: 'matrix-rcs' }], {
              policy: { password: { minLength: 8 } },
            }),
          });

          const { code, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stderr.split('\n')[1]).toMatch(numberLine('policy.password'));
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      // a secret cannot be looked for in a list that is not a list, or in an entry that is not an object
      it.each([
        [
          'a list that is a text',
          entityWith([{ name: 'matrix-rcs' }], { remoteConnectorClients: 'x' }),
          'remoteConnectorClients',
          'a list',
        ],
        [
          'a list that is null',
          entityWith([{ name: 'matrix-rcs' }], {
            remoteConnectorServersGroups: null,
          }),
          'remoteConnectorServersGroups',
          'a list',
        ],
        [
          'an entry that is a text',
          entityWith(['matrix-rcs']),
          'remoteConnectorServers[0]',
          'an object',
        ],
      ])(
        'pull: %s is refused, and no file is written',
        async (_label, entity, place, expected) => {
          const started = await tenant({ entity });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[1]).toBe(
            `connector servers '${ID}': The member "${place}" is not ${expected}, so no file was written for the connector servers: a secret in the clear cannot be ruled out.`
          );
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'pull all-static with --allow-failures: the refused step does not change the exit code, and no file is written for it',
        async () => {
          const started = await tenant({ entity: entityOf(NUMBER) });

          const { code, stdout, stderr } = await cli(
            ['config', 'pull', 'all-static', '-D', work, '--allow-failures'],
            started
          );

          expect(code).toBe(0);
          expect(`${stdout}${stderr}`).toMatch(/- connector-servers\b/);
          expect(`${stdout}${stderr}`).not.toContain(String(NUMBER));
          expect(fs.existsSync(path.join(work, 'sync', 'rcs'))).toBe(false);
        },
        TIMEOUT
      );

      // before: the file of an earlier pull was replaced by the one with the key
      it(
        'pull: a file of an earlier pull stays as it is, byte for byte, and so does every other file',
        async () => {
          const started = await tenant({ entity: entityOf(NUMBER) });
          writeFile(ENTITY_TEXT);
          fs.writeFileSync(path.join(work, FOLDER, 'other.json'), '{"keep":1}');

          const { code } = await pull(started);

          expect(code).toBe(1);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
          expect(listing(work)).toEqual([`${FOLDER}/other.json`, FILE]);
        },
        TIMEOUT
      );

      // before: the folder was made by the write of the file
      it(
        'pull: -D names a folder that is made, and nothing is made in it',
        async () => {
          const started = await tenant({ entity: entityOf(NUMBER) });
          const target = path.join(work, 'deep', 'er');

          const { code } = await pull(started, ['-D', target]);

          expect(code).toBe(1);
          expect(fs.readdirSync(target)).toEqual([]);
        },
        TIMEOUT
      );

      // the rule of the entry holds for the aggregates too: the command that runs many steps runs the others
      it(
        'pull all-static: the step connector-servers fails, the finding is printed, the summary names the step, the others run, and nothing is written for it',
        async () => {
          const started = await tenant({ entity: entityOf(NUMBER) });

          const { code, stdout, stderr } = await cli(
            ['config', 'pull', 'all-static', '-D', work],
            started
          );

          const text = `${stdout}${stderr}`;
          // other steps fail against this tenant too, so the exit code is not what is looked at
          expect(code).toBe(1);
          expect(stderr).toContain(
            `connector servers '${ID}': No file is written for it: the value of remoteConnectorServers[0].key is a number`
          );
          expect(text).toMatch(/\d+ of \d+ steps failed:/);
          expect(text).toMatch(/- connector-servers\b/);
          expect(requestsOf(started)).toContain(GET);
          expect(fs.existsSync(path.join(work, 'sync', 'rcs'))).toBe(false);
          expect(text).not.toContain(String(NUMBER));
          expect(filesHolding(String(NUMBER), home, work)).toEqual([]);
        },
        TIMEOUT
      );

      // before: the pull of the step wrote the file with the key, in every aggregate
      it.each([
        ['pull all', (folder) => ['config', 'pull', 'all', '-C', folder]],
        ['pull all-static', () => ['config', 'pull', 'all-static']],
      ])(
        '%s with --verbose --debug --curlirize: the key is in no stream and in no file under HOME or the folder, and the summary names the step',
        async (_command, argsOf) => {
          const started = await tenant({ entity: entityOf(NUMBER) });
          const configFolder = path.join(home, 'config-folder');
          fs.mkdirSync(configFolder);

          const { code, stdout, stderr } = await cli(
            [...argsOf(configFolder), '-D', work, ...LOUD],
            started
          );

          const text = `${stdout}${stderr}`;
          expect(code).toBe(1);
          expect(text).toMatch(/- connector-servers\b/);
          expect(text).not.toContain(String(NUMBER));
          expect(filesHolding(String(NUMBER), home, work)).toEqual([]);
          expect(fs.existsSync(path.join(work, 'sync', 'rcs'))).toBe(false);
        },
        TIMEOUT
      );
    });

    describe('the id of the file must be the id of the entity', () => {
      const header = 'Error importing connector servers';
      // what the library says about the file: it holds another id, or none that is a text
      const OTHER_ID = 'does not hold the id of this type';
      const NOT_A_TEXT = 'holds no _id that is a text';
      const refused = [
        ['another id', '{"_id":"access","a":1}', OTHER_ID],
        ['no id', '{"a":1}', NOT_A_TEXT],
        [
          'an id that climbs out of the config path',
          '{"_id":"../managed/x","a":1}',
          OTHER_ID,
        ],
        [
          'the id in upper case',
          `{"_id":"${ID.toUpperCase()}","a":1}`,
          OTHER_ID,
        ],
        ['the id with a blank behind it', `{"_id":"${ID} ","a":1}`, OTHER_ID],
        ['an id that is a number', '{"_id":42,"a":1}', NOT_A_TEXT],
        ['an id that is a list', `{"_id":["${ID}"],"a":1}`, NOT_A_TEXT],
      ];

      // before: the push wrote the entity of the id that the file held (none: the word `undefined`)
      it.each(refused)(
        'push: a file with %s is refused, and nothing is sent',
        async (_label, text, cause) => {
          const started = await tenant({ entity: null });
          writeFile(text);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain(`Error processing ${FILE}`);
          expect(stderr).toContain(`The file ${FILE} ${cause}`);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'push all-static: a file that holds another id fails the step, and nothing is sent; --allow-failures keeps the exit code 0',
        async () => {
          const started = await tenant({ entity: null });
          writeFile('{"_id":"access","a":1}');

          const failed = await pushAllStatic(started, ['-D', work]);
          const allowed = await pushAllStatic(started, [
            '-D',
            work,
            '--allow-failures',
          ]);

          expect(failed.code).toBe(1);
          expect(`${failed.stdout}${failed.stderr}`).toMatch(
            /1 of 1 steps? failed:\n\s+- connector-servers\b/
          );
          expect(allowed.code).toBe(0);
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
              Buffer.from(`{"_id":"${ID}","a":"`),
              Buffer.from([0xff, 0xfe]),
              Buffer.from('"}'),
            ])
          );

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain('not valid UTF-8');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('a ${NAME} that a pull wrote is text, and no push fills it in', () => {
      const tenantWithNote = () =>
        tenant({
          entity: { _id: ID, note: 'a ${T_TEXT} b', price: '$5 {x}' },
        });

      // before: a pull wrote the text as the tenant has it, and a push of it found no value for the name
      it(
        'pull: the text ${NAME} is written escaped, and a push sends it back as text',
        async () => {
          const started = await tenantWithNote();

          const pulled = await pull(started);

          expect(pulled.code).toBe(0);
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(
            `{\n  "_id": "${ID}",\n  "note": "a \\\\\${T_TEXT} b",\n  "price": "$5 {x}"\n}\n`
          );
          const pushed = await push(started);
          expect(pushed.code).toBe(0);
          expect(pushed.stderr).toBe(experimental(PUSH));
          expect(requestsOf(started)).toEqual([GET, PUT]);
          expect(bodiesOf(started)).toEqual([
            { _id: ID, note: 'a ${T_TEXT} b', price: '$5 {x}' },
          ]);
        },
        TIMEOUT
      );

      it(
        'pull then push with -E: the name that has a value stays text',
        async () => {
          const started = await tenantWithNote();

          await pull(started);
          const pushed = await push(started, ['-E', 'T_TEXT=filled']);

          expect(pushed.code).toBe(0);
          expect(bodiesOf(started)).toEqual([
            { _id: ID, note: 'a ${T_TEXT} b', price: '$5 {x}' },
          ]);
        },
        TIMEOUT
      );

      it(
        'pull then push with --env-file: the name that the file holds a value for stays text',
        async () => {
          const started = await tenantWithNote();
          const variables = path.join(work, 'variables.env');
          fs.writeFileSync(variables, 'T_TEXT=from-file\n');

          await pull(started);
          const pushed = await push(started, ['--env-file', variables]);

          expect(pushed.code).toBe(0);
          expect(bodiesOf(started)).toEqual([
            { _id: ID, note: 'a ${T_TEXT} b', price: '$5 {x}' },
          ]);
        },
        TIMEOUT
      );

      // before: the pull wrote the raw `${NAME}`, which the push filled in from the environment of the process
      it(
        'pull then push with the environment of the process alone: the name stays text',
        async () => {
          const started = await tenantWithNote();

          await pull(started);
          const pushed = await push(started, [], {
            env: { T_TEXT: 'from-env' },
          });

          expect(pushed.code).toBe(0);
          expect(bodiesOf(started)).toEqual([
            { _id: ID, note: 'a ${T_TEXT} b', price: '$5 {x}' },
          ]);
        },
        TIMEOUT
      );
    });

    // before: the first line of an error was the first error of the library, or `RCS configuration: <id>`
    describe('the first line of an error says what was being exported or imported', () => {
      /** The lines of a failed run, without the line that says that the feature is experimental. */
      const linesOf = (stderr) => stderr.split('\n').slice(1);

      it(
        'pull: the tenant refuses the read',
        async () => {
          const started = await tenant(failingRead);

          const { code, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(linesOf(stderr)[0]).toBe('Error exporting connector servers');
          expect(linesOf(stderr)[1]).toBe(`Error reading config entity ${ID}`);
          expect(headers(stderr, 'Error exporting connector servers')).toBe(1);
          expect(stderr).not.toContain('RCS configuration');
        },
        TIMEOUT
      );

      it(
        'push: the tenant refuses the write',
        async () => {
          const started = await tenant(failingWrite);
          writeFile(ENTITY_TEXT);

          const { code, stderr } = await push(started);

          expect(code).toBe(1);
          expect(linesOf(stderr)[0]).toBe('Error importing connector servers');
          expect(linesOf(stderr)[1]).toBe(`Error processing ${ID}`);
          expect(headers(stderr, 'Error importing connector servers')).toBe(1);
          expect(stderr).not.toContain('RCS configuration');
        },
        TIMEOUT
      );

      it(
        'push: the file is missing, then the file is named',
        async () => {
          const started = await tenant({ entity: null });

          const { code, stderr } = await push(started);

          expect(code).toBe(1);
          expect(linesOf(stderr)[0]).toBe('Error importing connector servers');
          expect(linesOf(stderr)[1]).toBe(`Error processing ${FILE}`);
        },
        TIMEOUT
      );
    });

    // what the file-set functions of the CLI (the writer and the reader of the working directory) do besides the text of the
    // file, as MIGRATION.md names it: each row was red on the code before the move
    describe('how the file is written and read (MIGRATION.md)', () => {
      const header = 'Error importing connector servers';
      const leads = (folder) =>
        `The link '${folder}' leads out of the folder of the file set.`;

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
          expect(stderr).toBe(experimental(PULL));
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
          expect(fs.statSync(fileOf()).mode & 0o777).toBe(0o444);
          expect(listing(work)).toEqual([FILE]);
        },
        TIMEOUT
      );

      // before: the file was written through the link, into the file that it leads to
      it(
        'pull: a link at the place of the file is replaced, and the file that it led to is left alone',
        async () => {
          const started = await tenant();
          const root = path.join(work, 'root');
          const target = path.join(work, 'outside', 'target.json');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, '{"target":1}');
          fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
          fs.symlinkSync(target, fileOf(root));

          const { code } = await pull(started, ['-D', root]);

          expect(code).toBe(0);
          expect(fs.lstatSync(fileOf(root)).isSymbolicLink()).toBe(false);
          expect(fs.readFileSync(fileOf(root), 'utf8')).toBe(ENTITY_TEXT);
          expect(fs.readFileSync(target, 'utf8')).toBe('{"target":1}');
        },
        TIMEOUT
      );

      // before: the file was written through the link, into the other folder, and the pull succeeded
      it(
        'pull: the folder of the type that is a link leaving the working folder fails, and nothing is written behind it',
        async () => {
          const started = await tenant();
          const root = path.join(work, 'root');
          const elsewhere = path.join(work, 'elsewhere');
          fs.mkdirSync(path.join(root, 'sync'), { recursive: true });
          fs.mkdirSync(elsewhere);
          fs.writeFileSync(path.join(elsewhere, 'x.json'), '{}');
          fs.symlinkSync('../../elsewhere', path.join(root, FOLDER));

          const { code, stdout, stderr } = await pull(started, ['-D', root]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, 'Error exporting connector servers')).toBe(1);
          expect(stderr).toContain(leads(FOLDER));
          noStack(stderr);
          expect(fs.readdirSync(elsewhere)).toEqual(['x.json']);
          expect(fs.lstatSync(path.join(root, FOLDER)).isSymbolicLink()).toBe(
            true
          );
        },
        TIMEOUT
      );

      // before: the folder was looked up as the disk looks it up, so a folder under another spelling received the file
      itOnCaseFoldingDisk(
        'pull: a folder under another spelling fails the file, and nothing is written into it',
        async () => {
          const started = await tenant();
          fs.mkdirSync(path.join(work, 'sync', 'RCS'), { recursive: true });

          const { code, stdout, stderr } = await pull(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, 'Error exporting connector servers')).toBe(1);
          expect(stderr).toContain(
            `The folder '${FOLDER}' is there under another spelling, 'RCS'.`
          );
          expect(listing(work)).toEqual([]);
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
          expect(listing(work)).toEqual([`b/${FILE}`]);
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
          expect(fs.readFileSync(fileOf(), 'utf8')).toBe(ENTITY_TEXT);
        },
        TIMEOUT
      );

      // before: the push read the file through the link and sent it
      it(
        'push: a link that leaves the folder is not read, and nothing is sent',
        async () => {
          const started = await tenant({ entity: null });
          const root = path.join(work, 'root');
          const target = path.join(work, 'outside', 'target.json');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, ENTITY_TEXT);
          fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
          fs.symlinkSync(target, fileOf(root));

          const { code, stdout, stderr } = await push(started, ['-D', root]);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain(leads(FILE));
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      // before: the name was looked up as the disk looks it up, so a folder or a file under another spelling was read and sent
      itOnCaseFoldingDisk.each([
        ['a folder under another spelling', ['sync', 'RCS', `${ID}.json`]],
        [
          'a file under another spelling',
          ['sync', 'rcs', `${ID.toUpperCase()}.json`],
        ],
      ])(
        'push: %s is not read, and nothing is sent',
        async (_label, parts) => {
          const started = await tenant({ entity: null });
          fs.mkdirSync(path.join(work, ...parts.slice(0, -1)), {
            recursive: true,
          });
          fs.writeFileSync(path.join(work, ...parts), ENTITY_TEXT);

          const { code, stdout, stderr } = await push(started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          // the library names a folder under another spelling; a file under
          // another spelling is one that is not there
          expect(stderr).toContain(
            parts[1] === 'RCS'
              ? "The folder 'sync/RCS' is spelled otherwise than 'sync/rcs', which is what is read: rename it."
              : `The file ${FILE} does not exist.`
          );
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );
    });
  }
);
