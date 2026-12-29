import cp from 'child_process';
import { generateKeyPairSync, randomBytes } from 'crypto';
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
 * `--dcc`, Direct Configuration Control, with the REAL CLI of this checkout against the fake AM of
 * test/utils/FakeAm.mjs in a separate process, through the real library: the request log holds the header
 * `X-Configuration-Type` of every request, so it shows that the header is on every request to static configuration
 * (reads and writes) and on no other request, that nothing sends it without the option, what a refused write says and
 * that a deployment that is not Cloud is refused. No tenant, no terminal; a temporary HOME and working directory keep
 * it away from real profiles and files.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const MAX_RUN_MS = 90000;
const HEADER = 'x-configuration-type';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/**
 * The requests to static configuration, said here on their own and not taken from the library: AM global
 * configuration, scripts and realm configuration without agents and SAML, and IDM configuration and schema.
 */
const STATIC = [
  /^\/am\/json\/global-config\/(?!agents)/,
  /^\/am\/json(\/realms\/[^/]+)*\/scripts([/?]|$)/,
  /^\/am\/json(\/realms\/[^/]+)*\/realm-config\/(?!agents|saml2|federation\/circlesoftrust)/,
  /^\/openidm\/(config|schema)([/?]|$)/,
];
const isStatic = (url) => STATIC.some((pattern) => pattern.test(url));

const NO_SESSION_ANSWER = {
  code: 403,
  reason: 'Forbidden',
  message:
    'This configuration is not currently editable because a mutable session has not been initialised.',
};
const IMMUTABLE_ANSWER = {
  code: 403,
  reason: 'Forbidden',
  message:
    'This configuration is editable only in your development environment: this environment is immutable.',
};

const EMAIL_TEMPLATES = {
  emailTemplate: {
    welcome: {
      _id: 'emailTemplate/welcome',
      enabled: true,
      from: '',
      subject: { en: 'Welcome' },
    },
    goodbye: {
      _id: 'emailTemplate/goodbye',
      enabled: true,
      from: '',
      subject: { en: 'Goodbye' },
    },
  },
};

