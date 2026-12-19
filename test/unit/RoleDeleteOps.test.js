import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * `deleteRoles`, the one function that plans, previews and deletes for `frodo
 * role delete`, with the library mocked: which calls it makes, with what, and
 * what it prints. The library keeps the internal system roles out of
 * `frodo.role.readInternalRoles` and refuses their ids in `deleteInternalRole`;
 * this function must never depend on that for its own promise, which is that it
 * never asks for the delete of one and never deletes by what was typed (a
 * request against a tenant is in RoleDeleteFakeTenant.test.js).
 */
const realConsole = await import('../../src/utils/terminal/Console.ts');
const consoleMocks = Object.fromEntries(
  Object.keys(realConsole).map((key) => [key, jest.fn()])
);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => consoleMocks);
const { printMessage, printError } = consoleMocks;

const { frodo, FrodoError } = await import('@rockcarver/frodo-lib');
const { deleteRoles } = await import('../../src/ops/InternalRoleOps.ts');

const system = (id, extra = {}) => ({
  _id: id,
  name: id,
  privileges: [],
  ...extra,
});
const SYSTEM = [system('openidm-admin'), system('openidm-cert')];
const OPERATORS = {
  _id: 'f2c8a1de-6b3a-4a7e-9d51-0c2b7e8a4d13',
  name: 'zion-operators',
  privileges: [{ path: 'managed/alpha_user' }],
};
const AUDITORS = {
  _id: '0a7e5b3c-91d2-4c46-8f1b-7d3e2a9c6b54',
  name: 'zion-auditors',
  privileges: [],
};

let regular;
let held;
let deleted;

/** Every line that was printed, at any level. */
const printed = () => printMessage.mock.calls.map((call) => call[0]);

