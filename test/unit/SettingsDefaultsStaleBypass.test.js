import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `frodo settings defaults` and a `yes` or `force` that an older version saved
 * (frodo-cli#1668). The entry stays in ~/.frodo/Defaults.json and is never
 * applied (DefaultsStore.test.ts, SavedConfirmationBypass.pty.test.js), so the
 * listing says so instead of printing `yes = true` as if it were active; the
 * other entries print as before, and `--clear` removes the command's entry
 * whole. No tenant, no terminal. Skipped on Windows: the CLI binary shim is a
 * shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

suite('frodo settings defaults lists an entry that is never applied', () => {
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-stale-bypass-'));
    fs.mkdirSync(path.join(home, '.frodo'), { recursive: true });
    fs.writeFileSync(
      path.join(home, '.frodo', 'Defaults.json'),
      JSON.stringify({
        'frodo saml cot delete': { yes: true, force: true, dryRun: true },
        'frodo journey list': { long: true },
      })
    );
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const frodoDefaults = (args) =>
    cp.spawnSync(binaryPath, ['settings', 'defaults', ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        FRODO_TEST: '',
        FRODO_NO_PROMPT: '1',
        FRODO_NO_UPDATE_CHECK: '1',
        NODE_OPTIONS: '',
        NO_COLOR: '1',
      },
    });

  const NOTE = '(ignored: a confirmation bypass is never applied as a default)';

  it('marks yes and force as ignored, and prints the other entries as before', () => {
    const result = frodoDefaults([]);
    const lines = (result.stdout + result.stderr).split('\n');
    expect(result.status).toBe(0);
    expect(lines).toContain(`  yes = true ${NOTE}`);
    expect(lines).toContain(`  force = true ${NOTE}`);
    expect(lines).toContain('  dryRun = true');
    expect(lines).toContain('  long = true');
    expect(lines.filter((line) => line.includes(NOTE))).toHaveLength(2);
  });

  it('--clear removes the whole entry of the command and keeps the others', () => {
    const result = frodoDefaults(['--clear', 'frodo saml cot delete']);
    expect(result.status).toBe(0);
    expect(
      JSON.parse(
        fs.readFileSync(path.join(home, '.frodo', 'Defaults.json'), 'utf8')
      )
    ).toEqual({ 'frodo journey list': { long: true } });
  });
});
