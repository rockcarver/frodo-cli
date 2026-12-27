import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The questions of `frodo security mitigate` and `frodo security revert` on a real terminal against a fake tenant: one
 * for each finding, the default is no, and only a yes writes. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 180000;
const FLAG = 'authenticationTreeCookieHttpOnly';
const APPLY = 'Apply this change for finding';
const PUT_BACK = 'Put back the change for finding';

const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 60000 });
const settle = { type: 'sleep', ms: 500 };
/** Waits for the n-th question of a run, by a text that only it has, and answers it. */
const answer = (question, text) => [
  waitFor(question),
  settle,
  ...(text === 'ctrl_c'
    ? [{ type: 'key', name: 'ctrl_c' }]
    : [
        { type: 'send', text },
        { type: 'key', name: 'enter' },
      ]),
];
const finish = [
  { type: 'wait_exit', timeoutMs: 120000 },
  { type: 'sleep', ms: 300 },
];

suite(
  'security mitigate and security revert ask before each change',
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

    async function tenant({ realms = ['alpha', 'bravo'], ...options } = {}) {
      const settings = () => ({
        _id: '',
        trees: { [FLAG]: false },
        accountlockout: { loginFailureLockoutMode: false },
      });
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        realms,
        authnSettings: Object.fromEntries(
          realms.map((realm) => [realm, settings()])
        ),
        answerRequests: [
          {
            method: 'GET',
            path: '/environment/info',
            body: { immutable: false, locked: false },
          },
        ],
        ...options,
      });
    }

    function run(verb, args, actions) {
      return runShellScenario({
        homeDir: home,
        cwd: home,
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
          NO_COLOR: '__FRODO_PTY_MITIGATE__',
        },
        args: [
          'security',
          verb,
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
        ],
        actions: [...actions, ...finish],
      });
    }

    const writes = () =>
      readRequests(recordPath)
        .filter((request) => request.method === 'PUT')
        .map((request) =>
          request.url.includes('/realms/alpha/') ? 'alpha' : 'bravo'
        );

    const journals = () => {
      const folder = path.join(home, '.frodo/security-scan');
      return fs.existsSync(folder)
        ? fs
            .readdirSync(folder)
            .filter((file) => file.endsWith('.journal.json'))
        : [];
    };

    test.each([
      ['n', 'n', 1],
      ['nothing, which takes the default no', '', 1],
      ['Ctrl+C', 'ctrl_c', 130],
    ])(
      'answering %s writes nothing',
      async (_what, text, exitCode) => {
        await tenant({ realms: ['alpha'] });
        const result = await run('mitigate', ['-a'], answer(APPLY, text));
        expect(result.exitCode).toBe(exitCode);
        expect(writes()).toEqual([]);
        expect(journals()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'each finding is asked about on its own: a no for the first and a yes for the second writes only the second',
      async () => {
        await tenant();
        const result = await run(
          'mitigate',
          ['-a'],
          [
            ...answer(`${APPLY}[^?]*realm /alpha`, 'n'),
            ...answer(`${APPLY}[^?]*realm /bravo`, 'y'),
          ]
        );
        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('Not approved');
        expect(result.plainOutput.indexOf('confirm:')).toBeLessThan(
          result.plainOutput.indexOf(APPLY)
        );
        expect(writes()).toEqual(['bravo']);
      },
      TIMEOUT
    );

    test(
      'a yes writes, and a revert asks too: a no leaves it, a yes puts it back',
      async () => {
        await tenant();
        const applied = await run(
          'mitigate',
          ['-a'],
          [
            ...answer(`${APPLY}[^?]*realm /alpha`, 'y'),
            ...answer(`${APPLY}[^?]*realm /bravo`, 'n'),
          ]
        );
        expect(applied.plainOutput).toContain('Applied:');
        expect(writes()).toEqual(['alpha']);
        const [journal] = journals();
        const [entry] = JSON.parse(
          fs.readFileSync(
            path.join(home, '.frodo/security-scan', journal),
            'utf8'
          )
        ).journal.entries;

        const declined = await run(
          'revert',
          ['-i', entry.findingId],
          answer(PUT_BACK, 'n')
        );
        expect(declined.exitCode).toBe(1);
        expect(writes()).toEqual(['alpha']);

        const reverted = await run(
          'revert',
          ['-i', entry.findingId],
          answer(PUT_BACK, 'y')
        );
        expect(reverted.exitCode).toBe(0);
        expect(reverted.plainOutput).toContain('Reverted:');
        expect(writes()).toEqual(['alpha', 'alpha']);
      },
      TIMEOUT
    );

    test(
      'a list that could not be completed is not asked about, and nothing is written',
      async () => {
        await tenant({
          failRequests: [
            {
              method: 'GET',
              path: '/realms/bravo/realm-config/authentication',
            },
          ],
        });
        const result = await run('mitigate', ['-a', '--allow-failures'], []);
        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain(
          'Nothing was asked and nothing was changed'
        );
        expect(result.plainOutput).not.toContain(APPLY);
        expect(writes()).toEqual([]);
        expect(journals()).toEqual([]);
      },
      TIMEOUT
    );
  }
);
