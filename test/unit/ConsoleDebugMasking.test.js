/**
 * The debug output of the command line goes through one function, which takes
 * credentials out of what it writes: by the names and shapes that the library
 * knows, and by what the program adds for the values of the connection. All
 * values are made up.
 */
import cp from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import {
  liveSecrets,
  scrubKnownValues,
  sensitiveNames,
} from '../../src/utils/domain/McpResultScrub.ts';
import {
  debugMessage,
  setDebugScrub,
} from '../../src/utils/terminal/Console.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const SECRET = 'made-up-secret-value-4f9a2c71';

describe('a debug line of the command line', () => {
  let written;
  let spy;

  beforeEach(() => {
    written = [];
    spy = jest
      .spyOn(console, 'error')
      .mockImplementation((text) => written.push(String(text)));
    state.setDebug(true);
    setDebugScrub((text) =>
      scrubKnownValues(text, liveSecrets(state), sensitiveNames(state), {
        errorText: true,
      })
    );
  });

  afterEach(() => {
    spy.mockRestore();
    state.setDebug(false);
    setDebugScrub((text) => text);
  });

  test.each([
    ['a member of an object', { client: { clientSecret: SECRET } }],
    ['an authentication answer', { tokenId: SECRET, successUrl: '/x' }],
    ['a member of a JSON text', `profile: {"clientSecret":"${SECRET}"}`],
    ['a bearer value', `header Authorization: Bearer ${SECRET}`],
    ['the password of a URL', `request https://u:${SECRET}@host.example/am`],
  ])('holds no %s', (_what, message) => {
    debugMessage(message);

    expect(written.join('\n')).not.toContain(SECRET);
    expect(written.join('\n')).toContain('<redacted>');
  });

  test('holds no password of the connection', () => {
    state.setPassword(SECRET);

    debugMessage(`the login was refused for ${SECRET}`);

    expect(written.join('\n')).not.toContain(SECRET);
    state.setPassword(undefined);
  });

  test('without a credential is written as it is', () => {
    debugMessage('cli.JourneyOps.listJourneys: start [id=1]');

    expect(written.join('\n')).toContain(
      'cli.JourneyOps.listJourneys: start [id=1]'
    );
  });
});

describe('the program masks its debug output', () => {
  let home;
  let fakeAm;

  beforeAll(async () => {
    ensureFrodoArtifact();
    home = createShellTestHome();
    fakeAm = await startFakeAm({
      journey: 'password',
      sessionToken: SECRET,
    });
  });

  afterAll(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  test('nothing of the session of the authentication is written', () => {
    const result = cp.spawnSync(
      process.execPath,
      [
        path.join(ROOT, 'dist/launch.cjs'),
        'journey',
        'list',
        '--debug',
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        'someone',
        'made-up-login-password',
      ],
      {
        cwd: home,
        input: '',
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_SA_ID: '',
          FRODO_SA_JWK: '',
        },
      }
    );
    const output = result.stdout + result.stderr;

    expect(output).toContain('AuthenticateOps.getFreshUserSessionToken: end');
    expect(output).not.toContain(SECRET);
  });
});
