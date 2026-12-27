import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * `deleteCirclesOfTrust`, the one function that plans, previews and deletes for
 * `frodo saml cot delete`, and `printCirclesOfTrustDeletePlan`, with the library
 * mocked: which calls they make, with what, and what they print, among it which
 * providers each circle lists. A circle that lists providers is not deleted
 * unless `force` is given (a named one is refused, one of a delete of all of
 * them is kept and named, and the run fails), a circle whose providers cannot
 * be read is never deleted, and the output is where a person learns what the
 * delete does to the federation between the providers. A request against a
 * tenant is in CircleOfTrustDeleteFakeTenant.test.js.
 */
const realConsole = await import('../../src/utils/terminal/Console.ts');
const consoleMocks = Object.fromEntries(
  Object.keys(realConsole).map((key) => [key, jest.fn()])
);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => consoleMocks);
const { printMessage, printError } = consoleMocks;

const { frodo, FrodoError } = await import('@rockcarver/frodo-lib');
const { deleteCirclesOfTrust, printCirclesOfTrustDeletePlan } = await import(
  '../../src/ops/CirclesOfTrustOps.ts'
);
const { PLAIN_NAME_RULE, printable } = await import('../../src/utils/PlainName.ts');

/** What a plan, a dry run and a delete of a circle that lists providers say once about what that means. */
const NOTE =
  'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.';
/** What a dry run says once when it keeps a circle that lists providers. */
const HINT =
  'A circle of trust that lists providers that exist is kept. --force deletes one of them, named with -i, and the providers stay.';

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
const ESC = '\u001b[2J';

let read;
let removed;
let stubs;

/** Every line that was printed, at any level. */
const printed = () => printMessage.mock.calls.map((call) => call[0]);
/** The lines that were printed at the level of an error. */
const errors = () =>
  printMessage.mock.calls
    .filter((call) => call[1] === 'error')
    .map((call) => call[0]);

