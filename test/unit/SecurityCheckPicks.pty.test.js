import cp from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';

/**
 * `security check describe -i, --check-id` and `security check validate -f,
 * --file` on a real terminal. Both commands are local: the check is picked
 * from the catalogue of this machine (decision record 0038, a pick that needs
 * no login) and the layer file with the file system picker (record 0045). The
 * commands run in an empty folder of the test, so no layer of a developer's
 * working directory is loaded, and they are given no host.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const launch = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/launch.cjs'
);

const TIMEOUT = 120000;
const noConnection = {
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

const lastFrame = (plain) => plain.split('┌ Navigate').pop();
const footer = (frame) => frame.split('└').pop();
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
// a typed search leaves one frame for each key behind: wait for the last one
const drawn = { type: 'wait_quiet', quietMs: 500, timeoutMs: 30000 };

/** A layer of a customer with one check. */
const LAYER = {
  schema: 1,
  catalogue: 'acme',
  namespace: 'acme',
  checks: [
    {
      id: 'acme.lockout-count',
      family: 'XAT',
      title: 'Lockout count is high',
      name: 'Lockout count',
      risk: 'low',
      explanation: 'The count of failures before a lockout is high.',
      riskRationale: 'A high count lets an attacker try many passwords.',
      requires: { lib: '5.0.0-71' },
      applies: { deployments: ['cloud', 'forgeops', 'classic'] },
      read: 'authn-settings',
      evaluate: {
        type: 'property',
        path: 'accountlockout.loginFailureCount',
        op: 'gt',
        value: 20,
      },
      subject: { type: 'authn-settings', id: '{realm}' },
      evidence: ['accountlockout.loginFailureCount'],
      mitigation: [
        {
          level: 1,
          strategy: 'manual',
          summary: 'Lower the count.',
          reversible: true,
          manual: { console: 'Realm > Authentication > Settings' },
          preconditions: [],
        },
      ],
      tests: [
        {
          name: 'a high count is a finding',
          data: { accountlockout: { loginFailureCount: 30 } },
          expect: 'finding',
        },
        {
          name: 'a low count is clean',
          data: { accountlockout: { loginFailureCount: 5 } },
          expect: 'none',
        },
      ],
    },
  ],
};

