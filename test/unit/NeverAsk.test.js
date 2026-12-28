import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * Nothing waits for an answer that nobody can give: the REAL CLI of this
 * checkout, its standard input a pipe that stays open (a pipeline step, an
 * agent), against the fake tenant of test/utils/FakeAm.mjs. Each command ends
 * by itself, and what a question guards is not done. A run that would wait is
 * killed after `BOUND` and fails the test. What `FRODO_NO_PROMPT` does on a
 * terminal is in NeverAsk.pty.test.js.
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
const BOUND = 60000;

/** The ways to say that nobody is to be asked, besides having no terminal. */
const WAYS = [
  ['with no terminal', {}, []],
  ['with FRODO_NO_PROMPT=1', { FRODO_NO_PROMPT: '1' }, []],
  ['with --no-prompt', {}, ['--no-prompt']],
];

const pendingVariable = {
  secrets: [],
  variableStore: [
    {
      _id: 'esv-zzz',
      valueBase64: 'enp6',
      expressionType: 'string',
      loaded: false,
      lastChangeDate: '2026-12-01T00:00:00Z',
      lastChangedBy: 'someone',
    },
  ],
  answerRequests: [
    {
      method: 'GET',
      path: '/environment/startup',
      body: { restartStatus: 'ready' },
    },
  ],
  acceptWrites: true,
};

