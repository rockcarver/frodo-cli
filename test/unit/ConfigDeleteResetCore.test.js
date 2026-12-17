import { describe, expect, test } from '@jest/globals';
import {
  fmtPath as toolFmtPath,
  parsePath as toolParsePath,
} from '../../tools/baseline/baseline-leakscan.mjs';
import { diffLeaves } from '../../tools/baseline/baseline-redact.mjs';
import {
  DESCRIPTOR_POLLUTION,
  runWithEachMemberPolluted,
  withPollution,
} from '../utils/ObjectPrototypePollution.js';

const {
  differingPaths,
  fmtPath,
  inspectRow,
  ownItems,
  ownMembers,
  parsePath,
  resetTargetOf,
  ResetTargetError,
} = await import('../../src/ops/ConfigDeleteResetCore.ts');

/**
 * The pure core of a reset (src/ops/ConfigDeleteResetCore.ts): the target that a settings object is returned to, the key
 * paths that differ, the syntax of a key path. Every value here is synthetic. The hostile classes are tested at every
 * site that reads data from outside: own properties only (a polluted Object.prototype changes nothing), a revoked Proxy, a
 * getter, a sparse list, too much nesting, and text that must not come back in a message.
 */

const row = (overrides = {}) => ({
  type: 'kba',
  scope: 'global',
  default: { a: 1, nested: { x: 'default-x' } },
  keep: [],
  ...overrides,
});
const shared = (overrides = {}) =>
  row({ type: 'password-policy', scope: 'realm', ...overrides });

/** Runs `fn` and returns the ResetTargetError it throws, and fails if it throws nothing else. */
function refusal(fn) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ResetTargetError);
    return error;
  }
  throw new Error('nothing was refused');
}

