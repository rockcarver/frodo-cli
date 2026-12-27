import { frodo, type IdObjectSkeletonInterface } from '@rockcarver/frodo-lib';
import { differingPaths } from './ConfigDeleteResetCore';
import type { ResetRun } from './ConfigDeleteResetRuns';
import { settingsWriter, type SettingsObject } from './ConfigDeleteResetWriter';

/**
 * The writers of the settings types of the tenant (scope global) that are reset from a row of the baseline: six IDM
 * configuration entities, and the cookie domains and the content security policies of the environment. A test checks that
 * every type of the table with a row is in `RUNS` of its family or in `PENDING` of it, and never both.
 */

/** The settings types of this family that have a row and no writer yet: none. */
export const PENDING: readonly string[] = Object.freeze([]);

/** One IDM configuration entity: the whole entity is read and written. */
function idmEntity(entityId: string): () => SettingsObject {
  return () => ({
    read: () => frodo.idm.config.readConfigEntity(entityId),
    write: (target) =>
      frodo.idm.config.updateConfigEntity(
        entityId,
        target as IdObjectSkeletonInterface
      ),
  });
}

/** The cookie domains of the environment. */
function cookieDomains(): SettingsObject {
  return {
    read: () => frodo.cloud.env.readCookieDomains(),
    write: (target) =>
      frodo.cloud.env.updateCookieDomains(
        target as { domains: string[] } & Record<string, unknown>
      ),
  };
}

/** The two content security policies, under the names that the row has; a policy is written only if it differs. */
function contentSecurityPolicies(): SettingsObject {
  const env = () => frodo.cloud.env;
  return {
    read: async () => ({
      enforced: await env().readEnforcedContentSecurityPolicy(),
      'report-only': await env().readReportOnlyContentSecurityPolicy(),
    }),
    write: async (target, current) => {
      const policies = [
        ['enforced', 'updateEnforcedContentSecurityPolicy'],
        ['report-only', 'updateReportOnlyContentSecurityPolicy'],
      ] as const;
      for (const [name, update] of policies) {
        const wanted = { policy: target[name] ?? null };
        if (
          differingPaths({ policy: current[name] ?? null }, wanted).length > 0
        ) {
          await env()[update](target[name] as never);
        }
      }
    },
  };
}

/** How the object of each settings type of this family is read and written. */
export const SETTINGS_OBJECTS: Readonly<
  Record<string, (realm: string | undefined) => SettingsObject>
> = Object.freeze(
  Object.assign(Object.create(null), {
    'access-config': idmEntity('access'),
    audit: idmEntity('audit'),
    'cookie-domains': cookieDomains,
    csp: contentSecurityPolicies,
    'email-provider': idmEntity('external.email'),
    'idm-authentication': idmEntity('authentication'),
    kba: idmEntity('selfservice.kba'),
    'ui-config': idmEntity('ui/configuration'),
  })
);

/** The writers of this family, by settings type. */
export const RUNS: Readonly<Record<string, ResetRun>> = Object.freeze(
  Object.assign(
    Object.create(null),
    Object.fromEntries(
      Object.entries(SETTINGS_OBJECTS).map(([type, objectOf]) => [
        type,
        settingsWriter(objectOf),
      ])
    )
  )
);
