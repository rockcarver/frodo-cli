import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { state } from '@rockcarver/frodo-lib';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo conn save <part of the host>` of a saved service account connection,
 * through the REAL CLI of this checkout against the fake tenant of
 * test/utils/FakeAm.mjs, which refuses the scopes that the account lacks as the
 * platform does: the login asks for the default list and not for the saved one,
 * the profile gets what was granted, and the change is said in one line. A
 * temporary HOME and a temporary profile file keep the run away from the real
 * profiles.
 *
 * Skipped with a frodo-lib that cannot be told to renew the scopes (the pinned
 * one, until the pin moves), and on Windows, where the CLI is started through
 * its launcher script.
 */
const suite =
  process.platform === 'win32' ||
  typeof state.setRenewServiceAccountScopes !== 'function'
    ? describe.skip
    : describe;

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
      .filter((request) => request.url.includes('/access_token'))
      .map((request) => new URLSearchParams(request.body).get('scope'));

  const savedProfile = () =>
    Object.values(JSON.parse(fs.readFileSync(profilesFile(), 'utf8')))[0];

  it(
    'asks for the default list, saves what is granted and names what changed',
    async () => {
      const granted = [
        'fr:am:*',
        'fr:idm:*',
        'fr:idc:esv:*',
        'fr:idc:feature:*',
      ];
      fakeAm = await startFakeAm({
        journey: 'password',
        logApiKeys: [],
        serviceAccounts: ['matrix-sa'],
        directConfiguration: { accountScopes: granted },
        recordPath: requestLog(),
      });
      const keyFile = path.join(home, 'matrix-sa.jwk.json');
      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
      });
      fs.writeFileSync(
        keyFile,
        JSON.stringify(privateKey.export({ format: 'jwk' }))
      );
      const host = `http://127.0.0.1:${fakeAm.port}/am`;
      const first = run([
        'conn',
        'save',
        host,
        '-m',
        'cloud',
        '--no-log-api',
        '--sa-id',
        'matrix-sa',
        '--sa-jwk-file',
        keyFile,
      ]);
      expect(first.output).toContain('Saved connection profile');
      // the profile as it was saved before the two scopes were granted
      const profiles = JSON.parse(fs.readFileSync(profilesFile(), 'utf8'));
      profiles[host].svcacctScope = 'fr:am:* fr:idm:*';
      fs.writeFileSync(profilesFile(), JSON.stringify(profiles));
      fs.writeFileSync(requestLog(), '');

      const again = run(['conn', 'save', `127.0.0.1:${fakeAm.port}`]);

      expect(again.status).toBe(0);
      const asked = scopesAsked();
      // the default list, then the same without what the account lacks
      expect(asked).toHaveLength(2);
      expect(asked[0]).toContain('fr:idc:gateway:*');
      expect(asked[1].split(' ').sort()).toEqual([...granted].sort());
      expect(savedProfile().svcacctScope.split(' ').sort()).toEqual(
        [...granted].sort()
      );
      expect(again.output).toMatch(
        /Saved service account scopes changed: added fr:idc:(esv|feature):\*, fr:idc:(esv|feature):\*\./
      );
    },
    TIMEOUT
  );
});