/** An error says one of the fixed texts, and none of the words of what was given. */
function expectFixed(error, reason, ...planted) {
  expect(error.reason).toBe(reason);
  expect(error.message).toBe(new ResetTargetError(reason).message);
  for (const word of planted) expect(error.message).not.toContain(word);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const nested = (depth, leaf = 'leaf') => {
  let value = leaf;
  for (let i = 0; i < depth; i++) value = { a: value };
  return value;
};

describe('the syntax of a key path is the one of the baseline tools', () => {
  const SEGMENTS = [
    ['a'],
    ['a', 'b'],
    ['a.b'],
    ['a\\b'],
    ['a\\.b'],
    ['0', '1', '2'],
    ['__proto__'],
    ['a', '__proto__'],
    [''],
    ['', ''],
    ['a', ''],
    ['é', '日本語', '😀'],
    ['x\u0000y', 'tab\there'],
    ['.', '..', '\\'],
    ['a.', '.b'],
    ['constructor', 'toString'],
    ['*'],
    ['{realm}', 'x-{realm}'],
  ];
  const TEXTS = [
    '',
    'a',
    'a.b',
    'a\\.b',
    'a\\',
    '\\',
    '\\\\',
    'a..b',
    '.a',
    'a.',
    '__proto__',
    '0.1.2',
    'ü.😀',
    'a\\\\.b',
    'a\\b',
    '*',
    'a.*.b',
  ];

  test.each(SEGMENTS)('fmtPath writes %j as the tool does', (...segments) => {
    expect(fmtPath(segments)).toBe(toolFmtPath(segments));
    expect(parsePath(fmtPath(segments))).toEqual(segments);
  });

  test.each(TEXTS)('parsePath reads %j as the tool does', (text) => {
    expect(parsePath(text)).toEqual(toolParsePath(text));
  });
});

describe('resetTargetOf: the target is the default with the kept values put back', () => {
  test('the default is the target when nothing is kept, and what the tenant holds beyond it is replaced', () => {
    const target = resetTargetOf({
      current: {
        a: 99,
        extra: 'only-on-the-tenant',
        nested: { x: 'other', y: 'only-here' },
      },
      row: row(),
    });
    expect(target).toEqual({ a: 1, nested: { x: 'default-x' } });
    expect(Object.keys(target)).toEqual(['a', 'nested']);
  });

  test('a kept path takes its value from what the tenant holds, nested and in a list', () => {
    const target = resetTargetOf({
      current: {
        a: 99,
        nested: { x: 'other', url: 'kept-url' },
        items: [
          { name: 'one', url: 'url-one' },
          { name: 'two', url: 'url-two' },
        ],
        top: { deep: { deeper: [1, 2, 3] } },
      },
      row: row({
        default: {
          a: 1,
          nested: { x: 'default-x' },
          items: [{ name: 'one' }, { name: 'two' }],
        },
        keep: ['items.0.url', 'items.1.url', 'nested.url', 'top.deep.deeper'],
      }),
    });
    expect(target).toEqual({
      a: 1,
      nested: { x: 'default-x', url: 'kept-url' },
      items: [
        { name: 'one', url: 'url-one' },
        { name: 'two', url: 'url-two' },
      ],
      top: { deep: { deeper: [1, 2, 3] } },
    });
  });

  test('a kept path that the tenant lacks stays absent, and so does one that leads through a value that holds nothing', () => {
    const target = resetTargetOf({
      current: { a: 1, scalar: 'text' },
      row: row({
        default: { a: 1, nested: { x: 'default-x' }, list: [] },
        keep: ['gone', 'list.0.url', 'nested.url', 'scalar.below'],
      }),
    });
    expect(target).toEqual({ a: 1, nested: { x: 'default-x' }, list: [] });
    expect(Object.hasOwn(target, 'gone')).toBe(false);
  });

  test('a kept item of a list that the default holds goes back, and a gap in the list cannot be filled', () => {
    expect(
      resetTargetOf({
        current: { list: [{ url: 'u0', other: 'x' }, { url: 'u1' }] },
        row: row({ default: { list: [] }, keep: ['list.0.url'] }),
      })
    ).toEqual({ list: [{ url: 'u0' }] });
    // item 2 of a list that holds none: the items 0 and 1 are missing
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: { list: [{ url: 'u0' }, { url: 'u1' }, { url: 'u2' }] },
          row: row({ default: { list: [] }, keep: ['list.2.url'] }),
        })
      ),
      'restore'
    );
  });

  test('a keep path through a list that the default lacks is a row that is refused, whatever the tenant holds', () => {
    for (const current of [{}, { list: [{ url: 'u0' }] }, { list: 'text' }]) {
      expectFixed(
        refusal(() =>
          resetTargetOf({
            current,
            row: row({ default: {}, keep: ['list.0.url'] }),
          })
        ),
        'row'
      );
    }
  });

  test('items of a list go back in the order of their numbers, not the order of the text', () => {
    // 12 items: in ordinal order `list.10` comes before `list.2`
    const items = Array.from({ length: 12 }, (_, i) => ({ url: `u${i}` }));
    const keep = items.map((_, i) => `list.${i}.url`).sort();
    expect(keep.indexOf('list.10.url')).toBeLessThan(
      keep.indexOf('list.2.url')
    );
    const target = resetTargetOf({
      current: { list: items.map((item) => ({ ...item, extra: 1 })) },
      row: row({ default: { list: [] }, keep }),
    });
    expect(target).toEqual({ list: items });
    // and the same when the default holds the first items
    expect(
      resetTargetOf({
        current: { list: items.map((item) => ({ ...item, extra: 1 })) },
        row: row({ default: { list: [{ id: 'd0' }, { id: 'd1' }] }, keep }),
      })
    ).toEqual({
      list: items.map((item, i) => (i < 2 ? { id: `d${i}`, ...item } : item)),
    });
  });

  test.each([
    ['01', 'a leading zero'],
    ['1e0', 'an exponent'],
    ['+1', 'a sign'],
    ['-0', 'a minus zero'],
    ['0x1', 'hexadecimal'],
    ['1.0', 'a fraction (escaped dot)'],
  ])(
    '%s (%s) is not the index of a list item, but is a key of an object',
    (spelling) => {
      const keySegment = spelling.replaceAll('.', '\\.');
      const rowOf = (defaults) =>
        row({ default: defaults, keep: [`l.${keySegment}.url`] });
      const list = [{ id: 'a' }, { id: 'b' }];
      const tenantList = [{ url: 'u0' }, { url: 'u1' }];
      // in a list: nothing is there, so nothing goes back, and no stray property is made
      const target = resetTargetOf({
        current: { l: tenantList },
        row: rowOf({ l: list }),
      });
      expect(target).toEqual({ l: [{ id: 'a' }, { id: 'b' }] });
      expect(Object.keys(target.l)).toEqual(['0', '1']);
      // in an object: it is a key, and it goes back
      expect(
        resetTargetOf({
          current: { l: { [spelling]: { url: 'kept' } } },
          row: rowOf({ l: {} }),
        })
      ).toEqual({ l: { [spelling]: { url: 'kept' } } });
    }
  );

  test('a keep path that meets a text of the default only once the realm is put in is refused', () => {
    // `{realm}.y` with the realm `a` is `a.y`, and the default holds the text `a`: the row alone cannot tell
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: {},
          row: shared({ default: { a: 'text' }, keep: ['{realm}.y'] }),
          realm: 'a',
        })
      ),
      'restore'
    );
    expect(
      resetTargetOf({
        current: { b: { y: 1 } },
        row: shared({ default: { a: 'text' }, keep: ['{realm}.y'] }),
        realm: 'b',
      })
    ).toEqual({ a: 'text', b: { y: 1 } });
  });

  test('a kept value wins over the way the default is shaped only where the shapes agree', () => {
    // the tenant holds a list where the default holds an object, at the place a kept path goes through
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: { box: [{ url: 'u' }] },
          row: row({ default: { box: { x: 1 } }, keep: ['box.0.url'] }),
        })
      ),
      'restore'
    );
  });

  test('the same value for the same inputs, and for its own result (idempotent)', () => {
    const input = {
      current: { a: 5, nested: { url: 'kept-url', y: 2 }, extra: true },
      row: row({ keep: ['nested.url'] }),
    };
    const first = resetTargetOf(input);
    expect(resetTargetOf(input)).toEqual(first);
    expect(resetTargetOf({ ...input, current: first })).toEqual(first);
    expect(
      differingPaths(first, resetTargetOf({ ...input, current: first }))
    ).toEqual([]);
  });

  test('a new object that shares nothing with the inputs, which are not changed', () => {
    const current = deepFreeze({
      a: 5,
      nested: { url: { deep: ['kept'] } },
    });
    const theRow = deepFreeze(row({ keep: ['nested.url'] }));
    const before = JSON.stringify([current, theRow]);
    const target = resetTargetOf({ current, row: theRow });
    expect(JSON.stringify([current, theRow])).toBe(before);
    expect(target).not.toBe(current);
    expect(target.nested).not.toBe(theRow.default.nested);
    expect(target.nested.url).not.toBe(current.nested.url);
    expect(target.nested.url.deep).not.toBe(current.nested.url.deep);
    // changing the result changes neither input nor a later result
    target.nested.x = 'changed';
    target.nested.url.deep.push('more');
    expect(JSON.stringify([current, theRow])).toBe(before);
    expect(resetTargetOf({ current, row: theRow }).nested.x).toBe('default-x');
  });

  test('a key that is __proto__ in what the tenant holds is data, never a prototype', () => {
    const current = JSON.parse('{"box":{"__proto__":{"polluted":true},"y":1}}');
    const target = resetTargetOf({
      current,
      row: row({ default: {}, keep: ['box'] }),
    });
    expect(Object.hasOwn(target.box, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(target.box)).toBe(Object.prototype);
    expect(target.box.polluted).toBeUndefined();
    expect({}.polluted).toBeUndefined();
  });
});

