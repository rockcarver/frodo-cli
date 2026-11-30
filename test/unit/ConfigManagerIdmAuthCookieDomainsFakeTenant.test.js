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
 * `frodo config pull` and `frodo config push` of the IDM authentication configuration (`idm-authentication`, the config
 * entity `authentication`) and of the cookie domains (`cookie-domains`, the object of `/environment/cookie-domains`), the
 * REAL CLI of this checkout against a fake AM (test/utils/FakeAm.mjs, in a separate process), through the real library.
 * The log of the requests that the tenant received and the bytes of the file say what the commands do: this is the
 * characterization of the two types, written before they moved onto the file-set functions of the library, so that the
 * move is measured against the behaviour and not against the code. The rows that the move changes on purpose are in the
 * blocks that follow the characterization (each is in MIGRATION.md); every other row was green on the code before the move.
 *
 * Pull: one read and nothing else, one file below the working directory (`-D`), which is made when it is missing, with the
 * keys in order, a final newline, no modified properties and no `_rev`; a file that is already there is replaced and no
 * other file is touched. Push: one write of the same object with the body of the file. A failure is exit code 1, no stack,
 * and the value of a placeholder is in no output.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory keep it away from real
 * profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const itWhenNotRoot =
  typeof process.getuid === 'function' && process.getuid() === 0 ? it.skip : it;

