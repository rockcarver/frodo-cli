import fs from 'fs';
import path from 'path';

import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * On a terminal, `--allow-local-master-key` asks for the tenant URL to be typed
 * before the credentials of an upper environment are saved next to the master
 * key (the run without a terminal is in CredentialStorage.test.js). Through the
 * real CLI of this checkout on a real terminal, against the fake tenant, in a
 * temporary HOME.
 *
 * Skipped on Windows: the PTY driver needs a Unix pseudo terminal.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  FRODO_MASTER_KEY: '',
  FRODO_MASTER_KEY_PATH: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
};

suite('the typed confirmation of --allow-local-master-key', () => {
  let fakeAm;
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = createShellTestHome();
    fakeAm = await startFakeAm({
      journey: 'password',
      logApiKeys: [],
      directConfiguration: {
        info: {
          tier: 'staging',
          promotionTierInfo: { tierDisplayName: 'uat2', tiers: ['staging'] },
        },
      },
    });
  });

  afterEach(() => {
    fakeAm.stop();
    removeShellTestHome(home);
  });

  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;
  const profilesPath = () => path.join(home, 'Connections.json');
  const savedProfile = () =>
    fs.existsSync(profilesPath())
      ? JSON.parse(fs.readFileSync(profilesPath(), 'utf8'))[host()]
      : undefined;

  /** Runs `frodo conn save` on a terminal and types `answer` when it asks. */
  function saveAndType(answer) {
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: profilesPath(),
      },
      args: [
        'conn',
        'save',
        host(),
        'someone',
        'made-up-password',
        '-m',
        'cloud',
        '--no-sa',
        '--no-log-api',
        '--allow-local-master-key',
      ],
      actions: [
        {
          type: 'wait_plain',
          regex: 'Type the tenant URL',
          timeoutMs: 60000,
        },
        { type: 'sleep', ms: 500 },
        { type: 'capture', label: 'question' },
        { type: 'send', text: answer },
        { type: 'sleep', ms: 300 },
        { type: 'key', name: 'enter' },
        {
          type: 'wait_plain',
          regex: 'Saved connection profile|Not saved',
          timeoutMs: 60000,
        },
        { type: 'sleep', ms: 500 },
      ],
    });
  }

  /** A connection saved while the key was held elsewhere; now the frodo home holds it. */
  function connectionSavedBefore() {
    const key = 'made-up-test-master-key';
    const saved = runShellScenario({
      homeDir: home,
      env: {
        ...noCredentials,
        FRODO_MASTER_KEY: key,
        FRODO_CONNECTION_PROFILES_PATH: profilesPath(),
      },
      args: [
        'conn',
        'save',
        host(),
        'someone',
        'made-up-password',
        '-m',
        'cloud',
        '--no-sa',
        '--no-log-api',
      ],
      actions: [{ type: 'wait_exit', timeoutMs: 60000 }],
    });
    expect(saved.exitCode).toBe(0);
    fs.mkdirSync(path.join(home, '.frodo'), { recursive: true });
    fs.writeFileSync(path.join(home, '.frodo', 'masterkey.key'), key);
  }

  /** Runs `frodo conn set <host> --password ...` on a terminal. */
  function setPassword(actions, ...extra) {
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: profilesPath(),
      },
      args: [
        'conn',
        'set',
        host(),
        '--password',
        'another-made-up-password',
        ...extra,
      ],
      actions,
    });
  }

  test('conn set refuses a new password on a terminal too, and asks nothing', () => {
    connectionSavedBefore();
    const before = savedProfile();

    const run = setPassword([{ type: 'wait_exit', timeoutMs: 60000 }]);

    expect(run.exitCode).toBe(1);
    expect(run.plainOutput).toContain('Refused to save the admin password of');
    expect(run.plainOutput).not.toContain('Type the tenant URL');
    expect(savedProfile()).toEqual(before);
  }, 120000);

  test('conn set stores a new password when the URL is typed', () => {
    connectionSavedBefore();
    const before = savedProfile();

    const run = setPassword(
      [
        {
          type: 'wait_plain',
          regex: 'Type the tenant URL',
          timeoutMs: 60000,
        },
        { type: 'sleep', ms: 500 },
        { type: 'send', text: host() },
        { type: 'sleep', ms: 300 },
        { type: 'key', name: 'enter' },
        {
          type: 'wait_plain',
          regex: 'Saved connection profile|Not saved',
          timeoutMs: 60000,
        },
        { type: 'sleep', ms: 500 },
      ],
      '--allow-local-master-key'
    );

    expect(run.plainOutput).toContain('Saved connection profile');
    expect(savedProfile()).toMatchObject({
      allowLocalMasterKey: true,
      tierDisplayName: 'uat2',
    });
    expect(savedProfile().encodedPassword).not.toBe(before.encodedPassword);
  }, 120000);

  test('saves nothing when something else is typed', () => {
    const run = saveAndType('yes');

    expect(run.plainOutput).toContain('Not saved');
    expect(run.plainOutput).toContain(
      'Nothing was saved or created in the tenant.'
    );
    expect(savedProfile()?.encodedPassword).toBeUndefined();
  }, 120000);

  test('saves and records the acceptance when the URL is typed', () => {
    const run = saveAndType(host());

    expect(run.plainOutput).toContain('Saved connection profile');
    expect(savedProfile()).toMatchObject({
      allowLocalMasterKey: true,
      tierDisplayName: 'uat2',
    });
    expect(savedProfile().encodedPassword).toEqual(expect.any(String));
  }, 120000);
});