describe('resetTargetOf: the realm is put into a shared row by split and join, never by a pattern', () => {
  const REALMS = [
    'alpha',
    '$&',
    "$'",
    '$`',
    '$$',
    '$1',
    '{realm}',
    'a{realm}b',
    '(a|b)+',
    '[x]',
    '.*',
    '^$',
    '__proto__',
    'constructor',
    '*',
  ];
  const sharedRow = () =>
    shared({
      default: {
        '{realm}-key': '{realm}/x {realm}',
        plain: 'no token',
        deep: {
          list: ['{realm}', 'a-{realm}-b', 7],
          '{realm}': { v: '{realm}{realm}' },
        },
      },
      keep: ['deep.url-{realm}', 'zone.{realm}'],
    });

  test.each(REALMS)('realm %j', (realm) => {
    const target = resetTargetOf({
      current: {
        deep: { [`url-${realm}`]: 'kept-url' },
        zone: { [realm]: ['kept', 'zone'] },
      },
      row: sharedRow(),
      realm,
    });
    const expected = {};
    Object.defineProperty(expected, `${realm}-key`, {
      value: `${realm}/x ${realm}`,
      enumerable: true,
    });
    expect(target[`${realm}-key`]).toBe(`${realm}/x ${realm}`);
    expect(target.plain).toBe('no token');
    expect(target.deep.list).toEqual([realm, `a-${realm}-b`, 7]);
    expect(Object.hasOwn(target.deep, realm)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(target.deep, realm).value).toEqual({
      v: `${realm}${realm}`,
    });
    // the kept paths are expanded the same way
    expect(target.deep[`url-${realm}`]).toBe('kept-url');
    expect(Object.getOwnPropertyDescriptor(target.zone, realm).value).toEqual([
      'kept',
      'zone',
    ]);
    // no prototype was touched
    expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(target.deep)).toBe(Object.prototype);
    expect({}.kept).toBeUndefined();
  });

  test('a value is expanded once: a realm that holds the token itself does not grow', () => {
    const target = resetTargetOf({
      current: {},
      row: shared({ default: { v: 'x-{realm}-y' } }),
      realm: 'p{realm}q',
    });
    expect(target).toEqual({ v: 'x-p{realm}q-y' });
    // and the result is still a fixed point for its own realm
    expect(
      resetTargetOf({
        current: target,
        row: shared({ default: { v: 'x-{realm}-y' } }),
        realm: 'p{realm}q',
      })
    ).toEqual(target);
  });

  test('two keys that are the same for this realm are refused, not merged', () => {
    const error = refusal(() =>
      resetTargetOf({
        current: {},
        row: shared({ default: { a: 'first', '{realm}': 'second' } }),
        realm: 'a',
      })
    );
    expectFixed(error, 'collision');
    // for another realm they are two keys
    expect(
      resetTargetOf({
        current: {},
        row: shared({ default: { a: 'first', '{realm}': 'second' } }),
        realm: 'b',
      })
    ).toEqual({ a: 'first', b: 'second' });
  });

  test('a keep path that meets the default once the realm is put in is refused', () => {
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: { xalpha: 'tenant' },
          row: shared({ default: { xalpha: 'platform' }, keep: ['x{realm}'] }),
          realm: 'alpha',
        })
      ),
      'restore'
    );
  });

  test('a keep path that goes through a list index only once the realm is put in is refused', () => {
    // fine as a row (the default lacks `l`, and `{realm}` is no index), and a realm named `0` makes it an index
    const theRow = shared({ default: {}, keep: ['l.{realm}.u'] });
    expect(inspectRow(theRow).problems).toEqual([]);
    for (const current of [{}, { l: [{ u: 'x' }] }]) {
      expectFixed(
        refusal(() => resetTargetOf({ current, row: theRow, realm: '0' })),
        'restore'
      );
    }
    const kept = { l: { alpha: { u: 'x' } } };
    expect(
      resetTargetOf({ current: kept, row: theRow, realm: 'alpha' })
    ).toEqual(kept);
  });

  test('the realm must fit the row', () => {
    const globalRow = row();
    const perRealm = shared({ realm: 'alpha' });
    const sharedRow2 = shared();
    const planted = 'planted-realm-word';
    for (const [theRow, realm] of [
      [globalRow, 'alpha'], // a global row has no realm
      [sharedRow2, undefined], // a shared row needs one
      [sharedRow2, ''],
      [sharedRow2, ' alpha'],
      [sharedRow2, 'a/b'],
      [sharedRow2, '..'],
      [sharedRow2, `a${planted}\u0000`],
      [sharedRow2, `a${planted}\u202e`],
      [sharedRow2, 'a'.repeat(256)],
      [sharedRow2, 5],
      [sharedRow2, { toString: () => 'alpha' }],
      [sharedRow2, Object('alpha')],
      [perRealm, undefined],
      [perRealm, 'bravo'],
    ]) {
      expectFixed(
        refusal(() => resetTargetOf({ current: {}, row: theRow, realm })),
        'realm',
        planted
      );
    }
    expect(
      resetTargetOf({ current: {}, row: perRealm, realm: 'alpha' })
    ).toEqual(perRealm.default);
    expect(
      resetTargetOf({ current: {}, row: sharedRow2, realm: 'a'.repeat(255) })
    ).toEqual(sharedRow2.default);
  });
});

