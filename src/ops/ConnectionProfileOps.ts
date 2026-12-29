import fs from 'fs';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  accessNoticeLines,
  isInteractiveFlow,
} from '../utils/AccessProfileText';
import { removeUserInfo } from '../utils/connection/HostUserInfo';
import {
  createObjectTable,
  createTable,
  debugMessage,
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  succeedSpinner,
} from '../utils/terminal/Console';
import { readCachedAccessProfile } from './CachedAccessProfileOps';

const { validateServiceAccount } = frodo.cloud.serviceAccount;
const {
  getConnectionProfilesPath,
  getConnectionProfileByHost,
  findConnectionProfiles,
} = frodo.conn;

/**
 * What the saved profile for a host already holds of what `conn save`
 * provisions in the tenant. Read from the profiles file without decrypting
 * anything, so it works for the login paths that never load the profile (a
 * browser login, or credentials on the command line): their state knows
 * nothing of the profile's service account, and without this `conn save`
 * would create another one and another log API key every time, leaving the
 * old ones behind in the tenant.
 * @param {string} host Host URL, unique substring or alias of the profile
 * @returns {{ serviceAccount: boolean; logApiKey: boolean }} what the single matching profile holds; both false when there is none or the file cannot be read
 */
export function findSavedProvisioning(host: string): {
  serviceAccount: boolean;
  logApiKey: boolean;
} {
  const none = { serviceAccount: false, logApiKey: false };
  if (!host) return none;
  try {
    const filename = getConnectionProfilesPath();
    if (!fs.existsSync(filename)) return none;
    const found = findConnectionProfiles(
      JSON.parse(fs.readFileSync(filename, 'utf8')),
      host
    );
    if (found.length !== 1) return none;
    return {
      serviceAccount: !!found[0].svcacctId,
      logApiKey: !!found[0].logApiKey,
    };
  } catch {
    return none;
  }
}

/** The service account of a saved profile and the scopes that its logins ask for. */
export type SavedServiceAccountScopes = {
  svcacctId: string;
  scopes: string[];
};

/**
 * The service account of the saved profile of a host and the scope list that the profile holds for it, read from the
 * profiles file without decrypting anything.
 * @param {string} host Host URL, unique substring or alias of the profile
 * @returns {SavedServiceAccountScopes | undefined} undefined without a single matching profile, without a service account or without a saved list
 */
export function findSavedServiceAccountScopes(
  host: string
): SavedServiceAccountScopes | undefined {
  if (!host) return undefined;
  try {
    const filename = getConnectionProfilesPath();
    if (!fs.existsSync(filename)) return undefined;
    const found = findConnectionProfiles(
      JSON.parse(fs.readFileSync(filename, 'utf8')),
      host
    );
    if (found.length !== 1) return undefined;
    const { svcacctId, svcacctScope } = found[0];
    if (!svcacctId || !svcacctScope) return undefined;
    return { svcacctId, scopes: svcacctScope.split(' ').filter(Boolean) };
  } catch {
    return undefined;
  }
}

/**
 * The line that says how a save changed the saved scope list of a service account.
 * @param {SavedServiceAccountScopes} before what the profile held before the save
 * @param {SavedServiceAccountScopes} after what it holds now
 * @returns {string | undefined} the line; undefined when there is nothing to compare or nothing changed (a list of another account is not compared)
 */
export function savedScopeChangeLine(
  before: SavedServiceAccountScopes | undefined,
  after: SavedServiceAccountScopes | undefined
): string | undefined {
  if (!before || !after || before.svcacctId !== after.svcacctId) {
    return undefined;
  }
  const added = after.scopes.filter((scope) => !before.scopes.includes(scope));
  const dropped = before.scopes.filter(
    (scope) => !after.scopes.includes(scope)
  );
  const parts = [
    ...(added.length ? [`added ${added.join(', ')}`] : []),
    ...(dropped.length ? [`dropped ${dropped.join(', ')}`] : []),
  ];
  return parts.length
    ? `Saved service account scopes changed: ${parts.join('; ')}.`
    : undefined;
}

/**
 * Make the next service account login of this run ask for the default scopes of the account again, in place of the list
 * that the connection profile saved, and take no cached token for it (see `setRenewServiceAccountScopes` of
 * frodo-lib). With a library that cannot do so the login asks for the saved list as before.
 */
