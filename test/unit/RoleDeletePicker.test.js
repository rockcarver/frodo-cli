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

describe('the -n picker of role delete offers only the names that -n accepts', () => {
  const roleNamed = (id, name) => ({ _id: id, ...(name === undefined ? {} : { name }) });
  const ROLES = [
    OPERATORS,
    roleNamed('t-1', 'zion-twin'),
    roleNamed('t-2', 'zion-twin'),
    roleNamed('c-1', 'OpenIDM-Admin'),
    roleNamed('c-2', 'provisioning'),
    roleNamed('c-3', 'Platform-Provisioning'),
    roleNamed('c-4'),
    roleNamed('c-5', ''),
    AUDITORS,
  ];
  const SYSTEM = [
    { _id: 'openidm-admin', name: 'openidm-admin' },
    { _id: 'platform-provisioning', name: 'Provisioning' },
  ];
  const exportLeaf = () =>
    leaves.find((candidate) => fullName(candidate) === 'frodo role export');

  it('leaves out a name that two roles have, one that a system role has as its name or its id (in any case of the letters), and a role without a name', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue(ROLES);
    const systemRoles = jest
      .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
      .mockResolvedValue(SYSTEM);

    const pick = pickOf('roleName')[0];
    const entries = await pick.loadFor(leaf());

    expect(entries.map((entry) => pick.label(entry))).toEqual([
      'zion-auditors',
      'zion-operators',
    ]);
    expect(systemRoles).toHaveBeenCalledTimes(1);
  });

  it('a single role with an empty name is not offered either, and nor is a single role without a name', async () => {
    for (const odd of [roleNamed('e-1', ''), roleNamed('e-2')]) {
      jest
        .spyOn(frodo.role, 'readInternalRoles')
        .mockResolvedValue([OPERATORS, odd, AUDITORS]);
      jest.spyOn(frodo.roleSystem, 'readInternalSystemRoles').mockResolvedValue(SYSTEM);
      const pick = pickOf('roleName')[0];
      const entries = await pick.loadFor(leaf());
      expect(entries.map((entry) => pick.label(entry))).toEqual([
        'zion-auditors',
        'zion-operators',
      ]);
      jest.restoreAllMocks();
    }
  });

  it('the pick of -i offers all of them, because -i takes any role that is not a system role, and asks for no system role', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue(ROLES);
    const systemRoles = jest
      .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
      .mockResolvedValue(SYSTEM);

    const pick = pickOf('roleId')[0];
    const entries = await pick.load();

    expect(entries).toHaveLength(ROLES.length);
    expect(entries.map((entry) => pick.value(entry))).toContain('c-1');
    expect(systemRoles).not.toHaveBeenCalled();
  });

  it('the pick of -n of role export is not narrowed: it lists what the library lists and asks for no system role', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue(ROLES);
    const systemRoles = jest
      .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
      .mockResolvedValue(SYSTEM);

    const pick = getEntityPicks(exportLeaf()).find(
      (candidate) => candidate.name === 'roleName'
    );
    const entries = await pick.loadFor(exportLeaf());

    expect(entries).toHaveLength(ROLES.length);
    expect(systemRoles).not.toHaveBeenCalled();
  });

  it('a tenant without roles has nothing to offer, and an unreadable list of system roles declines the pick', async () => {
    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue([]);
    jest.spyOn(frodo.roleSystem, 'readInternalSystemRoles').mockResolvedValue([]);
    const pick = pickOf('roleName')[0];
    expect(await pick.loadFor(leaf())).toEqual([]);

    jest.spyOn(frodo.role, 'readInternalRoles').mockResolvedValue(ROLES);
    jest
      .spyOn(frodo.roleSystem, 'readInternalSystemRoles')
      .mockRejectedValue(new Error('no'));
    await expect(pick.loadFor(leaf())).rejects.toThrow('no');
  });
});