describe('resetTargetOf: hostile input is refused with a fixed text', () => {
  const PLANTED = 'PLANTED-SECRET-WORD';

  test.each([
    ['null', null],
    ['text', PLANTED],
    ['a number', 5],
    ['a list', [PLANTED]],
    ['undefined', undefined],
    ['a function', () => PLANTED],
    ['a Date', new Date()],
    ['a Map', new Map([[PLANTED, 1]])],
    [
      'a class instance',
      new (class Holder {
        constructor() {
          this[PLANTED] = 1;
        }
      })(),
    ],
    ['a symbol value', { [PLANTED]: Symbol('x') }],
    ['a bigint value', { [PLANTED]: 10n }],
    ['NaN', { [PLANTED]: NaN }],
    ['infinity', { [PLANTED]: Infinity }],
    ['an undefined value', { [PLANTED]: undefined }],
    [
      'a getter',
      {
        get [PLANTED]() {
          throw new Error(PLANTED);
        },
      },
    ],
    [
      'a getter below',
      {
        box: {
          get [PLANTED]() {
            throw new Error(PLANTED);
          },
        },
      },
    ],
    ['a sparse list', { [PLANTED]: new Array(1) }],
    ['a list with a gap', { [PLANTED]: ['a', , 'b'] }],
    ['a huge sparse list', { [PLANTED]: new Array(2 ** 32 - 1) }],
    [
      'a list with a getter',
      {
        [PLANTED]: Object.defineProperty([], '0', {
          get() {
            throw new Error(PLANTED);
          },
          enumerable: true,
        }),
      },
    ],
    ['a Proxy', new Proxy({ [PLANTED]: 1 }, {})],
    ['a Proxy below', { [PLANTED]: new Proxy({}, {}) }],
    ['a Proxy list', { [PLANTED]: new Proxy([1], {}) }],
    ['a nesting of 257 levels', nested(257)],
  ])('current is %s', (_name, current) => {
    expectFixed(
      refusal(() => resetTargetOf({ current, row: row() })),
      'data',
      PLANTED
    );
  });

  test('a revoked Proxy, as current and below it', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const { proxy: listProxy, revoke: revokeList } = Proxy.revocable([], {});
    revokeList();
    for (const current of [
      proxy,
      { box: proxy },
      { box: listProxy },
      listProxy,
    ]) {
      expectFixed(
        refusal(() => resetTargetOf({ current, row: row() })),
        'data'
      );
    }
  });

  test('a nesting of 256 levels is read, one of 257 is not', () => {
    const deepRow = row({ default: {}, keep: ['a'] });
    expect(resetTargetOf({ current: nested(256), row: deepRow }).a).toEqual(
      nested(255)
    );
    expectFixed(
      refusal(() => resetTargetOf({ current: nested(257), row: deepRow })),
      'data'
    );
  });

  test('the options of the call are read from their own properties, and an option that is not plain data is refused', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const input of [
      null,
      'text',
      [],
      proxy,
      new Proxy({ current: {}, row: row() }, {}),
      {
        get current() {
          throw new Error('PLANTED');
        },
        row: row(),
      },
      {
        current: {},
        get row() {
          throw new Error('PLANTED');
        },
      },
      {
        current: {},
        row: row(),
        get realm() {
          throw new Error('PLANTED');
        },
      },
    ]) {
      expectFixed(
        refusal(() => resetTargetOf(input)),
        'data',
        'PLANTED'
      );
    }
  });

  test('a getter is not called, so it cannot answer differently on a second read', () => {
    let reads = 0;
    const current = {
      get a() {
        reads += 1;
        return reads === 1 ? 'first' : 'second';
      },
    };
    const theRow = row({ default: {}, keep: ['a'] });
    expectFixed(
      refusal(() => resetTargetOf({ current, row: theRow })),
      'data'
    );
    expect(reads).toBe(0);
  });

  const revokedProxy = (() => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  })();
  test.each([
    ['null', null],
    ['text', 'text'],
    ['a list', []],
    ['a revoked Proxy', revokedProxy],
    ['a member that a row does not have', row({ 'PLANTED-ROW-WORD': 1 })],
    ['a default that is a list', row({ default: [] })],
    [
      'a __proto__ key in the default',
      row({ default: JSON.parse('{"__proto__":1}') }),
    ],
    [
      'a nested __proto__ key',
      row({ default: JSON.parse('{"box":{"__proto__":{"x":1}}}') }),
    ],
    ['keep that is not in order', row({ keep: ['b', 'a'] })],
    ['a keep entry listed twice', row({ keep: ['a', 'a'] })],
    ['a keep entry that ends in a backslash', row({ keep: ['a\\'] })],
    ['a __proto__ keep entry', row({ keep: ['__proto__'] })],
    ['a __proto__ part of a keep entry', row({ keep: ['a.__proto__'] })],
    ['an empty keep entry', row({ keep: [''] })],
    ['an empty part of a keep entry', row({ keep: ['a..b'] })],
    ['a * keep entry', row({ keep: ['*'] })],
    ['a keep entry that is not text', row({ keep: [5] })],
    ['a sparse keep', row({ keep: new Array(2) })],
    ['a Proxy as keep', row({ keep: new Proxy([], {}) })],
    ['keep that is text', row({ keep: 'a' })],
    ['a scope that is neither', row({ scope: 'tenant' })],
    ['an empty type', row({ type: '' })],
    ['a realm in a global row', row({ realm: 'alpha' })],
    ['the realm token in a global row', row({ default: { v: '{realm}' } })],
    ['a nesting of 257 levels', row({ default: nested(257) })],
    [
      'a getter in the default',
      row({
        default: {
          get a() {
            throw new Error('PLANTED-ROW-WORD');
          },
        },
      }),
    ],
    [
      'a kept path that the default holds',
      row({ keep: ['gone'], default: { gone: 'platform' } }),
    ],
    [
      'a kept path through a value that holds nothing',
      row({ keep: ['a.b'], default: { a: 'scalar' } }),
    ],
  ])(
    'a row with %s is refused here as well, whatever the validator said',
    (_name, bad) => {
      expectFixed(
        refusal(() => resetTargetOf({ current: {}, row: bad })),
        'row',
        'PLANTED-ROW-WORD'
      );
    }
  );

  test('a polluted Object.prototype changes nothing', () => {
    const input = {
      current: { items: [{ url: 'tenant-url' }], extra: 1 },
      row: shared({
        default: { a: 1, items: [{ id: 'one' }] },
        keep: ['absent.below', 'items.0.url'],
      }),
      realm: 'alpha',
    };
    const clean = resetTargetOf(input);
    let setterCalls = 0;
    const polluted = withPollution(
      {
        // a naive lookup would find these in what the tenant holds, or in the row
        absent: { value: { below: 'polluted' }, writable: true },
        realm: { value: 'bravo', writable: true },
        scope: { value: 'global', writable: true },
        keep: { value: ['polluted'], writable: true },
        url: { value: 'polluted-url', writable: true },
        // a naive assignment would call these
        a: {
          set() {
            setterCalls += 1;
          },
          get() {
            return 'polluted-a';
          },
        },
        id: {
          set() {
            setterCalls += 1;
          },
        },
      },
      () => resetTargetOf(input)
    );
    expect(polluted).toEqual(clean);
    expect(setterCalls).toBe(0);
    expect(Object.hasOwn(polluted, 'absent')).toBe(false);
    expect(clean).toEqual({ a: 1, items: [{ id: 'one', url: 'tenant-url' }] });
  });

  test('a prototype pollution of the row members does not give a row a realm or a scope', () => {
    const globalRow = row();
    const result = withPollution(
      {
        realm: { value: 'bravo', writable: true },
        extra: { value: 1, writable: true },
      },
      () => ({
        problems: inspectRow(globalRow).problems,
        target: resetTargetOf({ current: {}, row: globalRow }),
      })
    );
    expect(result.problems).toEqual([]);
    expect(result.target).toEqual(globalRow.default);
  });
});

