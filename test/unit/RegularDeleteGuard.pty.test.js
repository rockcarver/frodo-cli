import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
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
 * The question of a regular delete of everything, on a real terminal against a
 * fake tenant (a delete that can remove more than the one object it names asks
 * first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md):
 * the list appears BEFORE the question, a "no"
 * deletes nothing and exits 1, and the request log of the fake tenant shows no
 * DELETE. The commands run on a complete command line, so the pass adds no
 * prompt of its own and the only prompt is the question of the command. The
 * commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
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
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
const answerNo = [
  waitFor('Continue\\?'),
  settle,
  { type: 'send', text: 'n' },
  { type: 'key', name: 'enter' },
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];

suite('a regular delete of everything asks after it shows the plan', () => {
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

  /** Runs the command on a terminal against a fake cloud tenant that holds `options`. */
  async function run(options, args, actions) {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      ...options,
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
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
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
    'esv secret delete -a: the secrets are listed, then the question; n deletes nothing and exits 1',
    async () => {
      const result = await run(
        { secrets: ['esv-zion', 'esv-matrix'] },
        ['esv', 'secret', 'delete', '-a'],
        answerNo
      );
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      // the plan names the secrets and comes before the question
      expect(plain).toContain('Dry run: Deleting secret: esv-zion');
      expect(plain).toContain('Dry run: Deleting secret: esv-matrix');
      expect(plain).toContain(
        'The values of a deleted secret cannot be recovered.'
      );
      expect(plain.indexOf('Dry run: Deleting secret: esv-zion')).toBeLessThan(
        plain.indexOf('Delete all secrets?')
      );
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'script delete -a: the scripts are listed, then the question; n deletes nothing and exits 1',
    async () => {
      const result = await run(
        { scriptStore: ['Zion Login', 'Matrix Check'] },
        ['script', 'delete', '-a'],
        answerNo
      );
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      expect(plain).toContain('Dry run: Deleting script Zion Login');
      expect(plain).toContain('Dry run: Deleting script Matrix Check');
      expect(plain.indexOf('Dry run: Deleting script Zion Login')).toBeLessThan(
        plain.indexOf('Delete all non-default scripts?')
      );
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'service delete -a: the services are listed, then the question names the realm; n deletes nothing and exits 1',
    async () => {
      const result = await run(
        {
          realmServices: {
            realms: { alpha: [{ _id: 'baseurl' }, { _id: 'email' }] },
          },
        },
        ['service', 'delete', '-a'],
        answerNo
      );
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      expect(plain).toContain('baseurl');
      expect(plain).toContain('email');
      expect(plain.indexOf('baseurl')).toBeLessThan(
        plain.indexOf('Delete all services?')
      );
      expect(plain).toContain('(realm alpha)');
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
