/**
 * `frodo mcp server start` logs in with the credential that the operator asked
 * for, as every other command does (frodo-cli#1765): a forced user login and
 * `--credential` decide, also when the environment holds a service account.
 * The real CLI runs against a fake AM, serves over stdio and ends when its
 * input ends; what it logged in with is read from the request log. Nothing
 * here touches a real tenant, a saved connection profile or the real home.
 */
import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests, startsLogin } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

// a throwaway key, made when the test process starts
const SERVICE_ACCOUNT_KEY = JSON.stringify(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'jwk',
  })
);

describe('the credential of the login of frodo mcp server start', () => {
  let home;
  let fakeAm;
  let recordPath;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({ journey: 'password', recordPath });
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  /** Starts the server with a user and a service account to choose from, and says what it logged in with. */
  function start(args, env = {}) {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        'mcp',
        'server',
        'start',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'someone',
        'made-up-login-password',
      ],
      {
        cwd: home,
        input: '',
        encoding: 'utf8',
        timeout: 90_000,
        env: {
          ...process.env,
          HOME: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_CREDENTIAL: '',
          FRODO_FORCE_LOGIN_AS_USER: '',
          FRODO_SA_ID: 'sa-environment-id',
          FRODO_SA_JWK: SERVICE_ACCOUNT_KEY,
          ...env,
        },
      }
    );
    const requests = readRequests(recordPath);
    return {
      status: result.status,
      stderr: result.stderr,
      user: requests.some(startsLogin),
      serviceAccount: requests.some((request) =>
        (request.body ?? '').includes('jwt-bearer')
      ),
    };
  }

  test.each([
    ['--force-login-as-user', ['--force-login-as-user'], {}],
    ['FRODO_FORCE_LOGIN_AS_USER', [], { FRODO_FORCE_LOGIN_AS_USER: 'true' }],
    ['--credential user', ['--credential', 'user'], {}],
    ['FRODO_CREDENTIAL', [], { FRODO_CREDENTIAL: 'user' }],
  ])('%s logs the server in as the user', (_what, args, env) => {
    const result = start(args, env);

    expect(result).toMatchObject({
      status: 0,
      user: true,
      serviceAccount: false,
    });
  });

  test('without a choice the service account of the environment logs in, as before', () => {
    const result = start([]);

    expect(result.user).toBe(false);
    expect(result.serviceAccount).toBe(true);
  });

  test('a login that fails ends the server with exit code 1', () => {
    fakeAm.stop();

    const result = start(['--credential', 'user']);

    expect(result.status).toBe(1);
  });
});
