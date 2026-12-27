import { describe, expect, jest, test } from '@jest/globals';
import { withPollution } from '../utils/ObjectPrototypePollution.js';

/**
 * The helpers of `src/ops/SelectedObjects.ts` read a selection, and what a file holds, as own members: a member that only
 * `Object.prototype` holds names nothing, as for the selector of the library. No row of the tables of the fake tenant can show
 * this, because what `JSON.parse` gives inherits no `_id` and no `name` unless the prototype was changed, so it is pinned here.
 */

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
}));

const { holdsText, withoutClashesOfOthers, withoutNotFound } =
  await import('../../src/ops/SelectedObjects.ts');

/** A property that every object inherits while `withPollution` runs. */
const planted = (value) => ({ value, writable: true, enumerable: true });

const pulled = (findings) => ({
  fileSet: { files: [], ownedFolders: [] },
  findings,
});

describe('holdsText', () => {
  test('is true for an own member that is the text, and false for any other', () => {
    expect(holdsText({ name: 'Zion' }, 'name', 'Zion')).toBe(true);
    expect(holdsText({ name: 'Matrix' }, 'name', 'Zion')).toBe(false);
    expect(holdsText({}, 'name', 'Zion')).toBe(false);
  });

  test.each(['_id', 'name'])(
    'does not read %s from the prototype',
    (member) => {
      const object = {};
      const answer = withPollution({ [member]: planted('Zion') }, () => ({
        inherited: object[member],
        held: holdsText(object, member, 'Zion'),
      }));

      expect(answer).toEqual({ inherited: 'Zion', held: false });
    }
  );
});

describe('a selection by name, while every object inherits an id', () => {
  test('leaves out the finding that no object has the name', () => {
    // the finding holds an `id` of its own that is undefined, so that only the selection could inherit the planted one
    const notFound = {
      kind: 'unreadable',
      id: undefined,
      name: 'Zion',
      message: 'the realm has no object with this name (in the realm alpha)',
    };
    const select = { name: 'Zion' };

    const answer = withPollution({ id: planted('zion-id') }, () =>
      withoutNotFound(pulled([notFound]), select, 'alpha')
    );

    expect(answer.findings).toEqual([]);
  });

  test('keeps the clash of the named object and drops the clash of another one', () => {
    const own = {
      kind: 'collision',
      id: 'alpha/b-id',
      name: 'Zion',
      message: 'another object has the same folder name',
    };
    const other = { ...own, id: 'alpha/c-id', name: 'Matrix' };
    const select = { name: 'Zion' };

    const answer = withPollution({ id: planted('c-id') }, () =>
      withoutClashesOfOthers(pulled([own, other]), select, 'alpha')
    );

    expect(answer.findings).toEqual([own]);
  });
});