suite('--dcc through the CLI', () => {
  let home;
  let work;
  let recordPath;
  const fakes = [];

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  afterAll(() => {
    for (const fake of fakes) fake.stop();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-dcc-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-dcc-work-'));
    recordPath = path.join(home, 'requests.jsonl');
    fs.writeFileSync(
      path.join(work, 'templates.json'),
      JSON.stringify(EMAIL_TEMPLATES)
    );
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  async function fake(options = {}) {
    const started = await startFakeAm({
      journey: 'service-account',
      recordPath,
      recordHeaders: [HEADER],
      acceptWrites: true,
      emptyCollections: true,
      services: ['baseurl'],
      scripts: ['A script'],
      trees: ['Login'],
      oauth2Clients: ['a-client'],
      variables: ['esv-a'],
      ...options,
    });
    fakes.push(started);
    return started;
  }

  /** Runs `frodo <args>` against the fake, without a terminal. */
  function frodo(server, args, { type = 'cloud', env = {}, login = [] } = {}) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          ...args,
          `http://127.0.0.1:${server.port}/am`,
          ...login,
          '--type',
          type,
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
            FRODO_CONFIGURATION_HEADER_OVERRIDES: '',
            FRODO_SA_ID: login.length ? '' : 'test-account',
            FRODO_SA_JWK: login.length ? '' : serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
            ...env,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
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
        resolve({ code, stdout, stderr });
      });
    });
  }

  const requests = () => readRequests(recordPath);
  const withHeader = () =>
    requests().filter(({ headers }) => headers?.[HEADER] !== undefined);
  const made = (method, fragment) =>
    requests().filter(
      (request) => request.method === method && request.url.includes(fragment)
    );

  describe.each([
    [['script', 'list'], 'GET', '/scripts?_queryFilter'],
    [['service', 'list'], 'POST', '/realm-config/services?_action'],
    [['journey', 'list'], 'GET', '/realm-config/authentication/'],
    [['email', 'template', 'list'], 'GET', '/openidm/config?_queryFilter'],
    [['theme', 'list'], 'GET', '/openidm/config/ui/themerealm'],
    [['config', 'pull', 'email-templates'], 'GET', '/openidm/config?'],
    [
      ['email', 'template', 'import', '-a', '-f', 'templates.json'],
      'PUT',
      '/openidm/config/emailTemplate/welcome',
    ],
  ])('a command on static configuration: %j', (args, method, fragment) => {
    it(
      'sends the header on every request to static configuration with --dcc, and on no other',
      async () => {
        const server = await fake();

        await frodo(server, [...args, '--dcc']);

        const sent = made(method, fragment);
        expect(sent.length).toBeGreaterThan(0);
        for (const { headers } of sent) expect(headers[HEADER]).toBe('mutable');
        for (const { url, headers } of requests()) {
          expect([url, headers?.[HEADER]]).toEqual([
            url,
            isStatic(url) ? 'mutable' : undefined,
          ]);
        }
      },
      TIMEOUT
    );

    it(
      'sends no header without --dcc',
      async () => {
        const server = await fake();

        await frodo(server, args);

        expect(made(method, fragment).length).toBeGreaterThan(0);
        expect(withHeader()).toEqual([]);
      },
      TIMEOUT
    );
  });

  describe.each([
    [['esv', 'variable', 'list'], '/environment/variables'],
    [['oauth', 'client', 'list'], '/realm-config/agents/OAuth2Client'],
  ])('a command on dynamic configuration: %j', (args, fragment) => {
    it(
      'sends its requests without the header, with --dcc too',
      async () => {
        const server = await fake();

        await frodo(server, [...args, '--dcc']);

        const sent = made('GET', fragment);
        expect(sent.length).toBeGreaterThan(0);
        for (const { headers } of sent) expect(headers[HEADER]).toBeUndefined();
      },
      TIMEOUT
    );
  });

  it(
    'keeps sending the headers of FRODO_CONFIGURATION_HEADER_OVERRIDES without --dcc',
    async () => {
      const server = await fake();

      await frodo(server, ['email', 'template', 'list'], {
        env: {
          FRODO_CONFIGURATION_HEADER_OVERRIDES: JSON.stringify({
            'X-Configuration-Type': 'mutable',
          }),
        },
      });

      expect(made('GET', '/openidm/config?')[0].headers[HEADER]).toBe(
        'mutable'
      );
    },
    TIMEOUT
  );

  describe('a write that the tenant refuses', () => {
    const refusing = (body) =>
      fake({
        answerRequests: [
          {
            method: 'PUT',
            path: '/openidm/config/emailTemplate/',
            status: 403,
            body,
          },
        ],
      });
    const IMPORT = [
      'email',
      'template',
      'import',
      '-a',
      '-f',
      'templates.json',
    ];
    const times = (text, part) => text.split(part).length - 1;

    it(
      'with --dcc and no open session, says once to open one and exits 1',
      async () => {
        const server = await refusing(NO_SESSION_ANSWER);

        const { code, stderr } = await frodo(server, [...IMPORT, '--dcc']);

        expect(made('PUT', '/openidm/config/emailTemplate/')).toHaveLength(2);
        expect(
          times(stderr, 'No Direct Configuration Control session is open')
        ).toBe(1);
        expect(stderr).toContain("'frodo dcc session init'");
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'without --dcc on an immutable tenant, names the session and --dcc',
      async () => {
        const server = await refusing(IMMUTABLE_ANSWER);

        const { code, stderr } = await frodo(server, IMPORT);

        expect(
          times(stderr, 'takes no direct changes to static configuration')
        ).toBe(1);
        expect(stderr).toContain("'frodo dcc session init'");
        expect(stderr).toContain('run the command again with --dcc');
        expect(code).toBe(1);
      },
      TIMEOUT
    );
  });

  it(
    'is not saved into the connection profile: the next run without it sends no header',
    async () => {
      const server = await fake({
        serviceAccounts: ['test-account'],
        logApiKeys: [],
      });
      const jwk = path.join(work, 'sa.jwk.json');
      fs.writeFileSync(jwk, serviceAccountJwk);
      // the login comes from the saved profile, so no credential variable is set
      const env = {
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_MASTER_KEY: randomBytes(32).toString('base64'),
        FRODO_SA_ID: undefined,
        FRODO_SA_JWK: undefined,
        FRODO_USERNAME: undefined,
        FRODO_PASSWORD: undefined,
        FRODO_REALM: undefined,
        FRODO_CONFIGURATION_HEADER_OVERRIDES: undefined,
      };
      const saved = await frodo(
        server,
        [
          'conn',
          'save',
          '--sa-id',
          'test-account',
          '--sa-jwk-file',
          jwk,
          '--no-log-api',
          '--no-validate',
        ],
        { env }
      );
      expect(saved.code).toBe(0);

      fs.rmSync(recordPath, { force: true });
      await frodo(server, ['email', 'template', 'list', '--dcc'], { env });
      expect(withHeader().length).toBeGreaterThan(0);

      fs.rmSync(recordPath, { force: true });
      await frodo(server, ['email', 'template', 'list'], { env });
      expect(made('GET', '/openidm/config?').length).toBeGreaterThan(0);
      expect(withHeader()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'refuses a deployment that is not Cloud, and sends no header to it',
    async () => {
      const server = await fake({ journey: 'password' });

      const { code, stderr } = await frodo(
        server,
        ['script', 'list', '--dcc'],
        {
          type: 'classic',
          login: ['/', 'sample-user', 'sample-password'],
        }
      );

      expect(stderr).toContain(
        'Direct Configuration Control exists in PingOne Advanced Identity Cloud only'
      );
      expect(made('GET', '/scripts?_queryFilter')).toEqual([]);
      expect(withHeader()).toEqual([]);
      expect(code).toBe(1);
    },
    TIMEOUT
  );
});
