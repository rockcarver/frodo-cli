import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The real CLI against a fake tenant (test/utils/FakeAm.mjs): a service account
 * whose token lacks the scope of a command, with a user name and password held
 * beside it and a user that is asked for a code. With prompting turned off the
 * command stays with the service account: no user login is sent, no code is
 * asked for, and the command fails with its own refusal. Without it, the
 * command goes on to the user login as before. All credentials are made up, and
 * a temporary HOME keeps the test away from real files.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
// what says that the user was not used: the command line's words with a library
// that has no switch for it, else the words of the library's refusal
const NOT_USED =
  /does not go on to the user name and password|user name and password that are held were not used/;

suite('a service account that lacks a scope, with a user beside it', () => {
  const TIMEOUT = 120000;
  const jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
  let home;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-no-prompt-home-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      tokenScope: 'fr:idm:*',
    });
  });

  afterEach(() => {
    fakeAm.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Runs `frodo oauth client list` once; the code is there on stdin for a command that asks. */
  function listClients(extraArgs = [], extraEnv = {}) {
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_SA_ID: 'made-up-service-account',
      FRODO_SA_JWK: jwk,
      FRODO_USERNAME: 'someone@example.com',
      FRODO_PASSWORD: 'made-up-password',
      FRODO_TEST: '',
      FRODO_NO_CACHE: 'true',
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      ...extraEnv,
    };
    if (!('FRODO_NO_PROMPT' in extraEnv)) delete env.FRODO_NO_PROMPT;
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'oauth',
          'client',
          'list',
          '-m',
          'cloud',
          ...extraArgs,
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
        ],
        { cwd: home, env, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
      child.stdin.on('error', () => {});
      child.stdin.end('123456\n');
    });
  }

  const userLogins = () =>
    fs
      .readFileSync(record, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((request) => request.url.includes('/authenticate'));

  it.each([
    ['FRODO_NO_PROMPT', [], { FRODO_NO_PROMPT: '1' }],
    ['--no-prompt', ['--no-prompt'], {}],
  ])(
    'with %s it sends no user login and asks for no code',
    async (_name, args, env) => {
      const { code, output } = await listClients(args, env);

      expect(userLogins()).toEqual([]);
      expect(output).not.toContain('Enter verification code');
      expect(output).toMatch(NOT_USED);
      expect(code).toBe(1);
    },
    TIMEOUT
  );

  it(
    'without it, it goes on to the user login and asks for the code',
    async () => {
      const { output } = await listClients();

      expect(userLogins().length).toBeGreaterThan(0);
      expect(output).toContain('Enter verification code');
      expect(output).not.toMatch(NOT_USED);
    },
    TIMEOUT
  );
});
