import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  changes,
  checkAges,
  compareVersions,
  lockedPackages,
  newIn,
  refresh,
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

  it('still does not name a held package that lost its exemption', () => {
    expect(
      updateArguments(
        lock({ a: '1.0.0', b: '1.0.0', c: '1.0.0' }),
        ['b', 'c'],
        CUT,
        ['c']
      )
    ).toEqual([
      'update',
      'a',
      '--package-lock-only',
      '--ignore-scripts',
      `--before=${CUT}`,
      '--min-release-age-exclude=c',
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

/*
 * npm exempts a held package from the age limit by name. Where it resolves
 * that name anew, here because `tool` moved and brought its own copy, the
 * exemption gives it the newest version of all, however young.
 */
describe('a young version of a held package', () => {
  const OLD = '2026-11-01T00:00:00Z';
  const YOUNG = '2026-12-11T00:00:00Z';
  const times = {
    tool: { '1.0.0': OLD, '1.1.0': OLD },
    other: { '1.0.0': OLD, '1.1.0': OLD, '1.2.0': YOUNG },
    held: { '2.0.0': YOUNG, '2.1.0': OLD, '2.2.0': YOUNG },
  };
  const registry = async (url) => {
    const name = url.replace('https://registry.npmjs.org/', '');
    return { ok: true, status: 200, json: async () => ({ time: times[name] }) };
  };
  const main = lock({
    tool: '1.0.0',
    other: '1.0.0',
    held: '2.0.0',
    'tool/node_modules/held': '1.0.0',
  });
  const fresh = [{ name: 'held', real: 'held', version: '2.0.0' }];
  const after = (held, nested, other = '1.1.0') =>
    lock({
      tool: '1.1.0',
      other,
      held,
      'tool/node_modules/held': nested,
    });

  /** npm: what it resolves depends on whether `held` is exempt. */
  const npm = (exempt, cut) => {
    const calls = [];
    const update = (args) => {
      calls.push(args);
      return args.includes('--min-release-age-exclude=held') ? exempt : cut;
    };
    return { update, calls };
  };
  const run = (update, fetchImpl = registry) =>
    refresh(main, fresh, CUT, update, fetchImpl);

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is not there: one npm call, with the exemption', async () => {
    const { update, calls } = npm(after('2.0.0', '2.1.0'), main);
    await expect(run(update)).resolves.toEqual({
      held: ['held'],
      refreshed: after('2.0.0', '2.1.0'),
    });
    expect(calls).toHaveLength(1);
  });

  it('takes the exemption away, and the rest is still proposed', async () => {
    const { update, calls } = npm(
      after('2.0.0', '2.2.0'),
      after('2.0.0', '2.1.0')
    );
    await expect(run(update)).resolves.toEqual({
      held: ['held'],
      refreshed: after('2.0.0', '2.1.0'),
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(
      calls[0].filter((a) => a !== '--min-release-age-exclude=held')
    );
  });

  it('that stays without the exemption fails the run', async () => {
    const { update, calls } = npm(
      after('2.0.0', '2.2.0'),
      after('2.0.0', '2.2.0')
    );
    await expect(run(update)).rejects.toThrow(
      'younger than 7 days, so nothing is proposed: held@2.2.0'
    );
    expect(calls).toHaveLength(2);
  });

  it('fails the run when the held version would move without it', async () => {
    const { update } = npm(after('2.0.0', '2.2.0'), after('2.1.0', '2.1.0'));
    await expect(run(update)).rejects.toThrow(
      'npm would move what came within 7 days, so nothing is proposed: node_modules/held@2.0.0'
    );
  });

  it('fails the run when one of two copies of the held version would move', async () => {
    const two = lock({
      tool: '1.0.0',
      other: '1.0.0',
      held: '2.0.0',
      'tool/node_modules/held': '2.0.0',
    });
    const { update } = npm(after('2.0.0', '2.2.0'), after('2.0.0', '2.1.0'));
    await expect(refresh(two, fresh, CUT, update, registry)).rejects.toThrow(
      'proposed: node_modules/tool/node_modules/held@2.0.0'
    );
  });

  it('of a package that is not held fails the run at once', async () => {
    const { update, calls } = npm(after('2.0.0', '2.1.0', '1.2.0'), main);
    await expect(run(update)).rejects.toThrow('other@1.2.0');
    expect(calls).toHaveLength(1);
  });

  it('is not guessed when the registry cannot be read', async () => {
    const { update, calls } = npm(after('2.0.0', '2.2.0'), main);
    await expect(
      run(update, async () => ({ ok: false, status: 503 }))
    ).rejects.toThrow('503');
    expect(calls).toHaveLength(1);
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