beforeEach(() => {
  jest.resetAllMocks();
  regular = jest
    .spyOn(frodo.role, 'readInternalRoles')
    .mockResolvedValue([OPERATORS, AUDITORS]);
  held = jest
    .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
    .mockResolvedValue(SYSTEM);
  deleted = jest
    .spyOn(frodo.role, 'deleteInternalRole')
    .mockResolvedValue({});
  jest.spyOn(frodo.role, 'deleteInternalRoles').mockResolvedValue([]);
  jest.spyOn(frodo.role, 'deleteInternalRoleByName').mockResolvedValue({});
  jest.spyOn(frodo.role, 'readInternalRoleByName').mockResolvedValue({});
  jest.spyOn(frodo.roleSystem, 'deleteInternalSystemRole').mockResolvedValue({});
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** Every call that asked the library to delete something, by any function. */
const deleteCalls = () => [
  ...frodo.role.deleteInternalRole.mock.calls,
  ...frodo.role.deleteInternalRoles.mock.calls,
  ...frodo.role.deleteInternalRoleByName.mock.calls,
  ...frodo.roleSystem.deleteInternalSystemRole.mock.calls,
];

describe('deleteRoles({ all: true })', () => {
  it('deletes each role that the library lists as a role, by the id it listed, one request each, in order', async () => {
    expect(await deleteRoles({ all: true })).toBe(true);
    expect(deleted.mock.calls).toEqual([[OPERATORS._id], [AUDITORS._id]]);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Deleting internal role: zion-operators',
        'Deleting internal role: zion-auditors',
      ])
    );
  });

  it('never asks the library to delete a system role, to delete by name or to delete all: one delete of one id for each role, nothing else', async () => {
    await deleteRoles({ all: true });
    expect(frodo.roleSystem.deleteInternalSystemRole).not.toHaveBeenCalled();
    expect(frodo.role.deleteInternalRoles).not.toHaveBeenCalled();
    expect(frodo.role.deleteInternalRoleByName).not.toHaveBeenCalled();
    expect(deleteCalls()).toHaveLength(2);
  });

  it('says that it keeps each internal system role, by name, and prints no delete line for one', async () => {
    await deleteRoles({ all: true });
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Keeping internal system role: openidm-admin',
        'Keeping internal system role: openidm-cert',
      ])
    );
    expect(printed().join('\n')).not.toMatch(/Deleting internal role: openidm/);
  });

  it('says the same in a dry run, which is the plan of the question: the same lines, and not one delete', async () => {
    expect(await deleteRoles({ all: true }, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual([
      'Keeping internal system role: openidm-admin',
      'Keeping internal system role: openidm-cert',
      'Dry run: Deleting internal role: zion-operators',
      'Dry run: Deleting internal role: zion-auditors',
    ]);
  });

  it('reads the roles once and the system roles once', async () => {
    await deleteRoles({ all: true });
    expect(regular).toHaveBeenCalledTimes(1);
    expect(held).toHaveBeenCalledTimes(1);
  });

  it('a role that has no name is named by its id, in the line and in the summary', async () => {
    regular.mockResolvedValue([{ _id: 'bbbbbbbb-0000-4000-8000-000000000002' }]);
    deleted.mockRejectedValue(new Error('boom'));
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      'Error deleting internal role bbbbbbbb-0000-4000-8000-000000000002'
    );
    expect(printMessage.mock.calls.map((call) => call[0]).join('\n')).toContain(
      '  - bbbbbbbb-0000-4000-8000-000000000002: boom'
    );
  });

  it('only system roles: nothing to delete, still true, and the roles it keeps are named', async () => {
    regular.mockResolvedValue([]);
    expect(await deleteRoles({ all: true })).toBe(true);
    expect(printed()).toEqual([
      'Keeping internal system role: openidm-admin',
      'Keeping internal system role: openidm-cert',
      'No internal roles found to delete.',
    ]);
    // said at the one level that the command says it at: nothing to delete is no warning
    expect(printMessage).toHaveBeenCalledWith('No internal roles found to delete.');
    expect(deleteCalls()).toEqual([]);
  });

  it('a tenant without roles: nothing to delete, true, no Keeping line', async () => {
    regular.mockResolvedValue([]);
    held.mockResolvedValue([]);
    expect(await deleteRoles({ all: true })).toBe(true);
    expect(printed()).toEqual(['No internal roles found to delete.']);
  });

  it('one delete fails: the others are still deleted, the summary names it, false', async () => {
    deleted.mockImplementation(async (id) => {
      if (id === OPERATORS._id) throw new Error('refused by the tenant');
      return {};
    });
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(deleted).toHaveBeenCalledTimes(2);
    const text = printed().join('\n');
    expect(text).toContain('1 of 2 internal roles failed');
    expect(text).toContain('zion-operators: refused by the tenant');
    expect(text).toContain('Deleting internal role: zion-auditors');
  });

  it('--allow-failures forgives the failed delete, and still says so', async () => {
    deleted.mockRejectedValueOnce(new Error('refused by the tenant'));
    expect(await deleteRoles({ all: true }, false, true)).toBe(true);
    expect(deleted).toHaveBeenCalledTimes(2);
    expect(printed().join('\n')).toContain('1 of 2 internal roles failed');
  });

  it('a failed read of the roles: false, nothing deleted, whatever --allow-failures says', async () => {
    regular.mockRejectedValue(new Error('no'));
    expect(await deleteRoles({ all: true }, false, true)).toBe(false);
    expect(printError).toHaveBeenCalledWith(
      expect.any(Error),
      'Error reading internal roles'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('a failed read of the system roles: false and nothing deleted, because what is kept is not known', async () => {
    held.mockRejectedValue(new Error('no'));
    expect(await deleteRoles({ all: true }, false, true)).toBe(false);
    expect(deleteCalls()).toEqual([]);
  });
});

describe('deleteRoles({ roleId })', () => {
  it('deletes the role whose id is exactly that, and no Keeping line', async () => {
    expect(await deleteRoles({ roleId: OPERATORS._id })).toBe(true);
    expect(deleted.mock.calls).toEqual([[OPERATORS._id]]);
    expect(printed().join('\n')).not.toContain('Keeping');
  });

  it('a dry run sends no delete and says which role', async () => {
    expect(await deleteRoles({ roleId: OPERATORS._id }, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual(['Dry run: Deleting internal role: zion-operators']);
  });

  it.each([
    ['openidm-admin'],
    ['OpenIDM-Admin'],
    ['OPENIDM-ADMIN'],
  ])('%s names an internal system role: refused, false, nothing deleted, also in a dry run and with --allow-failures', async (typed) => {
    for (const [dryRun, allowFailures] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      printMessage.mockClear();
      expect(await deleteRoles({ roleId: typed }, dryRun, allowFailures)).toBe(false);
      expect(printMessage).toHaveBeenCalledWith(
        `Internal role '${typed}' is an internal system role and is not deleted by this command.`,
        'error'
      );
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('a role that is not there: false, also in a dry run and with --allow-failures', async () => {
    for (const [dryRun, allowFailures] of [
      [false, false],
      [true, true],
    ]) {
      expect(await deleteRoles({ roleId: 'nope' }, dryRun, allowFailures)).toBe(false);
    }
    expect(printMessage).toHaveBeenCalledWith("Internal role 'nope' not found.", 'error');
    expect(deleteCalls()).toEqual([]);
  });

  it('is matched exactly: the name, a part of the id and another case are not the id', async () => {
    for (const typed of ['zion-operators', OPERATORS._id.slice(0, 8), OPERATORS._id.toUpperCase()]) {
      expect(await deleteRoles({ roleId: typed })).toBe(false);
    }
    expect(deleteCalls()).toEqual([]);
  });

  it('a value of blanks never selects anything: false, nothing read and nothing deleted', async () => {
    expect(await deleteRoles({ roleId: '  ' })).toBe(false);
    expect(regular).not.toHaveBeenCalled();
    expect(deleteCalls()).toEqual([]);
  });

  it('a failed delete of the named role is a failed item: false, true with --allow-failures', async () => {
    deleted.mockRejectedValue(new Error('refused by the tenant'));
    expect(await deleteRoles({ roleId: OPERATORS._id })).toBe(false);
    expect(await deleteRoles({ roleId: OPERATORS._id }, false, true)).toBe(true);
  });
});

describe('deleteRoles({ roleName })', () => {
  it('deletes the role of that exact name by the id it was listed with, not by the name', async () => {
    expect(await deleteRoles({ roleName: 'zion-auditors' })).toBe(true);
    expect(deleted.mock.calls).toEqual([[AUDITORS._id]]);
  });

  it('a dry run sends no delete', async () => {
    expect(await deleteRoles({ roleName: 'zion-auditors' }, true)).toBe(true);
    expect(deleteCalls()).toEqual([]);
    expect(printed()).toEqual(['Dry run: Deleting internal role: zion-auditors']);
  });

  it('is matched exactly: the id, a prefix and another case are not the name', async () => {
    for (const typed of [AUDITORS._id, 'zion-aud', 'ZION-AUDITORS']) {
      expect(await deleteRoles({ roleName: typed })).toBe(false);
    }
    expect(deleteCalls()).toEqual([]);
  });

  it.each([
    ['openidm-admin'],
    ['OpenIDM-Admin'],
  ])('%s is the name of an internal system role: refused in every mode', async (typed) => {
    for (const [dryRun, allowFailures] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      expect(await deleteRoles({ roleName: typed }, dryRun, allowFailures)).toBe(false);
    }
    expect(printMessage).toHaveBeenCalledWith(
      `Internal role '${typed}' is an internal system role and is not deleted by this command.`,
      'error'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('a system role whose name is not its id is refused by either', async () => {
    held.mockResolvedValue([system('openidm-admin', { name: 'Administrators' })]);
    for (const [selector, typed] of [
      [{ roleName: 'Administrators' }, 'Administrators'],
      [{ roleName: 'openidm-admin' }, 'openidm-admin'],
      [{ roleId: 'openidm-admin' }, 'openidm-admin'],
    ]) {
      printMessage.mockClear();
      expect(await deleteRoles(selector)).toBe(false);
      // the refusal, not "not found": the typed text names a system role
      expect(printMessage).toHaveBeenCalledWith(
        `Internal role '${typed}' is an internal system role and is not deleted by this command.`,
        'error'
      );
    }
    // the name of a system role is compared like its id: any case of the ASCII letters
    printMessage.mockClear();
    expect(await deleteRoles({ roleName: 'ADMINISTRATORS' })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(
      "Internal role 'ADMINISTRATORS' is an internal system role and is not deleted by this command.",
      'error'
    );
    // -i is the id: the name of a system role is not its id
    printMessage.mockClear();
    expect(await deleteRoles({ roleId: 'Administrators' })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(
      "Internal role 'Administrators' not found.",
      'error'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('a custom role that is named like a system role is refused by name and reached by its id', async () => {
    const lookalike = { _id: 'cccccccc-0000-4000-8000-000000000003', name: 'openidm-admin' };
    regular.mockResolvedValue([lookalike]);
    expect(await deleteRoles({ roleName: 'openidm-admin' })).toBe(false);
    expect(deleteCalls()).toEqual([]);
    expect(await deleteRoles({ roleId: lookalike._id })).toBe(true);
    expect(deleted.mock.calls).toEqual([[lookalike._id]]);
  });

  it('a name that two roles have deletes nothing and names both ids, also in a dry run', async () => {
    regular.mockResolvedValue([
      OPERATORS,
      { _id: 'dddddddd-0000-4000-8000-000000000004', name: 'zion-operators' },
    ]);
    for (const dryRun of [false, true]) {
      expect(await deleteRoles({ roleName: 'zion-operators' }, dryRun)).toBe(false);
    }
    expect(printMessage).toHaveBeenCalledWith(
      `2 internal roles are named 'zion-operators' (ids: ${OPERATORS._id}, dddddddd-0000-4000-8000-000000000004): nothing is deleted. Delete one of them by its id.`,
      'error'
    );
    expect(deleteCalls()).toEqual([]);
  });

  it('a name that is not there: false', async () => {
    expect(await deleteRoles({ roleName: 'nope' })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith("Internal role 'nope' not found.", 'error');
  });

  it('a value of blanks never selects anything', async () => {
    expect(await deleteRoles({ roleName: ' ' })).toBe(false);
    expect(regular).not.toHaveBeenCalled();
  });
});

describe('what no selector can make deleteRoles do', () => {
  it.each([
    [{ all: true }],
    [{ roleId: OPERATORS._id }],
    [{ roleName: 'zion-operators' }],
    [{ roleId: 'openidm-admin' }],
    [{ roleName: 'openidm-cert' }],
  ])('%j never reaches deleteInternalSystemRole, deleteInternalRoles or deleteInternalRoleByName', async (selector) => {
    for (const dryRun of [false, true]) {
      await deleteRoles(selector, dryRun);
    }
    expect(frodo.roleSystem.deleteInternalSystemRole).not.toHaveBeenCalled();
    expect(frodo.role.deleteInternalRoles).not.toHaveBeenCalled();
    expect(frodo.role.deleteInternalRoleByName).not.toHaveBeenCalled();
    expect(
      deleted.mock.calls.every(([id]) => [OPERATORS._id, AUDITORS._id].includes(id))
    ).toBe(true);
  });
});

describe('spellings of a system id that the library takes for the role', () => {
  // the library leaves these out of its lists and no system function takes them
  const HIDDEN = [
    ['full-width letters', '\uff4f\uff50\uff45\uff4e\uff49\uff44\uff4d-admin'],
    ['another hyphen', 'openidm\u2010admin'],
    ['the Kelvin sign', 'openidm-tas\u212As-manager'],
  ];
  const HINT =
    'A role whose id is another spelling of the id of an internal system role (other letter widths, other dashes, invisible or control characters) counts as that role: it is not listed and this command does not delete it.';

  beforeEach(() => {
    held.mockResolvedValue([
      system('openidm-admin'),
      system('openidm-tasks-manager'),
    ]);
  });

  it.each(HIDDEN)(
    '%s: -i and -n say that no such role is listed and what it may be, never the refusal of a system role, and delete nothing',
    async (_label, typed) => {
      for (const selector of [{ roleId: typed }, { roleName: typed }]) {
        printMessage.mockClear();
        expect(await deleteRoles(selector, false, true)).toBe(false);
        expect(printMessage).toHaveBeenCalledWith(
          `Internal role '${typed}' not found. ${HINT}`,
          'error'
        );
      }
      expect(deleteCalls()).toEqual([]);
    }
  );

  it('the Kelvin sign is not a letter of a system id here either: the comparison is the ASCII one of the library', async () => {
    const typed = 'openidm-tas\u212As-manager';
    expect(await deleteRoles({ roleId: typed })).toBe(false);
    expect(printed().join('\n')).not.toContain('is an internal system role and is not deleted');
  });

  it('the hint is for text that holds a character other than printable ASCII only: a name with a blank in it, or a blank at an end, is just not found', async () => {
    for (const typed of ['nope', 'Zion Operators', ' zion-operators', 'zion-operators ']) {
      printMessage.mockClear();
      expect(await deleteRoles({ roleName: typed })).toBe(false);
      expect(printMessage).toHaveBeenCalledWith(`Internal role '${typed}' not found.`, 'error');
    }
    expect(await deleteRoles({ roleId: 'nope' })).toBe(false);
  });

  it.each([
    ['a control character', 'zion\toperators'],
    ['a zero width space', 'zion\u200boperators'],
    ['a letter with an accent', 'zi\u00f6n-operators'],
  ])('the hint is given for %s', async (_label, typed) => {
    expect(await deleteRoles({ roleName: typed })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(`Internal role '${typed}' not found. ${HINT}`, 'error');
  });
});

describe('a role that the library lists and refuses to delete', () => {
  const REFUSAL_TEXT =
    "Internal role 'openidm-admin' is an internal system role. Use the internal system role functions for this role.";
  const SEMICOLON = { _id: 'openidm-admin;x', name: 'refused-semicolon' };
  const BLANK = { _id: 'openidm-reg ', name: 'refused-blank' };
  const refusal = () =>
    new FrodoError('Error deleting internal role openidm-admin;x', new Error(REFUSAL_TEXT));
  const notOneName = () =>
    new FrodoError('Error deleting internal role openidm-reg ', new Error('The internal role id is not one name'));

  beforeEach(() => {
    regular.mockResolvedValue([OPERATORS, SEMICOLON, BLANK]);
    deleted.mockImplementation(async (id) => {
      if (id === SEMICOLON._id) throw refusal();
      if (id === BLANK._id) throw notOneName();
      return {};
    });
  });

  it('the plan names it, because nothing tells the plan beforehand', async () => {
    expect(await deleteRoles({ all: true }, true)).toBe(true);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting internal role: refused-semicolon',
        'Dry run: Deleting internal role: refused-blank',
      ])
    );
  });

  it('a refusal as a system id is the refusal of a named system role in its effect: the others are still deleted, false', async () => {
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(deleted).toHaveBeenCalledTimes(3);
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Deleting internal role: zion-operators',
        "Internal role 'refused-semicolon' (id 'openidm-admin;x') counts as an internal system role because of its id, and is not deleted by this command.",
      ])
    );
    expect(printed().join('\n')).toContain('1 internal role was refused and not deleted: refused-semicolon. --allow-failures does not apply to that.');
  });

  it('--allow-failures forgives the id that is not one name, and never the refusal as a system id', async () => {
    // the id that is not one name alone: forgiven
    regular.mockResolvedValue([OPERATORS, BLANK]);
    expect(await deleteRoles({ all: true }, false, true)).toBe(true);
    expect(printed().join('\n')).toContain('1 of 2 internal roles failed');
    printMessage.mockClear();
    // with the refusal as a system id: not forgiven, and the summary does not promise exit code 0
    regular.mockResolvedValue([OPERATORS, SEMICOLON, BLANK]);
    expect(await deleteRoles({ all: true }, false, true)).toBe(false);
    expect(printed().join('\n')).not.toContain('The exit code stays 0');
    expect(printed().join('\n')).toContain('--allow-failures does not apply to that.');
  });

  it('named by -i: refused as a system id, false with and without --allow-failures', async () => {
    for (const allowFailures of [false, true]) {
      expect(await deleteRoles({ roleId: SEMICOLON._id }, false, allowFailures)).toBe(false);
    }
    expect(printed().join('\n')).toContain("Internal role 'refused-semicolon' (id 'openidm-admin;x') counts as an internal system role");
  });

  it('only the whole sentence of the library counts: an error that carries a part of it is a failed item, forgiven by --allow-failures', async () => {
    deleted.mockImplementation(async (id) => {
      if (id === SEMICOLON._id) {
        // the phrase is in the message of the outer error and in the inner one, but it is not the sentence of the library
        throw new FrodoError(
          "Error deleting internal role 'x' is an internal system role",
          new Error('the tenant says that it is an internal system role')
        );
      }
      return {};
    });
    regular.mockResolvedValue([OPERATORS, SEMICOLON]);
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(printed().join('\n')).toContain('1 of 2 internal roles failed');
    expect(printed().join('\n')).not.toContain('counts as an internal system role');
    printMessage.mockClear();
    expect(await deleteRoles({ all: true }, false, true)).toBe(true);
    expect(printed().join('\n')).toContain('The exit code stays 0');
  });

  it('a role that has no name is told by its id once: the id is not repeated in brackets', async () => {
    regular.mockResolvedValue([{ _id: 'openidm-admin;x' }]);
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(printMessage).toHaveBeenCalledWith(
      "Internal role 'openidm-admin;x' counts as an internal system role because of its id, and is not deleted by this command.",
      'error'
    );
  });

  it('only the library text of the refusal counts: any other error is a failed item', async () => {
    deleted.mockImplementation(async () => {
      throw new FrodoError('Error deleting internal role x', new Error('Internal role x is somewhat refused'));
    });
    regular.mockResolvedValue([OPERATORS]);
    expect(await deleteRoles({ all: true })).toBe(false);
    expect(await deleteRoles({ all: true }, false, true)).toBe(true);
  });
});

describe('deleteRoles({ all: true }, dryRun, allowFailures, true): only roles whose id is a plain name', () => {
  // each is listed by the tenant; the library refuses some of them (a slash, a `?`, a `%`, a blank at an end) and would
  // send the others (a `;`, a text direction control, an invisible separator)
  const HOSTILE = ['a?b', 'a/b', 'a%zz', ' x', 'a;b', '‮evil', 'a​b', 7];
  const refusals = () =>
    printMessage.mock.calls
      .filter(([text]) =>
        String(text).includes('with an id that is not a plain name')
      )
      .map(([text, type]) => [text, type]);

  beforeEach(() => {
    regular.mockResolvedValue([
      OPERATORS,
      ...HOSTILE.map((id) => ({ _id: id, name: `Role ${String(id)}` })),
      AUDITORS,
    ]);
  });

  it('a run refuses each one before any request, names it, deletes the plain ones, and fails', async () => {
    expect(await deleteRoles({ all: true }, false, false, true)).toBe(false);

    expect(deleted.mock.calls).toEqual([[OPERATORS._id], [AUDITORS._id]]);
    expect(refusals()).toHaveLength(HOSTILE.length);
    expect(refusals()).toContainEqual([
      expect.stringMatching(
        /^Internal role 'a;b' is listed with an id that is not a plain name \(.*\): it is not deleted, and no request was sent for it\.$/
      ),
      'error',
    ]);
    // a text direction control and an invisible separator are named as \uXXXX, never raw
    expect(
      refusals()
        .map(([text]) => text)
        .join('\n')
    ).toContain("'\\u202eevil'");
    expect(
      refusals()
        .map(([text]) => text)
        .join('\n')
    ).toContain("'a\\u200bb'");
    expect(printed().join('\n')).toContain('8 of 10 internal roles failed');
    expect(printed()).toEqual(
      expect.arrayContaining([
        'Deleting internal role: zion-operators',
        'Deleting internal role: zion-auditors',
      ])
    );
  });

  it('a plan says the same and sends no delete: false', async () => {
    expect(await deleteRoles({ all: true }, true, false, true)).toBe(false);
    const planRefusals = refusals();
    printMessage.mockClear();

    expect(deleteCalls()).toEqual([]);
    await deleteRoles({ all: true }, false, false, true);
    expect(planRefusals).toEqual(refusals());
    expect(printed()).not.toContain(
      'Dry run: Deleting internal role: Role a;b'
    );
  });

  it('the plan names the plain roles only, as it names what the run deletes', async () => {
    await deleteRoles({ all: true }, true, false, true);

    expect(printed()).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting internal role: zion-operators',
        'Dry run: Deleting internal role: zion-auditors',
      ])
    );
    expect(
      printed().filter((text) => text.startsWith('Dry run: Deleting'))
    ).toHaveLength(2);
  });

  it('--allow-failures forgives the refusal as it forgives a failed delete, and still sends no request for it', async () => {
    expect(await deleteRoles({ all: true }, false, true, true)).toBe(true);
    expect(deleted.mock.calls).toEqual([[OPERATORS._id], [AUDITORS._id]]);
    expect(printed().join('\n')).toContain('8 of 10 internal roles failed');
  });

  it('without the check, as frodo role delete -a calls it, every listed role reaches the library: the regular command is as it was', async () => {
    await deleteRoles({ all: true });

    expect(deleted.mock.calls.map(([id]) => id)).toEqual([
      OPERATORS._id,
      ...HOSTILE,
      AUDITORS._id,
    ]);
    expect(refusals()).toEqual([]);
  });
});

describe('deleteRoles with the check of a plain name: a name that is very long', () => {
  const LONG = 'n'.repeat(10000);
  const CUT = `${'n'.repeat(128)}...`;

  beforeEach(() => {
    regular.mockResolvedValue([
      { _id: 'plain', name: LONG },
      { _id: `a?${LONG}`, name: 'Hostile' },
    ]);
  });

  it('is cut in the lines of the plan, the run, the refusal and the summary, and the library gets the whole id', async () => {
    await deleteRoles({ all: true }, true, false, true);
    await deleteRoles({ all: true }, false, false, true);

    const lines = printed();
    expect(lines).toContain(`Dry run: Deleting internal role: ${CUT}`);
    expect(lines).toContain(`Deleting internal role: ${CUT}`);
    expect(
      lines.some((line) =>
        line.startsWith(
          `Internal role 'a?${'n'.repeat(126)}...' is listed with an id that is not a plain name`
        )
      )
    ).toBe(true);
    expect(lines.filter((line) => line.length > 700)).toEqual([]);
    expect(deleted.mock.calls).toEqual([['plain']]);
  });

  it('is shown whole by the regular command, which does not set the check', async () => {
    await deleteRoles({ all: true }, true);

    expect(printed()).toContain(`Dry run: Deleting internal role: ${LONG}`);
  });
});

describe('deleteRoles with the check of a plain name: the id of a system role with a `;` after it', () => {
  // the regular command refuses `openidm-admin;x` as the id of an internal system role, which --allow-failures does not
  // forgive; with the check of a plain name it is refused earlier, as an id that is not a plain name, which it does
  // forgive. Nothing is sent for it either way, and a system role is never deleted
  it('is refused as an id that is not a plain name, and no request is sent for it', async () => {
    regular.mockResolvedValue([OPERATORS, { _id: 'openidm-admin;x' }]);

    expect(await deleteRoles({ all: true }, false, false, true)).toBe(false);
    expect(await deleteRoles({ all: true }, false, true, true)).toBe(true);

    expect(deleted.mock.calls).toEqual([[OPERATORS._id], [OPERATORS._id]]);
    expect(printed().join('\n')).toContain(
      "Internal role 'openidm-admin;x' is listed with an id that is not a plain name"
    );
    expect(printed().join('\n')).not.toContain('counts as an internal system role');
  });
});

describe('deleteRoles with the check of a plain name: a plan and a run summarise alike', () => {
  const summaries = () =>
    printed()
      .map((text) => /\d+ of \d+ internal roles? failed/.exec(text)?.[0])
      .filter((text) => text !== undefined);

  beforeEach(() => {
    regular.mockResolvedValue([
      { _id: 'plain', name: 'Plain' },
      { _id: 'a?b', name: 'Question' },
      { _id: 'a;b', name: 'Semicolon' },
      { _id: 'other', name: 'Other' },
    ]);
  });

  it('the plan counts the roles that it would delete as the run counts the roles that it deleted', async () => {
    await deleteRoles({ all: true }, true, false, true);
    const plan = summaries();
    printMessage.mockClear();
    await deleteRoles({ all: true }, false, false, true);
    const run = summaries();

    expect(run).toEqual(['2 of 4 internal roles failed']);
    expect(plan).toEqual(run);
  });

  it('a tree that is refused alone is summarised the same in both', async () => {
    regular.mockResolvedValue([{ _id: 'a?b', name: 'Question' }]);

    await deleteRoles({ all: true }, true, false, true);
    const plan = summaries();
    printMessage.mockClear();
    await deleteRoles({ all: true }, false, false, true);

    expect(summaries()).toHaveLength(1);
    expect(summaries()[0]).toMatch(/^1 of 1 internal roles? failed$/);
    expect(plan).toEqual(summaries());
  });
});

describe('deleteRoles with the check of a plain name: a plain role with a very long id', () => {
  const LONG = 'r'.repeat(300);
  const CUT = `${'r'.repeat(128)}...`;

  beforeEach(() => {
    regular.mockResolvedValue([{ _id: LONG }]);
  });

  it('the request carries the whole id and the lines show it cut, in the run', async () => {
    expect(await deleteRoles({ all: true }, false, false, true)).toBe(true);

    expect(deleted.mock.calls).toEqual([[LONG]]);
    expect(printed()).toContain(`Deleting internal role: ${CUT}`);
    expect(printed().filter((text) => text.includes('r'.repeat(129)))).toEqual([]);
  });

  it('the plan shows it cut and sends nothing', async () => {
    expect(await deleteRoles({ all: true }, true, false, true)).toBe(true);

    expect(deleted.mock.calls).toEqual([]);
    expect(printed()).toContain(`Dry run: Deleting internal role: ${CUT}`);
  });

  it('the regular command shows it whole, as it did', async () => {
    await deleteRoles({ all: true }, false, false);

    expect(deleted.mock.calls).toEqual([[LONG]]);
    expect(printed()).toContain(`Deleting internal role: ${LONG}`);
  });
});

