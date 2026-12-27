import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The question of `frodo config reset` on a real terminal against a fake tenant: the plan comes first, then a text to
 * type, the host name of the tenant. Any other text and Escape change nothing and exit 1, only the host name lets the
 * reset go ahead, and a plan with a failure asks nothing. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 180000;
const HOST_NAME = '127.0.0.1';
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_RESET__',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 60000 });
const settle = { type: 'sleep', ms: 500 };
const typeText = (text) => [
  waitFor('Type the host name'),
  settle,
  { type: 'send', text },
  { type: 'key', name: 'enter' },
];
const finish = [
  { type: 'wait_exit', timeoutMs: 120000 },
  { type: 'sleep', ms: 300 },
];

suite(
  'config reset asks for the host name after it shows the plan, and changes nothing without it',
  () => {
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

    /**
     * Runs `frodo config reset --all` on a terminal against the fake tenant and plays `actions`.
     * @param {object[]} actions what the terminal does
     * @param {object} [options] `extra`: more options of the command; `data`: what the tenant holds
     */
    async function run(actions, { extra = [], data = tenantData() } = {}) {
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        ...data,
      });
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
        },
        args: [
          'config',
          'reset',
          '--all',
          ...extra,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
        ],
        actions,
      });
    }

    const writes = () =>
      readRequests(recordPath).filter((request) =>
        ['DELETE', 'PUT', 'PATCH'].includes(request.method)
      );

    test(
      'typing the host name resets after the plan and the warning',
      async () => {
        const result = await run([...typeText(HOST_NAME), ...finish]);

        expect(result.exitCode).toBe(0);
        const out = result.plainOutput;
        expect(out.indexOf('Plan (nothing is changed yet):')).toBeGreaterThan(
          -1
        );
        expect(out.indexOf('Plan (nothing is changed yet):')).toBeLessThan(
          out.indexOf('Type the host name')
        );
        expect(out).toContain('would reset: ');
        expect(out).toContain('This overwrites settings of 127.0.0.1 (cloud)');
        expect(writes().length).toBeGreaterThan(0);
        expect(writes().every((request) => request.method === 'PUT')).toBe(true);
      },
      TIMEOUT
    );

    test.each([
      ['y', typeText('y')],
      ['a part of the host name', typeText('127.0')],
      [
        'Escape',
        [
          waitFor('Type the host name'),
          settle,
          { type: 'key', name: 'escape' },
        ],
      ],
    ])(
      'typing %s changes nothing and exits 1',
      async (_what, answer) => {
        const result = await run([...answer, ...finish]);

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('Reset aborted');
        expect(result.plainOutput).not.toContain('Delete aborted');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a plan that could not read a type asks nothing, also with --allow-failures: exit 1',
      async () => {
        const result = await run(finish, {
          extra: ['--allow-failures'],
          data: {
            ...tenantData(),
            failRequests: [
              { method: 'GET', path: '/openidm/config/selfservice.kba' },
            ],
          },
        });

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain(
          'Settings kba: failed (forgiven by --allow-failures): the current settings cannot be read'
        );
        expect(result.plainOutput).toContain(
          'The plan has a failure, so nothing is asked and nothing was changed.'
        );
        expect(result.plainOutput).not.toContain('Type the host name');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a plan with a refused type asks nothing and changes nothing: exit 1',
      async () => {
        const data = tenantData();
        data.journeys = { Checkout: { n2: 'ScriptedDecisionNode' } };
        const result = await run(finish, {
          extra: ['--include', 'authn'],
          data,
        });

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('refused, nothing would be written');
        expect(result.plainOutput).toContain(
          'The plan has a failure, so nothing is asked and nothing was changed.'
        );
        expect(result.plainOutput).not.toContain('Type the host name');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  }
);
