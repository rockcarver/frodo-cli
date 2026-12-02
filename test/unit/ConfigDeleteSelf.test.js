import { jest } from '@jest/globals';

/**
 * The identities that a run of `frodo config delete` logs in as
 * (src/ops/ConfigDeleteSelf.ts): resolved from the state after the login,
 * named in the plan, and never deleted.
 */
const login = {
  serviceAccountId: 'sa-1',
  adminClientId: 'idmAdminClient',
  username: '',
  deployment: 'cloud',
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {
    getServiceAccountId: () => login.serviceAccountId,
    getAdminClientId: () => login.adminClientId,
    getUsername: () => login.username,
    getDeploymentType: () => login.deployment,
  },
}));

const { identitiesOf, resolveSelf, describeSelf, isSelf } =
  await import('../../src/ops/ConfigDeleteSelf.ts');

describe('identitiesOf', () => {
  test('a service account login has the service account, the admin client and the client a service account logs in through', () => {
    expect(
      identitiesOf({
        serviceAccountId: 'sa-1',
        adminClientId: 'idmAdminClient',
      })
    ).toEqual([
      { category: 'service account', id: 'sa-1' },
      { category: 'admin client', id: 'idmAdminClient' },
      { category: 'admin client', id: 'service-account' },
    ]);
  });

  test.each([
    ['cloud', 'idmAdminClient'],
    ['forgeops', 'idm-admin-ui'],
  ])(
    'a user login on %s has the built-in admin client that the library uses when the state names none',
    (deployment, client) => {
      expect(identitiesOf({ username: 'admin', deployment })).toEqual([
        { category: 'admin client', id: client },
        { category: 'user', id: 'admin' },
      ]);
    }
  );

  test('a classic login has no built-in admin client, and a client that the state names is the only one the library uses', () => {
    expect(
      identitiesOf({ username: 'amadmin', deployment: 'classic' })
    ).toEqual([{ category: 'user', id: 'amadmin' }]);
    expect(
      identitiesOf({
        username: 'admin',
        adminClientId: 'my-admin',
        deployment: 'cloud',
      })
    ).toEqual([
      { category: 'admin client', id: 'my-admin' },
      { category: 'user', id: 'admin' },
    ]);
  });

  test('a login that recorded nothing has no identity whatever the deployment type: the built-in client is not one', () => {
    for (const deployment of ['cloud', 'forgeops', 'classic', undefined]) {
      expect(identitiesOf({ deployment })).toEqual([]);
    }
  });

  test('a user login has the user name, and blanks are no identity', () => {
    expect(
      identitiesOf({
        serviceAccountId: ' ',
        adminClientId: '',
        username: ' admin ',
      })
    ).toEqual([{ category: 'user', id: 'admin' }]);
    expect(identitiesOf({})).toEqual([]);
  });
});

describe('resolveSelf', () => {
  test('reads the login from the state', () => {
    expect(resolveSelf().map((identity) => identity.id)).toEqual([
      'sa-1',
      'idmAdminClient',
      'service-account',
    ]);
  });

  test('a state with no identity resolves to none: the run does not start', () => {
    Object.assign(login, {
      serviceAccountId: '',
      adminClientId: '',
      username: '',
    });
    expect(resolveSelf()).toEqual([]);
  });
});

describe('describeSelf and isSelf', () => {
  const identities = [
    { category: 'service account', id: 'sa-1' },
    { category: 'admin client', id: 'idmAdminClient' },
  ];

  test('the plan names each identity with its category', () => {
    expect(describeSelf(identities)).toBe(
      'service account sa-1, admin client idmAdminClient'
    );
  });

  test('an object is the identity of the run when its id is one of them, exactly', () => {
    expect(isSelf(identities, 'idmAdminClient')).toBe(true);
    expect(isSelf(identities, 'sa-1')).toBe(true);
    expect(isSelf(identities, 'idmAdminClient2')).toBe(false);
    expect(isSelf([], 'sa-1')).toBe(false);
  });
});
