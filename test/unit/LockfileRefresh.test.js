import { describe, expect, it } from '@jest/globals';
import {
  changes,
  checkAges,
  compareVersions,
  lockedPackages,
  newIn,
  renderBody,
  updateArguments,
} from '../../tools/lockfile-refresh.mjs';

/**
 * tools/lockfile-refresh.mjs moves package-lock.json within the declared ranges
 * (workflow "Lockfile refresh"). This test runs its parts with made up
 * lockfiles and a made up registry. The two things that must hold: no version
 * that is younger than 7 days gets into the proposal, and a version that came
 * to main within those days (a fresh library pin, a security fix) is not moved
 * back.
 */

const lock = (entries) => ({
  packages: {
    '': { name: 'root', version: '1.0.0' },
    ...Object.fromEntries(
      Object.entries(entries).map(([key, version]) => [
        `node_modules/${key}`,
        { version },
      ])
    ),
  },
});

const CUT = '2026-12-10T00:00:00.000Z';

describe('the packages of a lockfile', () => {
  it('are the installed ones, not the project and not a linked folder', () => {
    expect(
      lockedPackages({
        packages: {
          '': { version: '1.0.0' },
          'node_modules/a/node_modules/@scope/b': { version: '2.0.0' },
          'node_modules/alias': { name: 'real', version: '3.0.0' },
          'node_modules/linked': { link: true },
        },
      })
    ).toEqual([
      { name: '@scope/b', real: '@scope/b', version: '2.0.0' },
      { name: 'alias', real: 'real', version: '3.0.0' },
    ]);
  });

  it('that came within the last days are those with a version that was not there', () => {
    expect(
      newIn(
        lock({ a: '1.0.1', b: '2.0.0' }),
        lock({ a: '1.0.0', b: '2.0.0' })
      ).map((p) => p.name)
    ).toEqual(['a']);
  });
});

describe('the npm call', () => {
  it('updates every package by name except the held ones, which the cut does not apply to', () => {
    expect(
      updateArguments(
        lock({ a: '1.0.0', '@rockcarver/frodo-lib': '5.0.0-1', c: '1.0.0' }),
        ['@rockcarver/frodo-lib'],
        CUT
      )
    ).toEqual([
      'update',
      'a',
      'c',
      '--package-lock-only',
      '--ignore-scripts',
      `--before=${CUT}`,
      '--min-release-age-exclude=@rockcarver/frodo-lib',
    ]);
  });

  it('is not made when there is nothing to name: npm would update everything', () => {
    expect(() => updateArguments(lock({ a: '1.0.0' }), ['a'], CUT)).toThrow(
      'no package to update'
    );
  });
});

describe('the age of what is new', () => {
  const registry = (times) => async () => ({
    ok: times !== undefined,
    status: times === undefined ? 404 : 200,
    json: async () => ({ time: times }),
  });
  const a = { name: 'a', real: 'a', version: '1.0.0' };

  it('passes a version that is older than the cut', async () => {
    await expect(
      checkAges([a], CUT, registry({ '1.0.0': '2026-11-01T00:00:00Z' }))
    ).resolves.toBeUndefined();
  });

  it.each([
    ['younger than the cut', { '1.0.0': '2026-12-11T00:00:00Z' }],
    ['of unknown age', {}],
  ])('fails for a version that is %s', async (_, times) => {
    await expect(checkAges([a], CUT, registry(times))).rejects.toThrow(
      'a@1.0.0'
    );
  });

  it('fails when the registry cannot be read', async () => {
    await expect(checkAges([a], CUT, registry(undefined))).rejects.toThrow(
      '404'
    );
  });
});

describe('what the pull request says', () => {
  it('orders versions, pre-releases first', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0-rc.2', '2.0.0-rc.10')).toBeLessThan(0);
    expect(compareVersions('2.0.0-rc.1', '2.0.0')).toBeLessThan(0);
  });

  it('names each package that moved, and says when the highest version went down', () => {
    const list = changes(
      lock({ a: '1.0.0', b: '2.0.0', same: '1.0.0' }),
      lock({ a: '1.1.0', b: '1.9.0', same: '1.0.0' })
    );
    expect(list.map((c) => [c.name, c.down])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    const body = renderBody(list, ['held'], {
      devDependencies: { a: '^1.0.0' },
    });
    expect(body).toContain('| `a` | direct | 1.0.0 | 1.1.0 |');
    expect(body).toContain('goes down for:** `b`');
    expect(body).toContain('newer than 7 days on `main`: `held`');
    expect(body).toContain('FRODO_CI_PAT');
    expect(body).toContain('never merged automatically');
  });
});
