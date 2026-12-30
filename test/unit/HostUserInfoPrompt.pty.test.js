/**
 * A host that is typed at a prompt, or on the connection page, is refused when
 * it holds a user name or a password, as one on the command line is: the run
 * ends before it looks the host up or logs in.
 */
import cp from 'child_process';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';

const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

// made up: not a credential
const SECRET = 'made-up-host-password';
const typed = `https://hostuser:${SECRET}@page-probe.example.com/am`;
const host = 'https://page-probe.example.com/am';

suite('a typed host with user information, on a real terminal', () => {
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = createShellTestHome();
  });

  afterEach(() => {
    removeShellTestHome(home);
  });

  function run(args, actions) {
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        FRODO_HOST: '',
        FRODO_REALM: '',
        FRODO_USERNAME: '',
        FRODO_PASSWORD: '',
        FRODO_SA_ID: '',
        FRODO_SA_JWK: '',
        FRODO_CREDENTIAL: '',
        FRODO_NO_PROMPT: '',
      },
      args,
      actions,
    });
  }

  const refusalIn = (where) => `the host in ${where} holds user information`;

  test('at the host prompt', () => {
    const result = run(
      ['journey', 'list'],
      [
        { type: 'wait_plain', regex: 'AM base URL:', timeoutMs: 30000 },
        { type: 'sleep', ms: 300 },
        { type: 'send', text: typed },
        { type: 'sleep', ms: 300 },
        // from here on the output is what frodo writes, not the typing
        { type: 'clear_output' },
        { type: 'key', name: 'enter' },
        {
          type: 'wait_plain',
          regex: 'holds user information',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 500 },
        { type: 'capture', label: 'refused' },
      ]
    );

    const { plain } = result.captures.refused;
    expect(plain).toContain(refusalIn('the prompt'));
    expect(plain.split('error: the host in')[1]).not.toContain(SECRET);
    expect(plain).not.toContain('Username:');
  });

  test('as an edit of the host on the connection page', () => {
    const result = run(
      [
        'conn',
        'save',
        host,
        'someone',
        '--no-validate',
        '--no-sa',
        '--no-log-api',
      ],
      [
        { type: 'wait_plain', regex: 'Connection:', timeoutMs: 30000 },
        { type: 'sleep', ms: 500 },
        // the page opens on the password row: two up is the host row
        { type: 'key', name: 'up' },
        { type: 'key', name: 'up' },
        { type: 'key', name: 'enter' },
        { type: 'sleep', ms: 300 },
        { type: 'send', text: typed },
        { type: 'key', name: 'enter' },
        { type: 'sleep', ms: 1000 },
        // an edit of the host takes the password away: type it, then Done
        { type: 'key', name: 'down' },
        { type: 'key', name: 'down' },
        { type: 'key', name: 'enter' },
        { type: 'send', text: 'made-up-login-password' },
        { type: 'key', name: 'enter' },
        { type: 'sleep', ms: 500 },
        { type: 'key', name: 'down' },
        { type: 'clear_output' },
        { type: 'key', name: 'enter' },
        {
          type: 'wait_plain',
          regex: 'holds user information',
          timeoutMs: 30000,
        },
        { type: 'sleep', ms: 500 },
        { type: 'capture', label: 'refused' },
      ]
    );

    const { plain } = result.captures.refused;
    expect(plain).toContain(refusalIn('the connection page'));
    expect(plain.split('error: the host in')[1]).not.toContain(SECRET);
    expect(plain).not.toContain('Saved connection profile');
  });
});
