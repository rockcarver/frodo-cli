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
 * `frodo settings defaults` and a `yes`, `force` or `ignoreEncryptedSecrets`
 * that an older version saved (frodo-cli#1668), or one of the attributes
 * that change what a run does to a tenant or its connection
 * (https://github.com/rockcarver/frodo-cli/issues/1673). The entry stays in
 * ~/.frodo/Defaults.json and is never applied (DefaultsStore.test.ts,
 * SavedConfirmationBypass.pty.test.js), so the listing says so instead of
 * printing `yes = true` as if it were active; the other entries print as before,
 * and `--clear` removes the command's entry whole. No tenant, no terminal.
 * Skipped on Windows: the CLI binary shim is a shell script.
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
        'frodo config promote run': {
          ignoreEncryptedSecrets: true,
          dryRun: true,
        },
        // a value of any type is listed as ignored: the note is by the name of the attribute
        'frodo config import': {
          insecure: true,
          allowInsecure: 'true',
          allowFailures: 1,
          allowUnauthenticated: null,
          llt: false,
          clean: { value: true },
          deep: [true],
          dryRun: true,
        },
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
  const TENANT_NOTE =
    '(ignored: an option that changes what a run does to a tenant or its connection is never applied as a default)';

  it('marks yes, force and ignoreEncryptedSecrets as ignored, and prints the other entries as before', () => {
    const result = frodoDefaults([]);
    const lines = (result.stdout + result.stderr).split('\n');
    expect(result.status).toBe(0);
    expect(lines).toContain(`  yes = true ${NOTE}`);
    expect(lines).toContain(`  force = true ${NOTE}`);
    expect(lines).toContain(`  ignoreEncryptedSecrets = true ${NOTE}`);
    expect(lines).toContain('  dryRun = true');
    expect(lines).toContain('  long = true');
    expect(lines.filter((line) => line.includes(NOTE))).toHaveLength(3);
  });

  it('marks the options with a tenant effect as ignored, with their own note and whatever the value is', () => {
    const result = frodoDefaults([]);
    const lines = (result.stdout + result.stderr).split('\n');
    expect(result.status).toBe(0);
    for (const entry of [
      'insecure = true',
      'allowInsecure = "true"',
      'allowFailures = 1',
      'allowUnauthenticated = null',
      'llt = false',
      'clean = {"value":true}',
      'deep = [true]',
    ]) {
      expect(lines).toContain(`  ${entry} ${TENANT_NOTE}`);
    }
    expect(lines.filter((line) => line.includes(TENANT_NOTE))).toHaveLength(7);
    // the note of the other list is not on them, and the ordinary entry next to them is not marked
    expect(lines.filter((line) => line.includes('dryRun = true'))).toEqual([
      '  dryRun = true',
      '  dryRun = true',
      '  dryRun = true',
    ]);
  });

  const stored = () =>
    JSON.parse(
      fs.readFileSync(path.join(home, '.frodo', 'Defaults.json'), 'utf8')
    );

  it('--clear removes the whole entry of the command and keeps the others', () => {
    const before = stored();
    const result = frodoDefaults(['--clear', 'frodo saml cot delete']);
    expect(result.status).toBe(0);
    const { 'frodo saml cot delete': cleared, ...others } = before;
    expect(cleared).toBeDefined();
    expect(stored()).toEqual(others);
  });

  it('does not print a secret that an earlier version saved, and says that it is ignored', () => {
    fs.writeFileSync(
      path.join(home, '.frodo', 'Defaults.json'),
      JSON.stringify({
        'frodo esv secret create': { value: 'made-up-secret-value' },
        'frodo mcp server start': { mcpAuthToken: 'made-up-server-token' },
        'frodo journey list': {
          passphrase: 'made-up-passphrase',
          env: { PASSWORD: 'made-up-placeholder-value' },
          long: true,
        },
        'frodo esv variable create': { value: 'made-up-variable-value' },
      })
    );
    const result = frodoDefaults([]);
    const text = result.stdout + result.stderr;
    const lines = text.split('\n');
    const secretNote = '(ignored: a secret is never applied as a default)';

    expect(result.status).toBe(0);
    for (const secret of [
      'made-up-secret-value',
      'made-up-server-token',
      'made-up-passphrase',
      'made-up-placeholder-value',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(lines).toContain(`  value = ******** ${secretNote}`);
    expect(lines).toContain(`  mcpAuthToken = ******** ${secretNote}`);
    expect(lines).toContain(`  passphrase = ******** ${secretNote}`);
    expect(lines).toContain(`  env = ******** ${TENANT_NOTE}`);
    // the value of a variable is no secret, and an ordinary option prints as before
    expect(lines).toContain('  value = "made-up-variable-value"');
    expect(lines).toContain('  long = true');
  });

  it('--clear removes the entry of a command that holds a stale option with a tenant effect, and only that entry', () => {
    const before = stored();
    const result = frodoDefaults(['--clear', 'frodo config import']);
    expect(result.status).toBe(0);
    const { 'frodo config import': cleared, ...others } = before;
    expect(cleared).toBeDefined();
    expect(stored()).toEqual(others);
    const listing = frodoDefaults([]);
    const text = listing.stdout + listing.stderr;
    expect(text).not.toContain(TENANT_NOTE);
    expect(text).toContain(NOTE);
  });

  const file = () => path.join(home, '.frodo', 'Defaults.json');

  // https://github.com/rockcarver/frodo-cli/issues/1768
  it.each([[[]], [['--clear', 'frodo journey list']]])(
    'a file that is not a JSON object is reported and left alone (%j)',
    (args) => {
      fs.writeFileSync(file(), '[]');

      const result = frodoDefaults(args);

      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toContain(file());
      expect(fs.readFileSync(file(), 'utf8')).toBe('[]');
    }
  );

  it('skips a null entry with a sentence, lists the others and clears it', () => {
    fs.writeFileSync(
      file(),
      JSON.stringify({
        'frodo config pull': null,
        'frodo journey list': { long: true },
      })
    );

    const listing = frodoDefaults([]);
    const text = listing.stdout + listing.stderr;
    expect(listing.status).toBe(0);
    expect(text).toContain("'frodo config pull'");
    expect(text).not.toContain('TypeError');
    expect(text).toContain('long = true');

    expect(frodoDefaults(['--clear', 'frodo config pull']).status).toBe(0);
    expect(stored()).toEqual({ 'frodo journey list': { long: true } });
  });

  it('--clear of a name that every object has is a command without saved defaults', () => {
    const result = frodoDefaults(['--clear', 'constructor']);

    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain('No saved defaults');
  });
});