describe('differingPaths: the key paths at which two objects differ, never a value', () => {
  test('equal values give no path, whatever the order of the keys', () => {
    expect(differingPaths({}, {})).toEqual([]);
    expect(
      differingPaths(
        { a: 1, b: { c: [1, 2], d: null } },
        { b: { d: null, c: [1, 2] }, a: 1 }
      )
    ).toEqual([]);
    // key order inside a nested object does not make two objects differ either
    expect(
      differingPaths({ o: { a: 1, b: 2 } }, { o: { b: 2, a: 1 } })
    ).toEqual([]);
  });

  test('a key on one side only is a path, and so is a scalar that differs', () => {
    expect(differingPaths({ a: 1 }, { a: 1, b: 2 })).toEqual(['b']);
    expect(differingPaths({ a: 1, b: 2 }, { a: 1 })).toEqual(['b']);
    expect(
      differingPaths(
        { a: 1, n: { x: 'one', y: 'same' } },
        { a: 2, n: { x: 'two', y: 'same' } }
      )
    ).toEqual(['a', 'n.x']);
    expect(differingPaths({ a: 1 }, { a: '1' })).toEqual(['a']);
    expect(differingPaths({ a: null }, { a: {} })).toEqual(['a']);
    expect(differingPaths({ a: {} }, { a: [] })).toEqual(['a']);
  });

  test('a list is compared by index, and a list of scalars that differs is one path', () => {
    expect(
      differingPaths({ l: [{ x: 1 }, { x: 2 }] }, { l: [{ x: 1 }, { x: 3 }] })
    ).toEqual(['l.1.x']);
    expect(
      differingPaths(
        { l: [{ x: 1 }, { y: 1 }] },
        { l: [{ x: 1 }, { y: 1, z: 2 }] }
      )
    ).toEqual(['l.1.z']);
    expect(differingPaths({ l: [1, 2, 3] }, { l: [1, 2, 4] })).toEqual(['l']);
    expect(differingPaths({ l: [1, 2] }, { l: [1, 2, 3] })).toEqual(['l']);
    expect(differingPaths({ l: [] }, { l: [{}] })).toEqual(['l']);
    // a scalar that differs makes the list the path, as the tool does it, even next to an object that differs too
    expect(differingPaths({ l: [1, { x: 1 }] }, { l: [2, { x: 2 }] })).toEqual([
      'l',
    ]);
    expect(differingPaths({ l: [{ x: 1 }, 1] }, { l: [{ x: 2 }, 1] })).toEqual([
      'l.0.x',
    ]);
    expect(differingPaths({ l: [{ x: 1 }] }, { l: ['text'] })).toEqual(['l.0']);
  });

  test('a path is written the way the tools write it: a dot or a backslash in a key is escaped', () => {
    expect(
      differingPaths(
        { 'a.b': { 'c\\d': 1 }, '': 1 },
        { 'a.b': { 'c\\d': 2 }, '': 2 }
      )
    ).toEqual(['', 'a\\.b.c\\\\d']);
  });

  test('the paths are sorted in ordinal order, not in the order that the keys or the traversal gave them', () => {
    expect(differingPaths({ b: 1, a: 1, c: 1 }, { c: 2, b: 2, a: 2 })).toEqual([
      'a',
      'b',
      'c',
    ]);
    // 'a.x' (a child of a) comes after 'a-' in ordinal order, although the key a comes before the key a-
    const current = { 'a-': 1, a: { x: 1 } };
    const target = { 'a-': 2, a: { x: 2 } };
    expect(differingPaths(current, target)).toEqual(['a-', 'a.x']);
    expect(differingPaths(target, current)).toEqual(['a-', 'a.x']);
    // upper case before lower case, and by code unit, never by locale
    expect(
      differingPaths({ b: 1, B: 1, é: 1, z: 1 }, { b: 2, B: 2, é: 2, z: 2 })
    ).toEqual(['B', 'b', 'z', 'é']);
  });

  test('a result holds no value, only key paths', () => {
    const paths = differingPaths(
      {
        secretKeyName: { token: 'PLANTED-VALUE-ONE' },
        l: ['PLANTED-VALUE-TWO'],
      },
      {
        secretKeyName: { token: 'PLANTED-VALUE-THREE' },
        l: ['PLANTED-VALUE-FOUR'],
      }
    );
    expect(paths).toEqual(['l', 'secretKeyName.token']);
    expect(JSON.stringify(paths)).not.toContain('PLANTED-VALUE');
  });

  test('it agrees with diffLeaves of the baseline tools on a corpus', () => {
    const corpus = [
      [{ a: 1 }, { a: 1 }],
      [
        { a: 1, b: 2 },
        { b: 2, a: 3 },
      ],
      [
        { 'a.b': 1, c: { d: [1, 2], e: [{ f: 1 }, { g: [1] }] } },
        { 'a.b': 2, c: { d: [1, 3], e: [{ f: 2 }, { g: [2] }] } },
      ],
      [{ l: [1, { x: 1 }, [2]] }, { l: [1, { x: 2 }, [3]] }],
      [{ l: [[1], [2]] }, { l: [[1], [3]] }],
      [{ o: { p: { q: {} } } }, { o: { p: { q: { r: 1 } } } }],
      [{ n: null }, { n: [] }],
      [
        JSON.parse('{"__proto__":{"x":1},"y":1}'),
        JSON.parse('{"__proto__":{"x":2},"y":1}'),
      ],
      [
        { ü: 1, '😀': 1 },
        { ü: 2, '😀': 1 },
      ],
    ];
    for (const [a, b] of corpus) {
      expect(differingPaths(a, b)).toEqual(
        diffLeaves(a, b).map(toolFmtPath).sort()
      );
    }
  });

  test.each([
    ['null', null],
    ['text', 'PLANTED'],
    ['a list', []],
    ['a Proxy', new Proxy({}, {})],
    [
      'a getter',
      {
        get a() {
          throw new Error('PLANTED');
        },
      },
    ],
    ['a sparse list', { a: new Array(1) }],
    ['a class instance', new Map()],
    ['a nesting of 257 levels', nested(257)],
  ])('%s is refused with a fixed text, on either side', (_name, bad) => {
    expectFixed(
      refusal(() => differingPaths(bad, {})),
      'data',
      'PLANTED'
    );
    expectFixed(
      refusal(() => differingPaths({}, bad)),
      'data',
      'PLANTED'
    );
  });

  test('a revoked Proxy is refused', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expectFixed(
      refusal(() => differingPaths(proxy, {})),
      'data'
    );
    expectFixed(
      refusal(() => differingPaths({ a: proxy }, { a: 1 })),
      'data'
    );
  });

  test('a polluted Object.prototype changes nothing, and an own __proto__ key is a path like any other', () => {
    const current = JSON.parse('{"__proto__":{"x":1},"a":1}');
    const target = JSON.parse('{"__proto__":{"x":2}}');
    const clean = differingPaths(current, target);
    expect(clean).toEqual(['__proto__.x', 'a']);
    const polluted = withPollution(
      { a: { value: 1, writable: true }, b: { value: 2, writable: true } },
      () => differingPaths({ a: 1 }, { a: 1 })
    );
    expect(polluted).toEqual([]);
    expect(
      withPollution({ b: { value: 2, writable: true } }, () =>
        differingPaths({}, {})
      )
    ).toEqual([]);
  });
});

