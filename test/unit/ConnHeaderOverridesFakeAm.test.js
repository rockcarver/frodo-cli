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
 * Which header overrides a saved connection profile holds, with the REAL CLI of this checkout against the fake AM of
 * test/utils/FakeAm.mjs in a separate process, through the real library: what an environment variable gives is sent by
 * the run that has the variable and is never saved, what `conn set` saves is sent by every later run, and an empty
 * object removes it. No tenant, no terminal, a throwaway key; a temporary HOME keeps it away from real profiles.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const CONFIGURATION = 'x-configuration-type';
const AUTHENTICATION = 'x-test-gateway';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const VARIABLES = {
  FRODO_CONFIGURATION_HEADER_OVERRIDES: JSON.stringify({
    'X-Configuration-Type': 'mutable',
  }),
  FRODO_AUTHENTICATION_HEADER_OVERRIDES: JSON.stringify({
    'X-Test-Gateway': 'sample-gateway',
  }),
};

suite('header overrides of a connection profile', () => {
  let home;
  let recordPath;
  let server;
  let host;
  let env;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-headers-'));
    recordPath = path.join(home, 'requests.jsonl');
    fs.writeFileSync(path.join(home, 'sa.jwk.json'), serviceAccountJwk);
    server = await startFakeAm({
      journey: 'service-account',
      recordPath,
      recordHeaders: [CONFIGURATION, AUTHENTICATION],
      serviceAccounts: ['test-account'],
      logApiKeys: [],
      emptyCollections: true,
    });
    host = `http://127.0.0.1:${server.port}/am`;
    // the login comes from the saved profile, so no credential variable is set
    env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
      FRODO_MASTER_KEY: randomBytes(32).toString('base64'),
      // every run signs in anew, which is when a login saves the profile
      FRODO_NO_CACHE: 'true',
      FRODO_NO_PROMPT: '1',
      FRODO_TEST: '',
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      FRODO_HOST: undefined,
      FRODO_REALM: undefined,
      FRODO_USERNAME: undefined,
      FRODO_PASSWORD: undefined,
      FRODO_SA_ID: undefined,
      FRODO_SA_JWK: undefined,
      FRODO_CREDENTIAL: undefined,
      FRODO_CONFIGURATION_HEADER_OVERRIDES: undefined,
      FRODO_AUTHENTICATION_HEADER_OVERRIDES: undefined,
    };
  });

  afterEach(() => {
    server.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Runs `frodo <args>`, without a terminal. */
  function frodo(args, variables = {}) {
    fs.rmSync(recordPath, { force: true });
    const result = cp.spawnSync(binaryPath, args, {
      input: '',
      encoding: 'utf8',
      timeout: 90000,
      env: { ...env, ...variables },
    });
    expect([args.slice(0, 2).join(' '), result.stderr, result.status]).toEqual([
      args.slice(0, 2).join(' '),
      expect.any(String),
      0,
    ]);
    return result;
  }

  const save = (extra = [], variables = {}) =>
    frodo(
      [
        'conn',
        'save',
        host,
        '--sa-id',
        'test-account',
        '--sa-jwk-file',
        path.join(home, 'sa.jwk.json'),
        '-m',
        'cloud',
        '--no-log-api',
        '--no-validate',
        ...extra,
      ],
      variables
    );

  /** The values of one header on the IDM configuration reads of a run of `email template list`. */
  function sent(header, variables = {}) {
    frodo(['email', 'template', 'list', host], variables);
    const reads = readRequests(recordPath).filter(({ url }) =>
      url.startsWith('/openidm/config')
    );
    expect(reads.length).toBeGreaterThan(0);
    return reads.map(({ headers }) => headers?.[header]);
  }

  const savedProfile = () =>
    JSON.parse(fs.readFileSync(env.FRODO_CONNECTION_PROFILES_PATH, 'utf8'))[
      host
    ];

  it(
    'sends what the variables give, and saves none of it, at a login or at conn save',
    () => {
      save([], VARIABLES);
      expect(Object.keys(savedProfile()).join()).not.toMatch(/HeaderOverrides/);

      expect(sent(CONFIGURATION, VARIABLES)).toEqual(['mutable']);
      expect(sent(AUTHENTICATION, VARIABLES)).toEqual(['sample-gateway']);
      expect(Object.keys(savedProfile()).join()).not.toMatch(/HeaderOverrides/);

      expect(sent(CONFIGURATION)).toEqual([undefined]);
      expect(sent(AUTHENTICATION)).toEqual([undefined]);
    },
    TIMEOUT
  );

  it(
    'sends what conn set saved until an empty object removes it, each kind on its own',
    () => {
      save();
      frodo([
        'conn',
        'set',
        host,
        '--configuration-header-overrides',
        VARIABLES.FRODO_CONFIGURATION_HEADER_OVERRIDES,
        '--authentication-header-overrides',
        VARIABLES.FRODO_AUTHENTICATION_HEADER_OVERRIDES,
      ]);
      expect(sent(CONFIGURATION)).toEqual(['mutable']);
      expect(sent(AUTHENTICATION)).toEqual(['sample-gateway']);

      frodo(['conn', 'set', host, '--configuration-header-overrides', '{}']);
      expect(Object.keys(savedProfile())).not.toContain(
        'encodedConfigurationHeaderOverrides'
      );
      expect(sent(CONFIGURATION)).toEqual([undefined]);
      expect(sent(AUTHENTICATION)).toEqual(['sample-gateway']);

      frodo(['conn', 'set', host, '--authentication-header-overrides', '{}']);
      expect(sent(AUTHENTICATION)).toEqual([undefined]);
    },
    TIMEOUT
  );

  it(
    'removes with conn save too, while the variable is set',
    () => {
      save([
        '--configuration-header-overrides',
        VARIABLES.FRODO_CONFIGURATION_HEADER_OVERRIDES,
      ]);
      expect(sent(CONFIGURATION)).toEqual(['mutable']);

      save(['--configuration-header-overrides', '{}'], VARIABLES);
      expect(sent(CONFIGURATION)).toEqual([undefined]);
    },
    TIMEOUT
  );
});
