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
 * The OAuth2 client that the library logs in with when no other is set: the
 * built-in administration client of the deployment type. The library keeps the
 * ids to itself, so the CLI names them here.
 */
const DEFAULT_ADMIN_CLIENTS: Readonly<Record<string, string>> = {
  cloud: 'idmAdminClient',
  forgeops: 'idm-admin-ui',
};

/** The OAuth2 client a service account logs in through. */
const SERVICE_ACCOUNT_CLIENT = 'service-account';

/**
 * The identities of a login, from what the login put into the state. Pure: the
 * values are handed in, so a test needs no state.
 * @param {object} login what the login recorded
 * @param {string} login.serviceAccountId the id of the service account, if the login used one
 * @param {string} login.adminClientId the id of the admin OAuth2 client of the login
 * @param {string} login.browserLoginClientId the id of the OAuth2 client of a browser login (the library's own client when the login named none)
 * @param {string} login.username the user name, if the login used a user
 * @param {string} login.deployment the deployment type, which names the built-in administration client when the login set none
 * @returns {SelfIdentity[]} the identities that are set, service account first. A login that set none of them has none, whatever the deployment type
 */
export function identitiesOf({
  serviceAccountId,
  adminClientId,
  browserLoginClientId,
  username,
  deployment,
}: {
  serviceAccountId?: string;
  adminClientId?: string;
  browserLoginClientId?: string;
  username?: string;
  deployment?: string;
}): SelfIdentity[] {
  const identities: SelfIdentity[] = [];
  if (serviceAccountId?.trim()) {
    identities.push({
      category: 'service account',
      id: serviceAccountId.trim(),
    });
  }
  const adminClients = new Set<string>();
  if (adminClientId?.trim()) adminClients.add(adminClientId.trim());
  // the client of a browser login holds the token of the run, whatever it is
  // called (the library uses its own client on Identity Cloud, and one that the
  // person names elsewhere): deleting it would end the run
  if (browserLoginClientId?.trim()) {
    adminClients.add(browserLoginClientId.trim());
  }
  // the clients the library logs in through when the login set no other: a step
  // that lists OAuth2 clients must not delete the one the run holds a token of
  if (identities.length > 0 || username?.trim()) {
    const builtIn = DEFAULT_ADMIN_CLIENTS[deployment ?? ''];
    if (!adminClientId?.trim() && builtIn) adminClients.add(builtIn);
    if (serviceAccountId?.trim()) adminClients.add(SERVICE_ACCOUNT_CLIENT);
  }
  for (const id of adminClients)
    identities.push({ category: 'admin client', id });
  if (username?.trim()) {
    identities.push({ category: 'user', id: username.trim() });
  }
  return identities;
}

/**
 * The identities that the current login uses: what the login put into the
 * state, and the built-in administration client of the deployment type, which
 * the library uses when the state holds none (the state does not keep it). The
 * steps that list OAuth2 clients and agents leave these alone through
 * {@link isSelf}.
 * @returns {SelfIdentity[]} the identities; empty if the login recorded none, in which case the run must not go on
 */
export function resolveSelf(): SelfIdentity[] {
  return identitiesOf({
    serviceAccountId: state.getServiceAccountId(),
    adminClientId: state.getAdminClientId(),
    browserLoginClientId: state.getBrowserLoginClientId(),
    username: state.getUsername(),
    deployment: state.getDeploymentType(),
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