describe('differingPaths: an own __proto__, constructor or toString key on one side only is a path', () => {
  // `key in a` finds these through the prototype of every object, `Object.hasOwn` does not
  test.each([
    ['__proto__ with an empty object', '{"__proto__":{}}'],
    ['__proto__ with an object', '{"__proto__":{"x":1}}'],
    ['__proto__ with a scalar', '{"__proto__":1}'],
    ['constructor', '{"constructor":1}'],
    ['toString', '{"toString":"x"}'],
    ['hasOwnProperty', '{"hasOwnProperty":{}}'],
  ])('%s', (_name, text) => {
    const key = Object.keys(JSON.parse(text))[0];
    // in both directions, at the top and below
    expect(differingPaths(JSON.parse(text), {})).toEqual([key]);
    expect(differingPaths({}, JSON.parse(text))).toEqual([key]);
    expect(differingPaths({ b: 1, ...JSON.parse(text) }, { b: 1 })).toEqual([
      key,
    ]);
    expect(differingPaths({ b: JSON.parse(text) }, { b: {} })).toEqual([
      `b.${key}`,
    ]);
    expect(differingPaths({ b: {} }, { b: JSON.parse(text) })).toEqual([
      `b.${key}`,
    ]);
  });
});

describe('differingPaths: lists with null, brackets and very long keys', () => {
  test('null in a list of scalars is a scalar: the list is one path, as in the tool', () => {
    expect(differingPaths({ l: [null] }, { l: [1] })).toEqual(['l']);
    expect(differingPaths({ l: [1] }, { l: [null] })).toEqual(['l']);
    expect(differingPaths({ l: [null] }, { l: [null] })).toEqual([]);
    expect(
      differingPaths({ l: [null, { x: 1 }] }, { l: [null, { x: 2 }] })
    ).toEqual(['l.1.x']);
    for (const [a, b] of [
      [{ l: [null] }, { l: [1] }],
      [{ l: [null, null] }, { l: [null, 2] }],
    ]) {
      expect(differingPaths(a, b)).toEqual(
        diffLeaves(a, b).map(toolFmtPath).sort()
      );
    }
  });

  test('a key with brackets is one literal key, and so is a key of 5,000 characters, everywhere', () => {
    const long = 'k'.repeat(5000);
    expect(
      differingPaths({ 'a[0]': 1, a: [5] }, { 'a[0]': 2, a: [5] })
    ).toEqual(['a[0]']);
    expect(
      differingPaths({ [long]: { [long]: 1 } }, { [long]: { [long]: 2 } })
    ).toEqual([`${long}.${long}`]);
    expect(differingPaths({ [`${long}.x`]: 1 }, {})).toEqual([`${long}\\.x`]);
    // in the target: the default, the kept path and the restored value
    const row_ = row({
      default: { [long]: 'd', 'b[0]': 'd' },
      keep: ['a[0]', `j${long}.m`],
    });
    const target = resetTargetOf({
      current: {
        'a[0]': 'tenant',
        a: [1],
        ['j' + long]: { m: 'kept' },
        drop: 1,
      },
      row: row_,
    });
    expect(target).toEqual({
      [long]: 'd',
      'b[0]': 'd',
      'a[0]': 'tenant',
      ['j' + long]: { m: 'kept' },
    });
    expect(differingPaths({ [long]: 'd' }, target).length).toBe(3);
  });
});

