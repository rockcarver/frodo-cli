import { jest } from '@jest/globals';

/**
 * The authorization step of `frodo config delete` (src/ops/ConfigDeleteAuthz.ts):
 * the policies, the policy sets and the resource types of a realm, in that
 * order, because a policy names its set and its type and a set names its types.
 * The library is replaced by one that records the order of what it was asked.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error instanceof Error ? error.message : String(error)}`.trim(),
      type: 'error',
    }),
}));

/** What the realm holds, and what the library was asked to do, in order. */
const realm = { policies: [], sets: [], types: [], calls: [], fail: new Set() };
const attempt = (call, key) => {
  realm.calls.push(call);
  if (realm.fail.has(key)) throw new Error(`refused ${key}`);
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    authz: {
      policy: {
        readPolicies: async () => {
          realm.calls.push('read policies');
          if (realm.fail.has('read policies')) throw new Error('403');
          return realm.policies;
        },
        deletePolicy: async (id) => attempt(`delete policy ${id}`, id),
      },
      policySet: {
        readPolicySets: async () => {
          realm.calls.push('read policy sets');
          if (realm.fail.has('read policy sets')) throw new Error('403');
          return realm.sets;
        },
        deletePolicySet: async (id) => attempt(`delete policy set ${id}`, id),
      },
      resourceType: {
        readResourceTypes: async () => {
          realm.calls.push('read resource types');
          if (realm.fail.has('read resource types')) throw new Error('403');
          return realm.types;
        },
        deleteResourceType: async (id) =>
          attempt(`delete resource type ${id}`, id),
      },
    },
  },
}));

const {
  deleteAuthzOfRealm,
  policyCandidates,
  policySetCandidates,
  resourceTypeCandidates,
} = await import('../../src/ops/ConfigDeleteAuthz.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');
const run = (overrides = {}) =>
  deleteAuthzOfRealm({
    realm: 'alpha',
    dryRun: false,
    allowFailures: false,
    ...overrides,
  });

beforeEach(() => {
  printed.length = 0;
  Object.assign(realm, {
    policies: [{ _id: 'p1' }, { _id: 'p2' }],
    sets: [{ name: 's1' }],
    types: [{ uuid: 'u1', name: 'URL' }],
    calls: [],
    fail: new Set(),
  });
});

describe('the order', () => {
  test('deletes the policies, then the policy sets, then the resource types', async () => {
    const outcome = await run();

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(realm.calls.filter((call) => call.startsWith('delete'))).toEqual([
      'delete policy p1',
      'delete policy p2',
      'delete policy set s1',
      'delete resource type u1',
    ]);
  });

  test('reads each of the three when its turn comes, not all of them first', async () => {
    await run();

    expect(realm.calls).toEqual([
      'read policies',
      'delete policy p1',
      'delete policy p2',
      'read policy sets',
      'delete policy set s1',
      'read resource types',
      'delete resource type u1',
    ]);
  });

  test('a resource type is deleted by its uuid and named by its name', async () => {
    await run();

    expect(text()).toContain(
      "Deleted resource type 'URL (u1)' in realm 'alpha'."
    );
    expect(realm.calls).toContain('delete resource type u1');
  });
});

