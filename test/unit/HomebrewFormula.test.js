import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, describe, expect, it } from '@jest/globals';

/**
 * The formulas tools/update-homebrew-formula.mjs writes into the tap. Homebrew
 * orders 5.0.0-49 after 5.0.0, so frodo-cli-next, which gets stable releases
 * too, writes a prerelease as 5.0.0-pre.49 and carries `version_scheme 1`.
 * The generator runs as a child process with `fetch` replaced: nothing is
 * downloaded.
 */

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../tools/update-homebrew-formula.mjs'
);
const NO_DOWNLOAD =
  "data:text/javascript,globalThis.fetch=async()=>new Response('zip')";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-formula-test-'));

afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** The formulas of one release, by file name. */
function generate(version) {
  const out = path.join(scratch, version);
  const run = spawnSync(
    process.execPath,
    ['--import', NO_DOWNLOAD, SCRIPT, version, `v${version}`, out],
    { encoding: 'utf8', timeout: 60000 }
  );
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  return Object.fromEntries(
    fs
      .readdirSync(out)
      .map((name) => [name, fs.readFileSync(path.join(out, name), 'utf8')])
  );
}

const lines = (formula, keyword) =>
  formula.split('\n').filter((line) => line.startsWith(`  ${keyword} `));

describe('the Homebrew formulas', () => {
  it.each([
    ['5.0.0-50', '5.0.0-pre.50'],
    ['5.0.1-1', '5.0.1-pre.1'],
  ])(
    'writes the prerelease %s to frodo-cli-next alone, as %s',
    (release, formulaVersion) => {
      const formulas = generate(release);
      expect(Object.keys(formulas)).toEqual(['frodo-cli-next.rb']);
      const next = formulas['frodo-cli-next.rb'];
      expect(lines(next, 'version')).toEqual([`  version "${formulaVersion}"`]);
      expect(lines(next, 'version_scheme')).toEqual(['  version_scheme 1']);
      // The assets keep the name of the release.
      expect(next).toContain(
        `releases/download/v${release}/frodo-macos-arm64-${release}.zip`
      );
      expect(next).not.toContain(`-${formulaVersion}.zip`);
    }
  );

  // Homebrew orders 5.0.0-pre.rc.1 below 5.0.0-pre.50: an rc must not be rewritten
  it('writes a release candidate to frodo-cli-next under its own version', () => {
    const next = generate('5.0.0-rc.1')['frodo-cli-next.rb'];
    expect(lines(next, 'version')).toEqual(['  version "5.0.0-rc.1"']);
    expect(lines(next, 'version_scheme')).toEqual(['  version_scheme 1']);
  });

  it('keeps version_scheme in frodo-cli-next, and only there, for a stable release', () => {
    const formulas = generate('5.0.0');
    const next = formulas['frodo-cli-next.rb'];
    const stable = formulas['frodo-cli.rb'];
    expect(lines(next, 'version')).toEqual(['  version "5.0.0"']);
    expect(lines(next, 'version_scheme')).toEqual(['  version_scheme 1']);
    expect(lines(stable, 'version')).toEqual(['  version "5.0.0"']);
    expect(lines(stable, 'version_scheme')).toEqual([]);
  });
});
