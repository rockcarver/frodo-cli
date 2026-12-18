import { describe, expect, jest, test } from '@jest/globals';

/**
 * `buildConditionFilterTreeOutput` (src/utils/terminal/Console.ts) draws the condition
 * filter of an IGA scope as a tree for `frodo iga scope describe`. A literal on
 * either side of a condition is a value: `false` and `0` are values like any
 * other and are printed, they are not an empty side.
 */

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { utils: {} },
  FrodoError: class FrodoError extends Error {},
  state: {},
}));
// every colour is the text itself
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));

const { buildConditionFilterTreeOutput } = await import(
  '../../src/utils/terminal/Console.ts'
);

const equals = (left, right) => ({ equals: { left, right } });

describe('the literal of a condition', () => {
  test.each([
    [false, 'false'],
    [0, '0'],
    [true, 'true'],
    [1, '1'],
    ['text', 'text'],
  ])('%j is printed as %s', (literal, printed) => {
    expect(
      buildConditionFilterTreeOutput(equals('user.flag', { literal }))
    ).toEqual([`├── user.flag equals ${printed}`]);
  });

  test.each([[''], [null], [undefined]])(
    'an empty literal (%j) is an empty side',
    (literal) => {
      expect(
        buildConditionFilterTreeOutput(equals('user.flag', { literal }))
      ).toEqual(['├── user.flag equals ']);
    }
  );

  test('false and 0 on the left side are printed too', () => {
    expect(
      buildConditionFilterTreeOutput(equals({ literal: false }, { literal: 0 }))
    ).toEqual(['├── false equals 0']);
  });

  test('a path that is not wrapped in a literal is printed as it is, also when it is 0 or false', () => {
    expect(buildConditionFilterTreeOutput(equals('a.b', 0))).toEqual([
      '├── a.b equals 0',
    ]);
    expect(buildConditionFilterTreeOutput(equals('a.b', false))).toEqual([
      '├── a.b equals false',
    ]);
  });
});

describe('the tree', () => {
  test('and / or nest with the branches of the tree', () => {
    const filter = {
      and: [
        equals('user.accountStatus', { literal: 3 }),
        {
          or: [
            { not_equals: { left: 'user.city', right: { literal: 'a' } } },
            equals('catalog.role.glossary.Flag', { literal: false }),
          ],
        },
      ],
    };

    expect(buildConditionFilterTreeOutput(filter)).toEqual([
      'and',
      '├── user.accountStatus equals 3',
      '└── or',
      '    ├── user.city not_equals a',
      '    └── catalog.role.glossary.Flag equals false',
    ]);
  });

  test('a filter with no condition prints nothing', () => {
    expect(buildConditionFilterTreeOutput({})).toEqual([]);
  });

  test('a value that is not an object is printed as it is', () => {
    expect(buildConditionFilterTreeOutput('all')).toEqual(['all']);
  });
});
