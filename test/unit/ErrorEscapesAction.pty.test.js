import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { replayScreen } from '../utils/ScreenReplay.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * An error that escapes the action of a command ends at the handler at the top
 * of `src/app.ts`. That handler must stop the progress indicators before it
 * prints the error: the `postAction` hook that stops them is skipped when an
 * action rejects, so an indicator left open stayed on the screen and its render
 * loop kept the process alive for ever.
 *
 * The trigger is `frodo authz set delete -i`, against a fake Cloud tenant whose
 * policy list answers 500: `deletePolicySetById` (src/ops/PolicySetOps.ts) opens
 * its indicator and then awaits the read of the policies of the set outside any
 * `try`, so the error leaves the action with the indicator open, whatever the
 * library does with a failed request. It does not depend on a defect of the
 * library, which the earlier trigger (`esv apply --check-only`, a TypeError of
 * `checkForUpdates`) did, so the tests keep guarding the handler after the
 * library is fixed. If that function is ever made to handle the failure itself,
 * pick another command that lets an error escape with an indicator open.
 *
 * Without a terminal the command runs with a time limit and is killed when it
 * does not end. On a terminal the scenario ends when the request was made and
 * three seconds have passed; whatever still runs then is stopped by the driver,
 * so a command that does not end fails the test, it never blocks the suite.
 * The tests say nothing about the text of the error. The commands run `dist/`:
 * build with `npx tsdown` first.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;

const TIMEOUT = 120000;
const TIME_LIMIT_MS = 30000;
const SET_ID = 'zz-set';
const FAILING_REQUEST = '/policies';
// the frames of the spinner of src/utils/terminal/Console.ts (arcSpinner) and the text of the indicator
const SPINNER_LINE = new RegExp(`[◜◠◝◞◡◟] Deleting ${SET_ID}\\.\\.\\.$`);

describe('authz set delete -i when the policy list answers 500', () => {
  let home;
  let recordPath;
  let fakeAm;
  let jwk;
  let tenant;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      failRequests: [{ method: 'GET', path: FAILING_REQUEST }],
    });
    tenant = `http://127.0.0.1:${fakeAm.port}/am`;
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const policyListRequests = () =>
    readRequests(recordPath).filter(
      (request) =>
        request.method === 'GET' && request.url.includes(FAILING_REQUEST)
    );
  const deletes = () =>
    readRequests(recordPath).filter((request) => request.method === 'DELETE');

  const credentials = () => ({
    FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
    FRODO_NO_CACHE: 'true',
    FRODO_HOST: '',
    FRODO_REALM: '',
    FRODO_USERNAME: '',
    FRODO_PASSWORD: '',
    FRODO_SA_ID: 'test-account',
    FRODO_SA_JWK: jwk,
    FRODO_CREDENTIAL: '',
  });

  const args = () => [
    'authz',
    'set',
    'delete',
    tenant,
    'alpha',
    '--type',
    'cloud',
    '-i',
    SET_ID,
  ];

  test(
    'without a terminal the command ends with exit code 1',
    () => {
      const result = cp.spawnSync(process.execPath, [launch, ...args()], {
        cwd: home,
        input: '',
        encoding: 'utf8',
        // a command that does not end is killed; the run must not wait for it
        timeout: TIME_LIMIT_MS,
        killSignal: 'SIGKILL',
        env: {
          ...process.env,
          ...credentials(),
          HOME: home,
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
        },
      });

      // the command reached the request that fails: the exit code is the answer to it, not to something earlier
      expect(policyListRequests()).toHaveLength(1);
      expect(deletes()).toEqual([]);
      expect(result.error?.code).not.toBe('ETIMEDOUT');
      expect(result.status).toBe(1);
    },
    TIMEOUT
  );

  (hasPty ? test : test.skip)(
    'on a terminal the command ends by itself with exit code 1 and the spinner is gone from the screen',
    () => {
      const result = runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...credentials(),
          FRODO_NO_PROMPT: '',
          NO_COLOR: '__FRODO_PTY_DELETE__',
        },
        args: args(),
        cwd: home,
        actions: [
          {
            type: 'wait_request',
            regex: FAILING_REQUEST,
            path: recordPath,
            timeoutMs: 60000,
          },
          // the failure is handled within milliseconds; what still runs after this is stopped by the driver
          { type: 'sleep', ms: 3000 },
          { type: 'capture', label: 'screen' },
        ],
      });

      expect(policyListRequests()).toHaveLength(1);
      expect(deletes()).toEqual([]);
      // it ended by itself (the driver would have stopped it with a signal)
      expect(result.exitSignal).toBeNull();
      expect(result.exitCode).toBe(1);

      // the stream: the spinner was drawn while the command ran, then an error line came,
      // whatever its text, and no frame is drawn after it
      const lines = result.captures.screen.plain
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean);
      const firstSpinner = lines.findIndex((line) => SPINNER_LINE.test(line));
      expect(firstSpinner).toBeGreaterThanOrEqual(0);
      const errorLine = lines.findIndex(
        (line, index) => index > firstSpinner && !SPINNER_LINE.test(line)
      );
      expect(errorLine).toBeGreaterThan(firstSpinner);
      expect(
        lines.slice(errorLine + 1).filter((line) => SPINNER_LINE.test(line))
      ).toEqual([]);

      // the screen: what is left of everything that was drawn and erased is the error, not a spinner line
      const screen = replayScreen(result.captures.screen.raw);
      expect(screen.length).toBeGreaterThan(0);
      expect(screen.filter((line) => SPINNER_LINE.test(line))).toEqual([]);
    },
    TIMEOUT
  );
});
