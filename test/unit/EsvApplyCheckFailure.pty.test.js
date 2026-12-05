import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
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
 * `frodo esv apply --check-only` against a fake Cloud tenant whose secret list
 * answers 500. A check that fails must end the command with exit code 1 and a
 * clean screen: the progress indicator that the check started is stopped before
 * the error is printed, and no spinner frame is drawn after the error line.
 *
 * An error that escapes the action of a command reaches the handler at the top
 * of `src/app.ts`. That handler used to print it and nothing else: the
 * `postAction` hook that stops the indicators is skipped when an action rejects,
 * so the spinner stayed on the screen and its render loop kept the process alive
 * for ever. The tests below hold for any error that escapes the action, so they
 * say nothing about the text of the error: the library decides what it is.
 *
 * Without a terminal the command runs with a time limit and is killed when it
 * does not end. On a terminal the scenario ends when the request was made and
 * three seconds have passed; whatever still runs then is stopped by the driver,
 * so a command that does not end fails the test, it never blocks the suite.
 * The commands run `dist/`: build with `npx tsdown` first.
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
// the frames of the spinner of src/utils/Console.ts (arcSpinner) and the text of the check
const SPINNER_LINE = /[◜◠◝◞◡◟] Checking for updates to apply\.\.\.$/;
const FAILING_REQUEST = '/environment/secrets';

describe('esv apply --check-only when the secret list answers 500', () => {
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
      secrets: ['esv-a'],
      variables: ['esv-b'],
      failRequests: [{ method: 'GET', path: FAILING_REQUEST }],
    });
    tenant = `http://127.0.0.1:${fakeAm.port}/am`;
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const secretListRequests = () =>
    readRequests(recordPath).filter(
      (request) =>
        request.method === 'GET' && request.url.includes(FAILING_REQUEST)
    );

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

  test('without a terminal the command ends with exit code 1', () => {
    const result = cp.spawnSync(
      process.execPath,
      [launch, 'esv', 'apply', '--check-only', tenant, '--type', 'cloud'],
      {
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
      }
    );

    // the check reached the request that fails: the exit code is the answer to it, not to something earlier
    expect(secretListRequests()).toHaveLength(1);
    expect(result.error?.code).not.toBe('ETIMEDOUT');
    expect(result.status).toBe(1);
  }, TIMEOUT);

  (hasPty ? test : test.skip)(
    'on a terminal the command ends by itself with exit code 1 and draws no spinner after the error',
    () => {
      const result = runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...credentials(),
          FRODO_NO_PROMPT: '',
          NO_COLOR: '__FRODO_PTY_DELETE__',
        },
        args: ['esv', 'apply', '--check-only', tenant, '--type', 'cloud'],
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

      expect(secretListRequests()).toHaveLength(1);
      // it ended by itself (the driver would have stopped it with a signal)
      expect(result.exitSignal).toBeNull();
      expect(result.exitCode).toBe(1);

      const lines = result.captures.screen.plain
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean);
      // the spinner was drawn while the check ran ...
      const firstSpinner = lines.findIndex((line) => SPINNER_LINE.test(line));
      expect(firstSpinner).toBeGreaterThanOrEqual(0);
      // ... then an error line came, whatever its text ...
      const errorLine = lines.findIndex(
        (line, index) => index > firstSpinner && !SPINNER_LINE.test(line)
      );
      expect(errorLine).toBeGreaterThan(firstSpinner);
      // ... and the spinner is not drawn again after it
      expect(
        lines.slice(errorLine + 1).filter((line) => SPINNER_LINE.test(line))
      ).toEqual([]);
    },
    TIMEOUT
  );
});