// the rows about a name under another spelling need a disk that ignores case (the default disk of macOS and Windows)
const itOnCaseFoldingDisk = (() => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-idmcd-probe-'));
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
const experimental = (command) =>
  `Experimental feature in use: '${command}'. This feature may change without notice.\n`;

/** The requests of a login and a logout: what a run sends before and after its own work. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

/** What the tenant holds of each type: the keys out of order, a `_rev`, modified properties, nothing that is secret. */
const MODIFIED = '2026-01-01T00:00:00.000Z';
const REV = '00000000-0000-0000-0000-000000000042';

const AUTHENTICATION_ENTITY = {
  rsFilter: {
    tokenIntrospectUrl: 'http://am/am/oauth2/introspect',
    scopes: ['fr:idm:*'],
    clientId: 'idm-resource-server',
    // a reference with a default: it is text, and it stays as it is
    clientSecret: '&{rs.client.secret|password}',
    cache: { maxTimeout: '300 seconds' },
    augmentSecurityContext: {
      type: 'text/javascript',
      // quotes and a regular-expression-like text: what a careless encoder or an unescape pass would change
      source:
        "require('auth/orgPrivileges').assignPrivilegesToUser(resource, security, properties, subjectMapping, privileges, 'privileges', 'privilegeAssignments');",
    },
    staticUserMapping: [
      {
        subject: 'amadmin',
        localUser: 'internal/user/openidm-admin',
        roles: [
          'internal/role/openidm-authorized',
          'internal/role/openidm-admin',
        ],
        executeAugmentationScript: false,
      },
    ],
    subjectMapping: [
      {
        queryOnResource: 'managed/user',
        propertyMapping: { sub: '_id' },
        userRoles: 'authzRoles/*',
        defaultRoles: ['internal/role/openidm-authorized'],
        additionalUserFields: ['adminOfOrg', 'ownerOfOrg'],
      },
    ],
  },
  _rev: REV,
  lastModifiedDate: MODIFIED,
  _id: 'authentication',
};

const AUTHENTICATION_TEXT = `{
  "_id": "authentication",
  "rsFilter": {
    "augmentSecurityContext": {
      "source": "require('auth/orgPrivileges').assignPrivilegesToUser(resource, security, properties, subjectMapping, privileges, 'privileges', 'privilegeAssignments');",
      "type": "text/javascript"
    },
    "cache": {
      "maxTimeout": "300 seconds"
    },
    "clientId": "idm-resource-server",
    "clientSecret": "&{rs.client.secret|password}",
    "scopes": [
      "fr:idm:*"
    ],
    "staticUserMapping": [
      {
        "executeAugmentationScript": false,
        "localUser": "internal/user/openidm-admin",
        "roles": [
          "internal/role/openidm-authorized",
          "internal/role/openidm-admin"
        ],
        "subject": "amadmin"
      }
    ],
    "subjectMapping": [
      {
        "additionalUserFields": [
          "adminOfOrg",
          "ownerOfOrg"
        ],
        "defaultRoles": [
          "internal/role/openidm-authorized"
        ],
        "propertyMapping": {
          "sub": "_id"
        },
        "queryOnResource": "managed/user",
        "userRoles": "authzRoles/*"
      }
    ],
    "tokenIntrospectUrl": "http://am/am/oauth2/introspect"
  }
}
`;

// the cookie domains have no `_id`, and nothing is added or left out of what the tenant answers
const COOKIE_ENTITY = { domains: ['example.com', 'matrix.example.com'] };
const COOKIE_TEXT = `{
  "domains": [
    "example.com",
    "matrix.example.com"
  ]
}
`;

/**
 * The two types. `path` is the URL that the type reads and writes, `serve(entity)` the options of the fake tenant that hold
 * the entity (`null`: the tenant holds nothing yet, and takes a write), `absent` the options of a tenant that does not
 * answer a read, `id` the `_id` of the entity (none for the cookie domains), `file` the one file below the working
 * directory and `folder` its folder. `pullHeader` and `pushHeader` are the first line of an error of the command before the
 * move (`null`: not a line that the rows pin; the MIGRATION.md block says what it was), `label` the name that it gives the
 * type after the move. `verbosePull` and `verbosePush` are the line that `--verbose` adds. `survives` says what a pull and
 * a push of the type must keep as it is.
 */
const TYPES = [
  {
    command: 'idm-authentication',
    label: 'IDM authentication configuration',
    id: 'authentication',
    path: '/openidm/config/authentication',
    folder: 'idm-authentication-config',
    file: 'idm-authentication-config/authentication.json',
    entity: AUTHENTICATION_ENTITY,
    text: AUTHENTICATION_TEXT,
    serve: (entity) => ({
      idmEntities: entity === null ? {} : { authentication: entity },
    }),
    absent: { idmEntities: {} },
    pullHeader: null,
    pushHeader: null,
    verbosePull: 'Exporting idm authentication configuration.',
    verbosePush: 'Importing idm authentication configuration.',
    survives: (body) => {
      // a reference with a default is text, and the script goes back as it came
      expect(body.rsFilter.clientSecret).toBe('&{rs.client.secret|password}');
      expect(body.rsFilter.augmentSecurityContext.source).toBe(
        AUTHENTICATION_ENTITY.rsFilter.augmentSecurityContext.source
      );
      expect(body.rsFilter.staticUserMapping[0].roles).toEqual([
        'internal/role/openidm-authorized',
        'internal/role/openidm-admin',
      ]);
    },
  },
  {
    command: 'cookie-domains',
    label: 'cookie domains',
    id: undefined,
    path: '/environment/cookie-domains',
    folder: 'cookie-domains',
    file: 'cookie-domains/cookie-domains.json',
    entity: COOKIE_ENTITY,
    text: COOKIE_TEXT,
    serve: (entity) => ({
      cookieDomains: entity === null ? { domains: [] } : entity,
    }),
    absent: {},
    pullHeader: 'Error exporting cookie domains',
    pushHeader: 'Error importing cookie domains',
    verbosePull: 'Exporting cookie domains',
    verbosePush: 'Importing cookie domains...',
    survives: (body) => {
      // the list goes back in the order of the tenant
      expect(body.domains).toEqual(['example.com', 'matrix.example.com']);
    },
  },
];

suite(
  'config pull and config push of the IDM authentication configuration and the cookie domains against a fake tenant',
  () => {
    let home;
    let work;
    let fakes;
    let counter;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-idmcd-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-idmcd-work-'));
      fakes = [];
      counter = 0;
    });

    afterEach(() => {
      for (const { fake } of fakes) fake.stop();
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /**
     * Starts a fake tenant that holds the entity of the type (`null`: it holds nothing yet and takes a write; `absent`: it
     * serves nothing of the type) and whose log is a file of its own. `forgeops` makes it one that a user name and password
     * log in to.
     */
    async function tenant(
      type,
      {
        entity = type.entity,
        absent = false,
        failRequests,
        forgeops = false,
      } = {}
    ) {
      counter += 1;
      const record = path.join(home, `requests-${counter}.jsonl`);
      const fake = await startFakeAm({
        journey: forgeops ? 'password' : 'service-account',
        ...(forgeops ? { logApiKeys: [] } : {}),
        recordPath: record,
        ...(absent ? type.absent : type.serve(entity)),
        ...(failRequests ? { failRequests } : {}),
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
      cli(['config', 'pull', type.command, ...extra], started, options);
    const push = (type, started, extra = [], options) =>
      cli(['config', 'push', type.command, ...extra], started, options);
    const pushAllStatic = (started, extra = [], options) =>
      cli(['config', 'push', 'all-static', ...extra], started, options);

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

    /** The options of a fake tenant that answers 500 to the read of the entity of the type, and to its write. */
    const failingRead = (type) => ({
      failRequests: [{ method: 'GET', path: type.path }],
    });
    const failingWrite = (type) => ({
      entity: null,
      failRequests: [{ method: 'PUT', path: type.path }],
    });
    const get = (type) => `GET ${type.path}`;
    const put = (type) => `PUT ${type.path}`;
    const fileOf = (type, folder = work) =>
      path.join(folder, ...type.file.split('/'));
    const writeFile = (type, text, folder = work) => {
      fs.mkdirSync(path.dirname(fileOf(type, folder)), { recursive: true });
      fs.writeFileSync(fileOf(type, folder), text);
    };
    /** A file that holds the object, with the `_id` of the type if it has one. */
    const objectText = (type, object) =>
      JSON.stringify(
        type.id === undefined ? object : { _id: type.id, ...object }
      );
    /** What a push sends for such a file. */
    const objectBody = (type, object) =>
      type.id === undefined ? object : { _id: type.id, ...object };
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

    describe.each(TYPES.map((type) => [type.command, type]))(
      '%s',
      (_command, type) => {
        const PULL = `frodo config pull ${type.command}`;
        const PUSH = `frodo config push ${type.command}`;

        describe('pull', () => {
          it(
            'reads the one object, writes one file byte for byte, and says nothing else',
            async () => {
              const started = await tenant(type);

              const { code, stdout, stderr } = await pull(type, started);

              expect(code).toBe(0);
              expect(stdout).toBe('');
              expect(stderr).toBe(experimental(PULL));
              expect(requestsOf(started)).toEqual([get(type)]);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
              // nothing else is made: no other file, no temporary file left behind
              expect(listing(work)).toEqual([type.file]);
            },
            TIMEOUT
          );

          it(
            'through the old name config-manager does the same and adds the notice',
            async () => {
              const started = await tenant(type);

              const { code, stdout, stderr } = await cli(
                ['config-manager', 'pull', type.command],
                started
              );

              expect(code).toBe(0);
              expect(stdout).toBe('');
              expect(stderr).toBe(ALIAS_NOTICE + experimental(PULL));
              expect(requestsOf(started)).toEqual([get(type)]);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
            },
            TIMEOUT
          );

          it(
            'writes below the working directory that -D names, and makes it when it is missing',
            async () => {
              const started = await tenant(type);
              const target = path.join(work, 'deep', 'er');

              const { code } = await pull(type, started, ['-D', target]);

              expect(code).toBe(0);
              expect(fs.readFileSync(fileOf(type, target), 'utf8')).toBe(
                type.text
              );
              expect(listing(work)).toEqual([`deep/er/${type.file}`]);
            },
            TIMEOUT
          );

          it(
            'replaces the file that is there, and leaves every other file of the folder alone',
            async () => {
              const started = await tenant(type);
              writeFile(type, '{"old":true}');
              fs.writeFileSync(
                path.join(work, type.folder, 'other.json'),
                '{"keep":1}'
              );
              fs.writeFileSync(path.join(work, 'unrelated.txt'), 'unrelated');

              const { code } = await pull(type, started);

              expect(code).toBe(0);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
              expect(
                fs.readFileSync(
                  path.join(work, type.folder, 'other.json'),
                  'utf8'
                )
              ).toBe('{"keep":1}');
              expect(
                fs.readFileSync(path.join(work, 'unrelated.txt'), 'utf8')
              ).toBe('unrelated');
              expect(listing(work)).toEqual(
                [`${type.folder}/other.json`, type.file, 'unrelated.txt'].sort()
              );
            },
            TIMEOUT
          );

          it(
            'with --verbose says what it does on stderr, and still nothing on stdout',
            async () => {
              const started = await tenant(type);

              const { code, stdout, stderr } = await pull(type, started, [
                '--verbose',
              ]);

              expect(code).toBe(0);
              expect(stdout).toBe('');
              // the line of the command comes after the login
              expect(stderr).toContain(`\n${type.verbosePull}\n`);
              expect(
                stderr.split('\n').filter((line) => line === type.verbosePull)
              ).toHaveLength(1);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
            },
            TIMEOUT
          );

          it(
            'twice writes the same bytes',
            async () => {
              const started = await tenant(type);

              const first = await pull(type, started);
              const bytes = fs.readFileSync(fileOf(type), 'utf8');
              const second = await pull(type, started);

              expect([first.code, second.code]).toEqual([0, 0]);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(bytes);
              expect(requestsOf(started)).toEqual([get(type), get(type)]);
              expect(listing(work)).toEqual([type.file]);
            },
            TIMEOUT
          );

          it(
            'never writes a value for a placeholder: a variable of the process and of -E stay out of the file',
            async () => {
              const marker = 'PULL-MARKER-4c1e-0123456789';
              const started = await tenant(type);

              const { code } = await pull(
                type,
                started,
                ['-E', `T_NAME=${marker}`],
                { env: { T_NAME: marker } }
              );

              expect(code).toBe(0);
              expect(fs.readFileSync(fileOf(type), 'utf8')).not.toContain(
                marker
              );
            },
            TIMEOUT
          );
        });

        describe('push', () => {
          it(
            'sends one write of the object with the body of the file, and says nothing else',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, type.text);

              const { code, stdout, stderr } = await push(type, started);

              expect(code).toBe(0);
              expect(stdout).toBe('');
              expect(stderr).toBe(experimental(PUSH));
              expect(requestsOf(started)).toEqual([put(type)]);
              expect(bodiesOf(started)).toEqual([JSON.parse(type.text)]);
              // the push does not change the folder
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
              expect(listing(work)).toEqual([type.file]);
            },
            TIMEOUT
          );

          it(
            'through the old name config-manager does the same and adds the notice',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, type.text);

              const { code, stdout, stderr } = await cli(
                ['config-manager', 'push', type.command],
                started
              );

              expect(code).toBe(0);
              expect(stdout).toBe('');
              expect(stderr).toBe(ALIAS_NOTICE + experimental(PUSH));
              expect(requestsOf(started)).toEqual([put(type)]);
              expect(bodiesOf(started)).toEqual([JSON.parse(type.text)]);
            },
            TIMEOUT
          );

          it(
            'reads the folder that -D names',
            async () => {
              const started = await tenant(type, { entity: null });
              const source = path.join(work, 'elsewhere');
              writeFile(type, type.text, source);

              const { code } = await push(type, started, ['-D', source]);

              expect(code).toBe(0);
              expect(requestsOf(started)).toEqual([put(type)]);
              expect(bodiesOf(started)).toEqual([JSON.parse(type.text)]);
            },
            TIMEOUT
          );

          it(
            'never reads any file of the folder but the one: a stray file with another content sends nothing',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, type.text);
              fs.writeFileSync(
                path.join(work, type.folder, 'other.json'),
                '{"_id":"managed","a":1}'
              );

              const { code } = await push(type, started);

              expect(code).toBe(0);
              expect(requestsOf(started)).toEqual([put(type)]);
            },
            TIMEOUT
          );

          it(
            'pull, push, pull: the second pull writes the bytes of the first, the tenant holds what it held, and the content that is hard to keep survives',
            async () => {
              const started = await tenant(type);

              const first = await pull(type, started);
              const bytes = fs.readFileSync(fileOf(type), 'utf8');
              const pushed = await push(type, started);
              const second = await pull(type, started);

              expect([first.code, pushed.code, second.code]).toEqual([0, 0, 0]);
              expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(bytes);
              expect(bytes).toBe(type.text);
              expect(requestsOf(started)).toEqual([
                get(type),
                put(type),
                get(type),
              ]);
              const bodies = bodiesOf(started);
              expect(bodies).toEqual([JSON.parse(type.text)]);
              type.survives(bodies[0]);
              // no `_rev` and no modified property goes back
              expect(Object.hasOwn(bodies[0], '_rev')).toBe(false);
              expect(Object.hasOwn(bodies[0], 'lastModifiedDate')).toBe(false);
            },
            TIMEOUT
          );

          it(
            'fills a placeholder from -E, and from the environment of the process when -E has no value for it',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(
                type,
                objectText(type, {
                  fromFlag: '${T_FLAG}',
                  fromProcess: '${T_PROCESS}',
                })
              );

              const { code } = await push(
                type,
                started,
                ['-E', 'T_FLAG=flag-value'],
                { env: { T_PROCESS: 'process-value' } }
              );

              expect(code).toBe(0);
              expect(bodiesOf(started)).toEqual([
                objectBody(type, {
                  fromFlag: 'flag-value',
                  fromProcess: 'process-value',
                }),
              ]);
            },
            TIMEOUT
          );

          it(
            'sends an escaped placeholder as text',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(
                type,
                type.id === undefined
                  ? '{"a":"\\\\${T_TEXT} stays"}'
                  : `{"_id":"${type.id}","a":"\\\\\${T_TEXT} stays"}`
              );

              const { code } = await push(type, started);

              expect(code).toBe(0);
              expect(bodiesOf(started)).toEqual([
                objectBody(type, { a: '${T_TEXT} stays' }),
              ]);
            },
            TIMEOUT
          );

          it(
            'sends a file that is an object with other keys as it is',
            async () => {
              const started = await tenant(type, { entity: null });
              const object = { other: ['a', 'b'], nested: { n: 1 } };
              writeFile(type, objectText(type, object));

              const { code } = await push(type, started);

              expect(code).toBe(0);
              expect(bodiesOf(started)).toEqual([objectBody(type, object)]);
            },
            TIMEOUT
          );

          it(
            'with --verbose says what it does on stderr, and still nothing on stdout',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, type.text);

              const { code, stdout, stderr } = await push(type, started, [
                '--verbose',
              ]);

              expect(code).toBe(0);
              expect(stdout).toBe('');
              expect(stderr).toContain(`\n${type.verbosePush}\n`);
              expect(
                stderr.split('\n').filter((line) => line === type.verbosePush)
              ).toHaveLength(1);
              expect(requestsOf(started)).toEqual([put(type)]);
            },
            TIMEOUT
          );
        });

        describe('a failure is exit code 1 with no stack', () => {
          it(
            'pull: the tenant answers 500 to the read, and nothing is written',
            async () => {
              const started = await tenant(type, failingRead(type));

              const { code, stdout, stderr } = await pull(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pullHeader)
                expect(headers(stderr, type.pullHeader)).toBe(1);
              expect(stderr).toContain('Status: 500');
              noStack(stderr);
              expect(requestsOf(started)).toEqual([get(type)]);
              expect(fs.readdirSync(work)).toEqual([]);
            },
            TIMEOUT
          );

          it(
            'pull: the tenant holds no such object, and nothing is written',
            async () => {
              const started = await tenant(type, { absent: true });

              const { code, stdout, stderr } = await pull(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pullHeader)
                expect(headers(stderr, type.pullHeader)).toBe(1);
              noStack(stderr);
              expect(requestsOf(started)).toEqual([get(type)]);
              expect(fs.readdirSync(work)).toEqual([]);
            },
            TIMEOUT
          );

          itWhenNotRoot(
            'pull: the folder cannot be made',
            async () => {
              const started = await tenant(type);
              const locked = path.join(work, 'locked');
              fs.mkdirSync(locked);
              fs.chmodSync(locked, 0o555);

              try {
                const { code, stdout, stderr } = await pull(type, started, [
                  '-D',
                  path.join(locked, 'inside'),
                ]);

                expect(code).toBe(1);
                expect(stdout).toBe('');
                if (type.pullHeader) {
                  expect(headers(stderr, type.pullHeader)).toBe(1);
                }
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
              const started = await tenant(type, { entity: null });

              const { code, stdout, stderr } = await push(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pushHeader)
                expect(headers(stderr, type.pushHeader)).toBe(1);
              noStack(stderr);
              expect(requestsOf(started)).toEqual([]);
            },
            TIMEOUT
          );

          it(
            'push: the file is not JSON, and nothing is sent',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, 'this is not json');

              const { code, stdout, stderr } = await push(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pushHeader)
                expect(headers(stderr, type.pushHeader)).toBe(1);
              noStack(stderr);
              expect(requestsOf(started)).toEqual([]);
            },
            TIMEOUT
          );

          it(
            'push: a placeholder has no value, and nothing is sent',
            async () => {
              const started = await tenant(type, { entity: null });
              writeFile(type, objectText(type, { a: '${T_NO_VALUE}' }));

              const { code, stdout, stderr } = await push(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pushHeader)
                expect(headers(stderr, type.pushHeader)).toBe(1);
              expect(stderr).toContain('T_NO_VALUE');
              noStack(stderr);
              expect(requestsOf(started)).toEqual([]);
            },
            TIMEOUT
          );

          it(
            'push: the tenant answers 500 to the write',
            async () => {
              const started = await tenant(type, failingWrite(type));
              writeFile(type, type.text);

              const { code, stdout, stderr } = await push(type, started);

              expect(code).toBe(1);
              expect(stdout).toBe('');
              if (type.pushHeader)
                expect(headers(stderr, type.pushHeader)).toBe(1);
              expect(stderr).toContain('Status: 500');
              noStack(stderr);
              expect(requestsOf(started)).toEqual([put(type)]);
            },
            TIMEOUT
          );

          it(
            'push: the value of a placeholder is in neither stream when the tenant refuses the write',
            async () => {
              const marker = 'CANARY-7d2b-LONG-SECRET-LOOKING-VALUE-0123456789';
              const started = await tenant(type, failingWrite(type));
              writeFile(type, objectText(type, { other: '${T_CANARY}' }));

              const { code, stdout, stderr } = await push(
                type,
                started,
                ['-E', `T_CANARY=${marker}`],
                { env: { T_CANARY: marker } }
              );

              // the value did go into the request (the placeholder was filled), and the run failed
              expect(code).toBe(1);
              expect(bodiesOf(started)).toEqual([
                objectBody(type, { other: marker }),
              ]);
              expect(stdout).not.toContain(marker);
              expect(stderr).not.toContain(marker);
            },
            TIMEOUT
          );
        });
      }
    );

    describe('the commands of the two types on the deployments they accept', () => {
      const [authentication, cookie] = TYPES;

      it(
        'idm-authentication runs on a ForgeOps tenant too: the same read, the same file, the same write',
        async () => {
          const started = await tenant(authentication, { forgeops: true });

          const pulled = await pull(authentication, started, [], {
            forgeops: true,
          });
          const pushed = await push(authentication, started, [], {
            forgeops: true,
          });

          expect([pulled.code, pushed.code]).toEqual([0, 0]);
          expect(pulled.stdout).toBe('');
          expect(fs.readFileSync(fileOf(authentication), 'utf8')).toBe(
            AUTHENTICATION_TEXT
          );
          expect(requestsOf(started)).toEqual([
            get(authentication),
            put(authentication),
          ]);
          expect(bodiesOf(started)).toEqual([JSON.parse(AUTHENTICATION_TEXT)]);
        },
        TIMEOUT
      );

      it.each([['pull'], ['push']])(
        'cookie-domains %s is refused on a ForgeOps tenant before any request, and nothing is written',
        async (verb) => {
          const started = await tenant(cookie, { forgeops: true });
          if (verb === 'push') writeFile(cookie, COOKIE_TEXT);

          const { code, stdout, stderr } = await cli(
            ['config', verb, 'cookie-domains'],
            started,
            { forgeops: true }
          );

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toContain(
            "Command does not support deployment type 'forgeops'"
          );
          expect(requestsOf(started)).toEqual([]);
          expect(listing(work)).toEqual(verb === 'push' ? [cookie.file] : []);
        },
        TIMEOUT
      );
    });

    describe('push all-static', () => {
      const [authentication, cookie] = TYPES;

      it(
        'a Cloud tree that holds only the file of the cookie domains writes that one object, and nothing else',
        async () => {
          const started = await tenant(cookie, { entity: null });
          writeFile(cookie, COOKIE_TEXT);

          const { code, stdout } = await pushAllStatic(started, ['-D', work]);

          expect(code).toBe(0);
          expect(stdout).not.toContain('steps failed');
          expect(requestsOf(started)).toEqual([put(cookie)]);
          expect(bodiesOf(started)).toEqual([JSON.parse(COOKIE_TEXT)]);
          expect(listing(work)).toEqual([cookie.file]);
        },
        TIMEOUT
      );

      it(
        'a ForgeOps tree that holds only the file of the IDM authentication configuration writes that one entity, and nothing else',
        async () => {
          const started = await tenant(authentication, {
            entity: null,
            forgeops: true,
          });
          writeFile(authentication, AUTHENTICATION_TEXT);

          const { code, stdout } = await pushAllStatic(started, ['-D', work], {
            forgeops: true,
          });

          expect(code).toBe(0);
          expect(stdout).not.toContain('steps failed');
          expect(requestsOf(started)).toEqual([put(authentication)]);
          expect(bodiesOf(started)).toEqual([JSON.parse(AUTHENTICATION_TEXT)]);
          expect(listing(work)).toEqual([authentication.file]);
        },
        TIMEOUT
      );
    });
  }
);
