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
 * The question of `frodo config delete` on a real terminal against a fake
 * tenant: the plan comes first, then a text to type, the host name of the
 * tenant. Any other text, an empty answer and Escape delete nothing and exit 1,
 * and only the host name lets the delete go ahead. The commands run `dist/`:
 * build with `npx tsdown` first.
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
  NO_COLOR: '__FRODO_PTY_DELETE__',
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
  'the delete of the whole configuration asks for the host name after it shows the plan',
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

    /** Runs `frodo config delete --all` on a terminal against the fake tenant and plays `actions`. */
    async function run(actions) {
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        ...tenantData(),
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
          'delete',
          '--all',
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

    test.each([
      ['y', typeText('y')],
      ['yes', typeText('yes')],
      ['a part of the host name', typeText('127.0')],
      ['nothing', typeText('')],
      [
        'Escape',
        [
          waitFor('Type the host name'),
          settle,
          { type: 'key', name: 'escape' },
        ],
      ],
    ])(
      'typing %s deletes nothing and exits 1',
      async (_what, answer) => {
        const result = await run([...answer, ...finish]);
        const plain = result.plainOutput;

        expect(result.exitCode).toBe(1);
        expect(plain).toContain('Delete aborted');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the plan and the warning come before the question, and the question names the host',
      async () => {
        const result = await run([...typeText('n'), ...finish]);
        const plain = result.plainOutput;

        expect(plain).toContain('Plan (nothing is deleted yet):');
        expect(plain).toContain(
          'Whole-configuration delete: 127.0.0.1 (cloud)'
        );
        expect(plain).toContain('INCOMPLETE');
        expect(plain).toContain('cannot be recovered');
        expect(plain.indexOf('Plan (nothing is deleted yet):')).toBeLessThan(
          plain.indexOf('Type the host name')
        );
        expect(plain.indexOf('INCOMPLETE')).toBeLessThan(
          plain.indexOf('Type the host name')
        );
        expect(plain).toContain(
          `Type the host name to delete everything: ${HOST_NAME}`
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the host name lets the delete go ahead, and the exit code is 0',
      async () => {
        const result = await run([...typeText(HOST_NAME), ...finish]);

        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain('Delete aborted');
        const deleted = writes().map((request) => request.url);
        expect(
          deleted.some((url) => url.includes('/environment/secrets/esv-a'))
        ).toBe(true);
        expect(deleted.some((url) => url.includes('/trees/Login'))).toBe(true);
      },
      TIMEOUT
    );
  }
);