export function renewServiceAccountScopes(): void {
  (
    state as { setRenewServiceAccountScopes?: (renew: boolean) => void }
  ).setRenewServiceAccountScopes?.(true);
}

/**
 * Find the connection profile that already uses an alias, other than the one
 * a save is for. Lets `conn save` refuse a taken alias before it creates
 * anything in the tenant. The profile being saved may keep its own alias.
 * @param {string} host Host URL for a new profile, unique substring or alias for an existing one
 * @param {string} alias Alias the profile should get
 * @returns {string | undefined} the host of the other profile using the alias, or undefined if there is none
 */
export function findAliasConflict(
  host: string,
  alias: string
): string | undefined {
  if (!host || !alias) return undefined;
  try {
    const filename = getConnectionProfilesPath();
    if (!fs.existsSync(filename)) return undefined;
    const profiles = JSON.parse(fs.readFileSync(filename, 'utf8'));
    const found = findConnectionProfiles(profiles, host);
    const own = found.length === 1 ? found[0].tenant : host;
    return Object.keys(profiles).find(
      (tenant) => tenant !== own && profiles[tenant]?.alias === alias
    );
  } catch {
    // An unreadable profiles file is reported by the save itself.
    return undefined;
  }
}

/**
 * List connection profiles
 * @param {boolean} long Long list format with details
 * @returns {void} void
 */
export function listConnectionProfiles(long: boolean = false): void {
  const filename = getConnectionProfilesPath();
  try {
    const data = fs.readFileSync(filename, 'utf8');
    const connectionsData = JSON.parse(data);
    if (Object.keys(connectionsData).length < 1) {
      printMessage(`No connection profiles in ${filename}`, 'info');
    } else {
      if (long) {
        const table = createTable([
          'Host',
          'Alias',
          'Service Account',
          'Username',
          'Log API Key',
          'Authentication Service',
        ]);
        Object.keys(connectionsData).forEach((c) => {
          table.push([
            removeUserInfo(c),
            connectionsData[c].alias,
            connectionsData[c].svcacctName || connectionsData[c].svcacctId,
            connectionsData[c].username,
            connectionsData[c].logApiKey,
            connectionsData[c].authenticationService,
          ]);
        });
        printMessage(table.toString(), 'data');
      } else {
        Object.keys(connectionsData).forEach((c) => {
          printMessage(removeUserInfo(c), 'data');
        });
        // getUniqueNames(5, Object.keys(connectionsData));
      }
      printMessage(
        'Any unique substring or alias of a saved host can be used as the value for host parameter in all commands',
        'info'
      );
    }
  } catch (error) {
    printMessage(`No connection profiles found in ${filename}`, 'error');
    printError(error);
  }
}

/**
 * Replace the value of every header with a placeholder. The names of the
 * headers say what the deployment needs; the values are secrets.
 * @param {Record<string, string>} headers header names and values
 * @param {string} placeholder what replaces each value
 * @returns {Record<string, string>} a new map with the same names
 */
function maskHeaderValues(
  headers: Record<string, string>,
  placeholder: string
): Record<string, string> {
  return Object.fromEntries(
    Object.keys(headers).map((header) => [header, placeholder])
  );
}

/**
 * Read the value of `--authentication-header-overrides` or
 * `--configuration-header-overrides`: a JSON object of header names and values.
 * The values are secrets, so a value that is not valid says what is wrong
 * without quoting it (the message of `JSON.parse` quotes the start of the text).
 * @param {string} json the option value
 * @param {string} option the option, for the message
 * @returns {Record<string, string>} header names and values
 * @throws {Error} if the value is not a JSON object whose values are all strings
 */
export function parseHeaderOverrides(
  json: string,
  option: string
): Record<string, string> {
  const invalid = new Error(
    `The value of ${option} is not valid. Give a JSON object of header names and string values, for example '{"X-Example":"value"}'. The value itself is not shown because it may be a secret.`
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw invalid;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    Object.values(parsed).some((value) => typeof value !== 'string')
  ) {
    throw invalid;
  }
  return parsed as Record<string, string>;
}

/**
 * The maps of header overrides that a command line asks to remove from a connection profile: those whose option was
 * given an empty object. Only setting an empty map would leave the saved one as it is.
 * @param options the values of the two options as they were typed, already checked with `parseHeaderOverrides`
 * @returns the maps to remove, for `saveConnectionProfile`
 */