suite('nothing waits for an answer, with an open pipe for input', () => {
  let home;
  let recordPath;
  let fakeAm;
  let jwk;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-noask-'));
    recordPath = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const startTenant = async (options = {}) => {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      ...options,
    });
  };
  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;
  const cloud = () => [host(), 'alpha', '--type', 'cloud'];
  const requests = () =>
    fs.existsSync(recordPath) ? readRequests(recordPath) : [];
  const writes = () =>
    requests().filter(
      (request) =>
        ['DELETE', 'PUT', 'PATCH'].includes(request.method) ||
        /_action=(restart|install)/.test(request.url)
    );

  /**
   * Runs `frodo <args>` with a pipe for input that is written `input` and then
   * stays open: it never ends.
   */
  const run = (args, { env = {}, input } = {}) =>
    new Promise((resolve) => {
      const child = cp.spawn(process.execPath, [launch, ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH,
          HOME: home,
          USERPROFILE: home,
          TMPDIR: os.tmpdir(),
          NO_COLOR: '1',
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          ...env,
        },
      });
      let output = '';
      let waited = false;
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', (data) => (output += data));
      child.stdin.on('error', () => {});
      if (input !== undefined) child.stdin.write(input);
      const bound = setTimeout(() => {
        waited = true;
        child.kill('SIGKILL');
      }, BOUND);
      child.on('close', (status) => {
        clearTimeout(bound);
        child.stdin.destroy();
        resolve({ status, output, waited });
      });
    });

  /** The run ended by itself, refused, and asked nothing. */
  const expectRefused = ({ status, output, waited }, message) => {
    expect({ waited, output }).toEqual({ waited: false, output });
    expect(output).toContain(message);
    expect(output).not.toContain('(y/N)');
    expect(status).toBe(1);
  };

  describe('esv apply', () => {
    const REFUSAL =
      'Refusing to apply updates without confirmation: there is no interactive terminal to ask. Pass -y/--yes to go ahead without asking.';

    test.each(WAYS)(
      '%s is refused and restarts nothing',
      async (_name, env, flags) => {
        await startTenant(pendingVariable);
        const result = await run(
          ['esv', 'apply', '--no-wait', ...cloud(), ...flags],
          { env }
        );
        expectRefused(result, REFUSAL);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a yes that is piped in is no answer: refused, and nothing restarts',
      async () => {
        await startTenant(pendingVariable);
        const result = await run(['esv', 'apply', '--no-wait', ...cloud()], {
          input: 'y\n',
        });
        expectRefused(result, REFUSAL);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '--force, which restarts whatever the check finds, is refused before the login',
      async () => {
        await startTenant({ ...pendingVariable, variableStore: [] });
        const result = await run(
          ['esv', 'apply', '--force', '--no-wait', ...cloud()],
          { env: { FRODO_NO_PROMPT: '1' } }
        );
        expectRefused(result, REFUSAL);
        expect(requests()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-y applies without a question',
      async () => {
        await startTenant(pendingVariable);
        const result = await run(
          ['esv', 'apply', '--no-wait', '-y', ...cloud()],
          { env: { FRODO_NO_PROMPT: '1' } }
        );
        expect(result.waited).toBe(false);
        expect(result.status).toBe(0);
        expect(writes().map(({ url }) => url)).toEqual([
          expect.stringContaining('_action=restart'),
        ]);
      },
      TIMEOUT
    );
  });

  describe('a login with a user name and password that needs a one-time code', () => {
    const REFUSAL =
      'This login needs a one-time code, and prompting is off (FRODO_NO_PROMPT or --no-prompt), so no code is asked for or read from standard input.';
    // the fake tenant's own journey asks for a code
    const login = () => [
      'info',
      host(),
      'zion',
      'zion-pass',
      '--type',
      'classic',
    ];
    const noServiceAccount = { FRODO_SA_ID: '', FRODO_SA_JWK: '' };

    test.each(WAYS.slice(1))(
      '%s is refused',
      async (_name, env, flags) => {
        await startTenant({ journey: undefined });
        const result = await run([...login(), ...flags], {
          env: { ...noServiceAccount, ...env },
        });
        expectRefused(result, REFUSAL);
        expect(result.output).not.toContain('Enter verification code');
      },
      TIMEOUT
    );

    test(
      'with FRODO_NO_PROMPT=1 a code that is piped in is not read either',
      async () => {
        await startTenant({ journey: undefined });
        const result = await run(login(), {
          env: { ...noServiceAccount, FRODO_NO_PROMPT: '1' },
          input: '123456\n',
        });
        expectRefused(result, REFUSAL);
        expect(result.output).not.toContain('Enter verification code');
      },
      TIMEOUT
    );

    test(
      'with prompting not turned off a code that is piped in is read, as before',
      async () => {
        await startTenant({ journey: undefined });
        const result = await run(login(), {
          env: noServiceAccount,
          input: '123456\n',
        });
        expect(result.waited).toBe(false);
        expect(result.output).toContain('Enter verification code');
        expect(result.output).not.toContain(REFUSAL);
      },
      TIMEOUT
    );
  });

  describe('login setup', () => {
    // a classic tenant takes a login with a user name and password
    const user = { FRODO_USERNAME: 'zion', FRODO_PASSWORD: 'zion-pass' };

    test.each(WAYS)(
      '%s is refused before the login',
      async (_name, env, flags) => {
        await startTenant({ journey: 'password', acceptWrites: true });
        const result = await run(
          ['login', 'setup', '--type', 'classic', host(), ...flags],
          { env: { ...user, FRODO_SA_ID: '', FRODO_SA_JWK: '', ...env } }
        );
        expectRefused(
          result,
          'Refusing to set up browser login without confirmation: there is no interactive terminal to ask. Pass -y/--yes to go ahead without asking.'
        );
        expect(requests()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'an empty line that is piped in does not apply: refused, and nothing is written',
      async () => {
        await startTenant({ journey: 'password', acceptWrites: true });
        const result = await run(
          ['login', 'setup', '--type', 'classic', host()],
          {
            env: { ...user, FRODO_SA_ID: '', FRODO_SA_JWK: '' },
            input: '\n',
          }
        );
        expectRefused(
          result,
          'Refusing to set up browser login without confirmation'
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  });

  describe('settings theme, which is a picker', () => {
    test.each(WAYS)(
      '%s says what to use instead',
      async (_name, env, flags) => {
        const result = await run(['settings', 'theme', ...flags], { env });
        expectRefused(
          result,
          'There is no interactive terminal to ask for a theme. Use `frodo settings theme set <name>`'
        );
        expect(result.output).not.toContain('Choose a background');
      },
      TIMEOUT
    );
  });

  describe('a change that a command announces and asks about', () => {
    const managed = { managed: { _id: 'managed', objects: [] } };

    test.each(WAYS)(
      'idm schema object create %s is refused and writes nothing',
      async (_name, env, flags) => {
        await startTenant({ idmConfig: managed, idmConfigWrites: true });
        const result = await run(
          [
            'idm',
            'schema',
            'object',
            'create',
            '-o',
            'alpha_zion',
            '--title',
            'Zion',
            ...cloud(),
            ...flags,
          ],
          { env }
        );
        expectRefused(
          result,
          'Refusing to prompt for confirmation without an interactive terminal. Use -y/--yes to proceed non-interactively.'
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test.each(WAYS)(
      'idm schema object import %s is refused and writes nothing',
      async (_name, env, flags) => {
        await startTenant({ idmConfig: managed, idmConfigWrites: true });
        const file = path.join(home, 'alpha_zion.managed.object.json');
        fs.writeFileSync(
          file,
          JSON.stringify({ name: 'alpha_zion', schema: { properties: {} } })
        );
        const result = await run(
          [
            'idm',
            'schema',
            'object',
            'import',
            '-o',
            '-f',
            file,
            ...cloud(),
            ...flags,
          ],
          { env }
        );
        expectRefused(
          result,
          'Pass -y/--yes to proceed with this schema change non-interactively.'
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test.each(WAYS)(
      'feature install %s is refused and installs nothing',
      async (_name, env, flags) => {
        await startTenant({
          features: [
            {
              _id: 'widgets',
              installedVersion: null,
              availableVersions: ['1.0.0'],
            },
          ],
        });
        const result = await run(
          [
            'feature',
            'install',
            '-i',
            'widgets',
            host(),
            '--type',
            'cloud',
            ...flags,
          ],
          { env }
        );
        expectRefused(
          result,
          'Refusing to prompt for confirmation without an interactive terminal. Use -y/--yes to proceed non-interactively.'
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  });
});
