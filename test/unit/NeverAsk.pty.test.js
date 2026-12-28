import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * On a terminal, `FRODO_NO_PROMPT` and `--no-prompt` say that nobody is to be
 * asked: a command that would ask refuses instead of waiting, through the REAL
 * CLI of this checkout against the fake tenant of test/utils/FakeAm.mjs. The
 * same without a terminal is in NeverAsk.test.js. The commands run `dist/`:
 * build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const launch = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/launch.cjs'
);
const TIMEOUT = 120000;
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const finish = [
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];
const WAYS = [
  ['FRODO_NO_PROMPT=1', { FRODO_NO_PROMPT: '1' }, []],
  ['--no-prompt', {}, ['--no-prompt']],
];
const REFUSED_CHANGE =
  'Refusing to prompt for confirmation without an interactive terminal.';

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

suite('a terminal where nobody is to be asked', () => {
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
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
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
  const writes = () =>
    (fs.existsSync(recordPath) ? readRequests(recordPath) : []).filter(
      (request) =>
        ['DELETE', 'PUT', 'PATCH'].includes(request.method) ||
        /_action=(restart|install)/.test(request.url)
    );

  const run = (args, env, actions = finish) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        FRODO_HOST: '',
        FRODO_REALM: '',
        FRODO_USERNAME: '',
        FRODO_PASSWORD: '',
        FRODO_CREDENTIAL: '',
        FRODO_NO_PROMPT: '',
        FRODO_NO_UPDATE_CHECK: '1',
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
        NO_COLOR: '1',
        ...env,
      },
      binary: process.execPath,
      args: [launch, ...args],
      actions,
    });

  /** The run ended by itself with exit code 1, and no question was drawn. */
  const expectRefused = (result, message) => {
    // a long line wraps on the terminal
    const flat = result.plainOutput.replace(/\s+/g, ' ');
    expect(flat).toContain(message);
    expect(flat).not.toContain('(y/N)');
    expect(flat).not.toContain('Choose ');
    expect({ code: result.exitCode, signal: result.exitSignal }).toEqual({
      code: 1,
      signal: null,
    });
    expect(writes()).toEqual([]);
  };

  test.each(WAYS)(
    'esv apply with %s',
    async (_name, env, flags) => {
      await startTenant(pendingVariable);
      expectRefused(
        run(['esv', 'apply', '--no-wait', ...cloud(), ...flags], env),
        'Refusing to apply updates without confirmation'
      );
    },
    TIMEOUT
  );

  test(
    'esv apply asks when a person can be asked, and a yes applies',
    async () => {
      await startTenant(pendingVariable);
      const result = run(['esv', 'apply', '--no-wait', ...cloud()], {}, [
        waitFor('Apply updates\\? Continue\\?'),
        { type: 'sleep', ms: 400 },
        { type: 'send', text: 'y' },
        { type: 'key', name: 'enter' },
        ...finish,
      ]);
      expect(result.exitCode).toBe(0);
      expect(writes().map(({ url }) => url)).toEqual([
        expect.stringContaining('_action=restart'),
      ]);
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'idm schema object create with %s',
    async (_name, env, flags) => {
      await startTenant({
        idmConfig: { managed: { _id: 'managed', objects: [] } },
        idmConfigWrites: true,
      });
      expectRefused(
        run(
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
          env
        ),
        REFUSED_CHANGE
      );
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'idm schema object import with %s',
    async (_name, env, flags) => {
      await startTenant({
        idmConfig: { managed: { _id: 'managed', objects: [] } },
        idmConfigWrites: true,
      });
      const file = path.join(home, 'alpha_zion.managed.object.json');
      fs.writeFileSync(
        file,
        JSON.stringify({ name: 'alpha_zion', schema: { properties: {} } })
      );
      expectRefused(
        run(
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
          env
        ),
        REFUSED_CHANGE
      );
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'feature install with %s',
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
      expectRefused(
        run(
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
          env
        ),
        REFUSED_CHANGE
      );
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'a login that needs a one-time code with %s',
    async (_name, env, flags) => {
      // the fake tenant's own journey asks for a code
      await startTenant({ journey: undefined });
      const result = run(
        ['info', host(), 'zion', 'zion-pass', '--type', 'classic', ...flags],
        { FRODO_SA_ID: '', FRODO_SA_JWK: '', ...env }
      );
      expectRefused(result, 'This login needs a one-time code');
      expect(result.plainOutput).not.toContain('Enter verification code');
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'login setup with %s',
    async (_name, env, flags) => {
      // a classic tenant takes a login with a user name and password
      await startTenant({ journey: 'password', acceptWrites: true });
      expectRefused(
        run(['login', 'setup', '--type', 'classic', host(), ...flags], {
          FRODO_SA_ID: '',
          FRODO_SA_JWK: '',
          FRODO_USERNAME: 'zion',
          FRODO_PASSWORD: 'zion-pass',
          ...env,
        }),
        'Refusing to set up browser login without confirmation'
      );
    },
    TIMEOUT
  );

  test.each(WAYS)(
    'settings theme with %s',
    async (_name, env, flags) => {
      expectRefused(
        run(['settings', 'theme', ...flags], env),
        'There is no interactive terminal to ask for a theme.'
      );
    },
    TIMEOUT
  );
});
