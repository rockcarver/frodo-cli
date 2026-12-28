import { frodo, state } from '@rockcarver/frodo-lib';

/**
 * Whether Direct Configuration Control (DCC) applies to the tenant of the
 * session, which the `frodo dcc session` commands ask before they send
 * anything to the session.
 */

/** The environment feature that Direct Configuration Control is installed as. */
export const DCC_FEATURE_ID = 'customer-controlled-config';
/** The scope that reading the environment features needs (`fr:idc:feature:*` holds it too). */
export const FEATURE_READ_SCOPE = 'fr:idc:feature:read';
/**
 * - `applies`: the environment is immutable and DCC is installed
 * - `direct-changes`: the tenant takes changes directly (`immutable: false`)
 * - `not-enabled`: the environment is immutable and DCC is not installed
 * - `unknown`: it could not be checked, so the command is tried anyway and the
 *   tenant decides
 */
export type DccVerdict =
  'applies' | 'direct-changes' | 'not-enabled' | 'unknown';

export type DccAvailability = {
  verdict: DccVerdict;
  /** `unknown` because the login cannot read the environment features. */
  featureScopeMissing?: boolean;
};

/** How deep to look through the errors that wrap errors. */
const MAX_DEPTH = 8;

/**
 * Whether an error says that the login lacks a scope: the library refused the
 * request before sending it, or the tenant answered 403 for it.
 * @param {unknown} error the error that an operation raised
 * @returns {boolean} true if a scope is what is missing
 */
export function isMissingScope(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > MAX_DEPTH) return false;
  const { code, response, originalErrors } = error as {
    code?: unknown;
    response?: { status?: unknown; data?: unknown };
    originalErrors?: unknown;
  };
  if (code === 'INSUFFICIENT_SCOPE') return true;
  if (
    response?.status === 403 &&
    /sufficient scope|insufficient_scope/i.test(JSON.stringify(response.data))
  ) {
    return true;
  }
  return (
    Array.isArray(originalErrors) &&
    originalErrors.some((inner) => isMissingScope(inner, depth + 1))
  );
}

async function readImmutable(): Promise<unknown> {
  // not frodo.info.getInfo(): it also reads the service account over IDM, which
  // an account that only has the scopes of DCC cannot
  const info = (await frodo.rawConfig.exportRawConfig({
    path: 'environment/info',
    apiVersion: { protocol: '1.0', resource: '1.0' },
  })) as { immutable?: unknown };
  return info?.immutable;
}

async function readAvailability(): Promise<DccAvailability> {
  let immutable: unknown;
  try {
    immutable = await readImmutable();
  } catch {
    return { verdict: 'unknown' };
  }
  if (immutable === false) return { verdict: 'direct-changes' };
  if (immutable !== true) return { verdict: 'unknown' };
  try {
    // for an account that was granted the read scope alone, the library asks
    // for a token with that scope
    const feature = (await frodo.cloud.env.readEnvFeatures()).find(
      ({ _id }) => _id === DCC_FEATURE_ID
    );
    if (!feature || feature.status === 'uninstalled') {
      return { verdict: 'not-enabled' };
    }
    // another word can be an install that is running: the tenant decides
    return {
      verdict: feature.status === 'installed' ? 'applies' : 'unknown',
    };
  } catch (error) {
    return { verdict: 'unknown', featureScopeMissing: isMissingScope(error) };
  }
}

/**
 * Find out whether DCC applies to the tenant of the session. It never fails:
 * what cannot be read makes the answer `unknown`.
 * @returns {Promise<DccAvailability>} the answer
 */
export async function readDccAvailability(): Promise<DccAvailability> {
  // a check must not change who the session is: the library would otherwise
  // switch to another credential of the connection profile when a read is
  // refused for a scope, and the command would then run as that one
  const escalate = state.getPrivilegeEscalationHandler();
  state.setPrivilegeEscalationHandler(undefined);
  try {
    return await readAvailability();
  } finally {
    state.setPrivilegeEscalationHandler(escalate);
  }
}
