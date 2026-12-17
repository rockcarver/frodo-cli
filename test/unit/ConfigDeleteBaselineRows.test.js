import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from '@jest/globals';
import { main as extractMain } from '../../tools/baseline/baseline-extract.mjs';
import { main as redactMain } from '../../tools/baseline/baseline-redact.mjs';

const { BASELINES, validateBaseline } =
  await import('../../src/ops/configDeleteBaseline/index.ts');
const { differingPaths, resetTargetOf } =
  await import('../../src/ops/ConfigDeleteResetCore.ts');

/**
 * The rows of the settings types in a baseline, and the validator that every shipped or injected baseline must pass
 * (src/ops/configDeleteBaseline/index.ts). One test per refusal rule. The contract test runs the real extract and
 * redact tools of tools/baseline over a synthetic tree and feeds every row they write through the validator and through
 * resetTargetOf. Every value here is synthetic and built from parts, so that no source holds a token or an address.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const FIXTURE = path.join(ROOT, 'test/unit/baseline-trees/fresh');
const TODAY = '2026-12-17';

const kba = (overrides = {}) => ({
  type: 'kba',
  scope: 'global',
  default: { questions: ['sample question'] },
  keep: [],
  ...overrides,
});
const csp = (overrides = {}) => ({
  type: 'csp',
  scope: 'global',
  default: { enforced: { active: false } },
  keep: [],
  ...overrides,
});
const sharedAuthn = (overrides = {}) => ({
  type: 'authn',
  scope: 'realm',
  default: {
    core: { orgConfig: 'Login' },
    '{realm}-title': 'Sign in to {realm}',
  },
  keep: ['general.{realm}-url'],
  ...overrides,
});
const realmPolicy = (realm, overrides = {}) => ({
  type: 'password-policy',
  scope: 'realm',
  realm,
  default: { minLength: 8 },
  keep: [],
  ...overrides,
});
const baselineOf = (...rows) => ({
  manifest: { harvestedOn: '2026-12-01' },
  lists: {},
  settings: rows,
});
const good = () =>
  baselineOf(
    kba(),
    csp(),
    sharedAuthn(),
    realmPolicy('alpha'),
    realmPolicy('bravo')
  );
const problemsOf = (baseline, today = TODAY) =>
  validateBaseline(baseline, today);
const row = (n, text) => `row ${n}: ${text}`;
const PROBLEMS_ROW_NOT_PLAIN = row(
  1,
  'the row is not plain data (an accessor, a Proxy, a gap in a list, a value that JSON cannot hold)'
);

const PROBLEMS = {
  notPlain: expect.stringContaining('is not plain data'),
  noManifest: 'the baseline has no manifest, or the manifest is not an object',
  badDate: 'the date of the harvest is not a calendar date written YYYY-MM-DD',
  futureDate: 'the date of the harvest is in the future',
  noLists: 'the baseline has no lists, or the lists are not an object',
  badSettings: 'settings is not a list of rows',
  tooManyRows: 'the baseline has more than 64 rows',
};

/** Runs `fn` with own properties planted on Object.prototype, and takes them away again (also when `fn` throws). */
function withPollution(properties, fn) {
  const before = {};
  for (const [key, descriptor] of Object.entries(properties)) {
    before[key] = Object.getOwnPropertyDescriptor(Object.prototype, key);
    Object.defineProperty(Object.prototype, key, {
      ...descriptor,
      configurable: true,
    });
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(properties)) {
      if (before[key])
        Object.defineProperty(Object.prototype, key, before[key]);
      else delete Object.prototype[key];
    }
  }
}

/** The members that a property descriptor has, planted on Object.prototype with values that a reader could mistake. */
const DESCRIPTOR_POLLUTION = {
  value: { value: 'PLANTED-VALUE', writable: true },
  get: { value: () => 'PLANTED-GET', writable: true },
  set: { value: () => undefined, writable: true },
  writable: { value: false, writable: true },
  enumerable: { value: false, writable: true },
  configurable: { value: false, writable: true },
  toJSON: {
    value() {
      return 'PLANTED-JSON';
    },
    writable: true,
  },
};

/** Reads a row so that a getter would be seen if it ran. */
const trap = (message = 'PLANTED-TRAP') => ({
  get x() {
    throw new Error(message);
  },
});

describe('a baseline that is fine has no problem', () => {
  test('the shipped baselines pass, and BASELINES is still empty', () => {
    expect(BASELINES).toEqual({});
    for (const baseline of Object.values(BASELINES)) {
      expect(problemsOf(baseline)).toEqual([]);
    }
  });

  test('a baseline with rows, with lists only, and with an empty list of rows', () => {
    expect(problemsOf(good())).toEqual([]);
    expect(
      problemsOf({ manifest: { harvestedOn: '2026-12-01' }, lists: {} })
    ).toEqual([]);
    expect(problemsOf({ ...good(), settings: [] })).toEqual([]);
    expect(
      problemsOf({
        manifest: { harvestedOn: '2026-12-01' },
        lists: { scripts: { global: ['a'], realm: ['b'] } },
      })
    ).toEqual([]);
  });

  test('the check does not change the baseline, and the default for today is the clock of the day', () => {
    const baseline = good();
    const before = JSON.stringify(baseline);
    expect(validateBaseline(baseline)).toEqual([]);
    expect(JSON.stringify(baseline)).toBe(before);
    expect(
      validateBaseline({ manifest: { harvestedOn: '9999-12-31' }, lists: {} })
    ).toEqual([PROBLEMS.futureDate]);
  });
});

