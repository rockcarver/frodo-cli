import { jest } from '@jest/globals';

const { scopeOf, realmsToVisit, isRootRealm } =
  await import('../../src/ops/ConfigDeleteScope.ts');
const { stepsFor, DELETE_STEPS } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

describe('scopeOf: the words of config export, with the same formula', () => {
  test.each([
    [{}, true, true],
    [{ static: true }, true, false],
    [{ dynamic: true }, false, true],
    [{ static: true, dynamic: true }, true, true],
  ])('%j includes static %s and dynamic %s', (options, statics, dynamics) => {
    const scope = scopeOf(options);
    expect([scope.includeStatic, scope.includeDynamic]).toEqual([
      statics,
      dynamics,
    ]);
  });

  test.each([
    [{}, true, true, false],
    [{ realmOnly: true }, true, false, true],
    [{ globalOnly: true }, false, true, false],
    [{ realmOnly: true, globalOnly: true }, true, true, true],
  ])(
    '%j visits the realms %s and the tenant %s, one realm %s',
    (options, realms, global, single) => {
      const scope = scopeOf(options);
      expect([
        scope.includeRealms,
        scope.includeGlobal,
        scope.singleRealm,
      ]).toEqual([realms, global, single]);
    }
  );
});

describe('stepsFor: what the scope selects of the table', () => {
  // the secrets are in a plan only when they are included (--include secrets)
  const names = (deployment, options, include = []) =>
    stepsFor(deployment, scopeOf(options), new Set(include)).map(
      (step) => step.name
    );

  test('--static leaves the dynamic steps out and --dynamic the static ones', () => {
    const all = names('cloud', {}, ['secrets']);
    const statics = names('cloud', { static: true }, ['secrets']);
    const dynamics = names('cloud', { dynamic: true }, ['secrets']);
    expect(statics).toContain('journeys');
    expect(statics).not.toContain('apps');
    expect(statics).not.toContain('secrets');
    expect(dynamics).toContain('secrets');
    // without the name the dynamic steps are the same but for the secrets
    expect(names('cloud', { dynamic: true })).not.toContain('secrets');
    expect(dynamics).not.toContain('journeys');
    expect([...statics, ...dynamics].sort()).toEqual([...all].sort());
  });

  test('--global-only has no realm step and --realm-only has no global one', () => {
    const globals = stepsFor('cloud', scopeOf({ globalOnly: true }));
    const realms = stepsFor('cloud', scopeOf({ realmOnly: true }));
    expect(globals.every((step) => step.phase === 'global')).toBe(true);
    expect(realms.every((step) => step.phase === 'realm')).toBe(true);
    expect(globals.length + realms.length).toBe(
      stepsFor('cloud', scopeOf({})).length
    );
  });

  test('a step the deployment does not offer is not planned', () => {
    expect(names('classic', {}, ['secrets'])).not.toContain('secrets');
    expect(names('classic', {})).not.toContain('apps');
    expect(names('forgeops', {}, ['secrets'])).not.toContain('secrets');
    expect(names('cloud', {}, ['secrets'])).toContain('secrets');
    expect(stepsFor('unknown', scopeOf({}))).toEqual([]);
    expect(DELETE_STEPS.length).toBe(29);
  });
});

describe('realmsToVisit', () => {
  const available = ['/', 'alpha', 'bravo'];

  test('by default every realm except the root realm, which is said to be left out', () => {
    const selection = realmsToVisit({
      available,
      cloud: true,
      singleRealm: false,
    });
    expect(selection.realms).toEqual(['alpha', 'bravo']);
    expect(selection.skipped[0]).toContain('root realm');
    expect(selection.refusal).toBeUndefined();
  });

  test('a classic tenant is visited the same way: its root realm is not visited either', () => {
    expect(
      realmsToVisit({ available, cloud: false, singleRealm: false }).realms
    ).toEqual(['alpha', 'bravo']);
  });

  test('--realm-only visits the realm that is named, or the realm of the login', () => {
    expect(
      realmsToVisit({
        available,
        cloud: true,
        singleRealm: true,
        named: 'bravo',
        active: 'alpha',
      }).realms
    ).toEqual(['bravo']);
    expect(
      realmsToVisit({
        available,
        cloud: true,
        singleRealm: true,
        active: 'alpha',
      }).realms
    ).toEqual(['alpha']);
  });

  test('a realm that the tenant does not have is refused, with the realms it has', () => {
    const selection = realmsToVisit({
      available,
      cloud: true,
      singleRealm: true,
      named: 'charlie',
    });
    expect(selection.realms).toEqual([]);
    expect(selection.refusal).toContain("Realm 'charlie' was not found");
    expect(selection.refusal).toContain('alpha, bravo');
  });

  test('the root realm is skipped on a Cloud tenant, also when it is named', () => {
    const selection = realmsToVisit({
      available,
      cloud: true,
      singleRealm: true,
      named: '/',
    });
    expect(selection.realms).toEqual([]);
    expect(selection.skipped[0]).toContain('skipped on a Cloud tenant');
    expect(selection.refusal).toBeUndefined();
  });

  test('the root realm is visited on a classic tenant only when it is named', () => {
    expect(
      realmsToVisit({ available, cloud: false, singleRealm: true, named: '/' })
        .realms
    ).toEqual(['/']);
    // the active realm of a classic login is the root realm: never by accident
    const accident = realmsToVisit({
      available,
      cloud: false,
      singleRealm: true,
      active: '/',
    });
    expect(accident.realms).toEqual([]);
    expect(accident.refusal).toContain('only when it is named');
  });

  test('no realm at all is a refusal and not a delete in every realm', () => {
    const selection = realmsToVisit({
      available,
      cloud: true,
      singleRealm: true,
    });
    expect(selection.realms).toEqual([]);
    expect(selection.refusal).toContain('No realm');
  });

  test.each([
    ['/', true],
    ['//', true],
    ['alpha', false],
    ['/alpha', false],
    ['', false],
  ])('isRootRealm(%j) is %s', (realm, expected) => {
    expect(isRootRealm(realm)).toBe(expected);
  });
});
