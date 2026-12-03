import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * `deleteCirclesOfTrust`, the one function that plans, previews and deletes for
 * `frodo saml cot delete`, with the library mocked: which calls it makes, with
 * what, and what it prints, among it which providers each circle lists. A
 * circle that lists providers is deleted like any other (the library does not
 * refuse it), so the output is where a person learns what the delete does to
 * the federation between them. A request against a tenant is in
 * CircleOfTrustDeleteFakeTenant.test.js.
 */
const realConsole = await import('../../src/utils/Console.ts');
const consoleMocks = Object.fromEntries(
  Object.keys(realConsole).map((key) => [key, jest.fn()])
);
jest.unstable_mockModule('../../src/utils/Console', () => consoleMocks);
const { printMessage, printError } = consoleMocks;

const { frodo } = await import('@rockcarver/frodo-lib');
const { deleteCirclesOfTrust } = await import(
  '../../src/ops/CirclesOfTrustOps.ts'
);

/** What the plan and the dry run say once, when a circle that they show lists providers. */
const NOTE =
  'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.';

const MATRIX = {
  _id: 'matrix-circle',
  status: 'active',
  trustedProviders: ['matrix-idp|saml2', 'zion-sp|saml2'],
};
const ZION = {
  _id: 'zion-circle',
  status: 'active',
  trustedProviders: ['zion-sp|saml2'],
};
const EMPTY = { _id: 'empty-circle', status: 'inactive', trustedProviders: [] };

let read;
let removed;

/** Every line that was printed, at any level. */
const printed = () => printMessage.mock.calls.map((call) => call[0]);

