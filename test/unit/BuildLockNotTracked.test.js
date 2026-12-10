import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * The e2e helper (test/e2e/utils/FrodoBinary.cjs) creates a lock file while it
 * builds the binary the tests run and removes it afterwards; a second process
 * that finds the file waits up to ten minutes for the build to end. A lock that
 * got committed (`.dist-sea-build.lock`, 2026-10-03) made every fresh checkout
 * wait ten minutes, then fail, in `npm run test:binary` before a binary
 * existed. CI never saw it, because it builds the binary first.
 *
 * So the locks must not be tracked, and `git add -A` must not pick one up
 * while a build is running: both are ignored.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HELPER = fs.readFileSync(path.join(ROOT, 'test/e2e/utils/FrodoBinary.cjs'), 'utf8');
const LOCKS = ['.dist-build.lock', '.dist-sea-build.lock'];

const git = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
const insideCheckout = git('rev-parse', '--is-inside-work-tree').stdout?.trim() === 'true';
const describeInGit = insideCheckout ? describe : describe.skip;

describe('the build locks of the e2e helper', () => {
  it('are the files that the helper creates', () => {
    for (const lock of LOCKS) expect(HELPER).toContain(`'${lock}'`);
  });
});

describeInGit('in a git checkout', () => {
  it('are not tracked, so that a fresh checkout does not wait for a build that is not running', () => {
    const tracked = git('ls-files', '--', ...LOCKS);
    expect(tracked.status).toBe(0);
    expect(tracked.stdout.trim()).toBe('');
  });

  it('are ignored, so that a build in progress is not committed with `git add -A`', () => {
    for (const lock of LOCKS) {
      expect({ lock, ignored: git('check-ignore', '-q', lock).status === 0 }).toEqual({ lock, ignored: true });
    }
  });
});