describe('differingPaths: very many paths', () => {
  // `found.push(...paths)` passes every path as an argument, and an engine refuses about 125,000 of them
  const MANY = 300000;
  const keys = (value) =>
    Object.fromEntries(
      Array.from({ length: MANY }, (_, i) => [`k${i}`, value])
    );
  const items = (value) => Array.from({ length: MANY }, () => ({ x: value }));
  test('300,000 differing keys of one object are 300,000 paths, not a refusal', () => {
    const paths = differingPaths({ o: keys(0) }, { o: keys(1) });
    expect(paths.length).toBe(MANY);
    expect(paths[0]).toBe('o.k0');
  });

  test('300,000 differing keys of the one object in a list are 300,000 paths, not a refusal', () => {
    const paths = differingPaths({ l: [keys(0)] }, { l: [keys(1)] });
    expect(paths.length).toBe(MANY);
    expect(paths[0]).toBe('l.0.k0');
  });

  test('300,000 differing items of a list of objects are 300,000 paths', () => {
    const paths = differingPaths({ l: items(0) }, { l: items(1) });
    expect(paths.length).toBe(MANY);
    expect(paths[0]).toBe('l.0.x');
  });
});

describe('a top-level _rev is not a setting', () => {
  test('differingPaths never reports a _rev at the top, on either side, whatever it holds', () => {
    expect(differingPaths({ _rev: '1', a: 1 }, { a: 1 })).toEqual([]);
    expect(differingPaths({ a: 1 }, { _rev: '1', a: 1 })).toEqual([]);
    expect(differingPaths({ _rev: '1', a: 1 }, { _rev: '2', a: 1 })).toEqual(
      []
    );
    expect(differingPaths({ _rev: { x: 1 } }, { _rev: [1, 2] })).toEqual([]);
    expect(differingPaths({ _rev: '1' }, {})).toEqual([]);
    // the other differences are still found
    expect(
      differingPaths({ _rev: '1', a: 1, b: 1 }, { _rev: '2', a: 2 })
    ).toEqual(['a', 'b']);
  });

  test('a _rev further down is a key like any other', () => {
    expect(differingPaths({ a: { _rev: '1' } }, { a: {} })).toEqual(['a._rev']);
    expect(differingPaths({ a: { _rev: '1' } }, { a: { _rev: '2' } })).toEqual([
      'a._rev',
    ]);
    expect(
      differingPaths({ l: [{ _rev: '1' }] }, { l: [{ _rev: '2' }] })
    ).toEqual(['l.0._rev']);
    expect(
      differingPaths(
        { a: { _rev: '1' }, _rev: 'x' },
        { a: { _rev: '2' }, _rev: 'y' }
      )
    ).toEqual(['a._rev']);
    // a key that only ends in _rev, or holds it, is not the revision
    expect(differingPaths({ _rev2: 1, x_rev: 1 }, {})).toEqual([
      '_rev2',
      'x_rev',
    ]);
  });

  test('a second run is already done: the object a reset wrote, with the _rev that the tenant stamps, differs nowhere', () => {
    const theRow = row({
      default: { a: 1, nested: { x: 'default-x' } },
      keep: ['nested.url'],
    });
    const first = resetTargetOf({
      current: { _rev: '7', nested: { url: 'u' }, junk: 1 },
      row: theRow,
    });
    expect(Object.hasOwn(first, '_rev')).toBe(false);
    // what the tenant holds after the write: the target and a new revision
    const afterWrite = { ...first, _rev: '8' };
    const second = resetTargetOf({ current: afterWrite, row: theRow });
    expect(differingPaths(afterWrite, second)).toEqual([]);
    expect(second).toEqual(first);
  });

  test('the target never has a _rev: not from the tenant, and not from a realm that is called _rev', () => {
    expect(resetTargetOf({ current: { _rev: '7', a: 1 }, row: row() })).toEqual(
      { a: 1, nested: { x: 'default-x' } }
    );
    // a shared row whose key becomes `_rev` once the realm is put in
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: {},
          row: shared({ default: { '{realm}': 1 }, keep: [] }),
          realm: '_rev',
        })
      ),
      'collision'
    );
    // a keep path whose first part becomes `_rev` once the realm is put in
    expectFixed(
      refusal(() =>
        resetTargetOf({
          current: { _rev: { x: 1 } },
          row: shared({ default: { a: 1 }, keep: ['{realm}.x'] }),
          realm: '_rev',
        })
      ),
      'collision'
    );
    // `_rev` in a nested key, or as a part of a name, is nothing special
    expect(
      resetTargetOf({
        current: {},
        row: shared({ default: { '{realm}': { _rev: 1 } }, keep: [] }),
        realm: 'x_rev',
      })
    ).toEqual({ x_rev: { _rev: 1 } });
  });

  test('a row that holds a top-level _rev is refused here as well, whatever the validator said', () => {
    for (const bad of [
      row({ default: { _rev: 'x' } }),
      row({ keep: ['_rev'] }),
      row({ keep: ['_rev.x'] }),
    ]) {
      expectFixed(
        refusal(() => resetTargetOf({ current: {}, row: bad })),
        'row'
      );
    }
    expect(
      inspectRow(
        row({ default: { a: { _rev: 1 } }, keep: ['a.b._rev', 'x._rev'] })
      ).problems
    ).toEqual([]);
  });
});

