import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo info` prints the session token and the bearer token only with
 * `--show-secrets`, in no form of its output otherwise. Through the real CLI of
 * this checkout against the fake tenant of test/utils/FakeAm.mjs: a user login
 * ends with a session token, a service account login with a bearer token. The
 * tokens are made up, and a temporary HOME holds everything the run writes.
 *
 * Skipped on Windows: the CLI is started through its launcher script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

const SESSION_TOKEN = 'made-up-session-token-0001';
const BEARER_TOKEN = 'made-up-bearer-token-0001';

/** The forms of the output of `info`, and whether each is JSON on stdout. */
const FORMS = [
  ['the text', [], false],
  ['--json', ['--json'], true],
  ['-s', ['-s'], true],
  ['--script-friendly', ['--script-friendly'], true],
  ['--scriptFriendly', ['--scriptFriendly'], true],
];

suite('the tokens of frodo info', () => {
  let fakeAm;
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-info-home-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;

  /** Runs `frodo info <args...>` with no terminal, in a temporary HOME. */
  function info(args) {
    // no frodo variable of the shell: an empty one counts as given
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('FRODO_'))
    );
    const result = cp.spawnSync(process.execPath, [launch, 'info', ...args], {
      cwd: home,
      input: '',
      encoding: 'utf8',
      env: {
        ...env,
        HOME: home,
        USERPROFILE: home,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_NO_CACHE: 'true',
        FRODO_NO_PROMPT: '1',
        FRODO_NO_UPDATE_CHECK: '1',
        NO_COLOR: '1',
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      all: result.stdout + result.stderr,
    };
  }

  const userLogin = () => [host(), 'someone', 'secret', '-m', 'classic'];

  async function serviceAccountLogin() {
    const jwkFile = path.join(home, 'jwk.json');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    fs.writeFileSync(
      jwkFile,
      JSON.stringify(privateKey.export({ format: 'jwk' }))
    );
    fakeAm = await startFakeAm({
      journey: 'service-account',
      accessToken: BEARER_TOKEN,
      serviceAccounts: ['fake-service-account'],
      directConfiguration: { info: { tier: 'development' } },
    });
    return [
      host(),
      '-m',
      'cloud',
      '--sa-id',
      'fake-service-account',
      '--sa-jwk-file',
      jwkFile,
    ];
  }

  async function sessionLogin() {
    fakeAm = await startFakeAm({
      journey: 'password',
      sessionToken: SESSION_TOKEN,
    });
    return userLogin();
  }

  describe.each([
    ['session token', sessionLogin, 'sessionToken', SESSION_TOKEN, 'Session'],
    [
      'bearer token',
      serviceAccountLogin,
      'bearerToken',
      BEARER_TOKEN,
      'Bearer',
    ],
  ])('the %s', (_name, login, member, token, title) => {
    test.each(FORMS)(
      'is not in %s without --show-secrets, and is with it',
      async (_form, flags, json) => {
        const args = await login();

        const hidden = info([...args, ...flags]);
        expect(hidden.status).toBe(0);
        expect(hidden.all).not.toContain(token);
        expect(hidden.all).not.toContain(`${title} token:`);
        if (json) {
          const printed = JSON.parse(hidden.stdout);
          expect(printed.host).toBe(host());
          expect(printed).not.toHaveProperty('sessionToken');
          expect(printed).not.toHaveProperty('bearerToken');
        }

        const shown = info([...args, ...flags, '--show-secrets']);
        expect(shown.status).toBe(0);
        if (json) {
          expect(JSON.parse(shown.stdout)[member]).toBe(token);
        } else {
          expect(shown.all).toContain(`${title} token:`);
          expect(shown.all).toContain(token);
        }
      },
      TIMEOUT
    );
  });
});
