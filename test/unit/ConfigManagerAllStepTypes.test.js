import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';

/**
 * The steps of `config pull all`, `pull all-static` and `push all-static` against the configuration types of the library
 * (`frodo.config.getSupportedConfigTypes()`): which types there are, which deployment types offer them and in which order
 * they run is the answer of the library, and what a step does is in `src/ops/configManager/FrConfigAllOps.ts`. A type that
 * a new version of the library has fails here until that file says what the commands do with it: an entry of
 * `TYPE_STEPS`, or a reason in `NOT_IN_PULL_ALL` why `pull all` has no step for it. The steps themselves, their order
 * and their arguments are pinned by ConfigManagerAggregateSteps.test.js and ConfigManagerPushAllStatic.test.js.
 *
 * Runs with the real library. No tenant is asked, and no step runs.
 */

const {
  deploymentMapAll,
  deploymentMapAllStatic,
  NOT_IN_PULL_ALL,
  OWN_STEPS,
  TYPE_STEPS,
} = await import('../../src/ops/configManager/FrConfigAllOps.ts');

const TYPES = frodo.config.getSupportedConfigTypes();
const KEYS = TYPES.map((type) => type.key);
const DEPLOYMENTS = ['cloud', 'forgeops', 'classic'];

const stepNames = (steps) => steps.map((step) => step.name);
/** The names of the steps that the entries of the given types give, one for each name. */
const namesOf = (types, list) => [
  ...new Set(types.map((type) => TYPE_STEPS[type.key][list].name)),
];
/** The names of the steps of a list that the library has no type for, on a deployment type. */
const ownNames = (deployment, list) =>
  OWN_STEPS.filter(
    (own) => own[list] && own.deployments.includes(deployment)
  ).map((own) => own[list].name);

afterEach(() => {
  jest.restoreAllMocks();
});

describe('every configuration type of the library has a step, or a reason why it has none', () => {
  test('the library has types', () => {
    // a list that is empty would pass for the wrong reason
    expect(KEYS.length).toBeGreaterThan(40);
  });

  test.each(KEYS)(
    '%s: a step of pull all, or a named exclusion, and not both',
    (key) => {
      const named = Object.hasOwn(NOT_IN_PULL_ALL, key);

      expect([key, Boolean(TYPE_STEPS[key]?.all)]).toEqual([key, !named]);
    }
  );

  test.each(TYPES.filter((type) => type.isStatic).map((type) => type.key))(
    '%s is static: all-static pulls it and pushes it, and says what the push reads',
    (key) => {
      const step = TYPE_STEPS[key]?.allStatic;

      expect([
        key,
        typeof step?.export,
        typeof step?.import,
        typeof step?.reads,
      ]).toEqual([key, 'function', 'function', 'function']);
    }
  );

  test('a type that is not static has no step of all-static', () => {
    expect(
      TYPES.filter(
        (type) => !type.isStatic && TYPE_STEPS[type.key]?.allStatic
      ).map((type) => type.key)
    ).toEqual([]);
  });

  test('no entry and no reason names a type that the library does not have', () => {
    expect(
      [...Object.keys(TYPE_STEPS), ...Object.keys(NOT_IN_PULL_ALL)].filter(
        (key) => !KEYS.includes(key)
      )
    ).toEqual([]);
  });

  test('a reason is a sentence, not an empty word', () => {
    for (const [key, reason] of Object.entries(NOT_IN_PULL_ALL)) {
      expect([key, reason.length > 10]).toEqual([key, true]);
    }
  });

  test('a step that the library has no type for takes its place after a type that the library has', () => {
    expect(
      OWN_STEPS.filter((own) => !KEYS.includes(own.after)).map(
        (own) => own.after
      )
    ).toEqual([]);
  });
});

describe.each(DEPLOYMENTS)('the lists of a %s deployment', (deployment) => {
  const offered = TYPES.filter((type) => type.deployments.includes(deployment));

  test('pull all has the step of every type that the deployment type offers, apart from the named ones', () => {
    const expected = [
      ...namesOf(
        offered.filter((type) => !(type.key in NOT_IN_PULL_ALL)),
        'all'
      ),
      ...ownNames(deployment, 'all'),
    ];

    expect(stepNames(deploymentMapAll[deployment]).sort()).toEqual(
      expected.sort()
    );
  });

  test('all-static has the step of every static type that the deployment type offers', () => {
    const expected = [
      ...namesOf(
        offered.filter((type) => type.isStatic),
        'allStatic'
      ),
      ...ownNames(deployment, 'allStatic'),
    ];

    expect(stepNames(deploymentMapAllStatic[deployment]).sort()).toEqual(
      expected.sort()
    );
  });

  test('the step of the applications is the last one of pull all, where there is one', () => {
    const names = stepNames(deploymentMapAll[deployment]);

    expect([names.at(-1) === 'apps', names.includes('apps')]).toEqual(
      deployment === 'classic' ? [false, false] : [true, true]
    );
  });
});

test('a type that the library has and the commands do not know stops them before any step runs', () => {
  jest.spyOn(frodo.config, 'getSupportedConfigTypes').mockReturnValue([
    ...TYPES,
    {
      key: 'a-new-type',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 1,
      importOrder: 1,
      needsInput: false,
    },
  ]);

  expect(() => deploymentMapAll.cloud).toThrow(
    'There is no step for the configuration type a-new-type of the library.'
  );
  expect(() => deploymentMapAllStatic.cloud).toThrow(/a-new-type/);
  // a deployment type that does not offer it is not concerned
  expect(() => deploymentMapAll.classic).not.toThrow();
});