describe('the manifest and the shape of the baseline', () => {
  const withManifest = (manifest) => ({ ...good(), manifest });

  test.each([
    ['2026-12-17', []],
    ['2026-12-16', []],
    ['2024-02-29', []],
    // the years 0 to 99 are years, not 1900 to 1999
    ['0050-06-15', []],
    ['0099-12-31', []],
    ['0000-01-01', []],
    ['0000-02-29', []],
    ['0001-02-29', [PROBLEMS.badDate]],
    ['0100-02-29', [PROBLEMS.badDate]],
    ['0000-13-01', [PROBLEMS.badDate]],
    ['2026-12-18', [PROBLEMS.futureDate]],
    ['2027-01-01', [PROBLEMS.futureDate]],
    ['9999-12-31', [PROBLEMS.futureDate]],
    ['2026-13-01', [PROBLEMS.badDate]],
    ['2026-00-10', [PROBLEMS.badDate]],
    ['2026-02-30', [PROBLEMS.badDate]],
    ['2023-02-29', [PROBLEMS.badDate]],
    ['2100-02-29', [PROBLEMS.badDate]],
    ['2026-04-31', [PROBLEMS.badDate]],
    ['2026-12-00', [PROBLEMS.badDate]],
    ['2026-12-32', [PROBLEMS.badDate]],
    ['2026-1-5', [PROBLEMS.badDate]],
    [' 2026-12-01', [PROBLEMS.badDate]],
    ['2026-12-01 ', [PROBLEMS.badDate]],
    ['2026-12-01T00:00:00Z', [PROBLEMS.badDate]],
    ['20261201', [PROBLEMS.badDate]],
    ['', [PROBLEMS.badDate]],
    ['yesterday', [PROBLEMS.badDate]],
    [20261201, [PROBLEMS.badDate]],
    [undefined, [PROBLEMS.badDate]],
    [null, [PROBLEMS.badDate]],
    [['2026-12-01'], [PROBLEMS.badDate]],
  ])('the date of the harvest %j: %j', (harvestedOn, expected) => {
    expect(problemsOf(withManifest({ harvestedOn }))).toEqual(expected);
  });

  test('the date of today is the one that is passed, and the boundary is that day', () => {
    expect(
      problemsOf(withManifest({ harvestedOn: '2026-12-17' }), '2026-12-17')
    ).toEqual([]);
    expect(
      problemsOf(withManifest({ harvestedOn: '2026-12-17' }), '2026-12-16')
    ).toEqual([PROBLEMS.futureDate]);
  });

  test.each([
    ['no manifest', () => ({ lists: {}, settings: [] }), PROBLEMS.noManifest],
    [
      'a manifest that is text',
      () => ({ ...good(), manifest: '2026-12-01' }),
      PROBLEMS.notPlain,
    ],
    [
      'a manifest that is a list',
      () => ({ ...good(), manifest: [] }),
      PROBLEMS.notPlain,
    ],
    [
      'a manifest that is null',
      () => ({ ...good(), manifest: null }),
      PROBLEMS.notPlain,
    ],
    [
      'no lists',
      () => ({ manifest: { harvestedOn: '2026-12-01' }, settings: [] }),
      PROBLEMS.noLists,
    ],
    [
      'lists that are text',
      () => ({ ...good(), lists: 'x' }),
      PROBLEMS.notPlain,
    ],
    [
      'lists that are a list',
      () => ({ ...good(), lists: [] }),
      PROBLEMS.notPlain,
    ],
    [
      'lists with an accessor',
      () => ({ ...good(), lists: trap() }),
      PROBLEMS.notPlain,
    ],
    [
      'settings that are an object',
      () => ({ ...good(), settings: {} }),
      PROBLEMS.notPlain,
    ],
    [
      'settings that are text',
      () => ({ ...good(), settings: 'rows' }),
      PROBLEMS.notPlain,
    ],
    [
      'settings that are null',
      () => ({ ...good(), settings: null }),
      PROBLEMS.notPlain,
    ],
    [
      'settings with a gap',
      () => ({ ...good(), settings: [kba(), , csp()] }),
      PROBLEMS.notPlain,
    ],
    [
      'settings that are sparse',
      () => ({ ...good(), settings: new Array(1) }),
      PROBLEMS.notPlain,
    ],
    ['a row that is text', () => baselineOf('row'), PROBLEMS.notPlain],
    ['a row that is null', () => baselineOf(null), PROBLEMS.notPlain],
    ['a row that is a list', () => baselineOf([]), PROBLEMS.notPlain],
    ['a row with an accessor', () => baselineOf(trap()), PROBLEMS.notPlain],
    ['a Proxy as the baseline', () => new Proxy(good(), {}), PROBLEMS.notPlain],
    [
      'a Proxy as the manifest',
      () => ({
        ...good(),
        manifest: new Proxy({ harvestedOn: '2026-12-01' }, {}),
      }),
      PROBLEMS.notPlain,
    ],
    [
      'a Proxy as the list of rows',
      () => ({ ...good(), settings: new Proxy([kba()], {}) }),
      PROBLEMS.notPlain,
    ],
    [
      'a Proxy as a row',
      () => baselineOf(new Proxy(kba(), {})),
      PROBLEMS.notPlain,
    ],
    ['a baseline that is null', () => null, PROBLEMS.notPlain],
    ['a baseline that is text', () => 'baseline', PROBLEMS.notPlain],
    ['a baseline that is a list', () => [], PROBLEMS.notPlain],
    ['a baseline that is a Map', () => new Map(), PROBLEMS.notPlain],
    ['a baseline with a getter', () => trap(), PROBLEMS.notPlain],
    [
      'a getter that answers differently each time it is read',
      () => {
        let reads = 0;
        return {
          manifest: { harvestedOn: '2026-12-01' },
          lists: {},
          get settings() {
            reads += 1;
            return reads === 1 ? [] : [{}];
          },
        };
      },
      PROBLEMS.notPlain,
    ],
  ])('%s is refused with a fixed text', (_name, make, expected) => {
    const problems = problemsOf(make());
    expect(problems).toEqual(expect.arrayContaining([expected]));
    expect(problems.join('\n')).not.toContain('PLANTED');
  });

  test('a revoked Proxy anywhere in the baseline is refused, never thrown', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const { proxy: list, revoke: revokeList } = Proxy.revocable([], {});
    revokeList();
    for (const baseline of [
      proxy,
      { ...good(), manifest: proxy },
      { ...good(), lists: proxy },
      { ...good(), settings: list },
      baselineOf(proxy),
      baselineOf(kba({ default: proxy })),
      baselineOf(kba({ keep: list })),
      baselineOf(kba({ default: { a: proxy } })),
    ]) {
      // a fixed text, whichever rule meets the Proxy first
      const problems = problemsOf(baseline);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.length).toBeLessThanOrEqual(2);
    }
  });

  test('a polluted Object.prototype gives the baseline no member it does not have', () => {
    const before = Object.getOwnPropertyDescriptor(
      Object.prototype,
      'manifest'
    );
    const lacking = { settings: [] };
    Object.prototype.manifest = { harvestedOn: '2026-12-01' };
    Object.prototype.lists = {};
    Object.prototype.settings = [{ type: 'PLANTED-POLLUTION' }];
    try {
      expect(problemsOf(lacking)).toEqual([
        PROBLEMS.noManifest,
        PROBLEMS.noLists,
      ]);
      expect(
        problemsOf({ manifest: { harvestedOn: '2026-12-01' }, lists: {} })
      ).toEqual([]);
      expect(problemsOf(good())).toEqual([]);
    } finally {
      delete Object.prototype.manifest;
      delete Object.prototype.lists;
      delete Object.prototype.settings;
    }
    expect(before).toBeUndefined();
  });
});

