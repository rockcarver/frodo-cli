import manifest from './cloud/manifest.json' with { type: 'json' };
import accessConfig from './cloud/settings/access-config.json' with { type: 'json' };
import audit from './cloud/settings/audit.json' with { type: 'json' };
import authn from './cloud/settings/authn.json' with { type: 'json' };
import cookieDomains from './cloud/settings/cookie-domains.json' with { type: 'json' };
import csp from './cloud/settings/csp.json' with { type: 'json' };
import emailProvider from './cloud/settings/email-provider.json' with { type: 'json' };
import idmAuthentication from './cloud/settings/idm-authentication.json' with { type: 'json' };
import kba from './cloud/settings/kba.json' with { type: 'json' };
import orgPrivileges from './cloud/settings/org-privileges.json' with { type: 'json' };
import passwordPolicy from './cloud/settings/password-policy.json' with { type: 'json' };
import uiConfig from './cloud/settings/ui-config.json' with { type: 'json' };
import type { Baseline, SettingsRow } from './index';

/**
 * The rows that are shipped for Identity Cloud: the default that a reset returns each settings object to, as a new
 * tenant holds it. The files in `cloud/settings/` are written by `tools/baseline/baseline-redact.mjs` and are not edited
 * by hand: `tools/baseline/baseline-refresh.mjs` makes new ones from a new read of a new tenant and says where they
 * differ from these. `cloud/manifest.json` holds the day of that read.
 *
 * These are rows only. There are no keys of the objects that a tenant ships (`lists` is empty), so they are not an
 * entry of `BASELINES`: a run that found one there would say that it spares the platform's own objects, and it cannot
 * yet. Two types have no row: `cors`, whose default is the filter that the step `cors` holds, and `config-metadata`, for
 * which no default is known.
 */
export const SHIPPED_ROWS: Baseline = {
  manifest,
  lists: {},
  settings: [
    accessConfig,
    audit,
    authn,
    cookieDomains,
    csp,
    emailProvider,
    idmAuthentication,
    kba,
    orgPrivileges,
    passwordPolicy,
    uiConfig,
  ] as SettingsRow[],
};
