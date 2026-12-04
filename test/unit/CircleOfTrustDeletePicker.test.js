import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

const { getEntityPicks } =
  await import('../../src/utils/interactive/EntityPickers.ts');
const { frodo } = await import('@rockcarver/frodo-lib');

/**
 * The picker of `frodo saml cot delete` (an entity named by -i gets its picker
 * from the framework:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The family of the circles of trust is shared with `saml cot export`, so the
 * command gets the one pick for `-i`, fed by the circles of the realm, sorted
 * by id, and it needs no registration of its own. The real flow on a terminal
 * is in CircleOfTrustDelete.pty.test.js.
 */
let leaves = [];
const leafOf = (name) =>
  leaves.find((candidate) => fullName(candidate) === name);

beforeAll(async () => {
  leaves = await loadLeafCommands();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the picker of saml cot delete', () => {
  it('is one pick, for -i, and no other', () => {
    const picks = getEntityPicks(leafOf('frodo saml cot delete'));
    expect(picks.map((pick) => pick.name)).toEqual(['cotId']);
    expect(picks[0].kind).toBe('circle of trust');
  });

  it('is the pick of saml cot export, and saml cot import still has none', () => {
    expect(
      getEntityPicks(leafOf('frodo saml cot export')).map((pick) => pick.name)
    ).toEqual(['cotId']);
    expect(getEntityPicks(leafOf('frodo saml cot import'))).toEqual([]);
  });

  it('offers the circles of the realm by id, in order, and fills the id that the tenant listed', async () => {
    jest
      .spyOn(frodo.saml2.circlesOfTrust, 'readCirclesOfTrust')
      .mockResolvedValue([
        { _id: 'zion-circle', trustedProviders: [] },
        { _id: 'matrix-circle', trustedProviders: ['matrix-idp|saml2'] },
      ]);
    const [pick] = getEntityPicks(leafOf('frodo saml cot delete'));
    const entries = await pick.load();
    expect(entries.map((entry) => pick.label(entry))).toEqual([
      'matrix-circle',
      'zion-circle',
    ]);
    // the value that reaches the command is the id as listed, which the label shows as it is
    expect(pick.value?.(entries[0]) ?? pick.label(entries[0])).toBe('matrix-circle');
  });

  it('is empty when the realm has no circle of trust', async () => {
    jest.spyOn(frodo.saml2.circlesOfTrust, 'readCirclesOfTrust').mockResolvedValue([]);
    const [pick] = getEntityPicks(leafOf('frodo saml cot delete'));
    expect(await pick.load()).toEqual([]);
  });
});