describe('the rows: one refusal rule per case', () => {
  /** The problems of a baseline of one row, which is row 1. */
  const one = (theRow, today = TODAY) => problemsOf(baselineOf(theRow), today);
  const only = (text) => [row(1, text)];

  const big = (n) => 'x'.repeat(n);
  const nestedDefault = (levels) => {
    let value = 'leaf';
    for (let i = 1; i < levels; i++) value = { a: value };
    return { a: value };
  };
  const nestedPath = (segments) =>
    Array.from({ length: segments }, () => 'a').join('.');

  test.each([
    [
      'a member that a row does not have',
      kba({ extra: 1 }),
      'the row has a member that a row does not have',
    ],
    ['no type', { ...kba(), type: undefined }, 'the row has no type'],
    ['a type that is not text', kba({ type: 5 }), 'the row has no type'],
    ['an empty type', kba({ type: '' }), 'the row has no type'],
    [
      'a scope that is neither',
      kba({ scope: 'tenant' }),
      'the scope of the row is neither global nor realm',
    ],
    [
      'no scope',
      { ...kba(), scope: undefined },
      'the scope of the row is neither global nor realm',
    ],
    [
      'a realm in a global row',
      kba({ realm: 'alpha' }),
      'the realm of the row is not a plain name, or the row is not a per-realm row',
    ],
    [
      'a realm that is not a plain name',
      realmPolicy('a/b'),
      'the realm of the row is not a plain name, or the row is not a per-realm row',
    ],
    [
      'a realm that is blank',
      realmPolicy(' '),
      'the realm of the row is not a plain name, or the row is not a per-realm row',
    ],
    [
      'a realm that is not text',
      realmPolicy(5),
      'the realm of the row is not a plain name, or the row is not a per-realm row',
    ],
    [
      'a realm that is too long',
      realmPolicy('a'.repeat(256)),
      'the realm of the row is not a plain name, or the row is not a per-realm row',
    ],
    [
      'a default that is a list',
      kba({ default: [] }),
      'the default of the row is not a plain object',
    ],
    [
      'a default that is text',
      kba({ default: 'x' }),
      'the default of the row is not a plain object',
    ],
    [
      'a default that is null',
      kba({ default: null }),
      'the default of the row is not a plain object',
    ],
    [
      'no default',
      { ...kba(), default: undefined },
      'the default of the row is not a plain object',
    ],
    [
      'a __proto__ key in the default',
      kba({ default: JSON.parse('{"__proto__":{"x":1}}') }),
      'the default of the row has a __proto__ key',
    ],
    [
      'a __proto__ key nested in the default',
      kba({ default: JSON.parse('{"a":{"b":[{"__proto__":1}]}}') }),
      'the default of the row has a __proto__ key',
    ],
    [
      'keep that is not a list',
      kba({ keep: 'a' }),
      'keep is not a list of text',
    ],
    [
      'keep with an entry that is not text',
      kba({ keep: ['a', 5] }),
      'keep is not a list of text',
    ],
    ['no keep', { ...kba(), keep: undefined }, 'keep is not a list of text'],
    [
      'more than 1000 keep entries',
      kba({
        keep: Array.from(
          { length: 1001 },
          (_, i) => `k${String(i).padStart(4, '0')}`
        ),
      }),
      'keep has more than 1000 entries',
    ],
    [
      'a keep entry that ends in a backslash',
      kba({ keep: ['a\\'] }),
      'a keep entry is not a key path in the syntax of the baseline tools',
    ],
    [
      'a keep entry that escapes a letter',
      kba({ keep: ['a\\b'] }),
      'a keep entry is not a key path in the syntax of the baseline tools',
    ],
    [
      'an empty keep entry',
      kba({ keep: [''] }),
      'a keep entry has an empty part',
    ],
    [
      'a keep entry with an empty part',
      kba({ keep: ['a..b'] }),
      'a keep entry has an empty part',
    ],
    [
      'a keep entry that starts with a dot',
      kba({ keep: ['.a'] }),
      'a keep entry has an empty part',
    ],
    [
      'a keep entry that ends with a dot',
      kba({ keep: ['a.'] }),
      'a keep entry has an empty part',
    ],
    [
      'a keep entry with a * part',
      kba({ keep: ['a.*.b'] }),
      'a keep entry has a * part',
    ],
    [
      'a keep entry that is *',
      kba({ keep: ['*'] }),
      'a keep entry has a * part',
    ],
    [
      'a keep entry with a __proto__ part',
      kba({ keep: ['a.__proto__'] }),
      'a keep entry has a __proto__ part',
    ],
    [
      'a keep entry that is __proto__',
      kba({ keep: ['__proto__'] }),
      'a keep entry has a __proto__ part',
    ],
    [
      'a keep entry nested more than 256 levels',
      kba({ keep: [nestedPath(257)] }),
      'a keep entry is nested deeper than 256 levels',
    ],
    [
      'a keep entry listed twice',
      kba({ keep: ['a', 'a'] }),
      'keep lists an entry twice',
    ],
    [
      'keep that is not in order',
      kba({ keep: ['b', 'a'] }),
      'keep is not in ordinal order',
    ],
    [
      'keep that is in order by locale and not by code unit',
      kba({ keep: ['a', 'B'] }),
      'keep is not in ordinal order',
    ],
    [
      'a keep entry that the default holds',
      kba({ default: { a: 1 }, keep: ['a'] }),
      'a keep entry names a value that the default holds',
    ],
    [
      'a keep entry below a value that the default holds',
      kba({ default: { a: { b: 1 } }, keep: ['a.b'] }),
      'a keep entry names a value that the default holds',
    ],
    [
      'a keep entry above a value that the default holds',
      kba({ default: { a: { b: 1 } }, keep: ['a'] }),
      'a keep entry names a value that the default holds',
    ],
    [
      'a keep entry through a value that holds nothing',
      kba({ default: { a: 'text' }, keep: ['a.b'] }),
      'a keep entry names a value that the default holds',
    ],
    [
      'a keep entry that the default holds in a list',
      kba({ default: { l: [{ u: 1 }] }, keep: ['l.0.u'] }),
      'a keep entry names a value that the default holds',
    ],
    [
      'the realm token in the default of a global row',
      kba({ default: { v: '{realm}' } }),
      'the {realm} token is in a row that is not a shared row of a realm-scoped type',
    ],
    [
      'the realm token in a key of a global row',
      kba({ default: { '{realm}': 1 } }),
      'the {realm} token is in a row that is not a shared row of a realm-scoped type',
    ],
    [
      'the realm token in a keep entry of a global row',
      kba({ keep: ['a.{realm}'] }),
      'the {realm} token is in a row that is not a shared row of a realm-scoped type',
    ],
    [
      'the realm token in the row of one realm',
      realmPolicy('alpha', { default: { v: 'x-{realm}' } }),
      'the {realm} token is in a row that is not a shared row of a realm-scoped type',
    ],
    [
      'the realm token in a keep entry of the row of one realm',
      realmPolicy('alpha', { keep: ['a.{realm}'] }),
      'the {realm} token is in a row that is not a shared row of a realm-scoped type',
    ],
    [
      'a row of more than 1 MiB',
      kba({ default: { v: big(1024 * 1024 + 1) } }),
      'the row is larger than 1 MiB',
    ],
    [
      'a row nested more than 256 levels',
      kba({ default: nestedDefault(257) }),
      'the row is nested deeper than 256 levels',
    ],
    [
      'a row with a value that JSON cannot hold',
      kba({ default: { v: NaN } }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with an undefined value',
      kba({ default: { v: undefined } }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a function',
      kba({ default: { v: () => 1 } }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a getter in the default',
      kba({ default: trap() }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a getter in a list of the default',
      kba({
        default: {
          l: Object.defineProperty([], '0', {
            get() {
              throw new Error('PLANTED');
            },
            enumerable: true,
          }),
        },
      }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a gap in keep',
      kba({ keep: ['a', , 'b'] }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a sparse keep',
      kba({ keep: new Array(1) }),
      expect.stringContaining('is not plain data'),
    ],
    [
      'a row with a class instance in the default',
      kba({ default: { v: new Map() } }),
      expect.stringContaining('is not plain data'),
    ],
  ])('%s', (_name, theRow, text) => {
    const problems = one(theRow);
    const expected =
      typeof text === 'string'
        ? row(1, text)
        : expect.stringContaining('row 1: ');
    expect(problems).toEqual(expect.arrayContaining([expected]));
    if (typeof text !== 'string') {
      expect(
        problems.find((p) => p.includes('is not plain data'))
      ).toBeDefined();
    }
    expect(problems.join('\n')).not.toContain('PLANTED');
  });

  test('a nesting of 256 levels and a keep path of 256 parts are fine, one more is not', () => {
    expect(one(kba({ default: nestedDefault(256) }))).toEqual([]);
    expect(one(kba({ keep: [nestedPath(256)] }))).toEqual([]);
    expect(one(kba({ default: nestedDefault(257) }))).toEqual(
      only('the row is nested deeper than 256 levels')
    );
    expect(one(kba({ keep: [nestedPath(257)] }))).toEqual(
      only('a keep entry is nested deeper than 256 levels')
    );
  });

  test('1000 keep entries and a row of exactly 1 MiB are fine, one more is not', () => {
    const entries = (n) =>
      Array.from({ length: n }, (_, i) => `k${String(i).padStart(4, '0')}`);
    expect(one(kba({ keep: entries(1000) }))).toEqual([]);
    expect(one(kba({ keep: entries(1001) }))).toEqual(
      only('keep has more than 1000 entries')
    );
    const room =
      1024 * 1024 - JSON.stringify(kba({ default: { v: '' } })).length;
    expect(one(kba({ default: { v: big(room) } }))).toEqual([]);
    expect(one(kba({ default: { v: big(room + 1) } }))).toEqual(
      only('the row is larger than 1 MiB')
    );
  });

  test('a keep path that the default does not hold, a path with an escaped dot and a list index are fine', () => {
    expect(
      one(
        kba({
          default: { a: { b: 1 }, l: [{ id: 'x' }] },
          keep: ['a.c', 'l.0.u', 'l.1.u', 'x\\.y', 'z\\\\w'],
        })
      )
    ).toEqual([]);
  });

  const THROUGH_LIST =
    'a keep entry goes through a list that the default does not hold';
  test.each([
    ['a list that is not there', kba({ default: {}, keep: ['arr.0.a'] })],
    [
      'a list below an object that is not there',
      kba({ default: { a: {} }, keep: ['a.b.0.c'] }),
    ],
    [
      'a list below a missing item of a list',
      kba({ default: { l: [{ id: 'x' }] }, keep: ['l.1.items.0.u'] }),
    ],
    [
      'an index after the default stopped, however far',
      kba({ default: { a: 1 }, keep: ['b.c.d.e.7'] }),
    ],
  ])('a keep entry through %s is refused', (_name, theRow) => {
    expect(one(theRow)).toEqual(only(THROUGH_LIST));
  });

  test.each([
    [
      'an empty list of the default',
      kba({ default: { l: [] }, keep: ['l.0.u'] }),
    ],
    [
      'the item right after the last one',
      kba({ default: { l: [{ id: 'x' }] }, keep: ['l.1.u'] }),
    ],
    [
      'an item far beyond the list (the target refuses that, not the row)',
      kba({ default: { l: [{ id: 'x' }] }, keep: ['l.5.u'] }),
    ],
    [
      'a part that only looks like an index (01, 1e0, +1, -0 are keys)',
      kba({
        default: {},
        keep: ['a.-0.b', 'a.01.b', 'a.1e0.b', 'a.+1.b'].sort(),
      }),
    ],
    [
      'a part with brackets, one literal key',
      kba({ default: {}, keep: ['a[0].b'] }),
    ],
    [
      'keys of 5,000 characters',
      kba({
        default: { ['k'.repeat(5000)]: 1 },
        keep: ['j'.repeat(5000) + '.' + 'm'.repeat(5000)],
      }),
    ],
  ])('a keep entry with %s is fine', (_name, theRow) => {
    expect(one(theRow)).toEqual([]);
  });

  test('a top-level _rev is not part of a row, a nested one is', () => {
    const REV = 'the default or keep of the row holds a top-level _rev';
    expect(one(kba({ default: { _rev: 'r' } }))).toEqual(only(REV));
    expect(one(kba({ keep: ['_rev'] }))).toEqual(only(REV));
    expect(one(kba({ keep: ['_rev.x'] }))).toEqual(only(REV));
    expect(
      one(kba({ default: { a: { _rev: 'r' } }, keep: ['a.b._rev', 'b._rev'] }))
    ).toEqual([]);
    expect(one(kba({ default: { a: 1 }, keep: ['x._rev'] }))).toEqual([]);
  });

  test('the realm token is fine in a shared row of a realm-scoped type, in a key, a text and a keep entry', () => {
    expect(one(sharedAuthn())).toEqual([]);
    expect(
      one(sharedAuthn({ default: { '{realm}': { v: ['{realm}'] } }, keep: [] }))
    ).toEqual([]);
  });

  test.each([
    ['an unknown type', kba({ type: 'nope' })],
    ['__proto__ as a type', kba({ type: '__proto__' })],
    ['constructor as a type', kba({ type: 'constructor' })],
    ['toString as a type', kba({ type: 'toString' })],
    ['hasOwnProperty as a type', kba({ type: 'hasOwnProperty' })],
    ['cors, which a step resets', kba({ type: 'cors' })],
    ['config-metadata, which has no default', kba({ type: 'config-metadata' })],
  ])('%s is not a type that is reset from a row', (_name, theRow) => {
    expect(one(theRow)).toEqual(
      only(
        'a row is not for a settings type that is reset from a row of the baseline'
      )
    );
  });

  test.each([
    ['a global type with the scope realm', kba({ scope: 'realm' })],
    [
      'a realm type with the scope global',
      realmPolicy('alpha', { scope: 'global', realm: undefined }),
    ],
  ])('%s has the wrong scope', (_name, theRow) => {
    const clean = { ...theRow };
    if (clean.realm === undefined) delete clean.realm;
    expect(one(clean)).toEqual(
      only('the scope of a row is not the scope of its settings type')
    );
  });

  test('a type has one row, or a row per realm: two rows of one type and realm are refused', () => {
    const two = 'two rows are for the same settings type and realm';
    expect(problemsOf(baselineOf(kba(), kba()))).toEqual([row(2, two)]);
    expect(problemsOf(baselineOf(sharedAuthn(), sharedAuthn()))).toEqual([
      row(2, two),
    ]);
    expect(
      problemsOf(baselineOf(realmPolicy('alpha'), realmPolicy('alpha')))
    ).toEqual([row(2, two)]);
    expect(
      problemsOf(
        baselineOf(
          realmPolicy('alpha'),
          realmPolicy('bravo'),
          realmPolicy('alpha')
        )
      )
    ).toEqual([row(3, two)]);
  });

  test('a shared row and a row of one realm for the same type are refused, in either order', () => {
    const both =
      'a settings type has a shared row and a row of one realm, which the shared row already covers';
    const shared = {
      type: 'password-policy',
      scope: 'realm',
      default: { minLength: 8 },
      keep: [],
    };
    expect(problemsOf(baselineOf(shared, realmPolicy('alpha')))).toEqual([
      row(2, both),
    ]);
    expect(problemsOf(baselineOf(realmPolicy('alpha'), shared))).toEqual([
      row(2, both),
    ]);
    expect(
      problemsOf(baselineOf(realmPolicy('alpha'), realmPolicy('bravo')))
    ).toEqual([]);
    // a shared row of one type next to a row of one realm of another is no conflict
    expect(problemsOf(baselineOf(sharedAuthn(), realmPolicy('alpha')))).toEqual(
      []
    );
  });

  test('64 rows are fine, 65 are not, and the rows beyond the 64th are not looked at', () => {
    const rows = (n) =>
      Array.from({ length: n }, (_, i) => realmPolicy(`realm${i}`));
    expect(problemsOf(baselineOf(...rows(64)))).toEqual([]);
    expect(problemsOf(baselineOf(...rows(65)))).toEqual([PROBLEMS.tooManyRows]);
    expect(
      problemsOf(baselineOf(...rows(64), { type: 'PLANTED-ROW' }))
    ).toEqual([PROBLEMS.tooManyRows]);
  });

  test('a problem names the number of the row, and nothing that the baseline holds', () => {
    const problems = problemsOf(
      baselineOf(
        kba(),
        csp({ extra: 'PLANTED-WORD' }),
        kba({ type: 'PLANTED-TYPE' }),
        csp({ keep: ['b', 'PLANTED-KEY'] })
      )
    );
    expect(problems).toEqual([
      row(2, 'the row has a member that a row does not have'),
      row(
        3,
        'a row is not for a settings type that is reset from a row of the baseline'
      ),
      row(4, 'keep is not in ordinal order'),
    ]);
    expect(problems.join('\n')).not.toContain('PLANTED');
  });

  test('at most 50 problems are listed', () => {
    const bad = Array.from({ length: 60 }, (_, i) => ({
      ...realmPolicy(`r${i}`),
      extra: i,
    }));
    const problems = problemsOf(baselineOf(...bad));
    expect(problems.length).toBeLessThanOrEqual(50);
    expect(problems.length).toBeGreaterThan(0);
  });

  test('a row that is exactly 1 MiB as JSON is fine, whatever it holds, and one character more is not', () => {
    // every sort of JSON value, so that the count is the one of JSON.stringify for each of them
    const mixed = {
      text: 'quote " backslash \\ newline \n tab \t é 日本語 😀 \u0001',
      numbers: [0, -0, 1, -1, 1.5, -2.25, 1e21, 1e-7, 123456789012345680000],
      flags: [true, false, null],
      nested: { a: [{ b: [[], {}] }, [[1, [2, [3]]]]], 'key "q"': {} },
      empty: [],
      'é.key': { '': 1 },
    };
    const base = kba({ default: { mixed, pad: '' } });
    const room = 1024 * 1024 - JSON.stringify(base).length;
    const withPad = (n) => kba({ default: { mixed, pad: 'p'.repeat(n) } });
    expect(JSON.stringify(withPad(room)).length).toBe(1024 * 1024);
    expect(one(withPad(room))).toEqual([]);
    expect(one(withPad(room + 1))).toEqual(
      only('the row is larger than 1 MiB')
    );
    expect(one(withPad(room - 1))).toEqual([]);
  });

  test('a polluted Object.prototype with the members of a property descriptor, or toJSON, changes nothing', () => {
    // built before anything is planted: building them uses Object.defineProperty too
    const accessor = kba({
      default: {
        get v() {
          return 'PLANTED-ACCESSOR';
        },
      },
    });
    const keepWithAccessor = [];
    Object.defineProperty(keepWithAccessor, '0', {
      get: () => 'a',
      enumerable: true,
      configurable: true,
    });
    const listWithAccessor = kba({ keep: keepWithAccessor });
    const twoMiB = kba({ default: { v: big(2 * 1024 * 1024) } });
    const wholeBaseline = good();
    const run = () => ({
      good: one(kba()),
      accessor: one(accessor),
      list: one(listWithAccessor),
      big: one(twoMiB),
      whole: problemsOf(wholeBaseline),
    });
    const clean = run();
    expect(clean.good).toEqual([]);
    expect(clean.accessor).toEqual([PROBLEMS_ROW_NOT_PLAIN]);
    expect(clean.list).toEqual([PROBLEMS_ROW_NOT_PLAIN]);
    expect(clean.big).toEqual(only('the row is larger than 1 MiB'));
    expect(clean.whole).toEqual([]);
    for (const [name, property] of Object.entries(DESCRIPTOR_POLLUTION)) {
      expect({ name, ...withPollution({ [name]: property }, run) }).toEqual({
        name,
        ...clean,
      });
    }
    // a toJSON that throws must not make a good row a bad one
    expect(
      withPollution(
        {
          toJSON: {
            value() {
              throw new Error('PLANTED-THROW');
            },
            writable: true,
          },
        },
        run
      )
    ).toEqual(clean);
  });

  test('a polluted Object.prototype gives a row no member and no realm', () => {
    Object.prototype.realm = 'bravo';
    Object.prototype.keep = ['PLANTED'];
    Object.prototype.extra = 1;
    try {
      expect(problemsOf(baselineOf(kba(), csp()))).toEqual([]);
      expect(
        problemsOf(baselineOf(realmPolicy('alpha'), sharedAuthn()))
      ).toEqual([]);
      expect(
        problemsOf(baselineOf({ type: 'kba', scope: 'global', default: {} }))
      ).toEqual([row(1, 'keep is not a list of text')]);
    } finally {
      delete Object.prototype.realm;
      delete Object.prototype.keep;
      delete Object.prototype.extra;
    }
  });
});

describe('contract: the rows that the baseline tools write pass the validator and give a target', () => {
  const temps = [];
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-rows-'));
    temps.push(dir);
    return dir;
  };
  afterAll(() => {
    while (temps.length)
      fs.rmSync(temps.pop(), { recursive: true, force: true });
  });

  const quiet = { out: () => {}, err: () => {} };
  const HOST = `https://planted-tenant.${['forge', 'blocks.com'].join('')}/am`;

  /** One take of the synthetic tree, changed by `edit(change)`. */
  function takeFolder(edit) {
    const dir = path.join(tmp(), 'take');
    expect(extractMain(['--tree', FIXTURE, '--out', dir], quiet)).toBe(0);
    const change = (relative, fn) => {
      const file = path.join(dir, relative);
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify(fn(value) ?? value));
    };
    if (edit) edit(change);
    return dir;
  }

  /** The rows that redact writes for two takes that are the same, by file name. */
  function rowsOf(edit) {
    const take1 = takeFolder(edit);
    const take2 = takeFolder(edit);
    const deny = path.join(tmp(), 'deny.txt');
    fs.writeFileSync(deny, 'PlantedTenantName\n');
    const out = path.join(tmp(), 'out');
    expect(
      redactMain(
        ['--take1', take1, '--take2', take2, '--deny', deny, '--out', out],
        quiet
      )
    ).toBe(0);
    const rows = new Map();
    for (const file of fs.readdirSync(path.join(out, 'settings')).sort()) {
      rows.set(
        file,
        JSON.parse(fs.readFileSync(path.join(out, 'settings', file), 'utf8'))
      );
    }
    return rows;
  }

  const planted = (change) => {
    change('settings/realm/alpha/authn.json', (o) => {
      o.general['alpha-url'] = HOST;
    });
    change('settings/realm/bravo/authn.json', (o) => {
      o.general['bravo-url'] = HOST;
    });
    change('settings/global/audit.json', (o) => {
      o.eventHandlers[0].config.url = HOST;
    });
  };

  const NOT_FROM_A_ROW =
    'a row is not for a settings type that is reset from a row of the baseline';

  /** Puts a value at a key path of the row, the way a tenant holds it. */
  function holdAt(current, keepPath, value) {
    const parts = keepPath.split('.');
    let node = current;
    parts.slice(0, -1).forEach((part, i) => {
      node[part] ??= /^\d+$/.test(parts[i + 1]) ? [] : {};
      node = node[part];
    });
    node[parts[parts.length - 1]] = value;
  }

  test('every row of a tree with a shared realm row passes, and so does the target of each', () => {
    const rows = rowsOf(planted);
    expect([...rows.keys()]).toEqual(
      expect.arrayContaining([
        'audit.json',
        'authn.json',
        'kba.json',
        'password-policy.json',
      ])
    );
    expect(rows.size).toBe(13);
    // the tools write a row for the IDM CORS filter and for the metadata: neither is reset from a row
    const baseline = {
      manifest: { harvestedOn: '2026-12-01' },
      lists: {},
      settings: [...rows.values()],
    };
    const problems = problemsOf(baseline);
    const refused = [...rows.values()]
      .map((r, i) => [r.type, i + 1])
      .filter(([type]) => type === 'cors' || type === 'config-metadata');
    expect(problems).toEqual(refused.map(([, n]) => row(n, NOT_FROM_A_ROW)));
    const usable = [...rows.values()].filter(
      (r) => r.type !== 'cors' && r.type !== 'config-metadata'
    );
    expect(problemsOf({ ...baseline, settings: usable })).toEqual([]);
    expect(usable).toHaveLength(11);

    expect(rows.get('audit.json').keep).toEqual(['eventHandlers.0.config.url']);
    expect(rows.get('authn.json').keep).toEqual(['general.{realm}-url']);
    expect(rows.get('authn.json').realm).toBeUndefined();

    for (const theRow of usable) {
      for (const realm of theRow.scope === 'realm'
        ? ['alpha', 'bravo']
        : [undefined]) {
        // a tenant that holds the default and, at the kept paths, its own values
        const current = JSON.parse(
          JSON.stringify(theRow.default).replaceAll('{realm}', realm ?? '')
        );
        for (const keepPath of theRow.keep) {
          holdAt(
            current,
            keepPath.replaceAll('{realm}', realm ?? ''),
            `own-${keepPath}`
          );
        }
        const target = resetTargetOf({
          current: { ...current, 'extra-key': 1 },
          row: theRow,
          realm,
        });
        expect(target['extra-key']).toBeUndefined();
        expect(differingPaths(current, target)).toEqual([]);
        // a tenant that holds nothing gets the default, and the result is a fixed point
        const fresh = resetTargetOf({ current: {}, row: theRow, realm });
        expect(resetTargetOf({ current: fresh, row: theRow, realm })).toEqual(
          fresh
        );
        expect(JSON.stringify(fresh)).not.toContain('{realm}');
      }
    }
    const authn = rows.get('authn.json');
    const alpha = resetTargetOf({
      current: { general: { 'alpha-url': 'own-alpha', other: 1 } },
      row: authn,
      realm: 'alpha',
    });
    expect(alpha.general['alpha-url']).toBe('own-alpha');
    expect(alpha.general.other).toBeUndefined();
    const bravo = resetTargetOf({
      current: { general: { 'bravo-url': 'own-bravo' } },
      row: authn,
      realm: 'bravo',
    });
    expect(bravo.general['bravo-url']).toBe('own-bravo');
    const audit = resetTargetOf({
      current: {
        eventHandlers: [{ config: { url: 'own-url', name: 'other' } }],
      },
      row: rows.get('audit.json'),
    });
    expect(audit.eventHandlers[0].config.url).toBe('own-url');
    expect(audit.eventHandlers[0].config.name).toBe('json');
  });

  test('take 1 and take 2 give the same rows, and the rows hold no value of a tenant', () => {
    const first = rowsOf(planted);
    const second = rowsOf(planted);
    expect(JSON.stringify([...first])).toBe(JSON.stringify([...second]));
    expect(JSON.stringify([...first])).not.toContain('planted-tenant');
  });

  test('a key that is itself a host makes the tool write a * keep entry, and the validator refuses that row', () => {
    const rows = rowsOf((change) => {
      change('settings/global/kba.json', (o) => {
        o[`planted-tenant.${['forge', 'blocks.com'].join('')}`] = 'sample';
      });
    });
    expect(rows.get('kba.json').keep).toEqual(['*']);
    expect(
      problemsOf({
        manifest: { harvestedOn: '2026-12-01' },
        lists: {},
        settings: [rows.get('kba.json')],
      })
    ).toEqual([row(1, 'a keep entry has a * part')]);
  });

  test('rows of one realm each, where the realms differ, pass and need their own realm', () => {
    const rows = rowsOf((change) => {
      change('settings/realm/alpha/authn.json', (o) => {
        o.general.extraOfAlpha = 1;
      });
    });
    const alpha = rows.get('authn.alpha.json');
    const bravo = rows.get('authn.bravo.json');
    expect([alpha.realm, bravo.realm]).toEqual(['alpha', 'bravo']);
    expect(rows.has('authn.json')).toBe(false);
    const usable = [...rows.values()].filter(
      (r) => r.type !== 'cors' && r.type !== 'config-metadata'
    );
    expect(
      problemsOf({
        manifest: { harvestedOn: '2026-12-01' },
        lists: {},
        settings: usable,
      })
    ).toEqual([]);
    expect(
      resetTargetOf({ current: {}, row: alpha, realm: 'alpha' }).general
        .extraOfAlpha
    ).toBe(1);
    expect(
      resetTargetOf({ current: {}, row: bravo, realm: 'bravo' }).general
        ?.extraOfAlpha
    ).toBeUndefined();
    expect(() =>
      resetTargetOf({ current: {}, row: alpha, realm: 'bravo' })
    ).toThrow();
  });
});
