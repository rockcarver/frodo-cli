import cp from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * A saved default of an option that takes a list (`<id...>`): the value that
 * the options editor saves with `--save-defaults` is applied by the next run.
 * `security scan --checks` shows it. The fake AM serves no configuration, so
 * every check that runs is unevaluated: one for the check that was saved, many
 * for the whole catalogue.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
const CHECK = 'authn.lockout-disabled';
const ONE_CHECK = /\b1 checks unevaluated/;

const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
const drawn = { type: 'wait_quiet', quietMs: 500, timeoutMs: 30000 };
const finished = [
  { type: 'wait_exit', timeoutMs: 60000 },
  { type: 'sleep', ms: 300 },
];

suite('a saved default of an option that takes a list', () => {
  let home;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = createShellTestHome();
    fakeAm = await startFakeAm({ journey: 'password' });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const defaultsFile = () => path.join(home, '.frodo', 'Defaults.json');

  function scan(more, actions) {
    return runShellScenario({
      homeDir: home,
      cwd: home,
      allowPrompting: true,
      env: {
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_HOST: '',
        FRODO_USERNAME: '',
        FRODO_PASSWORD: '',
        FRODO_SA_ID: '',
        FRODO_SA_JWK: '',
        FRODO_NO_PROMPT: '',
        NO_COLOR: '__FRODO_PTY_DELETE__',
      },
      args: [
        'security',
        'scan',
        `http://127.0.0.1:${fakeAm.port}/am`,
        '/',
        'someone',
        'not-a-password',
        '--type',
        'classic',
        ...more,
      ],
      actions,
    });
  }

  test(
    'the list that --save-defaults saved is applied by the next run',
    () => {
      scan(
        ['--prompt', '--save-defaults'],
        [
          waitFor('Optional options for'),
          settle,
          { type: 'send', text: 'checks' },
          drawn,
          { type: 'key', name: 'space' },
          settle,
          { type: 'send', text: CHECK },
          drawn,
          { type: 'key', name: 'enter' },
          settle,
          { type: 'key', name: 'enter' },
          ...answerReady(),
          ...finished,
        ]
      );
      expect(JSON.parse(fs.readFileSync(defaultsFile(), 'utf8'))).toEqual({
        'frodo security scan': { checks: [CHECK] },
      });

      const next = scan([], finished);

      expect(next.plainOutput).toMatch(ONE_CHECK);
    },
    TIMEOUT
  );

  test.each([
    ['a list', [CHECK]],
    ['one text, as an earlier version saved it', CHECK],
  ])(
    'a saved default that is %s is applied',
    (_shape, checks) => {
      fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
      fs.writeFileSync(
        defaultsFile(),
        JSON.stringify({ 'frodo security scan': { checks } })
      );

      const run = scan([], finished);

      expect(run.plainOutput).toMatch(ONE_CHECK);
    },
    TIMEOUT
  );
});