describe('a holder that is left behind keeps what it names', () => {
  test('a policy that cannot be deleted: the policy sets and the resource types are not touched, the step is a refusal, and the exit code says so', async () => {
    realm.fail.add('p1');

    const outcome = await run();

    expect(outcome.ok).toBe(false);
    expect(outcome.kept).toEqual([
      "policy sets and resource types of realm 'alpha'",
    ]);
    expect(realm.calls.filter((call) => call.startsWith('delete'))).toEqual([
      'delete policy p1',
      'delete policy p2',
    ]);
    expect(realm.calls).not.toContain('read policy sets');
    expect(text()).toContain('Not deleting the policy sets and resource types');
  });

  test('--allow-failures forgives the failed policy and not the objects that are kept because of it', async () => {
    realm.fail.add('p1');

    const outcome = await run({ allowFailures: true });

    expect(outcome.ok).toBe(true);
    expect(outcome.kept).toHaveLength(1);
    // the one policy that was left is counted, so that the runner does not count the step as having run
    expect(outcome.left).toBe(1);
    expect(realm.calls).not.toContain('delete policy set s1');
    expect(realm.calls).not.toContain('delete resource type u1');
  });

  test('a policy set that cannot be deleted: the resource types are kept, the policies are gone', async () => {
    realm.fail.add('s1');

    const outcome = await run();

    expect(outcome.ok).toBe(false);
    expect(outcome.kept).toEqual(["resource types of realm 'alpha'"]);
    expect(realm.calls).toContain('delete policy p2');
    expect(realm.calls).not.toContain('read resource types');
  });

  test('a resource type that cannot be deleted fails the step, with nothing after it to keep', async () => {
    realm.fail.add('u1');

    const outcome = await run();

    expect(outcome).toEqual({ ok: false, kept: [], left: 1, spared: [] });
  });

  test('a resource type that cannot be deleted, forgiven by --allow-failures, is still counted as left', async () => {
    realm.fail.add('u1');

    const outcome = await run({ allowFailures: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 1, spared: [] });
  });

  test('policies that cannot be read: nothing is deleted at all, and the sets and types are kept', async () => {
    realm.fail.add('read policies');

    const outcome = await run();

    expect(outcome.ok).toBe(false);
    expect(outcome.kept).toHaveLength(1);
    expect(realm.calls).toEqual(['read policies']);
    expect(text()).toContain("Error reading the policies in realm 'alpha'");
  });

  test('--allow-failures does not forgive a list that cannot be read, nor what is kept after it', async () => {
    realm.fail.add('read policy sets');

    const outcome = await run({ allowFailures: true });

    expect(outcome.ok).toBe(false);
    expect(outcome.kept).toEqual(["resource types of realm 'alpha'"]);
  });
});

describe('a plan', () => {
  test('lists all three and deletes none, in the order of a delete, and simulates the holders as gone', async () => {
    const outcome = await run({ dryRun: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(realm.calls.some((call) => call.startsWith('delete'))).toBe(false);
    const lines = text().split('\n');
    expect(lines.filter((line) => line.startsWith('Dry run'))).toEqual([
      "Dry run: would delete policy 'p1' in realm 'alpha'.",
      "Dry run: would delete policy 'p2' in realm 'alpha'.",
      "Dry run: would delete policy set 's1' in realm 'alpha'.",
      "Dry run: would delete resource type 'URL (u1)' in realm 'alpha'.",
    ]);
  });

  test('is a plan of the same three reads as a delete', async () => {
    await run({ dryRun: true });
    const planned = [...realm.calls];
    realm.calls = [];
    await run();

    expect(planned.filter((call) => call.startsWith('read'))).toEqual(
      realm.calls.filter((call) => call.startsWith('read'))
    );
  });

  test('a realm that holds nothing says so three times and is no failure', async () => {
    Object.assign(realm, { policies: [], sets: [], types: [] });

    const outcome = await run({ dryRun: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(text()).toContain("No policies found to delete in realm 'alpha'.");
    expect(text()).toContain(
      "No policy sets found to delete in realm 'alpha'."
    );
    expect(text()).toContain(
      "No resource types found to delete in realm 'alpha'."
    );
  });
});

describe('the candidates', () => {
  test('a policy by its id, a policy set by its name, a resource type by its uuid', () => {
    expect(policyCandidates([{ _id: 'p' }])).toEqual([{ id: 'p' }]);
    expect(policySetCandidates([{ name: 's' }])).toEqual([{ id: 's' }]);
    expect(resourceTypeCandidates([{ uuid: 'u', name: 'URL' }])).toEqual([
      { id: 'u', label: 'URL (u)' },
    ]);
    expect(resourceTypeCandidates([{ uuid: 'u' }])).toEqual([
      { id: 'u', label: 'u' },
    ]);
  });
});
