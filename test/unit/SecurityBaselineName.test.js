import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The name of the default baseline file, on the real path: the REAL CLI of this checkout is given a saved
 * connection profile by its alias, or the host of a saved profile, or a host that is saved nowhere, and the
 * file that it looks for is named in its error ("Baseline does not exist: ..."). A command that loads a
 * saved profile sets the host of the run and not its alias, so a test that sets the alias by hand cannot see
 * whether the file is named after the alias that the person typed.
 *
 * A fake AM (test/utils/FakeAm.mjs, in a separate process) answers the login and the realm; a temporary HOME
 * and working directory keep it away from real profiles and files. Skipped on Windows: the CLI binary shim is
 * a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

suite('the default baseline file of a security command', () => {
  let home;
  let work;
  let fake;
  let host;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-secname-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-secname-work-'));
    fake = await startFakeAm({
      journey: 'service-account',
      realms: ['alpha'],
    });
    host = `http://127.0.0.1:${fake.port}/am`;
  });

  afterEach(() => {
    fake.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Saves a connection profile of the fake tenant, the way `frodo conn save --alias` leaves it. */
  function saveProfile(profile) {
    fs.mkdirSync(path.join(home, '.frodo'), { recursive: true });
    fs.writeFileSync(
      path.join(home, '.frodo', 'Connections.json'),
      JSON.stringify({
        [host]: { tenant: host, deploymentType: 'cloud', ...profile },
      })
    );
  }

  /** `frodo security baseline diff <args>`: it reads no tenant data before it looks for its baseline. */
  function diff(args) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        ['security', 'baseline', 'diff', ...args],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stderr = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stderr }));
    });
  }

  const missing = (name) =>
    `Baseline does not exist: .frodo/security-scan/${name}.baseline.json`;

  it(
    'is named after the alias that the saved profile has, whether the profile is given by its alias or by its host',
    async () => {
      saveProfile({ alias: 'matrix' });
      for (const args of [
        ['matrix', 'alpha'],
        [host, 'alpha', '--type', 'cloud'],
        [`127.0.0.1:${fake.port}`, 'alpha'],
      ]) {
        const { code, stderr } = await diff(args);
        expect(stderr).toContain(missing('matrix'));
        expect(code).toBe(1);
      }
    },
    TIMEOUT
  );

  it(
    'is named after the host when the profile has no alias, and when the host is saved nowhere',
    async () => {
      saveProfile({});
      const named = `127.0.0.1-${fake.port}-am`;
      let result = await diff([host, 'alpha', '--type', 'cloud']);
      expect(result.stderr).toContain(missing(named));
      expect(result.code).toBe(1);
      fs.rmSync(path.join(home, '.frodo', 'Connections.json'));
      result = await diff([host, 'alpha', '--type', 'cloud']);
      expect(result.stderr).toContain(missing(named));
      expect(result.code).toBe(1);
    },
    TIMEOUT
  );
});