suite('security check describe and validate, on a real terminal', () => {
  let home;
  let work;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = createShellTestHome();
    work = path.join(home, 'work');
    fs.mkdirSync(work);
    fs.writeFileSync(path.join(work, 'layer.json'), JSON.stringify(LAYER));
  });

  afterEach(() => {
    removeShellTestHome(home);
  });

  function onTerminal(args, actions) {
    return runShellScenario({
      homeDir: home,
      cwd: work,
      allowPrompting: true,
      env: noConnection,
      args,
      actions,
    });
  }

  /** Runs the built CLI without a terminal. */
  function cli(args) {
    return cp.spawnSync(process.execPath, [launch, ...args], {
      cwd: work,
      input: '',
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        FRODO_NO_PROMPT: '1',
        NO_COLOR: '1',
        ...noConnection,
      },
    });
  }

  const finished = [
    { type: 'wait_exit', timeoutMs: 30000 },
    { type: 'sleep', ms: 300 },
  ];

  test(
    'describe picks the check, typed to search, and describes it without a login',
    () => {
      const result = onTerminal(
        ['security', 'check', 'describe'],
        [
          waitFor('Select security check to act on'),
          settle,
          { type: 'send', text: 'lockout-disabled' },
          drawn,
          { type: 'capture', label: 'picker' },
          { type: 'key', name: 'enter' },
          ...answerReady({ clear: true }),
          ...finished,
        ]
      );
      expect(result.exitCode).toBe(0);
      const picker = lastFrame(result.captures.picker.plain);
      expect(picker).toContain('authn.lockout-disabled');
      expect(picker).toContain('[ENTER] next');
      expect(footer(picker)).toContain('--check-id authn.lockout-disabled');
      expect(result.plainOutput).toContain('authn.lockout-disabled');
      expect(result.plainOutput).not.toContain('acme.lockout-count');
    },
    TIMEOUT
  );

  test(
    'describe offers the checks of the layer that the command line names',
    () => {
      const result = onTerminal(
        ['security', 'check', 'describe', '--catalogue', 'layer.json'],
        [
          waitFor('Select security check to act on'),
          settle,
          { type: 'send', text: 'acme' },
          drawn,
          { type: 'key', name: 'enter' },
          ...answerReady({ clear: true }),
          ...finished,
        ]
      );
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).toContain('acme.lockout-count');
      expect(result.plainOutput).toContain('Lower the count.');
    },
    TIMEOUT
  );

  test(
    'a --catalogue added in the options editor from inside the picker is offered too',
    () => {
      const result = onTerminal(
        ['security', 'check', 'describe'],
        [
          waitFor('Select security check to act on'),
          settle,
          // the right arrow opens the options editor over the picker
          { type: 'key', name: 'right' },
          waitFor('Optional options for'),
          settle,
          { type: 'send', text: 'catalogue' },
          drawn,
          { type: 'key', name: 'space' },
          settle,
          { type: 'key', name: 'enter' },
          waitFor('Choose the file for --catalogue'),
          settle,
          { type: 'send', text: 'layer' },
          drawn,
          { type: 'clear_output' },
          { type: 'key', name: 'enter' },
          waitFor('Select security check to act on'),
          settle,
          { type: 'send', text: 'acme' },
          drawn,
          { type: 'key', name: 'enter' },
          ...answerReady({ clear: true }),
          ...finished,
        ]
      );
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).toContain('acme.lockout-count');
      expect(result.plainOutput).toContain('Lower the count.');
    },
    TIMEOUT
  );

  test(
    'a declined pick (Escape) describes nothing, exit code 1',
    () => {
      const result = onTerminal(
        ['security', 'check', 'describe'],
        [
          waitFor('Select security check to act on'),
          settle,
          { type: 'clear_output' },
          { type: 'key', name: 'escape' },
          ...finished,
        ]
      );
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).not.toContain('Mitigation');
    },
    TIMEOUT
  );

  test(
    'validate asks for the layer file and validates the one that is picked',
    () => {
      const result = onTerminal(
        ['security', 'check', 'validate'],
        [
          waitFor('Choose the file for -f, --file'),
          settle,
          { type: 'send', text: 'layer' },
          drawn,
          { type: 'capture', label: 'picker' },
          { type: 'key', name: 'enter' },
          ...answerReady({ clear: true }),
          ...finished,
        ]
      );
      expect(result.exitCode).toBe(0);
      expect(lastFrame(result.captures.picker.plain)).toContain('layer.json');
      // the layer was read: it is named, and its tests ran with the bundled ones
      expect(result.plainOutput).toContain('custom layer acme is in use');
      expect(result.plainOutput).toMatch(
        /(\d+)\/\1 inline tests passed; 0 definition problems/
      );
      expect(result.plainOutput).toContain('--file layer.json');
    },
    TIMEOUT
  );

  test(
    'a complete command line asks nothing',
    () => {
      const result = onTerminal(
        ['security', 'check', 'describe', '-i', 'authn.lockout-disabled'],
        finished
      );
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).not.toContain('Select security check');
      expect(result.plainOutput).toContain('authn.lockout-disabled');
    },
    TIMEOUT
  );

  test('without a terminal the option is required, and the positional form is gone', () => {
    for (const [args, error] of [
      [['describe'], "required option '-i, --check-id <id>' not specified"],
      [
        ['describe', 'authn.lockout-disabled'],
        "too many arguments for 'describe'",
      ],
      [['validate'], "required option '-f, --file <file...>' not specified"],
      [['validate', 'layer.json'], "too many arguments for 'validate'"],
    ]) {
      const result = cli(['security', 'check', ...args]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(error);
    }
    const described = cli([
      'security',
      'check',
      'describe',
      '-i',
      'authn.lockout-disabled',
    ]);
    expect(described.status).toBe(0);
    const validated = cli([
      'security',
      'check',
      'validate',
      '-f',
      'layer.json',
    ]);
    expect(validated.status).toBe(0);
  });
});
