import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo conn save <part of the host>` of a saved service account connection,
 * through the REAL CLI of this checkout against the fake tenant of
 * test/utils/FakeAm.mjs, which refuses the scopes that the account lacks as the
 * platform does: the login asks for the default list and not for the saved one,
 * the profile gets what was granted, and the change is said in one line. A
 * temporary HOME and a temporary profile file keep the run away from the real
 * profiles. A connection that prefers the user signs in as the user, so the
 * save says that nothing was renewed, and the command it names renews.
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

suite('conn save of a saved connection whose account got more scopes', () => {
  let fakeAm;
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-renew-home-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const profilesFile = () => path.join(home, 'Connections.json');
  const requestLog = () => path.join(home, 'requests.jsonl');

  /** Runs `frodo <args...>` with no terminal, in a temporary HOME. */
  function run(args) {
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
        FRODO_TOKEN_CACHE_PATH: path.join(home, 'TokenCache.json'),
        // the key is given, so it is held elsewhere and nothing is refused
        FRODO_MASTER_KEY: 'made-up-test-master-key',
        FRODO_NO_PROMPT: '1',
        NO_COLOR: '1',
      },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  }

  const scopesAsked = () =>
    fs
      .readFileSync(requestLog(), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter(
        (request) =>
          request.url.includes('/access_token') &&
          request.body.includes('client_id=service-account')
      )
      .map((request) => new URLSearchParams(request.body).get('scope'));

  const savedProfile = () =>
    Object.values(JSON.parse(fs.readFileSync(profilesFile(), 'utf8')))[0];

  const GRANTED = [
    'fr:am:*',
    'fr:idm:*',
    'fr:idc:esv:*',
    'fr:idc:feature:*',
  ];

  /**
   * A tenant whose service account holds `GRANTED`, and a profile of it (and of
   * what `login` adds) that was saved with the list of two scopes, as before
   * the other two were granted.
   * @returns {Promise<string>} the host of the profile
   */
  async function savedBeforeTheGrant(login = []) {
    fakeAm = await startFakeAm({
      journey: 'password',
      logApiKeys: [],
      serviceAccounts: ['matrix-sa'],
      directConfiguration: { accountScopes: GRANTED },
      recordPath: requestLog(),
    });
    const keyFile = path.join(home, 'matrix-sa.jwk.json');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    fs.writeFileSync(
      keyFile,
      JSON.stringify(privateKey.export({ format: 'jwk' }))
    );
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    const first = run([
      'conn',
      'save',
      host,
      ...login,
      '-m',
      'cloud',
      '--no-log-api',
      '--sa-id',
      'matrix-sa',
      '--sa-jwk-file',
      keyFile,
    ]);
    expect(first.output).toContain('Saved connection profile');
    const profiles = JSON.parse(fs.readFileSync(profilesFile(), 'utf8'));
    profiles[host].svcacctScope = 'fr:am:* fr:idm:*';
    fs.writeFileSync(profilesFile(), JSON.stringify(profiles));
    fs.writeFileSync(requestLog(), '');
    return host;
  }

  const expectRenewed = (run) => {
    expect(run.status).toBe(0);
    const asked = scopesAsked();
    // the default list, then the same without what the account lacks
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain('fr:idc:gateway:*');
    expect(asked[1].split(' ').sort()).toEqual([...GRANTED].sort());
    expect(savedProfile().svcacctScope.split(' ').sort()).toEqual(
      [...GRANTED].sort()
    );
    expect(run.output).toMatch(
      /Saved service account scopes changed: added fr:idc:(esv|feature):\*, fr:idc:(esv|feature):\*\./
    );
    expect(run.output).not.toContain('not renewed');
  };

  it(
    'asks for the default list, saves what is granted and names what changed',
    async () => {
      await savedBeforeTheGrant();

      expectRenewed(run(['conn', 'save', `127.0.0.1:${fakeAm.port}`]));
    },
    TIMEOUT
  );

  it(
    'says that a profile that prefers the user renewed nothing, and the command it names renews',
    async () => {
      await savedBeforeTheGrant([
        'someone',
        'secret',
        '--preferred-credential',
        'user',
      ]);
      const part = `127.0.0.1:${fakeAm.port}`;

      const asUser = run(['conn', 'save', part]);

      expect(asUser.status).toBe(0);
      expect(asUser.output).toContain(
        'The service account did not sign in for this save, so its saved scopes were not renewed.'
      );
      expect(scopesAsked()).toEqual([]);
      expect(savedProfile().svcacctScope).toBe('fr:am:* fr:idm:*');

      expectRenewed(run(['conn', 'save', '--credential', 'svcacct', part]));
    },
    TIMEOUT
  );
});
