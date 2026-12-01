import { state } from '@rockcarver/frodo-lib';

/**
 * Who the run logs in as. A delete of the whole configuration must never remove
 * what it works with: the service account, the admin client of a service
 * account login, or the administrator's user. The identities are resolved after
 * the login and before the first write, and a run that cannot name any of them
 * does not start.
 */

/** One identity the run uses. */
export type SelfIdentity = {
  category: 'service account' | 'admin client' | 'user';
  id: string;
};

/**
 * The identities of a login, from what the login put into the state. Pure: the
 * values are handed in, so a test needs no state.
 * @param {object} login what the login recorded
 * @param {string} login.serviceAccountId the id of the service account, if the login used one
 * @param {string} login.adminClientId the id of the admin OAuth2 client of the login
 * @param {string} login.username the user name, if the login used a user
 * @returns {SelfIdentity[]} the identities that are set, service account first
 */
export function identitiesOf({
  serviceAccountId,
  adminClientId,
  username,
}: {
  serviceAccountId?: string;
  adminClientId?: string;
  username?: string;
}): SelfIdentity[] {
  const identities: SelfIdentity[] = [];
  if (serviceAccountId?.trim()) {
    identities.push({
      category: 'service account',
      id: serviceAccountId.trim(),
    });
  }
  if (adminClientId?.trim()) {
    identities.push({ category: 'admin client', id: adminClientId.trim() });
  }
  if (username?.trim()) {
    identities.push({ category: 'user', id: username.trim() });
  }
  return identities;
}

/**
 * The identities that the current login uses: what the login put into the
 * state. The admin OAuth2 client that the library uses by default for a user or
 * service account login is not in the state, so it is not in the list: the first
 * step that lists OAuth2 clients, agents or roles has to add it and to leave the
 * identities alone through {@link isSelf}. No step of this version does.
 * @returns {SelfIdentity[]} the identities; empty if the login recorded none, in which case the run must not go on
 */
export function resolveSelf(): SelfIdentity[] {
  return identitiesOf({
    serviceAccountId: state.getServiceAccountId(),
    adminClientId: state.getAdminClientId(),
    username: state.getUsername(),
  });
}

/**
 * The identities as one phrase for the plan: `service account sa-1, admin client idmAdminClient`.
 * @param {SelfIdentity[]} identities the identities
 * @returns {string} the phrase
 */
export function describeSelf(identities: SelfIdentity[]): string {
  return identities.map(({ category, id }) => `${category} ${id}`).join(', ');
}

/**
 * Whether an object is one of the identities of the run, so that a step that
 * lists clients, agents or roles can leave it alone.
 * @param {SelfIdentity[]} identities the identities of the run
 * @param {string} id the id or name of the object
 * @returns {boolean} true if the object is the one the run logs in as
 */
export function isSelf(identities: SelfIdentity[], id: string): boolean {
  return identities.some((identity) => identity.id === id);
}
