import { describe, expect, jest, test } from '@jest/globals';

/**
 * The circles of trust that `frodo config delete` keeps and deletes are the ones that the rule of `frodo saml cot
 * delete` (`sortOut` of src/ops/CirclesOfTrustOps.ts) keeps and deletes: the step words the lines and decides nothing
 * itself. Here the rule is replaced by one that answers what the test says, and the step must follow it: a circle that
 * the rule keeps is kept although it lists nothing, and a circle that the rule deletes is deleted although it lists a
 * provider that exists. A change of the rule therefore reaches the step.
 */
// the console is the real one, loaded before the library is replaced, with nothing printed
const realConsole = await import('../../src/utils/terminal/Console.ts');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...realConsole,
  printMessage: () => undefined,
  printError: () => undefined,
}));
const rule = { kept: [], toDelete: [], calls: [] };
jest.unstable_mockModule('../../src/ops/CirclesOfTrustOps', () => ({
  sortOut: (circles, force, remaining) => {
    rule.calls.push({ circles, force, remaining });
    return {
      toDelete: circles
        .filter((cot) => rule.toDelete.includes(cot._id))
        .map((cot) => ({ cot, listing: rule.listing(cot) })),
      kept: circles
        .filter((cot) => rule.kept.includes(cot._id))
        .map((cot) => ({ cot, listing: rule.listing(cot), reason: 'lists' })),
    };
  },
  sortListing: (entries) => ({
    existing: entries.map((entry) => entry.replace(/\|saml2$/, '')),
    dangling: [],
    unchecked: [],
  }),
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {},
  frodo: {},
}));

const { circleOfTrustCandidates } = await import(
  '../../src/ops/ConfigDeleteHolders.ts'
);

/** What the replaced rule says a circle lists: what the test gave it. */
const listing = (existing) => ({ existing, dangling: [], unchecked: [] });

describe('the step follows the rule of saml cot delete', () => {
  test('a circle that the rule keeps is kept, although it lists nothing that the step could see', () => {
    rule.kept = ['cot-a'];
    rule.toDelete = [];
    rule.listing = () => listing(['sp-1']);

    const [candidate] = circleOfTrustCandidates(
      [{ _id: 'cot-a', trustedProviders: [] }],
      new Set(),
      false
    );

    expect(candidate.keep).toContain("it still lists the SAML provider 'sp-1'");
  });

  test('a circle that the rule deletes is deleted, although it lists a provider that exists and force is not given', () => {
    rule.kept = [];
    rule.toDelete = ['cot-a'];
    rule.listing = () => listing(['sp-1']);

    const [candidate] = circleOfTrustCandidates(
      [{ _id: 'cot-a', trustedProviders: ['sp-1|saml2'] }],
      new Set(['sp-1']),
      false
    );

    expect(candidate.keep).toBeUndefined();
    expect(candidate.note).toContain('--force deletes it anyway');
  });

  test('the rule is asked about every circle, with the force and the providers that remain, as the step was given them', () => {
    rule.kept = [];
    rule.toDelete = ['cot-a', 'cot-b'];
    rule.listing = () => listing([]);
    rule.calls = [];
    const remaining = new Set(['sp-1']);
    const circles = [
      { _id: 'cot-a', trustedProviders: [] },
      { _id: 'cot-b', trustedProviders: [] },
    ];

    circleOfTrustCandidates(circles, remaining, true);

    expect(rule.calls).toHaveLength(1);
    expect(rule.calls[0].force).toBe(true);
    expect(rule.calls[0].remaining).toBe(remaining);
    expect(rule.calls[0].circles.map((cot) => cot._id)).toEqual([
      'cot-a',
      'cot-b',
    ]);
  });
});
