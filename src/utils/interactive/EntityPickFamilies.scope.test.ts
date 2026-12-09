import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { frodo, state, type ScopeSkeleton } from '@rockcarver/frodo-lib';
import { Command, Option } from 'commander';
import { registerEntityPickFamilies } from './EntityPickFamilies';
import { familyEntityPicks } from './EntityPickRegistry';

// The entity picks of the `iga scope` command family
// (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md,
// an entity named by -i or -n gets its picker from the framework): which commands
// inherit them, and what the picker offers.

registerEntityPickFamilies();

/** The command `<path...>` with the given options. */
function commandAt(path: string[], ...flags: string[]): Command {
  const root = new Command('frodo');
  let parent = root;
  for (const name of path.slice(0, -1)) {
    const group = new Command(name);
    parent.addCommand(group);
    parent = group;
  }
  const leaf = new Command(path[path.length - 1]);
  for (const flag of flags) leaf.addOption(new Option(flag));
  parent.addCommand(leaf);
  return leaf;
}

const FLAGS = ['-i, --scope-id <scope-id>', '-n, --scope-name <scope-name>'];
const picksOf = (verb: string) =>
  familyEntityPicks(commandAt(['iga', 'scope', verb], ...FLAGS));
const pickNamed = (name: string) => {
  const pick = picksOf('describe').find((p) => p.name === name);
  if (!pick) throw new Error(`no pick ${name}`);
  return pick;
};
const scope = (id: string, name: string, description?: string) =>
  ({ id, name, description }) as unknown as ScopeSkeleton;
const onTenant = (...scopes: ScopeSkeleton[]) => {
  jest.spyOn(state, 'getIsIGA').mockReturnValue(true);
  return jest
    .spyOn(frodo.cloud.iga.scope, 'readScopes')
    .mockResolvedValue(scopes);
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the IGA scope pickers', () => {
  it('belong to delete, describe and export, the id and the name, without a line in the command file', () => {
    for (const verb of ['delete', 'describe', 'export']) {
      expect(picksOf(verb).map((pick) => pick.name)).toEqual([
        'scopeId',
        'scopeName',
      ]);
    }
  });

  it('do not belong to import, whose options name a scope in a file, nor to a command without the options', () => {
    expect(picksOf('import')).toEqual([]);
    expect(
      familyEntityPicks(commandAt(['iga', 'scope', 'list'], '-l, --long'))
    ).toEqual([]);
  });

  it('name what they pick a scope', () => {
    expect(picksOf('delete').map((pick) => pick.kind)).toEqual([
      'scope',
      'scope',
    ]);
  });

  it('list the scopes by id for -i: sorted by id, the name as the label, the id as the value, the description as the description', async () => {
    onTenant(
      scope('s-b', 'Beta', 'the second'),
      scope('s-a', 'Zeta', 'the first'),
      scope('s-c', 'Alpha')
    );
    const pick = pickNamed('scopeId');

    const rows = await pick.load();

    expect(rows.map(pick.label)).toEqual(['Zeta', 'Beta', 'Alpha']);
    expect(rows.map((row) => pick.value?.(row))).toEqual(['s-a', 's-b', 's-c']);
    expect(rows.map((row) => pick.description?.(row))).toEqual([
      'the first',
      'the second',
      undefined,
    ]);
  });

  it('show the id of a scope that has no name, for -i', async () => {
    onTenant(scope('s-a', ''));
    const pick = pickNamed('scopeId');

    expect((await pick.load()).map(pick.label)).toEqual(['s-a']);
  });

  it('list the scopes by name for -n: sorted by name, the name is both the label and what is passed on (no value of its own)', async () => {
    onTenant(
      scope('s-1', 'Beta'),
      scope('s-2', 'Alpha', 'the first'),
      scope('s-3', 'Gamma')
    );
    const pick = pickNamed('scopeName');

    const rows = await pick.load();

    expect(rows.map(pick.label)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(pick.value).toBeUndefined();
    expect(rows.map((row) => pick.description?.(row))).toEqual([
      'the first',
      undefined,
      undefined,
    ]);
  });

  it('offer nothing on a tenant without IGA, without reading scopes, so the command says so itself', async () => {
    jest.spyOn(state, 'getIsIGA').mockReturnValue(false);
    const read = jest.spyOn(frodo.cloud.iga.scope, 'readScopes');

    expect(await pickNamed('scopeId').load()).toEqual([]);
    expect(await pickNamed('scopeName').load()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
});
