import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

const { getEntityPicks } =
  await import('../../src/utils/interactive/EntityPickers.ts');
const { frodo } = await import('@rockcarver/frodo-lib');

/**
 * The pickers of `frodo role delete` (an entity named by -i or -n gets its
 * picker from the framework:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The family of the roles is shared with `role export` and `role import`, so
 * the command gets one pick for each of its two options, both fed by the list of
 * the internal roles that are not system roles, and the list never asks for the
 * system roles: what the picker offers is what the delete accepts. The real
 * flow on a terminal, against a tenant that holds the seven system roles, is in
 * RoleDelete.pty.test.js.
 */
let leaves = [];
const leaf = () =>
  leaves.find((candidate) => fullName(candidate) === 'frodo role delete');
const pickOf = (name) =>
  getEntityPicks(leaf()).filter((pick) => pick.name === name);

beforeAll(async () => {
  leaves = await loadLeafCommands();
});

afterEach(() => {
  jest.restoreAllMocks();
});

const OPERATORS = {
  _id: 'f2c8a1de-6b3a-4a7e-9d51-0c2b7e8a4d13',
  name: 'zion-operators',
  description: 'Operators of Zion',
};
const AUDITORS = {
  _id: '0a7e5b3c-91d2-4c46-8f1b-7d3e2a9c6b54',
  name: 'zion-auditors',
};

describe('the pickers of role delete', () => {
  it('are one for -i and one for -n, and no others', () => {
    expect(getEntityPicks(leaf()).map((pick) => pick.name)).toEqual([
      'roleId',
      'roleName',
    ]);
    expect(pickOf('roleId')).toHaveLength(1);
    expect(pickOf('roleName')).toHaveLength(1);
    expect(pickOf('roleId')[0].kind).toBe('role');
  });

  it.each(['roleId', 'roleName'])(
    'the list of %s is what the library lists as internal roles, sorted by name, and asks for no system role',
    async (option) => {
      jest
        .spyOn(frodo.role, 'readInternalRoles')
        .mockResolvedValue([OPERATORS, AUDITORS]);
      const systemRoles = jest
        .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
        .mockResolvedValue([{ _id: 'openidm-admin', name: 'openidm-admin' }]);

      const pick = pickOf(option)[0];
      const entries = await pick.load();

      expect(entries.map((entry) => pick.label(entry))).toEqual([
        'zion-auditors',
        'zion-operators',
      ]);
      expect(systemRoles).not.toHaveBeenCalled();
    }
  );

  it('-i fills the id that the tenant listed', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue([OPERATORS]);
    const [entry] = await pickOf('roleId')[0].load();
    expect(pickOf('roleId')[0].value(entry)).toBe(OPERATORS._id);
  });

  it('are empty when the tenant has no internal role that is not a system role', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue([]);
    expect(await pickOf('roleId')[0].load()).toEqual([]);
    expect(await pickOf('roleName')[0].load()).toEqual([]);
  });
});