describe('the work that a hostile value can cause is bounded', () => {
  test('a text of more than 64 Mi characters in what the tenant holds is refused, on either side of differingPaths too', () => {
    const huge = { a: 'x'.repeat(64 * 1024 * 1024) };
    expectFixed(
      refusal(() => resetTargetOf({ current: huge, row: row() })),
      'data'
    );
    expectFixed(
      refusal(() => differingPaths(huge, {})),
      'data'
    );
    expectFixed(
      refusal(() => differingPaths({}, huge)),
      'data'
    );
  });

  test('a text of 5 MiB is fine: the bound is not the one of a row', () => {
    const big = { a: 'x'.repeat(5 * 1024 * 1024) };
    expect(
      resetTargetOf({ current: big, row: row({ default: {}, keep: ['a'] }) })
    ).toEqual(big);
    expect(differingPaths(big, big)).toEqual([]);
  });

  test('a list of more than 4 Mi items is refused before it is walked, and a sparse one with it', () => {
    expect(() => ownItems(new Array(4 * 1024 * 1024 + 1).fill(0))).toThrow();
    expectFixed(
      refusal(() =>
        resetTargetOf({ current: { l: new Array(4294967295) }, row: row() })
      ),
      'data'
    );
    expect(() => ownItems(new Array(4294967295))).toThrow();
  });

  test('a list with a gap is refused, whatever its length', () => {
    for (const length of [1, 2, 10, 1000]) {
      const list = new Array(length).fill(1);
      delete list[length - 1];
      expect(() => ownItems(list)).toThrow();
      expectFixed(
        refusal(() => resetTargetOf({ current: { l: list }, row: row() })),
        'data'
      );
    }
  });
});

describe('a polluted Object.prototype changes nothing, at every reader', () => {
  // everything that needs Object.defineProperty is built before anything is planted
  const accessorObject = {
    get a() {
      return 'PLANTED-ACCESSOR';
    },
  };
  const accessorList = [];
  Object.defineProperty(accessorList, '0', {
    get: () => 'x',
    enumerable: true,
    configurable: true,
  });
  const twoMiBRow = row({ default: { v: 'x'.repeat(2 * 1024 * 1024) } });
  const goodRow = row({
    default: { a: 1, nested: { x: 'd' } },
    keep: ['nested.url'],
  });
  const input = { current: { nested: { url: 'u' }, junk: 1 }, row: goodRow };
  const sharedRow = shared({ default: {}, keep: ['{realm}.u'] });
  const refusedRows = [
    row({ extra: 1 }),
    row({ default: JSON.parse('{"__proto__":{"x":1}}') }),
    row({ keep: ['a..b'] }),
    row({ default: accessorObject }),
    'text',
    null,
  ];

  const run = () => {
    const outcome = (fn) => {
      try {
        return { result: fn() };
      } catch (error) {
        return {
          refused:
            error instanceof ResetTargetError ? error.reason : String(error),
        };
      }
    };
    return {
      members: outcome(() => [...ownMembers({ a: 1, b: { c: 2 } })]),
      accessorMembers: outcome(() => [...ownMembers(accessorObject)]),
      items: outcome(() => ownItems([1, [2]])),
      accessorItems: outcome(() => ownItems(accessorList)),
      row: outcome(() => inspectRow(goodRow).problems),
      twoMiB: outcome(() => inspectRow(twoMiBRow).problems),
      accessorRow: outcome(
        () => inspectRow(row({ default: accessorObject })).problems
      ),
      target: outcome(() => resetTargetOf(input)),
      accessorCurrent: outcome(() =>
        resetTargetOf({ current: accessorObject, row: goodRow })
      ),
      paths: outcome(() =>
        differingPaths({ a: 1, b: { c: 1 } }, { a: 2, b: { c: 1 } })
      ),
      accessorPaths: outcome(() => differingPaths(accessorObject, {})),
      // an input that lacks a member: the planted one is not found
      noCurrent: outcome(() => resetTargetOf({ row: goodRow })),
      noRow: outcome(() => resetTargetOf({ current: {} })),
      sharedTarget: outcome(() =>
        resetTargetOf({
          current: { alpha: { u: 'x' } },
          row: sharedRow,
          realm: 'alpha',
        })
      ),
      // a refused row has its own `row`, which is undefined: a name planted on Object.prototype is never found
      refused: refusedRows.map((bad) => ({
        own: Object.hasOwn(inspectRow(bad), 'row'),
        row: inspectRow(bad).row,
        reset: outcome(() => resetTargetOf({ current: { z: 1 }, row: bad })),
      })),
    };
  };

  test('value, get, set, writable, enumerable, configurable and toJSON give the same answers, and an accessor is still refused', () => {
    const clean = run();
    expect(clean.accessorMembers).toEqual({ refused: expect.any(String) });
    expect(clean.accessorItems).toEqual({ refused: expect.any(String) });
    expect(clean.accessorCurrent).toEqual({ refused: 'data' });
    expect(clean.accessorPaths).toEqual({ refused: 'data' });
    expect(clean.accessorRow.result).toEqual([
      expect.stringContaining('is not plain data'),
    ]);
    expect(clean.twoMiB.result).toEqual(['the row is larger than 1 MiB']);
    expect(clean.row.result).toEqual([]);
    expect(clean.target.result).toEqual({ a: 1, nested: { x: 'd', url: 'u' } });
    for (const [name, property] of Object.entries(DESCRIPTOR_POLLUTION)) {
      expect({ name, ...withPollution({ [name]: property }, run) }).toEqual({
        name,
        ...clean,
      });
    }
  });

  test('no name of a row, of an inspection or of the input, planted hidden or enumerable, changes what is accepted or refused', () => {
    const clean = run();
    expect(clean.sharedTarget.result).toEqual({ alpha: { u: 'x' } });
    expect([clean.noCurrent, clean.noRow]).toEqual([
      { refused: 'data' },
      { refused: 'row' },
    ]);
    for (const refused of clean.refused) {
      expect(refused).toEqual({
        own: true,
        row: undefined,
        reset: { refused: 'row' },
      });
    }
    for (const { name, enumerable, result } of runWithEachMemberPolluted(run)) {
      expect({ name, enumerable, result }).toEqual({
        name,
        enumerable,
        result: clean,
      });
    }
  });

  test('a toJSON that throws does not make a good row a bad one', () => {
    const clean = run();
    const polluted = withPollution(
      {
        toJSON: {
          value() {
            throw new Error('PLANTED-THROW');
          },
          writable: true,
        },
      },
      run
    );
    expect(polluted).toEqual(clean);
  });
});
