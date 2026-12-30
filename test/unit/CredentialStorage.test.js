import cp from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The rule about saving credentials, through the REAL CLI of this checkout
 * against the fake tenant of test/utils/FakeAm.mjs: an upper environment of a
 * Cloud tenant (any but development and other) saves no password or key while
 * the master key is a file on this computer. A temporary HOME holds the profiles
 * and the key that frodo makes, so no run touches the real ones. The run without
 * a terminal is here; the typed confirmation is in
 * CredentialStorage.pty.test.js.
 *
 * Skipped on Windows: the CLI is started through its launcher script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

/** The answer of the environment info endpoint of a tenant of a tier. */
const environment = (tierDisplayName, tier = tierDisplayName) => ({
  tier,
  promotionTierInfo: { tierDisplayName, tiers: [tier] },
});

suite('saving the credentials of a Cloud environment', () => {
  let fakeAm;
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-storage-home-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const profilesFile = () => path.join(home, 'Connections.json');
  const requestLog = () => path.join(home, 'requests.jsonl');
  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;

  async function startTenant(info, options = {}) {
    fakeAm = await startFakeAm({
      journey: 'password',
      logApiKeys: [],
      recordPath: requestLog(),
      directConfiguration: { info },
      ...options,
    });
  }

  const savePasswordAs = (type) => [
    'conn',
    'save',
    host(),
    'someone',
    'made-up-password',
    '-m',
    type,
  ];

  /** Runs `frodo <args...>` with no terminal, in a temporary HOME. */
  function run(args, extraEnv = {}) {
    // no frodo variable of the shell: an empty one counts as given
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.startsWith('FRODO_'))
    );
    const result = cp.spawnSync(process.execPath, [launch, ...args], {
      input: '',
      encoding: 'utf8',
      env: {
        ...env,
        HOME: home,
        USERPROFILE: home,
        FRODO_CONNECTION_PROFILES_PATH: profilesFile(),
        FRODO_NO_CACHE: 'true',
        FRODO_NO_UPDATE_CHECK: '1',
        NO_COLOR: '1',
        ...extraEnv,
      },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  }

  const savedProfile = () =>
    fs.existsSync(profilesFile())
      ? JSON.parse(fs.readFileSync(profilesFile(), 'utf8'))[host()]
      : undefined;

  /** The writes that the tenant was asked for, apart from those of a sign-in. */
  const creations = () =>
    fs
      .readFileSync(requestLog(), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter(
        ({ method, url }) =>
          method !== 'GET' && !/\/(authenticate|oauth2\/|sessions)/.test(url)
      );

  const saveArgs = (...extra) => [
    'conn',
    'save',
    host(),
    'someone',
    'made-up-password',
    '-m',
    'cloud',
    ...extra,
  ];

  /** A profile as an older version saved it: with a password, and no name of its environment. */
  function legacyProfile() {
    const saved = run(saveArgs('--no-sa', '--no-log-api'), {
      FRODO_MASTER_KEY: 'made-up-test-master-key',
    });
    expect(saved.status).toBe(0);
    const profiles = JSON.parse(fs.readFileSync(profilesFile(), 'utf8'));
    delete profiles[host()].tierDisplayName;
    fs.writeFileSync(profilesFile(), JSON.stringify(profiles));
    fs.rmSync(requestLog(), { force: true });
  }

  /** The key file that frodo would read, so that a later run can read what an earlier one saved. */
  const writeKeyFile = (key) => {
    fs.mkdirSync(path.join(home, '.frodo'), { recursive: true });
    fs.writeFileSync(path.join(home, '.frodo', 'masterkey.key'), key);
  };

  /** A connection saved while the key was held elsewhere; now the frodo home holds it. */
  function connectionSavedBefore() {
    const saved = run(saveArgs('--no-sa', '--no-log-api'), {
      FRODO_MASTER_KEY: 'made-up-test-master-key',
    });
    expect(saved.status).toBe(0);
    writeKeyFile('made-up-test-master-key');
    fs.rmSync(requestLog(), { force: true });
  }

  const setPassword = (...extra) =>
    run([
      'conn',
      'set',
      host(),
      '--password',
      'another-made-up-password',
      ...extra,
    ]);

  /** The password that the saved connection holds, as `conn describe` shows it on request. */
  const storedPassword = () =>
    run(['conn', 'describe', host(), '--show-secrets']).output.match(
      /^Password\s*│(\S+)/m
    )?.[1];

  it(
    'refuses a UAT: nothing is saved and nothing is made in the tenant',
    async () => {
      // a UAT reports the tier staging: its display name is what counts
      await startTenant(environment('uat2', 'staging'));

      const { status, output } = run(saveArgs());

      expect(status).toBe(1);
      expect(output).toContain(
        [
          `Refused to save the admin password, the service account private key and the log API key and secret of the upper environment 'uat2' (${host()}). They would be encrypted with a master key stored on the same disk, which is not recommended. Use --allow-local-master-key to save the credentials anyway.`,
          'Safer ways:',
          '  - Keep the master key elsewhere. Store your current key in a secret manager and give it to frodo in FRODO_MASTER_KEY, or mount it as a file in a memory file system (Linux tmpfs) and name that file in FRODO_MASTER_KEY_PATH. Then delete every copy on this disk, including ~/.frodo/masterkey.key.',
          `  - Sign in with your browser, which saves no password or key: frodo login --browser --save ${host()}. Limited access: such a session reaches only AM, IDM, ESVs and monitoring, not for example IGA. With --device (no browser on this machine) it cannot reach AM either.`,
          'Nothing was saved or created in the tenant.',
        ].join('\n')
      );
      expect(output).not.toContain('made-up-password');
      expect(savedProfile()).toBeUndefined();
      expect(creations()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'saves with --allow-local-master-key without a terminal, records it, and does not ask again',
    async () => {
      await startTenant(environment('production'));

      const first = run(
        saveArgs('--no-sa', '--no-log-api', '--allow-local-master-key')
      );
      expect(first.status).toBe(0);
      expect(savedProfile()).toMatchObject({
        allowLocalMasterKey: true,
        tierDisplayName: 'production',
      });
      expect(savedProfile().encodedPassword).toEqual(expect.any(String));

      const again = run(saveArgs('--no-sa', '--no-log-api'));
      expect(again.status).toBe(0);
      expect(again.output).toContain('Saved connection profile');
    },
    TIMEOUT
  );

  it(
    'saves while the key is given by FRODO_MASTER_KEY, and not when the frodo home holds it too',
    async () => {
      await startTenant(environment('uat'));
      const key = { FRODO_MASTER_KEY: 'made-up-test-master-key' };

      writeKeyFile('made-up-test-master-key');
      const copied = run(saveArgs('--no-sa', '--no-log-api'), key);
      expect(copied.status).toBe(1);
      expect(savedProfile()).toBeUndefined();

      writeKeyFile('another-made-up-key');
      const elsewhere = run(saveArgs('--no-sa', '--no-log-api'), key);
      expect(elsewhere.status).toBe(0);
      expect(savedProfile().tierDisplayName).toBe('uat');
      expect(savedProfile().allowLocalMasterKey).toBeUndefined();
      // while the key is held elsewhere there is nothing to warn about
      expect(elsewhere.output).not.toContain('Warning: credentials');
    },
    TIMEOUT
  );

  it(
    'refuses when the file that FRODO_MASTER_KEY_PATH names on the disk holds the given key',
    async () => {
      await startTenant(environment('production'));
      const file = path.join(home, 'named.key');
      fs.writeFileSync(file, 'made-up-test-master-key');

      const { status, output } = run(saveArgs('--no-sa', '--no-log-api'), {
        FRODO_MASTER_KEY: 'made-up-test-master-key',
        FRODO_MASTER_KEY_PATH: file,
      });

      expect(status).toBe(1);
      expect(output).toContain(
        'delete every copy on this disk, including ~/.frodo/masterkey.key'
      );
      expect(savedProfile()).toBeUndefined();
    },
    TIMEOUT
  );

  it.each(['classic', 'forgeops'])(
    'does not let the declared type %s lift the rule for a host that answers as a Cloud environment',
    async (type) => {
      await startTenant(environment('production'));

      const { status, output } = run([
        'conn',
        'save',
        host(),
        'someone',
        'made-up-password',
        '-m',
        type,
      ]);

      expect(status).toBe(1);
      expect(output).toContain("upper environment 'production'");
      expect(savedProfile()?.encodedPassword).toBeUndefined();
    },
    TIMEOUT
  );

  it.each(['classic', 'forgeops'])(
    'saves for a %s deployment, which answers the environment info with 404',
    async (type) => {
      await startTenant(undefined);

      const { status } = run(savePasswordAs(type));

      expect(status).toBe(0);
      expect(savedProfile().encodedPassword).toEqual(expect.any(String));
      expect(savedProfile().allowLocalMasterKey).toBeUndefined();
    },
    TIMEOUT
  );

  it.each(['classic', 'forgeops'])(
    'takes a declared %s type for unknown when the environment read fails with another answer',
    async (type) => {
      await startTenant(undefined, {
        failRequests: [{ method: 'GET', path: '/environment/info' }],
      });

      const { status, output } = run(savePasswordAs(type));

      expect(status).toBe(1);
      expect(output).toContain('could not be determined');
      expect(output).toContain(`The type ${type} does not lift this by itself`);
      expect(savedProfile()?.encodedPassword).toBeUndefined();
    },
    TIMEOUT
  );

  it.each(['development', 'other'])(
    'saves the credentials of the environment %s',
    async (name) => {
      await startTenant(environment(name));

      const { status } = run(saveArgs('--no-sa', '--no-log-api'));

      expect(status).toBe(0);
      expect(savedProfile().encodedPassword).toEqual(expect.any(String));
      expect(savedProfile().tierDisplayName).toBe(name);
    },
    TIMEOUT
  );

  it(
    'refuses when the environment cannot be read, and with --no-validate, but not for a classic deployment',
    async () => {
      // a tenant without the endpoint
      await startTenant(undefined);

      const unread = run(saveArgs('--no-sa', '--no-log-api'));
      expect(unread.status).toBe(1);
      expect(unread.output).toContain(
        `Refused to save the admin password of ${host()}, whose environment could not be determined, so it is treated as an upper environment. It would be encrypted`
      );

      const offline = run(saveArgs('--no-validate', '--no-sa', '--no-log-api'));
      expect(offline.status).toBe(1);
      expect(savedProfile()).toBeUndefined();

      const classic = run([
        'conn',
        'save',
        host(),
        'someone',
        'made-up-password',
        '-m',
        'classic',
        '--no-validate',
      ]);
      expect(classic.status).toBe(0);
      expect(savedProfile().encodedPassword).toEqual(expect.any(String));
    },
    TIMEOUT
  );

  it(
    'keeps a connection that was saved before, warns at each sign-in, and lists its tier once it is saved',
    async () => {
      await startTenant(environment('uat2', 'staging'));
      // saved while the key was held elsewhere; now the frodo home holds it
      legacyProfile();
      writeKeyFile('made-up-test-master-key');

      const login = run(['login', host()]);
      expect(login.status).toBe(0);
      const warning = `Warning: credentials of the upper environment ${host()} (uat2) are saved on this computer, next to the master key that encrypts them. 'frodo conn delete ${host()}' removes the saved connection with them.`;
      expect(login.output.split(warning)).toHaveLength(2);

      const renamed = run([
        'conn',
        'set',
        host(),
        '--alias',
        'matrix',
        '--no-validate',
      ]);
      expect(renamed.status).toBe(0);
      expect(savedProfile().alias).toBe('matrix');

      const newPassword = run([
        'conn',
        'set',
        host(),
        '--password',
        'another-made-up-password',
      ]);
      expect(newPassword.status).toBe(1);
      expect(newPassword.output).toContain(
        'Refused to save the admin password of'
      );

      // a set after a sign-in stores the name of the environment
      expect(run(['conn', 'set', host(), '--alias', 'zion']).status).toBe(0);
      const list = run(['conn', 'list', '-l']);
      expect(list.output).toContain('Tier');
      expect(list.output).toContain('uat2');

      const info = run(['info', host()]);
      expect(info.output).toMatch(/Tier\s*│uat2/);
    },
    TIMEOUT
  );

  it(
    'stores a new password of conn set for an upper environment only with --allow-local-master-key',
    async () => {
      await startTenant(environment('production'));
      connectionSavedBefore();
      const before = savedProfile();

      const refused = setPassword();
      expect(refused.status).toBe(1);
      expect(refused.output).toContain(
        `Refused to save the admin password of the upper environment 'production' (${host()}). It would be encrypted`
      );
      expect(refused.output).toContain("upper environment 'production'");
      expect(refused.output).toContain('--allow-local-master-key');
      expect(refused.output).toContain(
        'Nothing was saved or created in the tenant.'
      );
      expect(refused.output).not.toContain('another-made-up-password');
      expect(savedProfile()).toEqual(before);
      expect(storedPassword()).toBe('made-up-password');
      expect(creations()).toEqual([]);

      // without a terminal the option alone is enough
      const accepted = setPassword('--allow-local-master-key');
      expect(accepted.status).toBe(0);
      expect(accepted.output).toContain('Saved connection profile');
      expect(accepted.output).not.toContain('Type the tenant URL');
      expect(savedProfile()).toMatchObject({
        allowLocalMasterKey: true,
        tierDisplayName: 'production',
      });
      expect(storedPassword()).toBe('another-made-up-password');
    },
    TIMEOUT
  );

  it.each([
    // the name that an earlier save stored, the one the tenant would answer, stored or not
    ['production', 'development', false],
    [undefined, 'development', false],
    ['development', 'production', true],
  ])(
    'goes by the stored environment %s for conn set --password --no-validate, not by the %s of the tenant',
    async (stored, answered, saves) => {
      await startTenant(environment(answered));
      connectionSavedBefore();
      const profiles = JSON.parse(fs.readFileSync(profilesFile(), 'utf8'));
      if (stored) profiles[host()].tierDisplayName = stored;
      else delete profiles[host()].tierDisplayName;
      fs.writeFileSync(profilesFile(), JSON.stringify(profiles));

      const set = setPassword('--no-validate');

      // nothing is asked of the tenant
      expect(fs.existsSync(requestLog())).toBe(false);
      expect(set.status).toBe(saves ? 0 : 1);
      expect(storedPassword()).toBe(
        saves ? 'another-made-up-password' : 'made-up-password'
      );
      expect(savedProfile().allowLocalMasterKey).toBeUndefined();
      if (saves) return;
      expect(set.output).toContain('Refused to save the admin password of');
      expect(set.output).toContain(
        stored
          ? `upper environment '${stored}'`
          : 'could not be determined'
      );

      const accepted = setPassword('--no-validate', '--allow-local-master-key');
      expect(accepted.status).toBe(0);
      expect(storedPassword()).toBe('another-made-up-password');
      expect(savedProfile().allowLocalMasterKey).toBe(true);
      expect(fs.existsSync(requestLog())).toBe(false);
    },
    TIMEOUT
  );

  it(
    'creates no log API key that could not be saved, for log key create and for log list',
    async () => {
      await startTenant(environment('uat2', 'staging'));
      // saved while the key was held elsewhere; now the frodo home holds it
      legacyProfile();
      writeKeyFile('made-up-test-master-key');

      const create = run(['log', 'key', 'create', '--save', host()]);
      expect(create.status).toBe(1);
      expect(create.output).toContain(
        'Refused to save the log API key and secret of'
      );
      // one name, but a key and a secret
      expect(create.output).toContain('They would be encrypted');
      expect(create.output).toContain(
        '  - Give the command a log API key that you hold.'
      );

      const list = run(['log', 'list', host()]);
      expect(list.status).toBe(1);
      expect(list.output).toContain('Refused to save the log API key and secret of');

      const tail = run(['log', 'tail', host()]);
      expect(tail.status).toBe(1);
      expect(tail.output).not.toContain('No log api credentials found!');

      expect(creations()).toEqual([]);
      expect(savedProfile().logApiKey).toBeUndefined();
    },
    TIMEOUT
  );

  it(
    'refuses login --save and takes it with --allow-local-master-key',
    async () => {
      await startTenant(environment('staging'));
      const login = [
        'login',
        '--save',
        host(),
        'someone',
        'made-up-password',
        '-m',
        'cloud',
      ];

      const refused = run(login);
      expect(refused.status).toBe(1);
      expect(refused.output).toContain('Refused to save the admin password of');
      expect(savedProfile()?.encodedPassword).toBeUndefined();

      const accepted = run([...login, '--allow-local-master-key']);
      expect(accepted.status).toBe(0);
      expect(savedProfile().allowLocalMasterKey).toBe(true);
    },
    TIMEOUT
  );
});