beforeEach(() => {
  jest.resetAllMocks();
  // the library lists the circles in the order of the tenant, not sorted
  read = jest
    .spyOn(frodo.saml2.circlesOfTrust, 'readCirclesOfTrust')
    .mockResolvedValue([ZION, EMPTY, MATRIX]);
  // the SAML entity providers of the realm: the two that the circles list exist
  stubs = jest
    .spyOn(frodo.saml2.entityProvider, 'readSaml2ProviderStubs')
    .mockResolvedValue([
      { entityId: 'matrix-idp' },
      { entityId: 'zion-sp' },
      { entityId: 'unlisted-sp' },
    ]);
  removed = jest
    .spyOn(frodo.saml2.circlesOfTrust, 'deleteCircleOfTrust')
    .mockResolvedValue({});
  jest
    .spyOn(frodo.saml2.circlesOfTrust, 'deleteCirclesOfTrust')
    .mockResolvedValue([]);
  jest
    .spyOn(frodo.saml2.entityProvider, 'deleteSaml2Provider')
    .mockResolvedValue({});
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

describe('deleteCirclesOfTrust({ all: true }) without --force', () => {
  it('deletes the circles that list no provider, by the id they were listed with, one request each, and keeps the others', async () => {
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['empty-circle']]);
  });

  it('says for each circle that is kept which providers it lists, and for each that is deleted that it is deleted', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(printed().slice(0, 3)).toEqual([
      'Keeping circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Keeping circle of trust: zion-circle (trusted providers: zion-sp)',
      'Deleting circle of trust: empty-circle',
    ]);
  });

  it('fails at the end and says which circles were kept and why, as an error, and that --allow-failures does not apply', async () => {
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(errors()).toEqual([
      '2 circles of trust were kept because they list providers that exist: matrix-circle, zion-circle.',
      '-i with --force deletes a circle of trust that lists providers that exist, and the providers stay.',
      '--allow-failures does not apply to a circle that was kept.',
    ]);
  });

  it('--allow-failures does not forgive a circle that was kept', async () => {
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(false);
  });

  it('a single circle that is kept is said in the singular', async () => {
    read.mockResolvedValue([MATRIX, EMPTY]);
    await deleteCirclesOfTrust({ all: true });
    expect(errors()[0]).toBe(
      '1 circle of trust was kept because it lists providers that exist: matrix-circle.'
    );
  });

  it('never asks the library to delete all circles at once, nor to delete an entity provider', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(frodo.saml2.circlesOfTrust.deleteCirclesOfTrust).not.toHaveBeenCalled();
    expect(frodo.saml2.entityProvider.deleteSaml2Provider).not.toHaveBeenCalled();
    expect(deleteCalls()).toHaveLength(1);
  });

  it('reads the circles once', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('says nothing about providers after a delete that deleted no circle that lists providers', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(printed()).not.toContain(NOTE);
  });

  it('a realm whose circles list no provider is deleted whole and succeeds', async () => {
    read.mockResolvedValue([{ _id: 'bare' }, EMPTY].map((one) => ({ trustedProviders: [], ...one })));
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['bare'], ['empty-circle']]);
    expect(printed()).toEqual([
      'Deleting circle of trust: bare',
      'Deleting circle of trust: empty-circle',
    ]);
  });

  it('a circle whose providers cannot be read (no list, or a list that is not a list of texts) is kept, named and never deleted', async () => {
    read.mockResolvedValue([
      { _id: 'bare' },
      { _id: 'odd', trustedProviders: [1, null] },
      { _id: 'text', trustedProviders: 'matrix-idp|saml2' },
      EMPTY,
    ]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['empty-circle']]);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Keeping circle of trust: bare (its providers cannot be read)',
        'Keeping circle of trust: odd (its providers cannot be read)',
        'Keeping circle of trust: text (its providers cannot be read)',
      ])
    );
    expect(errors()[0]).toBe(
      '3 circles of trust were kept because the providers they list cannot be read: bare, odd, text.'
    );
  });

  it('a tenant without circles: nothing to delete, true, said at the level of a plain message', async () => {
    read.mockResolvedValue([]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(printed()).toEqual(['No circles of trust found to delete.']);
    expect(printMessage).toHaveBeenCalledWith('No circles of trust found to delete.');
    expect(deleteCalls()).toEqual([]);
  });

  it('one delete fails: the others are still deleted, the summary names it, false', async () => {
    read.mockResolvedValue([EMPTY, { ...EMPTY, _id: 'a-circle' }, { ...EMPTY, _id: 'z-circle' }]);
    removed.mockImplementation(async (id) => {
      if (id === 'empty-circle') throw new Error('refused by the tenant');
      return {};
    });
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed).toHaveBeenCalledTimes(3);
    const text = printed().join('\n');
    expect(text).toContain('1 of 3 circles of trust failed');
    expect(text).toContain('empty-circle: refused by the tenant');
    expect(text).toContain('Deleting circle of trust: z-circle');
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      'Error deleting circle of trust empty-circle'
    );
  });

  it('every delete fails: all were tried, all are named, false', async () => {
    read.mockResolvedValue([EMPTY, { ...EMPTY, _id: 'a-circle' }]);
    removed.mockRejectedValue(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed).toHaveBeenCalledTimes(2);
    expect(printed().join('\n')).toContain('2 of 2 circles of trust failed');
  });

  it('--allow-failures forgives the failed delete, and still says so, when no circle was kept', async () => {
    read.mockResolvedValue([EMPTY, { ...EMPTY, _id: 'a-circle' }]);
    removed.mockRejectedValueOnce(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(true);
    expect(removed).toHaveBeenCalledTimes(2);
    expect(printed().join('\n')).toContain('1 of 2 circles of trust failed');
  });

  it('a failed delete and a kept circle together: both are said, false, and --allow-failures does not turn it into true', async () => {
    removed.mockRejectedValueOnce(new Error('refused by the tenant'));
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(false);
    const text = printed().join('\n');
    expect(text).toContain('1 of 1 circle of trust failed');
    expect(text).not.toContain('The exit code stays 0');
    expect(text).toContain('2 circles of trust were kept');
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

describe('deleteCirclesOfTrust({ all: true }, dryRun)', () => {
  it('shows what would be deleted and what would be kept and why, sends nothing, and says what --force would do', async () => {
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Dry run: Keeping circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Dry run: Keeping circle of trust: zion-circle (trusted providers: zion-sp)',
      'Dry run: Deleting circle of trust: empty-circle',
      HINT,
    ]);
  });

  it('succeeds when nothing would be kept, and says no hint', async () => {
    read.mockResolvedValue([EMPTY]);
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(true);
    expect(printed()).toEqual(['Dry run: Deleting circle of trust: empty-circle']);
  });

  it('says that a circle whose providers cannot be read is kept, without the hint about --force', async () => {
    read.mockResolvedValue([{ _id: 'bare' }]);
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(false);
    expect(printed()).toEqual([
      'Dry run: Keeping circle of trust: bare (its providers cannot be read)',
    ]);
  });
});

describe('printCirclesOfTrustDeletePlan', () => {
  it('prints the same lines as a dry run of all, and succeeds although circles are kept: the question that follows is about what is deleted', async () => {
    expect(await printCirclesOfTrustDeletePlan()).toBe(true);
    expect(printed()).toEqual([
      'Dry run: Keeping circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Dry run: Keeping circle of trust: zion-circle (trusted providers: zion-sp)',
      'Dry run: Deleting circle of trust: empty-circle',
      HINT,
    ]);
    expect(deleteCalls()).toEqual([]);
  });

  it('fails when the circles cannot be read, so that the question is not asked', async () => {
    read.mockRejectedValue(new Error('no'));
    expect(await printCirclesOfTrustDeletePlan()).toBe(false);
  });

  it('succeeds in a realm without circles', async () => {
    read.mockResolvedValue([]);
    expect(await printCirclesOfTrustDeletePlan()).toBe(true);
  });
});

describe('deleteCirclesOfTrust({ all: true }, dryRun, allowFailures, force)', () => {
  it('deletes every circle, also the ones that list providers, by the listed id, sorted by id; no provider is deleted', async () => {
    expect(await deleteCirclesOfTrust({ all: true }, false, false, true)).toBe(true);
    expect(removed.mock.calls).toEqual([
      ['empty-circle'],
      ['matrix-circle'],
      ['zion-circle'],
    ]);
    expect(frodo.saml2.entityProvider.deleteSaml2Provider).not.toHaveBeenCalled();
  });

  it('says for each circle which providers it lists, and once after the lines what that means', async () => {
    await deleteCirclesOfTrust({ all: true }, false, false, true);
    expect(printed()).toEqual([
      'Deleting circle of trust: empty-circle',
      'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      NOTE,
    ]);
  });

  it('says the same in a dry run, with the lines of a dry run, and sends nothing', async () => {
    expect(await deleteCirclesOfTrust({ all: true }, true, false, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: empty-circle',
      'Dry run: Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      NOTE,
    ]);
  });

  it('a circle whose providers cannot be read is still kept: --force does not delete it', async () => {
    read.mockResolvedValue([{ _id: 'bare' }, MATRIX]);
    expect(await deleteCirclesOfTrust({ all: true }, false, false, true)).toBe(false);
    expect(removed.mock.calls).toEqual([['matrix-circle']]);
    expect(printed()).toContain(
      'Keeping circle of trust: bare (its providers cannot be read)'
    );
  });

  it('the note is not said when the circles that were deleted list no provider', async () => {
    read.mockResolvedValue([EMPTY]);
    await deleteCirclesOfTrust({ all: true }, false, false, true);
    expect(printed()).toEqual(['Deleting circle of trust: empty-circle']);
  });

  it('the note is not said when the only circle that lists providers failed to delete', async () => {
    read.mockResolvedValue([MATRIX]);
    removed.mockRejectedValue(new Error('refused by the tenant'));
    await deleteCirclesOfTrust({ all: true }, false, false, true);
    expect(printed()).not.toContain(NOTE);
  });
});

describe('deleteCirclesOfTrust({ cotId })', () => {
  it('deletes the circle whose id is exactly that when it lists no provider, by the id it was listed with', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' })).toBe(true);
    expect(removed.mock.calls).toEqual([['empty-circle']]);
    expect(printed()).toEqual(['Deleting circle of trust: empty-circle']);
  });

  it('refuses a circle that lists providers: false, nothing deleted, the providers named, --force named, said as an error', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'matrix-circle' })).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(printMessage).toHaveBeenCalledWith(
      "Circle of trust 'matrix-circle' lists providers (matrix-idp, zion-sp), so it is not deleted. --force deletes it anyway: the providers are not deleted, and without the circle there is no federation between them through it.",
      'error'
    );
  });

  it('refuses it also with --allow-failures, which never forgives a refusal', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'matrix-circle' }, false, true)).toBe(false);
    expect(deleteCalls()).toEqual([]);
  });

  it('a dry run of a circle that lists providers says that the delete would be refused and what --force would do, and fails', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'matrix-circle' }, true)).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(
      "Dry run: the delete would be refused. Circle of trust 'matrix-circle' lists providers (matrix-idp, zion-sp), so it is not deleted. --force deletes it anyway: the providers are not deleted, and without the circle there is no federation between them through it.",
      'error'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('with --force it deletes the circle that lists providers, names them in the line, and says once what that means; the providers are not deleted', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'matrix-circle' }, false, false, true)).toBe(true);
    expect(removed.mock.calls).toEqual([['matrix-circle']]);
    expect(printed()).toEqual([
      'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
      NOTE,
    ]);
    expect(frodo.saml2.entityProvider.deleteSaml2Provider).not.toHaveBeenCalled();
  });

  it('a dry run with --force shows that circle as deleted, with the providers and the note, and sends nothing', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'zion-circle' }, true, false, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      NOTE,
    ]);
  });

  it('a dry run of a circle that lists no provider shows it as deleted, without a note', async () => {
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' }, true)).toBe(true);
    expect(printed()).toEqual(['Dry run: Deleting circle of trust: empty-circle']);
  });

  it.each([[false], [true]])(
    'a circle whose providers cannot be read is refused whatever --force says (force: %s), also in a dry run and with --allow-failures',
    async (force) => {
      read.mockResolvedValue([{ _id: 'bare' }]);
      for (const [dryRun, allowFailures] of [
        [false, false],
        [true, false],
        [false, true],
      ]) {
        printMessage.mockClear();
        expect(
          await deleteCirclesOfTrust({ cotId: 'bare' }, dryRun, allowFailures, force)
        ).toBe(false);
        expect(printMessage).toHaveBeenCalledWith(
          `${dryRun ? 'Dry run: the delete would be refused. ' : ''}Circle of trust 'bare' is not deleted: the providers it lists cannot be read, so it is not known whether it lists any. --force does not change that.`,
          'error'
        );
      }
      expect(deleteCalls()).toEqual([]);
    }
  );

  it('a circle that is not there: false, nothing deleted, also in a dry run, with --allow-failures and with --force', async () => {
    for (const [dryRun, allowFailures, force] of [
      [false, false, false],
      [true, false, false],
      [false, true, false],
      [true, true, false],
      [false, false, true],
    ]) {
      printMessage.mockClear();
      expect(
        await deleteCirclesOfTrust({ cotId: 'nope' }, dryRun, allowFailures, force)
      ).toBe(false);
      expect(printMessage).toHaveBeenCalledWith("Circle of trust 'nope' not found.", 'error');
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('is matched exactly: a prefix, another case and a provider name are not the id', async () => {
    for (const typed of ['matrix', 'MATRIX-CIRCLE', 'matrix-idp', 'matrix-circle ']) {
      expect(await deleteCirclesOfTrust({ cotId: typed }, false, false, true)).toBe(false);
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
      expect(await deleteCirclesOfTrust({ cotId: typed }, false, false, true)).toBe(false);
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
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' })).toBe(false);
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' }, false, true)).toBe(true);
    expect(printed().join('\n')).toContain('1 of 1 circle of trust failed');
  });

  it('a failed read: false, nothing deleted', async () => {
    read.mockRejectedValue(new Error('no'));
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' })).toBe(false);
    expect(deleteCalls()).toEqual([]);
  });

  it('an id that is not a plain name is a failed item and no request is sent for it: the others of -a are still deleted', async () => {
    read.mockResolvedValue([{ _id: 'a/b', trustedProviders: [] }, { ...EMPTY, _id: 'zion-circle' }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['zion-circle']]);
    expect(printed().join('\n')).toContain('1 of 2 circles of trust failed');
  });
});

/** The text that the one check of a listed id (`refuseListedId`) prints for a circle of trust, as the siblings print it. */
const refusal = (shown) =>
  `Circle of trust '${shown}' is listed with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`;
const sorted = (list) => [...list].sort();

describe('a listed id that is not a plain name is a failed circle, and no request is sent for it', () => {
  const PLAIN = { ...EMPTY, _id: 'plain' };
  /** Ids that the tenant may list and that name another object than the circle that was listed, or none. */
  const NOT_PLAIN = [
    ['a?b'],
    ['a%zz'],
    ['a%2fb'],
    [' x'],
    ['x '],
    ['a/b'],
    ['a\\b'],
    ['a#b'],
    ['a;b'],
    ['..'],
    ['.'],
    ['a..b'],
    ['a\nb'],
    ['a\u202eb'],
    ['a\u200bb'],
    [''],
    ['  '],
  ];

  it.each(NOT_PLAIN)('%j: nothing is sent for it, the others are deleted, the summary names it, false', async (id) => {
    read.mockResolvedValue([{ _id: id, trustedProviders: [] }, PLAIN]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['plain']]);
    expect(deleteCalls()).toEqual([['plain']]);
    const text = printed().join('\n');
    expect(text).toContain('1 of 2 circles of trust failed');
    expect(text).toContain('its id is not a plain name');
    expect(errors()).toContain(refusal(printable(id)));
    // a refused circle is not said to be deleted
    expect(printed()).not.toContain(`Deleting circle of trust: ${printable(id)}`);
    expect(text).toContain('Deleting circle of trust: plain');
  });

  it('the plan, which is the dry run, says the same and fails, and sends nothing', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: [] }, PLAIN]);
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(false);
    const text = printed().join('\n');
    expect(errors()).toContain(refusal('a?b'));
    expect(text).toContain('Dry run: Deleting circle of trust: plain');
    expect(text).not.toContain('Dry run: Deleting circle of trust: a?b');
    expect(text).toContain('1 of 2 circles of trust failed');
    expect(deleteCalls()).toEqual([]);
  });

  it('the plan of the question names it but is still a plan: the question that follows is about what is deleted', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: [] }, PLAIN]);
    expect(await printCirclesOfTrustDeletePlan()).toBe(true);
    expect(errors()).toContain(refusal('a?b'));
    expect(deleteCalls()).toEqual([]);
  });

  it('--allow-failures forgives it like a failed delete, and still says so, when no circle was kept', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: [] }, PLAIN]);
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(true);
    expect(removed.mock.calls).toEqual([['plain']]);
    const text = printed().join('\n');
    expect(text).toContain('1 of 2 circles of trust failed');
    expect(text).toContain('The exit code stays 0 because --allow-failures was given.');
    expect(await deleteCirclesOfTrust({ all: true }, true, true)).toBe(true);
  });

  it('--allow-failures does not forgive it when a circle was kept: the kept circle is a refusal', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: [] }, PLAIN, MATRIX]);
    expect(await deleteCirclesOfTrust({ all: true }, false, true)).toBe(false);
    expect(removed.mock.calls).toEqual([['plain']]);
    expect(printed().join('\n')).not.toContain('The exit code stays 0');
  });

  it('a circle that lists providers that exist is kept, with the id that it is listed with, and is not refused', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: ['matrix-idp|saml2'] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(printed().join('\n')).toContain('Keeping circle of trust: a?b (trusted providers: matrix-idp)');
  });

  it('the one named by -i is checked too: it is refused, nothing is sent, exit false (true with --allow-failures)', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: [] }]);
    expect(await deleteCirclesOfTrust({ cotId: 'a?b' })).toBe(false);
    expect(await deleteCirclesOfTrust({ cotId: 'a?b' }, true)).toBe(false);
    expect(await deleteCirclesOfTrust({ cotId: 'a?b' }, false, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
  });

  it('--force does not make a refused id sendable', async () => {
    read.mockResolvedValue([{ _id: 'a?b', trustedProviders: ['matrix-idp|saml2'] }]);
    expect(await deleteCirclesOfTrust({ cotId: 'a?b' }, false, false, true)).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(errors()).toContain(refusal('a?b'));
  });

  it('what the tenant lists with a control character is written out in the line and in the summary', async () => {
    read.mockResolvedValue([{ _id: `a${ESC}b`, trustedProviders: [] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    const text = printed().join('\n');
    expect(text).not.toContain(ESC);
    expect(text).toContain("Circle of trust 'a\\u001b[2Jb' is listed with an id that is not a plain name");
    expect(text).toContain('- a\\u001b[2Jb: its id is not a plain name');
  });

  it.each([[7], [null], [undefined], [{}], [['a']]])('an id that is no text (%j) is refused the same way and does not end the run, whichever side of the plain one the tenant lists it', async (id) => {
    for (const listed of [[{ _id: id, trustedProviders: [] }, PLAIN], [PLAIN, { _id: id, trustedProviders: [] }]]) {
      read.mockResolvedValue(listed);
      removed.mockClear();
      printMessage.mockClear();
      expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
      expect(removed.mock.calls).toEqual([['plain']]);
      expect(printed().join('\n')).toContain('1 of 2 circles of trust failed');
    }
  });

  it('a plain name that holds a space, a dollar sign or a non-ASCII letter is sent as listed', async () => {
    const ids = ['with space', '$x', 'z\u00fcrich', 'q\'uote', 'a&b=c', 'a+b', '-lead'];
    read.mockResolvedValue(ids.map((_id) => ({ _id, trustedProviders: [] })));
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(sorted(removed.mock.calls.map(([id]) => id))).toEqual(sorted(ids));
  });
});

describe('only a provider that exists counts: the entity providers of the realm are compared with what a circle lists', () => {
  const STALE = { _id: 'stale-circle', trustedProviders: ['gone-sp|saml2', 'gone-idp|saml2'] };
  const MIXED = { _id: 'mixed-circle', trustedProviders: ['matrix-idp|saml2', 'gone-sp|saml2'] };

  it('a circle that lists only providers that do not exist is deleted without --force, and says which entries are dangling', async () => {
    read.mockResolvedValue([STALE]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['stale-circle']]);
    expect(printed()).toEqual([
      'Deleting circle of trust: stale-circle (trusted providers that do not exist: gone-sp, gone-idp)',
    ]);
    // no provider exists that the delete could take federation away from: no note
    expect(printed()).not.toContain(NOTE);
  });

  it('the same circle named with -i is deleted too, and a dry run shows it as deleted without a note', async () => {
    read.mockResolvedValue([STALE]);
    expect(await deleteCirclesOfTrust({ cotId: 'stale-circle' }, true)).toBe(true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: stale-circle (trusted providers that do not exist: gone-sp, gone-idp)',
    ]);
    expect(deleteCalls()).toEqual([]);
    expect(await deleteCirclesOfTrust({ cotId: 'stale-circle' })).toBe(true);
    expect(removed.mock.calls).toEqual([['stale-circle']]);
  });

  it('a circle that lists a provider that exists and one that does not is kept, and the line names the providers that exist and the entries that do not', async () => {
    read.mockResolvedValue([MIXED, EMPTY]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(removed.mock.calls).toEqual([['empty-circle']]);
    expect(printed()[0]).toBe(
      'Keeping circle of trust: mixed-circle (trusted providers: matrix-idp; trusted providers that do not exist: gone-sp)'
    );
  });

  it('a named circle like that is refused with the providers that exist only, and --force deletes it, names both the providers that exist and the entries that do not, and says the note', async () => {
    read.mockResolvedValue([MIXED]);
    expect(await deleteCirclesOfTrust({ cotId: 'mixed-circle' })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(
      "Circle of trust 'mixed-circle' lists providers (matrix-idp), so it is not deleted. --force deletes it anyway: the providers are not deleted, and without the circle there is no federation between them through it.",
      'error'
    );
    printMessage.mockClear();
    expect(await deleteCirclesOfTrust({ cotId: 'mixed-circle' }, false, false, true)).toBe(true);
    expect(printed()).toEqual([
      'Deleting circle of trust: mixed-circle (trusted providers: matrix-idp; trusted providers that do not exist: gone-sp)',
      NOTE,
    ]);
  });

  it('an entity id is compared exactly: another case is another provider, which does not exist', async () => {
    read.mockResolvedValue([{ _id: 'case-circle', trustedProviders: ['Matrix-IDP|saml2'] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(printed()).toEqual([
      'Deleting circle of trust: case-circle (trusted providers that do not exist: Matrix-IDP)',
    ]);
  });

  it('an entry that is not for a SAML 2.0 entity provider cannot be looked up, so it counts as a provider that exists', async () => {
    read.mockResolvedValue([
      { _id: 'fed-circle', trustedProviders: ['fed-sp|wsfed'] },
      { _id: 'plain-circle', trustedProviders: ['no-suffix'] },
    ]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Keeping circle of trust: fed-circle (trusted providers: fed-sp|wsfed)',
        'Keeping circle of trust: plain-circle (trusted providers: no-suffix)',
      ])
    );
  });

  it('a provider id that is only a |saml2 inside is not an ending: it is looked up as it is', async () => {
    read.mockResolvedValue([{ _id: 'odd-circle', trustedProviders: ['a|saml2|b'] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(printed()[0]).toBe('Keeping circle of trust: odd-circle (trusted providers: a|saml2|b)');
  });

  it('reads the entity providers once, when a selected circle lists anything, also with --force and in a dry run and for the plan', async () => {
    await deleteCirclesOfTrust({ all: true });
    expect(stubs).toHaveBeenCalledTimes(1);
    await deleteCirclesOfTrust({ all: true }, true, false, true);
    await printCirclesOfTrustDeletePlan();
    expect(stubs).toHaveBeenCalledTimes(3);
  });

  it('does not read them when no selected circle lists anything: a realm of circles without providers, or the named circle that lists none', async () => {
    read.mockResolvedValue([EMPTY, { _id: 'bare-list', trustedProviders: [] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    read.mockResolvedValue([EMPTY, MATRIX]);
    expect(await deleteCirclesOfTrust({ cotId: 'empty-circle' })).toBe(true);
    // a circle whose list cannot be read does not make them necessary either
    read.mockResolvedValue([{ _id: 'bare' }]);
    await deleteCirclesOfTrust({ all: true });
    expect(stubs).not.toHaveBeenCalled();
  });

  it.each([
    ['-a', { all: true }, false, false],
    ['-a with --allow-failures', { all: true }, false, true],
    ['-a -d', { all: true }, true, false],
    ['-i', { cotId: 'matrix-circle' }, false, false],
    ['-i -d', { cotId: 'matrix-circle' }, true, false],
  ])('%s: when the entity providers cannot be read no circle is touched and the run fails, with or without --force', async (_name, selector, dryRun, allowFailures) => {
    stubs.mockRejectedValue(new Error('no'));
    for (const force of [false, true]) {
      printMessage.mockClear();
      expect(await deleteCirclesOfTrust(selector, dryRun, allowFailures, force)).toBe(false);
      expect(printError).toHaveBeenCalledWith(expect.any(Error), 'Error reading SAML entity providers');
      expect(errors()).toEqual([
        'No circle of trust is deleted: it is not known which of the providers that the circles list exist.',
      ]);
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('the plan of the question fails then too, so that the question is not asked', async () => {
    stubs.mockRejectedValue(new Error('no'));
    expect(await printCirclesOfTrustDeletePlan()).toBe(false);
  });

  it('circles that list nothing are deleted although the entity providers could not be read: nothing was needed from them', async () => {
    stubs.mockRejectedValue(new Error('no'));
    read.mockResolvedValue([EMPTY]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['empty-circle']]);
  });

  it('a dangling entry with a control character is written without it', async () => {
    read.mockResolvedValue([{ _id: 'esc-circle', trustedProviders: [`gone${ESC}sp|saml2`] }]);
    await deleteCirclesOfTrust({ all: true }, true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: esc-circle (trusted providers that do not exist: gone\\u001b[2Jsp)',
    ]);
  });
});

describe('the entity providers are read once', () => {
  const EXISTS = { _id: 'c-exist', trustedProviders: ['matrix-idp|saml2', 'zion-sp|saml2'] };
  const STALE = { _id: 'c-stale', trustedProviders: ['gone-sp|saml2'] };
  const NOT_AVAILABLE = 'This operation is not available in PingOne Advanced Identity Cloud.';
  /** An error of a request, as the HTTP client throws it. */
  const failed = (status, message) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      name: 'AxiosError',
      response: { status, data: { code: status, message } },
    });
  /** The selectors and flags of every way to run the command, as `[selector, dryRun, allowFailures]`. */
  const RUNS = [
    [{ all: true }, false, false],
    [{ all: true }, true, false],
    [{ all: true }, false, true],
    [{ cotId: 'c-exist' }, false, false],
    [{ cotId: 'c-exist' }, true, false],
    [{ cotId: 'c-stale' }, false, false],
  ];
  let request;

  beforeEach(() => {
    stubs.mockResolvedValue([]);
    // the command asks the realm nothing of its own: a request of its own would go through this
    request = jest.spyOn(frodo.factory, 'generateAmApi');
  });

  it('an empty list is the realm\'s own: circles that list only entries for providers that are not there are deleted, after one read and no other request', async () => {
    read.mockResolvedValue([STALE, EXISTS]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['c-exist'], ['c-stale']]);
    expect(stubs).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    expect(printed()).toEqual([
      'Deleting circle of trust: c-exist (trusted providers that do not exist: matrix-idp, zion-sp)',
      'Deleting circle of trust: c-stale (trusted providers that do not exist: gone-sp)',
    ]);
  });

  it('an empty list is believed in a dry run, for the plan and with --force too, with one read each and no other request', async () => {
    read.mockResolvedValue([STALE, EXISTS]);
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(true);
    expect(await printCirclesOfTrustDeletePlan()).toBe(true);
    expect(await deleteCirclesOfTrust({ cotId: 'c-exist' }, true, false, true)).toBe(true);
    expect(stubs).toHaveBeenCalledTimes(3);
    expect(request).not.toHaveBeenCalled();
    expect(deleteCalls()).toEqual([]);
  });

  /**
   * What the library throws when it cannot say which providers the realm holds: the realm says that SAML is
   * not available (it keeps the answer and carries a code of its own), a request fails, or the answer is not
   * a page of providers or is a page that was cut (a plain error with no code and no cause).
   */
  const REFUSED = [
    ['a 403 that says that SAML is not available (the code OPERATION_NOT_AVAILABLE)', () => new FrodoError('Error reading alpha realm saml2 provider stubs', failed(403, NOT_AVAILABLE), 'OPERATION_NOT_AVAILABLE')],
    ['a 403 without the text of the platform', () => new FrodoError('Error reading alpha realm saml2 provider stubs', failed(403, 'Forbidden'))],
    ['a 404', () => new FrodoError('Error reading alpha realm saml2 provider stubs', failed(404, 'Not Found'))],
    ['a 500', () => new FrodoError('Error reading alpha realm saml2 provider stubs', failed(500, 'boom'))],
    ['a network error', () => new FrodoError('Error reading alpha realm saml2 provider stubs', Object.assign(new Error('socket hang up'), { name: 'AxiosError' }))],
    ['an answer that is not a page of providers', () => new FrodoError('Error reading alpha realm saml2 provider stubs', new FrodoError('The answer is not a page of saml2 entity providers'))],
    ['a page that was cut', () => new FrodoError('Error reading alpha realm saml2 provider stubs', new FrodoError('The answer is a page of saml2 entity providers that was cut: only the first page was read, and more remain'))],
    ['an error that is not the library\'s', () => new TypeError('x is not a function')],
  ];

  it.each(REFUSED)('%s: no circle is touched by -a, -a -d, -a --allow-failures, -i, -i -d, with and without --force, and the plan fails', async (_name, makeError) => {
    const error = makeError();
    stubs.mockRejectedValue(error);
    read.mockResolvedValue([EXISTS, STALE]);
    for (const [selector, dryRun, allowFailures] of RUNS) {
      for (const force of [false, true]) {
        printMessage.mockClear();
        printError.mockClear();
        stubs.mockClear();
        expect(await deleteCirclesOfTrust(selector, dryRun, allowFailures, force)).toBe(false);
        // the error of the library is printed as it is, once, under one label; the realm is not asked again
        expect(printError.mock.calls).toEqual([[error, 'Error reading SAML entity providers']]);
        expect(stubs).toHaveBeenCalledTimes(1);
        expect(errors()).toEqual([
          'No circle of trust is deleted: it is not known which of the providers that the circles list exist.',
        ]);
      }
    }
    expect(deleteCalls()).toEqual([]);
    expect(await printCirclesOfTrustDeletePlan()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('a read that fails is not read again, and is not taken for an empty list that would make every entry dangling', async () => {
    stubs.mockRejectedValueOnce(new FrodoError('Error reading alpha realm saml2 provider stubs', failed(403, NOT_AVAILABLE), 'OPERATION_NOT_AVAILABLE'));
    stubs.mockResolvedValue([]);
    read.mockResolvedValue([EXISTS]);
    expect(await deleteCirclesOfTrust({ cotId: 'c-exist' }, false, false, true)).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(stubs).toHaveBeenCalledTimes(1);
  });

  it('a list that is not empty is read once', async () => {
    stubs.mockResolvedValue([{ entityId: 'zion-sp' }]);
    read.mockResolvedValue([EXISTS]);
    await deleteCirclesOfTrust({ all: true });
    expect(stubs).toHaveBeenCalledTimes(1);
  });

  it('a circle that lists only an entry that is not for a SAML 2.0 provider is kept after one read of the providers: another ending counts as it is', async () => {
    read.mockResolvedValue([{ _id: 'fed-circle', trustedProviders: ['fed-sp|wsfed'] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(stubs).toHaveBeenCalledTimes(1);
  });

  it('a circle that lists nothing is deleted without any read of the entity providers, also when that read would fail: it was never needed', async () => {
    stubs.mockRejectedValue(new Error('no'));
    read.mockResolvedValue([EMPTY, { _id: 'bare-list', trustedProviders: [] }]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(true);
    expect(removed.mock.calls).toEqual([['bare-list'], ['empty-circle']]);
    expect(stubs).not.toHaveBeenCalled();
  });

  it.each([[undefined], [{}], [{ result: [] }], ['text']])(
    'a list that is not a list (%j) is a failed read with a clear message, and no circle is touched',
    async (answer) => {
      stubs.mockResolvedValue(answer);
      read.mockResolvedValue([EXISTS]);
      expect(await deleteCirclesOfTrust({ all: true }, false, false, true)).toBe(false);
      expect(printError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'The answer is not a list of entity providers.' }),
        'Error reading SAML entity providers'
      );
      expect(deleteCalls()).toEqual([]);
    }
  );

  /** Items that are not provider stubs: nothing says which providers the realm holds, so it is not known either. */
  const NOT_STUBS = [
    ['an item that is an empty object', [{}]],
    ['an item without an entityId', [{ _id: 'x', location: 'hosted' }]],
    ['an item whose entityId is a number', [{ entityId: 7 }]],
    ['an item whose entityId is null', [{ entityId: null }]],
    ['an item whose entityId is a list of texts', [{ entityId: ['matrix-idp'] }]],
    ['an item that is null', [null]],
    ['an item that is undefined', [undefined]],
    ['an item that is a list', [['matrix-idp']]],
    ['an item that is a text', ['matrix-idp', 'zion-sp']],
    ['an item that is a number', [7]],
    ['one good item and one that is not a stub', [{ entityId: 'matrix-idp' }, {}]],
    ['one item that is not a stub among good ones', [{ entityId: 'matrix-idp' }, 'zion-sp', { entityId: 'zion-sp' }]],
  ];

  it.each(NOT_STUBS)('%s: the read fails with the same message, whatever is asked, with and without --force, and no circle is touched', async (_name, answer) => {
    stubs.mockResolvedValue(answer);
    read.mockResolvedValue([EXISTS, STALE]);
    for (const [selector, dryRun, allowFailures] of RUNS) {
      for (const force of [false, true]) {
        printMessage.mockClear();
        printError.mockClear();
        stubs.mockClear();
        expect(await deleteCirclesOfTrust(selector, dryRun, allowFailures, force)).toBe(false);
        expect(printError).toHaveBeenCalledTimes(1);
        expect(printError).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'The answer is not a list of entity providers.' }),
          'Error reading SAML entity providers'
        );
        expect(stubs).toHaveBeenCalledTimes(1);
        expect(errors()).toEqual([
          'No circle of trust is deleted: it is not known which of the providers that the circles list exist.',
        ]);
      }
    }
    expect(deleteCalls()).toEqual([]);
    expect(await printCirclesOfTrustDeletePlan()).toBe(false);
  });

  it('a page whose items hold more than the entityId is still a good page: the extra fields are not looked at', async () => {
    stubs.mockResolvedValue([
      { _id: 'x', location: 'hosted', entityId: 'matrix-idp', config: { identityProvider: {} }, extra: [1, 2] },
      { location: 'remote', entityId: 'zion-sp', realm: 'alpha' },
    ]);
    read.mockResolvedValue([EXISTS, STALE]);
    expect(await deleteCirclesOfTrust({ all: true })).toBe(false);
    expect(printError).not.toHaveBeenCalled();
    // the providers that the first circle lists exist: it is kept; the dangling one is deleted
    expect(removed.mock.calls).toEqual([['c-stale']]);
    expect(printed()).toContain('Keeping circle of trust: c-exist (trusted providers: matrix-idp, zion-sp)');
  });
});

describe('entity ids are compared as the tenant lists them, blanks included', () => {
  it('an entry whose id differs from an entity provider only by a blank at an end names another provider', async () => {
    stubs.mockResolvedValue([{ entityId: 'matrix-idp' }, { entityId: 'blank-id ' }]);
    read.mockResolvedValue([
      { _id: 'a-circle', trustedProviders: ['matrix-idp |saml2'] },
      { _id: 'b-circle', trustedProviders: [' matrix-idp|saml2'] },
      { _id: 'c-circle', trustedProviders: ['blank-id |saml2'] },
      { _id: 'd-circle', trustedProviders: ['blank-id|saml2'] },
    ]);
    expect(await deleteCirclesOfTrust({ all: true }, true)).toBe(false);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting circle of trust: a-circle (trusted providers that do not exist: matrix-idp )',
        'Dry run: Deleting circle of trust: b-circle (trusted providers that do not exist:  matrix-idp)',
        'Dry run: Keeping circle of trust: c-circle (trusted providers: blank-id )',
        'Dry run: Deleting circle of trust: d-circle (trusted providers that do not exist: blank-id)',
      ])
    );
  });

  it('an entry with no entity id reads as empty and not as a blank', async () => {
    read.mockResolvedValue([{ _id: 'empty-id', trustedProviders: ['|saml2'] }]);
    await deleteCirclesOfTrust({ all: true }, true);
    expect(printed()[0]).toBe(
      'Dry run: Deleting circle of trust: empty-id (trusted providers that do not exist: (empty entity id))'
    );
  });
});

describe('the refusal says why an entry that is not for a SAML 2.0 provider counts', () => {
  it('names the entries that were not looked up and why, and says nothing of it when every entry was', async () => {
    read.mockResolvedValue([
      { _id: 'fed-circle', trustedProviders: ['fed-sp|wsfed', 'matrix-idp|saml2'] },
      MATRIX,
    ]);
    await deleteCirclesOfTrust({ cotId: 'fed-circle' });
    expect(printMessage).toHaveBeenCalledWith(
      "Circle of trust 'fed-circle' lists providers (fed-sp|wsfed, matrix-idp), so it is not deleted. --force deletes it anyway: the providers are not deleted, and without the circle there is no federation between them through it. An entry that is not for a SAML 2.0 entity provider (fed-sp|wsfed) counts as a provider that exists, because only SAML 2.0 entity providers can be looked up.",
      'error'
    );
    printMessage.mockClear();
    await deleteCirclesOfTrust({ cotId: 'matrix-circle' });
    expect(errors()[0]).not.toContain('only SAML 2.0 entity providers can be looked up');
  });
});

describe('what the tenant gave is written so that it cannot change what a terminal shows', () => {
  const HOSTILE = `bad${ESC}circle`;
  const SHOWN = 'bad\\u001b[2Jcircle';
  // a zero width joiner is part of a name (a plain name), so a circle that is listed with it is deleted, and it is written out
  const JOINED = 'bad\u200dcircle';
  const JOINED_SHOWN = 'bad\\u200dcircle';
  const everything = () => [...printed(), ...printError.mock.calls.map((call) => call[1])];
  const raw = () => everything().filter((text) => String(text).includes('\u001b'));

  it('the id in the line of a plan, a dry run and a delete', async () => {
    read.mockResolvedValue([{ _id: JOINED, trustedProviders: [] }]);
    await deleteCirclesOfTrust({ all: true }, true);
    await deleteCirclesOfTrust({ all: true });
    expect(printed()).toEqual([
      `Dry run: Deleting circle of trust: ${JOINED_SHOWN}`,
      `Deleting circle of trust: ${JOINED_SHOWN}`,
    ]);
    expect(everything().filter((text) => String(text).includes('\u200d'))).toEqual([]);
    // the request carries the id as the tenant listed it
    expect(removed.mock.calls).toEqual([[JOINED]]);
  });

  it('the id in the line of a circle that is kept, in the summary of what was kept and in the refusal of a named one', async () => {
    read.mockResolvedValue([{ _id: HOSTILE, trustedProviders: ['zion-sp|saml2'] }]);
    await deleteCirclesOfTrust({ all: true });
    await deleteCirclesOfTrust({ cotId: HOSTILE });
    expect(printed()).toEqual(
      expect.arrayContaining([
        `Keeping circle of trust: ${SHOWN} (trusted providers: zion-sp)`,
        `1 circle of trust was kept because it lists providers that exist: ${SHOWN}.`,
        expect.stringContaining(`Circle of trust '${SHOWN}' lists providers`),
      ])
    );
    expect(raw()).toEqual([]);
  });

  it('the id in the error line and in the summary of a failed delete', async () => {
    read.mockResolvedValue([{ _id: JOINED, trustedProviders: [] }]);
    removed.mockRejectedValue(new Error('refused by the tenant'));
    await deleteCirclesOfTrust({ all: true });
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      `Error deleting circle of trust ${JOINED_SHOWN}`
    );
    expect(printed().join('\n')).toContain(`1 of 1 circle of trust failed:\n  - ${JOINED_SHOWN}: refused by the tenant`);
    expect(everything().filter((text) => String(text).includes('\u200d'))).toEqual([]);
  });

  it('the id that was typed, in the message of a circle that is not there', async () => {
    await deleteCirclesOfTrust({ cotId: HOSTILE });
    expect(printMessage).toHaveBeenCalledWith(
      `Circle of trust '${SHOWN}' not found.`,
      'error'
    );
    expect(raw()).toEqual([]);
  });

  it('a provider id, of a provider that exists and of an entry that does not', async () => {
    read.mockResolvedValue([{ _id: 'odd-circle', trustedProviders: [`evil${ESC}id|saml2`] }]);
    await deleteCirclesOfTrust({ all: true }, true, false, true);
    stubs.mockResolvedValue([{ entityId: `evil${ESC}id` }]);
    await deleteCirclesOfTrust({ all: true }, true, false, true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: odd-circle (trusted providers that do not exist: evil\\u001b[2Jid)',
      'Dry run: Deleting circle of trust: odd-circle (trusted providers: evil\\u001b[2Jid)',
      NOTE,
    ]);
    expect(raw()).toEqual([]);
  });
});

describe('the providers of a circle, as the line names them', () => {
  it('only a trailing |saml2 is removed: another ending stays, and so does a |saml2 inside the id', async () => {
    // the entity ids that exist: a plain one, and one that holds a |saml2 itself
    stubs.mockResolvedValue([{ entityId: 'plain-idp' }, { entityId: 'c|saml2' }]);
    read.mockResolvedValue([
      {
        _id: 'odd-circle',
        trustedProviders: [
          'plain-idp|saml2',
          'fed-sp|wsfed',
          'no-suffix',
          'a|saml2|b',
          'c|saml2|saml2',
          'e|SAML2',
        ],
      },
    ]);
    await deleteCirclesOfTrust({ all: true }, true, false, true);
    expect(printed()).toEqual([
      'Dry run: Deleting circle of trust: odd-circle (trusted providers: plain-idp, fed-sp|wsfed, no-suffix, a|saml2|b, c|saml2, e|SAML2)',
      NOTE,
    ]);
  });
});
