import {
  frodo,
  state,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import { isPlainName } from '../utils/PlainName';
import type { ResetRun } from './ConfigDeleteResetRuns';
import {
  settingsWriter,
  UnnamableRealmError,
  type SettingsObject,
} from './ConfigDeleteResetWriter';

/**
 * The writers of the settings types of a realm (scope realm) that are reset from a row of the baseline: the
 * authentication settings of the realm and two IDM configuration entities that carry the name of the realm. A test checks
 * that every type of the table with a row is in `RUNS` of its family or in `PENDING` of it, and never both.
 */

/** The settings types of this family that have a row and no writer yet: none. */
export const PENDING: readonly string[] = Object.freeze([]);

/**
 * The realm, if a request can name it: a plain name. The root realm has none of the three types on Identity Cloud, which
 * is the only deployment a reset is offered for.
 */
function namedRealm(realm: string | undefined): string {
  if (typeof realm !== 'string' || !isPlainName(realm)) {
    throw new UnnamableRealmError();
  }
  return realm;
}

/** The IDM configuration entity of a realm. */
function idmEntityOfRealm(
  entityId: (realm: string) => string
): (realm: string | undefined) => SettingsObject {
  return (realm) => {
    const id = entityId(namedRealm(realm));
    return {
      read: () => frodo.idm.config.readConfigEntity(id),
      write: (target) =>
        frodo.idm.config.updateConfigEntity(
          id,
          target as IdObjectSkeletonInterface
        ),
    };
  };
}

/** Runs `call` with the realm as the active one, and puts the active realm back. */
async function inRealm<T>(realm: string, call: () => Promise<T>): Promise<T> {
  const before = state.getRealm();
  state.setRealm(realm);
  try {
    return await call();
  } finally {
    state.setRealm(before);
  }
}

/** The authentication settings of a realm. */
function authenticationSettings(realm: string | undefined): SettingsObject {
  const name = namedRealm(realm);
  return {
    read: () =>
      inRealm(name, () =>
        frodo.authn.settings.readAuthenticationSettings(false)
      ),
    write: (target) =>
      inRealm(name, () =>
        frodo.authn.settings.updateAuthenticationSettings(
          target as never,
          false
        )
      ),
  };
}

/** The writers of this family, by settings type. */
export const RUNS: Readonly<Record<string, ResetRun>> = Object.freeze(
  Object.assign(Object.create(null), {
    authn: settingsWriter(authenticationSettings),
    'org-privileges': settingsWriter(
      idmEntityOfRealm((realm) => `${realm}OrgPrivileges`)
    ),
    'password-policy': settingsWriter(
      idmEntityOfRealm((realm) => `fieldPolicy/${realm}_user`)
    ),
  })
);
