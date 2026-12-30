import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo log exporter delete` with no `-i`, on a real terminal against a fake
 * Cloud tenant (a command that can delete more than the one object it names asks
 * first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * an entity named by -i or -n gets its picker from the framework:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The pass logs in, lists the exporters, fills `-i` from the pick and shows the
 * command, and only then does the command run, so a pick reaches the command as
 * an `-i` with no `-c`: this is the only way to see that what the picker offers
 * can be deleted. The request log of the fake tenant is the proof of what was
 * deleted. The commands run `dist/`: build with `npx tsdown` first.
 *
 * The tenant holds `a-otlp` (OTLP only), `a-splunk` (Splunk only) and `both`
 * (in both categories).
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
  // the key is given, so it is held elsewhere: a save without a sign-in is not
  // refused (the rule on upper environments, see CredentialStorage.test.js)
  FRODO_MASTER_KEY: 'made-up-test-master-key',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
/** The last frame a capture holds. */
const lastFrame = (plain) => plain.split('┌ Navigate').pop();
/** The command as the footer of a frame shows it. */
const footer = (frame) => frame.split('└').pop();

suite('log exporter delete picks an exporter on a terminal', () => {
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

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      telemetry: {
        otlp: [{ id: 'a-otlp' }, { id: 'both' }],
        splunk: [{ id: 'both' }, { id: 'a-splunk' }],
      },
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  /** Runs the command on a terminal against the fake tenant with these actions. */
  const run = (args, actions) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: [
        'log',
        'exporter',
        'delete',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions,
    });
  const writes = () =>
    readRequests(recordPath)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);

  /** The pick: choose -i in the menu, move down `down` rows in the list, choose, and run. */
  const pick = (down = 0) => [
    waitFor('Choose what to delete'),
    settle,
    { type: 'key', name: 'down' },
    { type: 'key', name: 'enter' },
    waitFor('Select log exporter'),
    settle,
    { type: 'capture', label: 'picker' },
    ...Array.from({ length: down }, () => ({ type: 'key', name: 'down' })),
    { type: 'key', name: 'enter' },
    waitFor('Ready to run\\?'),
    settle,
    { type: 'capture', label: 'ready' },
    ...answerReady(),
    { type: 'wait_exit', timeoutMs: 30000 },
    { type: 'sleep', ms: 300 },
  ];

  test(
    'without -c the list holds the exporters whose id exists in one category, and the first of them is deleted, and no other',
    () => {
      const result = run([], pick(0));
      const picker = lastFrame(result.captures.picker.plain);
      expect(picker).toContain('a-otlp');
      expect(picker).toContain('a-splunk');
      // an id that exists in both categories is named with -c, not offered
      expect(picker).not.toContain('both');
      const command = footer(lastFrame(result.captures.ready.plain));
      expect(command).toContain('--exporter-id a-otlp');
      expect(command).not.toContain('--category');
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual(['DELETE /environment/telemetry/otlp/a-otlp']);
    },
    TIMEOUT
  );

  test(
    'without -c the exporter of the other category is deleted too: the category is found, not guessed',
    () => {
      const result = run([], pick(1));
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        '--exporter-id a-splunk'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([
        'DELETE /environment/telemetry/splunk/a-splunk',
      ]);
    },
    TIMEOUT
  );

  test(
    'with -d the pick shows the exporter and deletes nothing',
    () => {
      const result = run(['-d'], pick(0));
      expect(result.plainOutput).toContain(
        'Dry run: Deleting telemetry exporter: otlp/a-otlp'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'with -c the list is the whole category, an id that exists in both included, and that one is deleted in that category only',
    () => {
      // the rows are sorted: a-otlp, both
      const result = run(['-c', 'otlp'], pick(1));
      const picker = lastFrame(result.captures.picker.plain);
      expect(picker).toContain('a-otlp');
      expect(picker).toContain('both');
      expect(picker).not.toContain('a-splunk');
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        '--exporter-id both'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual(['DELETE /environment/telemetry/otlp/both']);
    },
    TIMEOUT
  );

  test(
    'an id that exists in both categories, typed without -c on a terminal, is refused after the login with a message that names -c: no delete',
    () => {
      const result = run(
        ['-i', 'both'],
        [
          { type: 'wait_exit', timeoutMs: 60000 },
          { type: 'sleep', ms: 300 },
        ]
      );
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(
        "The telemetry exporter 'both' exists in the categories otlp and splunk: name the one to delete with -c."
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