beforeEach(() => {
  jest.resetAllMocks();
  // the library lists the circles in the order of the tenant, not sorted
  read = jest
    .spyOn(frodo.saml2.circlesOfTrust, 'readCirclesOfTrust')
    .mockResolvedValue([ZION, EMPTY, MATRIX]);
  removed = jest
    .spyOn(frodo.saml2.circlesOfTrust, 'deleteCircleOfTrust')
    .mockResolvedValue({});
  jest
    .spyOn(frodo.saml2.circlesOfTrust, 'deleteCirclesOfTrust')
    .mockResolvedValue([]);
  jest.spyOn(frodo.saml2.entityProvider, 'deleteSaml2Provider').mockResolvedValue({});
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Every call that asked the library to delete something, by any function. */
const deleteCalls = () => [
  ...frodo.saml2.circlesOfTrust.deleteCircleOfTrust.mock.calls,
  ...frodo.saml2.circlesOfTrust.deleteCirclesOfTrust.mock.calls,
  ...frodo.saml2.entityProvider.deleteSaml2Provider.mock.calls,
];

describe('deleteCirclesOfTrust({ all: true })', () => {
  it('deletes each circle by the id it was listed with, sorted by id, one request each', async () => {
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([
      ['empty-circle'],
      ['matrix-circle'],
      ['zion-circle'],
    ]);
  });

  it('never asks the library to delete all circles at once, nor to delete an entity provider', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(frodo.saml2.circlesOfTrust.deleteCirclesOfTrust).not.toHaveBeenCalled();
    expect(frodo.saml2.entityProvider.deleteSaml2Provider).not.toHaveBeenCalled();
    expect(deleteCalls()).toHaveLength(3);
  });

  it('reads the circles once', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says for each circle which providers it lists, and nothing for a circle that lists none', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(printed()).toEqual([
      'Deleting circle of trust: empty-circle',
      'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
    ]);
  });

  it('a dry run is the plan of the question: the same lines with the same providers, and not one delete', async () => {
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: empty-circle',
      'Dry run: Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      NOTE,
    ]);
  });

  it('says what a circle that lists providers means once, in a dry run only: not in a real delete, and not when no circle shown lists a provider', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(printed()).not.toContain(NOTE);
    printMessage.mockClear();
    read.mockResolvedValue([EMPTY, { _id: 'bare' }]);
    await deleteCirclesOfTrust({ all: true }, true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: bare',
      'Dry run: Deleting circle of trust: empty-circle',
    ]);
    // a dry run of one circle that lists none, among others that do
    printMessage.mockClear();
    read.mockResolvedValue([EMPTY, MATRIX]);
    await deleteCirclesOfTrust({ cotId: 'empty-circle' }, true);
    expect(printed()).toEqual(['Dry run: Deleting circle of trust: empty-circle']);
  });

  it('a circle that lists providers is deleted: nothing refuses it and nothing is said as an error', async () => {
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed).toHaveBeenCalledWith('matrix-circle');
    expect(printMessage.mock.calls.filter((call) => call[1] === 'error')).toEqual([]);
  });

  it('a provider that does not end in |saml2 is shown as the tenant lists it, and a control character is made printable', async () => {
    read.mockResolvedValue([
      {
        _id: 'odd-circle',
        trustedProviders: ['plain-idp|saml2', 'fed-sp|wsfed', 'no-suffix', 'evil\u001b[2Jid|saml2'],
      },
    ]);
    await deleteCirclesOfTrust({ all: true }, true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: odd-circle (trusted providers: plain-idp, fed-sp|wsfed, no-suffix, evil\\u001b[2Jid)',
      NOTE,
    ]);
  });

  it('a circle that the tenant lists without providers, or without the member at all, is deleted without a bracket', async () => {
    read.mockResolvedValue([{ _id: 'bare' }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(printed()).toEqual(['Deleting circle of trust: bare']);
    expect(removed.mock.calls).toEqual([['bare']]);
  });

  it('a tenant without circles: nothing to delete, true, said at the level of a plain message', async () => {
    read.mockResolvedValue([]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(printed()).toEqual(['No circles of trust found to delete.']);
    expect(printMessage).toHaveBeenCalledWith('No circles of trust found to delete.');
    expect(deleteCalls()).toEqual([]);
  });

  it('one delete fails: the others are still deleted, the summary names it, false', async () => {
    removed.mockImplementation(async (id) => {
      if (id === 'matrix-circle') throw new Error('refused by the tenant');
      return {};
    });
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed).toHaveBeenCalledTimes(3);
    const text = printed().join('\n');
    expect(text).toContain('1 of 3 circles of trust failed');
    expect(text).toContain('matrix-circle: refused by the tenant');
    expect(text).toContain('Deleting circle of trust: zion-circle');
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      'Error deleting circle of trust matrix-circle'
    );
  });

  it('every delete fails: all were tried, all are named, false', async () => {
    removed.mockRejectedValue(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed).toHaveBeenCalledTimes(3);
    expect(printed().join('\n')).toContain('3 of 3 circles of trust failed');
  });

  it('--allow-failures forgives the failed delete, and still says so', async () => {
    removed.mockRejectedValueOnce(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(true);
    expect(removed).toHaveBeenCalledTimes(3);
    expect(printed().join('\n')).toContain('1 of 3 circles of trust failed');
  });

  it('a failed read of the circles: false, nothing deleted, whatever --allow-failures says', async () => {
    read.mockRejectedValue(new Error('no'));
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(false);
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      'Error reading circles of trust'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('a dry run with a failed read is a failure too', async () => {
    read.mockRejectedValue(new Error('no'));
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(false);
  });
});

describe('deleteCirclesOfTrust({ cotId })', () => {
  it('deletes the circle whose id is exactly that, by the id it was listed with, and names its providers', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'matrix-circle' })).toBe(true);
    expect(removed.mock.calls).toEqual([['matrix-circle']]);
    expect(printed()).toEqual([
      'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
    ]);
  });

  it('a dry run sends no delete and says which circle and which providers', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'zion-circle' }, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      NOTE,
    ]);
  });

  it('a circle that is not there: false, nothing deleted, also in a dry run and with --allow-failures', async () => {
    for (const [dryRun, allowFailures] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      printMessage.mockClear();
      expect(await deleteCirclesOfTrust({ cotId: 'nope' }, dryRun, allowFailures)).toBe(false);
      expect(printMessage).toHaveBeenCalledWith("Circle of trust 'nope' not found.", 'error');
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('is matched exactly: a prefix, another case and a provider name are not the id', async () => {
    for (const typed of ['matrix', 'MATRIX-CIRCLE', 'matrix-idp', 'matrix-circle ']) {
      expect(await deleteCirclesOfTrust({ cotId: typed })).toBe(false);
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('deletes by the id exactly as the tenant lists it, in the letter case the tenant gave it, for -i and for -a', async () => {
    read.mockResolvedValue([{ _id: 'Zion-Circle-Of-TRUST', trustedProviders: [] }]);
    expect(await deleteCirclesOfTrust({ cotId: 'Zion-Circle-Of-TRUST' })).toBe(true);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['Zion-Circle-Of-TRUST'], ['Zion-Circle-Of-TRUST']]);
  });

  it('a value that is empty or blanks never selects anything: false, nothing read and nothing deleted', async () => {
    for (const typed of ['', '  ', '\t']) {
      printMessage.mockClear();
      expect(await deleteCirclesOfTrust({ cotId: typed })).toBe(false);
      expect(printMessage).toHaveBeenCalledWith(
        'The circle of trust id must not be empty. To delete all circles of trust, name none.',
        'error'
      );
    }
    expect(read).not.toHaveBeenCalled();
    expect(deleteCalls()).toEqual([]);
  });

  it('a failed delete of the named circle is a failed item: false, true with --allow-failures', async () => {
    removed.mockRejectedValue(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ cotId: 'zion-circle' })).toBe(false);
    expect(await deleteCirclesOfTrust({ cotId: 'zion-circle' }, false, true)).toBe(true);
    expect(printed().join('\n')).toContain('1 of 1 circle of trust failed');
  });

  it('a failed read: false, nothing deleted', async () => {
    read.mockRejectedValue(new Error('no'));
    expect(await deleteCirclesOfTrust({ cotId: 'zion-circle' })).toBe(false);
    expect(deleteCalls()).toEqual([]);
  });

  it('an id that is not one name is a failed item of the library, not a request: the others of -a are still deleted', async () => {
    read.mockResolvedValue([{ _id: 'a/b', trustedProviders: [] }, ZION]);
    removed.mockImplementation(async (id) => {
      if (id === 'a/b') throw new Error('The circle of trust id is not one name');
      return {};
    });
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['a/b'], ['zion-circle']]);
    expect(printed().join('\n')).toContain('1 of 2 circles of trust failed');
  });
});