export function headerOverridesToRemove(options: {
  authenticationHeaderOverrides?: string;
  configurationHeaderOverrides?: string;
}): ('authentication' | 'configuration')[] {
  return (['authentication', 'configuration'] as const).filter((kind) => {
    const value = options[`${kind}HeaderOverrides`];
    return (
      !!value &&
      Object.keys(parseHeaderOverrides(value, `--${kind}-header-overrides`))
        .length === 0
    );
  });
}

/**
 * Describe connection profile
 * @param {string} host Host URL, unique substring, or alias
 * @param {boolean} showSecrets Whether secrets should be shown in clear text or not
 * @returns {Promise<boolean>} true if the profile was printed, false if there is no profile for the host; the reason has been printed
 */
export async function describeConnectionProfile(
  host: string,
  showSecrets: boolean
): Promise<boolean> {
  debugMessage(`ConnectionProfileOps.describeConnectionProfile: start`);
  const profile = await getConnectionProfileByHost(host);
  if (profile) {
    // NEVER dump the raw profile in debug output: it is DECRYPTED at this
    // point, so the dump would leak the password, logApiSecret, and the
    // full private RSA JWK into every FRODO_DEBUG/--debug log (real
    // incident 2026-10-14; issue #813). Debug prints the non-secret
    // routing fields only -- the (optionally redacted) full profile is
    // what this function returns/renders below.
    debugMessage(
      `ConnectionProfileOps.describeConnectionProfile: profile for host '${removeUserInfo(profile.tenant ?? host)}', username '${profile.username ?? ''}', svcacctId '${profile.svcacctId ?? ''}', logApiKey '${profile.logApiKey ?? ''}'`
    );
    const present = '[present]';
    const jwk = profile.svcacctJwk;
    const privateKey = profile.amsterPrivateKey;
    if (!showSecrets) {
      if (profile.password) profile.password = present;
      if (profile.logApiSecret) profile.logApiSecret = present;
      if (profile.svcacctJwk) (profile as unknown)['svcacctJwk'] = present;
      if (profile.amsterPrivateKey) profile.amsterPrivateKey = present;
      // The values of both header override maps are secrets: the names stay.
      if (profile.authenticationHeaderOverrides) {
        profile.authenticationHeaderOverrides = maskHeaderValues(
          profile.authenticationHeaderOverrides,
          present
        );
      }
      if (profile.configurationHeaderOverrides) {
        profile.configurationHeaderOverrides = maskHeaderValues(
          profile.configurationHeaderOverrides,
          present
        );
      }
    }
    if (!profile.idmHost) {
      delete profile.idmHost;
    }
    if (profile.allowInsecureConnection === undefined) {
      delete profile.allowInsecureConnection;
    }
    if (!profile.deploymentType) {
      delete profile.deploymentType;
    }
    if (profile.isIGA === undefined) {
      delete profile.isIGA;
    }
    if (!profile.adminClientId) {
      delete profile.adminClientId;
    }
    if (!profile.adminClientRedirectUri) {
      delete profile.adminClientRedirectUri;
    }
    if (!profile.username) {
      delete profile.username;
      delete profile.password;
    }
    if (!profile.logApiKey) {
      delete profile.logApiKey;
      delete profile.logApiSecret;
    }
    if (!profile.svcacctId) {
      delete profile.svcacctId;
      delete profile.svcacctJwk;
      delete profile.svcacctName;
      delete profile.svcacctScope;
    }
    if (!profile.svcacctScope) {
      delete profile.svcacctScope;
    } else {
      try {
        profile.svcacctScope = profile.svcacctScope
          .split(' ')
          .sort((a, b) => a.localeCompare(b))
          .join('\n');
      } catch {
        // do nothing
      }
    }
    if (!profile.amsterPrivateKey) {
      delete profile.amsterPrivateKey;
    }
    if (showSecrets && jwk) {
      (profile as unknown)['svcacctJwk'] = 'see below';
    }
    if (showSecrets && privateKey) {
      profile.amsterPrivateKey = 'see below';
    }
    if (!profile.authenticationService) {
      delete profile.authenticationService;
    }
    if (!profile.alias) {
      delete profile.alias;
    }
    if (!profile.defaultCredential) {
      delete profile.defaultCredential;
    }
    if (profile.preferredDeviceFlow === undefined) {
      delete profile.preferredDeviceFlow;
    }
    // Browser-login fields -- only ever written to a profile that's
    // actually completed a browser login at least once (see frodo-lib's
    // saveConnectionProfile(), which gates client id/scope behind
    // `preferredCredential === 'browser'`), so a plain username/password or
    // service-account profile will never have these keys at all. Omitted
    // here like every other optional field above, rather than shown as
    // permanently-blank rows for a feature the profile has never used.
    // authMode itself is frozen legacy-read-only (see saveConnectionProfile()'s
    // own remarks) -- still shown when present, since an old profile that
    // predates preferredCredential may still only have this to show.
    if (!profile.authMode) {
      delete profile.authMode;
    }
    if (!profile.browserLoginClientId) {
      delete profile.browserLoginClientId;
    }
    if (!profile.browserLoginScope) {
      delete profile.browserLoginScope;
    }
    const keyMap = {
      tenant: 'Host',
      alias: 'Alias',
      deploymentType: 'Deployment Type',
      username: 'Username',
      password: 'Password',
      logApiKey: 'Log API Key',
      logApiSecret: 'Log API Secret',
      authenticationService: 'Authentication Service',
      authenticationHeaderOverrides: 'Authentication Header Overrides',
      configurationHeaderOverrides: 'Configuration Header Overrides',
      svcacctName: 'Service Account Name',
      svcacctId: 'Service Account Id',
      svcacctJwk: 'Service Account JWK',
      svcacctScope: 'Service Account Scope',
      amsterPrivateKey: 'Amster Private Key',
      defaultCredential: 'Preferred Credential',
      preferredDeviceFlow: 'Preferred Device Flow',
      authMode: 'Auth Mode (legacy)',
      browserLoginClientId: 'Browser Login Client Id',
      browserLoginScope: 'Browser Login Scope',
    };
    // an earlier version saved a host with the user information that was typed
    const table = createObjectTable(
      showSecrets
        ? profile
        : {
            ...profile,
            tenant: removeUserInfo(profile.tenant),
            ...(profile.idmHost
              ? { idmHost: removeUserInfo(profile.idmHost) }
              : {}),
          },
      keyMap
    );
    printMessage(table.toString(), 'data');
    if (showSecrets && jwk) {
      printMessage(JSON.stringify(jwk), 'data');
    }
    if (showSecrets && privateKey) {
      printMessage(privateKey, 'data');
    }
    // What the browser or device session in the token cache can do (no login,
    // no request): the profile the library gives a live session, in the same words.
    const access = await readCachedAccessProfile(
      profile.tenant ?? host,
      profile.deploymentType
    );
    if (access && isInteractiveFlow(access.flow)) {
      const [heading, ...rest] = accessNoticeLines(access);
      printMessage(`\n${heading}`, 'data');
      for (const line of rest) printMessage(line, 'data');
    }
  } else {
    printMessage(`No connection profile ${host} found`, 'error');
    debugMessage(`ConnectionProfileOps.describeConnectionProfile: end [false]`);
    return false;
  }
  debugMessage(`ConnectionProfileOps.describeConnectionProfile: end`);
  return true;
}

export async function addExistingServiceAccount(
  serviceAccountId: string,
  privateKeyFile: string,
  validate: boolean
): Promise<boolean> {
  try {
    const data = fs.readFileSync(privateKeyFile);
    const jwk = JSON.parse(data.toString());
    if (validate) {
      showSpinner(`Validating service account ${serviceAccountId}...`);
      const token = await validateServiceAccount(serviceAccountId, jwk);
      if (token === null) {
        failSpinner(`Failed to validate service account ${serviceAccountId}.`);
        return false;
      } else {
        succeedSpinner(
          `Successfully validated service account ${serviceAccountId}.`
        );
      }
    }
    state.setServiceAccountId(serviceAccountId);
    state.setServiceAccountJwk(jwk);
    return true;
  } catch (error) {
    failSpinner(
      `Failed to validate service account ${serviceAccountId}: ${error}.`
    );
    printError(error);
  }
  return false;
}

/**
 * The interactive picker behind bare `frodo conn [host]` lives in the
 * interactive layer (see ConnectionProfilePickers.ts): the framework is
 * ambient, so ops carries no prompting code. This module keeps only the
 * non-interactive profile operations.
 */
