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
    // what the move onto the library changed, one row for each difference that MIGRATION.md names; every one of them was red
    // on the code before the type moved. `MOVED` names the types that have moved: a type that has not is left out of the rows.
    const MOVED = ['idm-authentication', 'cookie-domains'];
    const moved = TYPES.filter(({ command }) => MOVED.includes(command));
    const movedRows = moved.map((type) => [type.command, type]);

    describe.each(movedRows)('%s: what the move changed', (_command, type) => {
      const header = `Error importing ${type.label}`;
      const note = (text) => objectBody(type, text);

      // before: a pull wrote the text as the tenant has it, and a push of it filled the name in from -E, --env-file or the
      // environment of the process (any `${` of the file was filled)
      describe('a ${NAME} that a pull wrote is text, and the write of the type takes it as text', () => {
        const tenantWithNote = () =>
          tenant(type, {
            entity: objectBody(type, {
              note: 'a ${T_TEXT} b',
              price: '$5 {x}',
            }),
          });
        // the file that a pull writes for it: the name escaped, nothing else changed
        const escapedText = `{\n${type.id === undefined ? '' : `  "_id": "${type.id}",\n`}  "note": "a \\\\\${T_TEXT} b",\n  "price": "$5 {x}"\n}\n`;

        it(
          'pull: the text ${NAME} is written escaped, and a push sends it back as text',
          async () => {
            const started = await tenantWithNote();

            const pulled = await pull(type, started);

            expect(pulled.code).toBe(0);
            expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(escapedText);
            const pushed = await push(type, started);
            expect(pushed.code).toBe(0);
            expect(pushed.stderr).toBe(
              experimental(`frodo config push ${type.command}`)
            );
            expect(requestsOf(started)).toEqual([get(type), put(type)]);
            expect(bodiesOf(started)).toEqual([
              note({ note: 'a ${T_TEXT} b', price: '$5 {x}' }),
            ]);
          },
          TIMEOUT
        );

        // the write is an update: an escaped name is sent as the text that it is, also when a value for it is given
        it(
          'pull then push with -E: the name that has a value is NOT filled in (the write is an update)',
          async () => {
            const started = await tenantWithNote();

            await pull(type, started);
            const pushed = await push(type, started, ['-E', 'T_TEXT=filled']);

            expect(pushed.code).toBe(0);
            expect(bodiesOf(started)).toEqual([
              note({ note: 'a ${T_TEXT} b', price: '$5 {x}' }),
            ]);
          },
          TIMEOUT
        );

        it(
          'pull then push with --env-file: the name stays text as well',
          async () => {
            const started = await tenantWithNote();
            const variables = path.join(work, 'variables.env');
            fs.writeFileSync(variables, 'T_TEXT=from-file\n');

            await pull(type, started);
            const pushed = await push(type, started, ['--env-file', variables]);

            expect(pushed.code).toBe(0);
            expect(bodiesOf(started)).toEqual([
              note({ note: 'a ${T_TEXT} b', price: '$5 {x}' }),
            ]);
          },
          TIMEOUT
        );

        it(
          'pull then push with the environment of the process alone: the name stays text',
          async () => {
            const started = await tenantWithNote();

            await pull(type, started);
            const pushed = await push(type, started, [], {
              env: { T_TEXT: 'from-env' },
            });

            expect(pushed.code).toBe(0);
            expect(bodiesOf(started)).toEqual([
              note({ note: 'a ${T_TEXT} b', price: '$5 {x}' }),
            ]);
          },
          TIMEOUT
        );

        // this holds before and after: a name that a person wrote by hand, without the backslash, is filled in
        it(
          'push: a name that the file holds without a backslash is still filled in from -E',
          async () => {
            const started = await tenant(type, { entity: null });
            writeFile(type, objectText(type, { note: 'a ${T_HAND} b' }));

            const pushed = await push(type, started, ['-E', 'T_HAND=filled']);

            expect(pushed.code).toBe(0);
            expect(bodiesOf(started)).toEqual([note({ note: 'a filled b' })]);
          },
          TIMEOUT
        );
      });

      // before: the first line of an error was the first error of the library, or another text of the command, and a push
      // of the cookie domains had no `Error processing`
      describe('the first line of an error says what was being exported or imported', () => {
        /** The lines of a failed run, without the line that says that the feature is experimental. */
        const linesOf = (stderr) => stderr.split('\n').slice(1);
        const PUSH_HEADER = `Error importing ${type.label}`;

        it(
          'pull: the tenant refuses the read',
          async () => {
            const started = await tenant(type, failingRead(type));

            const { code, stderr } = await pull(type, started);

            expect(code).toBe(1);
            expect(linesOf(stderr)[0]).toBe(`Error exporting ${type.label}`);
            expect(linesOf(stderr)[1]).toBe(
              type.id === undefined
                ? 'Error reading cookie domains'
                : `Error reading config entity ${type.id}`
            );
            expect(headers(stderr, `Error exporting ${type.label}`)).toBe(1);
            expect(stderr).not.toContain('selfservice.kba');
          },
          TIMEOUT
        );

        it(
          'push: the tenant refuses the write',
          async () => {
            const started = await tenant(type, failingWrite(type));
            writeFile(type, type.text);

            const { code, stderr } = await push(type, started);

            expect(code).toBe(1);
            expect(linesOf(stderr)[0]).toBe(PUSH_HEADER);
            expect(linesOf(stderr)[1]).toBe(
              `Error processing ${type.id ?? type.command}`
            );
            expect(headers(stderr, PUSH_HEADER)).toBe(1);
          },
          TIMEOUT
        );

        it(
          'push: the file is missing, then the file is named',
          async () => {
            const started = await tenant(type, { entity: null });

            const { code, stderr } = await push(type, started);

            expect(code).toBe(1);
            expect(linesOf(stderr)[0]).toBe(PUSH_HEADER);
            expect(linesOf(stderr)[1]).toBe(`Error processing ${type.file}`);
          },
          TIMEOUT
        );
      });

      // before: the file was read with replacement characters and the object was written with them
      it(
        'push: a file that is not valid UTF-8 is refused, and nothing is sent',
        async () => {
          const started = await tenant(type, { entity: null });
          fs.mkdirSync(path.dirname(fileOf(type)), { recursive: true });
          fs.writeFileSync(
            fileOf(type),
            Buffer.concat([
              Buffer.from(
                type.id === undefined ? '{"a":"' : `{"_id":"${type.id}","a":"`
              ),
              Buffer.from([0xff, 0xfe]),
              Buffer.from('"}'),
            ])
          );

          const { code, stdout, stderr } = await push(type, started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain('not valid UTF-8');
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      // what the file-set functions of the CLI (the writer and the reader of the working directory) do besides the text of the
      // file, as MIGRATION.md names it: each row was red on the code before the move
      describe('how the file is written and read (MIGRATION.md)', () => {
        const leads = (folder) =>
          `The link '${folder}' leads out of the folder of the file set.`;

        // before: a file that was read-only could not be opened for writing, and the pull failed with EACCES
        it(
          'pull: a read-only file at the place is replaced, and keeps its mode',
          async () => {
            const started = await tenant(type);
            writeFile(type, '{"ro":true}');
            fs.chmodSync(fileOf(type), 0o444);

            const { code, stdout, stderr } = await pull(type, started);

            expect(code).toBe(0);
            expect(stdout).toBe('');
            expect(stderr).toBe(
              experimental(`frodo config pull ${type.command}`)
            );
            expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
            expect(fs.statSync(fileOf(type)).mode & 0o777).toBe(0o444);
            expect(listing(work)).toEqual([type.file]);
          },
          TIMEOUT
        );

        // before: the file was written through the link, into the file that it leads to
        it(
          'pull: a link at the place of the file is replaced, and the file that it led to is left alone',
          async () => {
            const started = await tenant(type);
            const root = path.join(work, 'root');
            const target = path.join(work, 'outside', 'target.json');
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, '{"target":1}');
            fs.mkdirSync(path.dirname(fileOf(type, root)), { recursive: true });
            fs.symlinkSync(target, fileOf(type, root));

            const { code } = await pull(type, started, ['-D', root]);

            expect(code).toBe(0);
            expect(fs.lstatSync(fileOf(type, root)).isSymbolicLink()).toBe(
              false
            );
            expect(fs.readFileSync(fileOf(type, root), 'utf8')).toBe(type.text);
            expect(fs.readFileSync(target, 'utf8')).toBe('{"target":1}');
          },
          TIMEOUT
        );

        // before: the file was written through the link, into the other folder, and the pull succeeded
        it(
          'pull: a folder of the type that is a link leaving the working folder fails, and nothing is written behind it',
          async () => {
            const started = await tenant(type);
            const root = path.join(work, 'root');
            const elsewhere = path.join(work, 'elsewhere');
            fs.mkdirSync(root);
            fs.mkdirSync(elsewhere);
            fs.writeFileSync(path.join(elsewhere, 'x.json'), '{}');
            fs.symlinkSync('../elsewhere', path.join(root, type.folder));

            const { code, stdout, stderr } = await pull(type, started, [
              '-D',
              root,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(headers(stderr, `Error exporting ${type.label}`)).toBe(1);
            expect(headers(stderr, leads(type.folder))).toBe(2);
            noStack(stderr);
            expect(fs.readdirSync(elsewhere)).toEqual(['x.json']);
            expect(
              fs.lstatSync(path.join(root, type.folder)).isSymbolicLink()
            ).toBe(true);
          },
          TIMEOUT
        );

        // before: the folder was looked up as the disk looks it up, so a folder under another spelling received the file
        itOnCaseFoldingDisk(
          'pull: a folder under another spelling fails the file, and nothing is written into it',
          async () => {
            const started = await tenant(type);
            fs.mkdirSync(path.join(work, type.folder.toUpperCase()));

            const { code, stdout, stderr } = await pull(type, started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(headers(stderr, `Error exporting ${type.label}`)).toBe(1);
            expect(stderr).toContain(
              `The folder '${type.folder}' is there under another spelling, '${type.folder.toUpperCase()}'.`
            );
            expect(listing(work)).toEqual([]);
          },
          TIMEOUT
        );

        // before: the folders on the way were made before the path was resolved, so `a` was left behind
        it(
          'pull: -D with a .. in it does not leave the folder before the .. behind',
          async () => {
            const started = await tenant(type);

            // written as text: `path.join` would take the `..` out before the CLI saw it
            const { code } = await pull(type, started, [
              '-D',
              `${work}/a/../b`,
            ]);

            expect(code).toBe(0);
            expect(listing(work)).toEqual([`b/${type.file}`]);
            expect(fs.existsSync(path.join(work, 'a'))).toBe(false);
          },
          TIMEOUT
        );

        // before: the debug line of the library said that the folder was made
        it(
          'pull: with --debug the line that the folder was made is not there any more',
          async () => {
            const started = await tenant(type);

            const { code, stderr } = await pull(type, started, ['--debug']);

            expect(code).toBe(0);
            expect(stderr).not.toContain('creating directory');
            expect(fs.readFileSync(fileOf(type), 'utf8')).toBe(type.text);
          },
          TIMEOUT
        );

        // before: the push read the file through the link and sent it
        it(
          'push: a link that leaves the folder is not read, and nothing is sent',
          async () => {
            const started = await tenant(type, { entity: null });
            const root = path.join(work, 'root');
            const target = path.join(work, 'outside', 'target.json');
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, type.text);
            fs.mkdirSync(path.dirname(fileOf(type, root)), { recursive: true });
            fs.symlinkSync(target, fileOf(type, root));

            const { code, stdout, stderr } = await push(type, started, [
              '-D',
              root,
            ]);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(headers(stderr, header)).toBe(1);
            expect(stderr).toContain(leads(type.file));
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );

        // before: the name was looked up as the disk looks it up, so a folder or a file under another spelling was read and sent
        itOnCaseFoldingDisk.each([
          // the folder of these types is the first folder of the path, which the reader of the command line refuses in
          // another spelling; a file in another spelling is not the file
          [
            'a folder under another spelling',
            (one) => [one.folder.toUpperCase(), one.file.split('/')[1]],
            (one) =>
              `The folder '${one.folder.toUpperCase()}' is spelled otherwise than '${one.folder}', which is what is read: rename it.`,
          ],
          [
            'a file under another spelling',
            (one) => [one.folder, one.file.split('/')[1].toUpperCase()],
            (one) => `The file ${one.file} does not exist.`,
          ],
        ])(
          'push: %s is not read, and nothing is sent',
          async (_label, spelling, said) => {
            const started = await tenant(type, { entity: null });
            const [folder, name] = spelling(type);
            fs.mkdirSync(path.join(work, folder), { recursive: true });
            fs.writeFileSync(path.join(work, folder, name), type.text);

            const { code, stdout, stderr } = await push(type, started);

            expect(code).toBe(1);
            expect(stdout).toBe('');
            expect(headers(stderr, header)).toBe(1);
            expect(stderr).toContain(said(type));
            noStack(stderr);
            expect(requestsOf(started)).toEqual([]);
          },
          TIMEOUT
        );
      });
    });

    describe('idm-authentication: the id of the file must be authentication', () => {
      const [authentication] = TYPES;
      const header = 'Error importing IDM authentication configuration';
      // what the library says about the file: it holds another id, or none that is a text
      const OTHER_ID = 'does not hold the id of this type';
      const NOT_A_TEXT = 'holds no _id that is a text';
      const refused = [
        ['another id', '{"_id":"config","a":1}', OTHER_ID],
        ['the id of another type', '{"_id":"access","a":1}', OTHER_ID],
        ['no id', '{"a":1}', NOT_A_TEXT],
        [
          'an id that climbs out of the config path',
          '{"_id":"../managed/x","a":1}',
          OTHER_ID,
        ],
        ['the id in upper case', '{"_id":"AUTHENTICATION","a":1}', OTHER_ID],
        [
          'the id with a blank behind it',
          '{"_id":"authentication ","a":1}',
          OTHER_ID,
        ],
        ['an id that is a number', '{"_id":42,"a":1}', NOT_A_TEXT],
        [
          'an id that is a list',
          '{"_id":["authentication"],"a":1}',
          NOT_A_TEXT,
        ],
      ];

      // before: the push wrote the entity of the id that the file held (none: the word `undefined`)
      it.each(refused)(
        'push: a file with %s is refused, and nothing is sent',
        async (_label, text, cause) => {
          const started = await tenant(authentication, { entity: null });
          writeFile(authentication, text);

          const { code, stdout, stderr } = await push(authentication, started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain(`Error processing ${authentication.file}`);
          expect(stderr).toContain(`The file ${authentication.file} ${cause}`);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'push all-static on ForgeOps: a file that holds another id fails the step, and nothing is sent; --allow-failures keeps the exit code 0',
        async () => {
          const started = await tenant(authentication, {
            entity: null,
            forgeops: true,
          });
          writeFile(authentication, '{"_id":"config","a":1}');

          const failed = await pushAllStatic(started, ['-D', work], {
            forgeops: true,
          });
          const allowed = await pushAllStatic(
            started,
            ['-D', work, '--allow-failures'],
            { forgeops: true }
          );

          expect(failed.code).toBe(1);
          expect(`${failed.stdout}${failed.stderr}`).toMatch(
            /1 of 1 steps? failed:\n\s+- idm-authentication\b/
          );
          expect(allowed.code).toBe(0);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );
    });
    describe('idm-authentication: a secret in the clear is never written (a pull writes a variable in its place)', () => {
      const [authentication] = TYPES;
      /** A stand-in for a secret that is in the clear: a made-up text, never a real one. */
      const MARKER = 'CLEAR-IDM-SECRET-MARKER-3d7b-c41e90a2';
      const PULL = 'frodo config pull idm-authentication';
      /** An encrypted value in the closed shape that IDM writes: made-up bytes. */
      const ENCRYPTED = {
        $crypto: {
          type: 'x-simple-encryption',
          value: {
            cipher: 'AES/CBC/PKCS5Padding',
            salt: 'c2FsdC1zYW1wbGU=',
            data: 'ZGF0YS1zYW1wbGU=',
            keySize: 16,
            purpose: 'idm.config.encryption',
            iv: 'aXYtc2FtcGxl',
            mac: 'bWFjLXNhbXBsZQ==',
          },
        },
      };
      /** The entity of the tenant with the given secret as `rsFilter.clientSecret` (`undefined`: the member is not there). */
      const withSecret = (clientSecret, rsFilter = {}) => ({
        ...AUTHENTICATION_ENTITY,
        rsFilter: {
          ...AUTHENTICATION_ENTITY.rsFilter,
          clientSecret,
          ...rsFilter,
        },
      });
      /** A whole variable of the IDM authentication configuration, as a pull writes it. */
      const VARIABLE = /\$\{IDM_AUTHENTICATION_[A-Z0-9_]+\}/;
      const escaped = (place) => place.replace(/[[\]().$]/g, '\\$&');
      /** The warning line of a variable that a pull wrote for the place, as the library words it. */
      const replacedLine = (place) =>
        new RegExp(
          `^IDM authentication configuration 'authentication': The value of ${escaped(place)}\\S* is not written: the file has \\$\\{IDM_AUTHENTICATION_[A-Z0-9_]+\\} in its place, and a push fills it from the variable of that name\\.$`
        );
      /** The line of a pull that writes no file for a number: no variable can stand for one. */
      const numberLine = (place = 'rsFilter.clientSecret') =>
        new RegExp(
          `^IDM authentication configuration 'authentication': No file is written for it: the value of ${escaped(place)}\\S* is a number, and a variable cannot stand for a secret that is a number\\.$`
        );
      /** A secret that is a number, whose digits are looked for. */
      const NUMBER = 424242424242;
      const FOLDER = authentication.folder;

      // before: the secret was written to the file
      it.each([
        ['a clear text', MARKER, MARKER],
        ['a list', [MARKER], MARKER],
        ['an object that is not an encrypted value', { clear: MARKER }, MARKER],
        [
          'a reference with a default that holds a text',
          `&{rs.client.secret|${MARKER}}`,
          MARKER,
        ],
        [
          'the stock reference with another default',
          '&{rs.client.secret|other}',
          undefined,
        ],
        [
          'the default of the stock reference behind another name',
          '&{other.secret|password}',
          undefined,
        ],
        [
          'the stock reference in another case',
          '&{RS.CLIENT.SECRET|password}',
          undefined,
        ],
        [
          'the stock reference with a blank behind it',
          '&{rs.client.secret|password} ',
          undefined,
        ],
        ['a reference with a blank inside', '&{a b}', undefined],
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
      ])(
        'pull: %s as rsFilter.clientSecret writes a variable in its place, warns with the place, and exits 0',
        async (_label, secret, leak) => {
          const started = await tenant(authentication, {
            entity: withSecret(secret),
          });

          const { code, stdout, stderr } = await pull(authentication, started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          const warnings = lines.slice(1, -1);
          expect(warnings.length).toBeGreaterThan(0);
          for (const line of warnings) {
            expect(line).toMatch(replacedLine('rsFilter.clientSecret'));
          }
          expect(requestsOf(started)).toEqual([get(authentication)]);
          const written = fs.readFileSync(fileOf(authentication), 'utf8');
          expect(written).toMatch(VARIABLE);
          if (leak !== undefined) {
            expect(written).not.toContain(leak);
            expect(stderr).not.toContain(leak);
          }
        },
        TIMEOUT
      );

      it.each([
        ['a number', NUMBER, String(NUMBER)],
        // the size of the key of the encrypted value is a number at a member of a secret
        ['$crypto beside another key', { ...ENCRYPTED, clear: MARKER }, MARKER],
        [
          '$crypto with a data that is a number',
          { $crypto: { type: 'x-simple-encryption', value: { data: 5 } } },
          undefined,
        ],
      ])(
        'pull: %s as rsFilter.clientSecret writes no file, prints one line that names the place, and exits 1',
        async (_label, secret, leak) => {
          const started = await tenant(authentication, {
            entity: withSecret(secret),
          });

          const { code, stdout, stderr } = await pull(authentication, started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          const lines = stderr.split('\n');
          expect(lines[0] + '\n').toBe(experimental(PULL));
          expect(lines[1]).toMatch(numberLine());
          expect(lines.slice(2)).toEqual(['']);
          if (leak !== undefined) expect(stderr).not.toContain(leak);
          expect(requestsOf(started)).toEqual([get(authentication)]);
          // no file and no folder
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it.each([
        ['absent', undefined],
        ['null', null],
        ['an empty text', ''],
        [
          'a reference of letters, digits, a dot, a hyphen and an underscore',
          '&{a_b-c.d}',
        ],
        ['an encrypted value', ENCRYPTED],
        [
          'the stock reference of ForgeOps, as it stands',
          '&{rs.client.secret|password}',
        ],
        ['true', true],
      ])(
        'pull: %s as rsFilter.clientSecret is written as the tenant has it, exit 0',
        async (_label, secret) => {
          const started = await tenant(authentication, {
            entity: withSecret(secret),
          });

          const { code, stdout, stderr } = await pull(authentication, started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr).toBe(experimental(PULL));
          const written = JSON.parse(
            fs.readFileSync(fileOf(authentication), 'utf8')
          );
          expect(written.rsFilter.clientSecret).toEqual(secret);
          expect(Object.hasOwn(written.rsFilter, 'clientSecret')).toBe(
            secret !== undefined
          );
        },
        TIMEOUT
      );

      // the whole entity is looked at, by the name of a member (any case, with or without `_` and `-`), at any depth
      it.each([
        [
          'a password at another depth',
          withSecret(undefined, {
            cache: { maxTimeout: '1 s', password: MARKER },
          }),
          'rsFilter.cache.password',
        ],
        [
          'a sharedKey at the top of the entity',
          { ...withSecret(undefined), sharedKey: MARKER },
          'sharedKey',
        ],
        [
          'a Client-Secret (another case, with a hyphen) in a list',
          withSecret(undefined, {
            staticUserMapping: [
              { subject: 'amadmin', 'Client-Secret': MARKER },
            ],
          }),
          'rsFilter.staticUserMapping[0].Client-Secret',
        ],
      ])(
        'pull: %s gets a variable, and the line tells the place by its path',
        async (_label, entity, place) => {
          const started = await tenant(authentication, { entity });

          const { code, stdout, stderr } = await pull(authentication, started);

          expect(code).toBe(0);
          expect(stdout).toBe('');
          expect(stderr.split('\n')[1]).toMatch(replacedLine(place));
          expect(stderr).not.toContain(MARKER);
          expect(
            fs.readFileSync(fileOf(authentication), 'utf8')
          ).not.toContain(MARKER);
        },
        TIMEOUT
      );

      it(
        'pull: a member called password that is an object with a number writes no file',
        async () => {
          const started = await tenant(authentication, {
            entity: withSecret(undefined, {
              policy: { password: { minLength: 8 } },
            }),
          });

          const { code, stderr } = await pull(authentication, started);

          expect(code).toBe(1);
          expect(stderr.split('\n')[1]).toMatch(
            numberLine('rsFilter.policy.password')
          );
          expect(fs.readdirSync(work)).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'pull: each secret of the entity gets a variable of its own',
        async () => {
          const started = await tenant(authentication, {
            entity: withSecret(MARKER, {
              password: MARKER,
              cache: { key: MARKER },
            }),
          });

          const { code, stderr } = await pull(authentication, started);

          expect(code).toBe(0);
          expect(stderr).not.toContain(MARKER);
          const variables = fs
            .readFileSync(fileOf(authentication), 'utf8')
            .match(new RegExp(VARIABLE, 'g'));
          expect(new Set(variables).size).toBe(3);
        },
        TIMEOUT
      );

      it(
        'pull: the stock reference of ForgeOps is accepted at another member of the entity too',
        async () => {
          const started = await tenant(authentication, {
            entity: {
              ...withSecret('&{rs.client.secret|password}'),
              sharedKey: '&{rs.client.secret|password}',
            },
          });

          const { code } = await pull(authentication, started);

          expect(code).toBe(0);
          expect(
            JSON.parse(fs.readFileSync(fileOf(authentication), 'utf8'))
              .sharedKey
          ).toBe('&{rs.client.secret|password}');
        },
        TIMEOUT
      );

      it(
        'pull: the secret is in no stream, also with --verbose --debug --curlirize, and in no file under HOME or the folder',
        async () => {
          const started = await tenant(authentication, {
            entity: withSecret(MARKER),
          });

          const quiet = await pull(authentication, started);
          const loud = await pull(authentication, started, [
            '--verbose',
            '--debug',
            '--curlirize',
          ]);

          expect([quiet.code, loud.code]).toEqual([0, 0]);
          for (const { stdout, stderr } of [quiet, loud]) {
            expect(stdout).not.toContain(MARKER);
            expect(stderr).not.toContain(MARKER);
          }
          const holding = [home, work].flatMap((folder) =>
            listing(folder).filter((file) =>
              fs.readFileSync(path.join(folder, file), 'utf8').includes(MARKER)
            )
          );
          expect(holding).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'pull: a file of an earlier pull stays as it is, byte for byte',
        async () => {
          const started = await tenant(authentication, {
            entity: withSecret(NUMBER),
          });
          writeFile(authentication, authentication.text);

          const { code } = await pull(authentication, started);

          expect(code).toBe(1);
          expect(fs.readFileSync(fileOf(authentication), 'utf8')).toBe(
            authentication.text
          );
          expect(listing(work)).toEqual([authentication.file]);
        },
        TIMEOUT
      );

      it(
        'pull all-static on ForgeOps: the step idm-authentication fails, the summary names it, no file is written for it, and --allow-failures keeps the exit code 0',
        async () => {
          const started = await tenant(authentication, {
            entity: withSecret(NUMBER),
            forgeops: true,
          });

          const failed = await cli(
            ['config', 'pull', 'all-static', '-D', work],
            started,
            { forgeops: true }
          );
          const allowed = await cli(
            ['config', 'pull', 'all-static', '-D', work, '--allow-failures'],
            started,
            { forgeops: true }
          );

          for (const { stdout, stderr } of [failed, allowed]) {
            const text = `${stdout}${stderr}`;
            expect(stderr).toMatch(
              /No file is written for it: the value of rsFilter\.clientSecret is a number/
            );
            expect(text).toMatch(/- idm-authentication\b/);
            expect(text).not.toContain(String(NUMBER));
          }
          expect(failed.code).toBe(1);
          expect(allowed.code).toBe(0);
          expect(fs.existsSync(path.join(work, FOLDER))).toBe(false);
        },
        TIMEOUT
      );

      it(
        'push: a file that holds a clear secret is sent as the file holds it (a push does not look at secrets)',
        async () => {
          const started = await tenant(authentication, { entity: null });
          writeFile(
            authentication,
            JSON.stringify({ _id: 'authentication', ...withSecret(MARKER) })
          );

          const { code } = await push(authentication, started);

          expect(code).toBe(0);
          expect(bodiesOf(started)).toHaveLength(1);
          expect(bodiesOf(started)[0].rsFilter.clientSecret).toBe(MARKER);
        },
        TIMEOUT
      );
    });
    describe('cookie-domains: the file must be a JSON object', () => {
      const [, cookie] = TYPES;
      const header = 'Error importing cookie domains';

      // before: whatever the file held was sent
      it.each([
        ['a list', '[]'],
        ['a text', '"x"'],
        ['null', 'null'],
        ['a number', '42'],
        ['text that is not JSON', '{'],
      ])(
        'push: a file that holds %s is refused, and nothing is sent',
        async (_label, text) => {
          const started = await tenant(cookie, { entity: null });
          writeFile(cookie, text);

          const { code, stdout, stderr } = await push(cookie, started);

          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(headers(stderr, header)).toBe(1);
          expect(stderr).toContain(`Error processing ${cookie.file}`);
          noStack(stderr);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );

      // before: the file was sent as it was, a list too
      it(
        'push: a list is said not to be an object, in the words of the library',
        async () => {
          const started = await tenant(cookie, { entity: null });
          writeFile(cookie, '[]');

          const { stderr } = await push(cookie, started);

          expect(stderr).toContain(
            `The file ${cookie.file} does not hold a JSON object.`
          );
        },
        TIMEOUT
      );

      it(
        'push all-static: a file that is not an object fails the step, and nothing is sent; --allow-failures keeps the exit code 0',
        async () => {
          const started = await tenant(cookie, { entity: null });
          writeFile(cookie, '[]');

          const failed = await pushAllStatic(started, ['-D', work]);
          const allowed = await pushAllStatic(started, [
            '-D',
            work,
            '--allow-failures',
          ]);

          expect(failed.code).toBe(1);
          expect(`${failed.stdout}${failed.stderr}`).toMatch(
            /1 of 1 steps? failed:\n\s+- cookie-domains\b/
          );
          expect(allowed.code).toBe(0);
          expect(requestsOf(started)).toEqual([]);
        },
        TIMEOUT
      );
    });
  }
);
