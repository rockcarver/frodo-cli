import { frodo, state, type CachedSessionSummary } from '@rockcarver/frodo-lib';
import { withoutUserInfo } from '../utils/connection/HostUserInfo';
import c from '../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createTable,
  printMessage,
} from '../utils/terminal/Console';

const { getConnectionProfileByHost } = frodo.conn;
const { isValidUrl } = frodo.utils;
const {
  list: listCachedSessions,
  deleteHost: deleteHostTokens,
  readToken: readCachedToken,
} = frodo.cache;

/**
 * Whether a cached token type is an AM SSO session token (opaque `tokenId`,
 * no OAuth2 concept of scope) or an OAuth2 access token (has `scope`/
 * `token_type`). Purely a name-shape mapping — no new data needed.
 */
function describeTokenKind(
  tokenType: CachedSessionSummary['tokenType']
): 'SSO Token' | 'OAuth2 Access Token' {
  return tokenType === 'userSession' || tokenType === 'browserUserSession'
    ? 'SSO Token'
    : 'OAuth2 Access Token';
}

/**
 * Human-readable label for a cached token's Frodo-internal type name —
 * `<credential source> <session kind>`, so e.g. `browserUserSession` reads
 * as "Browser Login Session" instead of exposing frodo-lib's own cache-key
 * vocabulary. "Pf" is PingFederate (a supported non-interactive login mode
 * when AM sits behind PingFederate as the IdP).
 */
const FRODO_SESSION_TYPE_LABELS: Record<
  CachedSessionSummary['tokenType'],
  string
> = {
  userSession: 'Username/Password Session',
  userBearer: 'Username/Password Access Token',
  pfUserBearer: 'PingFederate Access Token',
  saBearer: 'Service Account Access Token',
  pfSaBearer: 'PingFederate Service Account Access Token',
  browserUserSession: 'Browser Login Session',
  browserUserBearer: 'Browser Login Access Token',
  unknown: 'Unknown',
};

function describeFrodoSessionType(
  tokenType: CachedSessionSummary['tokenType']
): string {
  return FRODO_SESSION_TYPE_LABELS[tokenType] || tokenType;
}

/**
 * Friendlier display names for ForgeOps/classic's cryptic AM UI-privilege
 * role names (`roles`, from `frodo.user.readUser()`). Passes any unrecognized
 * role through as-is rather than hiding it.
 */
const FORGEOPS_CLASSIC_ROLE_LABELS: Record<string, string> = {
  'ui-global-admin': 'Global Admin',
  'ui-realm-admin': 'Realm Admin',
};

/**
 * Extracts the bare group name from a cloud (AIC) `isMemberOf` DN, e.g.
 * `'cn=super-admins,ou=groups,o=root,ou=identities'` -> `'super-admins'`.
 * Falls back to the raw DN if it doesn't match the expected shape, rather
 * than silently dropping it.
 */
function extractGroupName(dn: string): string {
  const match = dn.match(/^cn=([^,]+),/);
  return match ? match[1] : dn;
}

/**
 * Combines ForgeOps/classic's `roles` and cloud's `isMemberOf` — captured
 * once at login time (see frodo-lib's AuthenticateOps.ts) via the same
 * `frodo.user.readUser()` lookup `determineCallerTrustTier()` uses for MCP
 * trust-tier classification — into one human-readable admin-role display
 * string. Only one of the two is ever populated for a given session
 * (deployment-type-dependent), but both are checked and combined for
 * robustness. Returns `undefined` when neither is present, so the caller
 * can omit the row entirely rather than showing an empty value.
 */
function describeAdminRoles(
  roles: string[] | undefined,
  isMemberOf: string[] | undefined
): string | undefined {
  const labels = [
    ...(roles ?? []).map((role) => FORGEOPS_CLASSIC_ROLE_LABELS[role] || role),
    ...(isMemberOf ?? []).map(extractGroupName),
  ];
  return labels.length > 0 ? labels.join(', ') : undefined;
}

/**
 * Decrypts a browser-login cache entry to surface its granted OAuth2 scope
 * plus any richer metadata already captured for it at login time (see
 * AuthenticateOps.ts's `applySessionCaptureToken()` for ForgeOps/classic's
 * `universalId`/`latestAccessTime`/`AMCtxId`, and its cloud interactive
 * case's opportunistic `getTokenInfo()` capture) — all of it already
 * sitting in the cache, so this is still a pure local decrypt, never a
 * network call. Only attempted for `browserUserBearer`/`browserUserSession`:
 * those are the only token types whose cache-encryption key is derived from
 * the master key alone (see TokenCacheOps.ts's generateSessionKey()), so
 * they decrypt with zero extra input — every other cached type needs a
 * password/service-account credential this read-only, local command has no
 * way to collect. Defensive: the entry could have expired or been purged
 * between the earlier list() call and this read, so a failure here just
 * falls back to an empty detail rather than failing the whole `describe`.
 * Returns an ordered `{label: value}` record — plain, human-readable field
 * names, ready to spread straight into `describeSession()`'s per-session
 * property table.
 */
async function describeSessionDetail(
  session: CachedSessionSummary
): Promise<Record<string, string>> {
  if (session.tokenType === 'browserUserSession') {
    const detail: Record<string, string> = {
      Scope: 'n/a (SSO session, no OAuth2 scope)',
    };
    try {
      state.setHost(session.host);
      const token = (await readCachedToken(session.tokenType)) as {
        universalId?: string;
        latestAccessTime?: string;
        amCtxId?: string;
      };
      if (token?.universalId) detail['Universal ID'] = token.universalId;
      if (token?.latestAccessTime) {
        const parsed = Date.parse(token.latestAccessTime);
        detail['Latest Access'] = Number.isFinite(parsed)
          ? new Date(parsed).toLocaleString()
          : token.latestAccessTime;
      }
      if (token?.amCtxId) detail['AM Context ID'] = token.amCtxId;
    } catch {
      // Ignore - session details are best-effort enrichment only.
    }
    return detail;
  }
  if (session.tokenType !== 'browserUserBearer') {
    return { Scope: '—' };
  }
  const detail: Record<string, string> = { Scope: '—' };
  try {
    state.setHost(session.host);
    const token = (await readCachedToken(session.tokenType)) as {
      scope?: string;
      tokenInfo?: {
        sub?: string;
        tokenName?: string;
        auditTrackingId?: string;
      };
      roles?: string[];
      isMemberOf?: string[];
    };
    if (token?.scope) detail['Scope'] = token.scope;
    const adminRoles = describeAdminRoles(token?.roles, token?.isMemberOf);
    if (adminRoles) detail['Admin Role(s)'] = adminRoles;
    if (token?.tokenInfo?.sub) detail['Token Subject'] = token.tokenInfo.sub;
    if (token?.tokenInfo?.tokenName) {
      detail['Token Name'] = token.tokenInfo.tokenName;
    }
    if (token?.tokenInfo?.auditTrackingId) {
      detail['Audit Tracking ID'] = token.tokenInfo.auditTrackingId;
    }
  } catch {
    // Ignore - session details are best-effort enrichment only.
  }
  return detail;
}

/**
 * Formats a millisecond duration as a short, human-readable string, e.g.
 * "23m", "1h 5m", "2d 3h". Rounds down to whole minutes — a session's exact
 * remaining seconds aren't meaningful to a CLI user.
 */
function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes || parts.length === 0) parts.push(`${minutes}m`);
  return parts.join(' ');
}

/**
 * Renders a cache entry's status: how much longer it's valid for, then the
 * full expiration in local time (not UTC — matches this codebase's own
 * convention elsewhere, e.g. AdminOps.ts/SecretsOps.ts's toLocaleString()
 * usage). `expires` can be a corrupted/unparseable value left behind by an
 * old, since-fixed bug (frodo-lib's own isExpired computation now treats
 * those as expired, so this should be unreachable going forward — but a
 * listing must never crash on one bad entry, so this stays defensive rather
 * than assuming that invariant holds forever).
 */
function formatSessionStatus(session: CachedSessionSummary): string {
  if (!session.isExpired && Number.isFinite(session.expires)) {
    const remaining = formatDuration(session.expires - Date.now());
    return `expires in ${remaining} (${new Date(session.expires).toLocaleString()})`;
  }
  return Number.isFinite(session.expires)
    ? 'expired'
    : 'expired (corrupt cache entry)';
}

/**
 * Resolves a host/alias/substring argument to the canonical host string a
 * session was actually cached under, using the same connection-profile
 * resolution every other command already uses. Falls back to treating the
 * input as a literal host when no saved profile matches — a browser-login
 * session created with `frodo login --browser` (no `--save`) has no
 * connection profile at all, so this must still work for a bare host URL.
 *
 * `resolved: false` distinguishes "this alias/substring genuinely couldn't
 * be resolved to anything" from "resolved fine, just has zero cache
 * entries" — callers must not report the former as the latter's normal,
 * successful-but-empty "No cached session for X" message, which would
 * silently imply a real host was checked when it wasn't.
 */
async function resolveSessionHost(
  host: string
): Promise<{ host: string; resolved: boolean }> {
  try {
    const profile = await getConnectionProfileByHost(host);
    if (profile?.tenant) {
      return { host: profile.tenant, resolved: true };
    }
    // eslint-disable-next-line no-empty
  } catch {}
  // A full host URL is its own valid resolution even with no saved
  // connection profile (the browser-login-with-no---save case above) —
  // only a bare alias/substring that matched no profile is unresolved.
  return { host, resolved: isValidUrl(host) };
}

/**
 * Whether a cached session is one of the host. The user information that a
 * saved connection profile may hold in its host is no part of the comparison:
 * the token cache keeps the host without it.
 * @param {string} sessionHost the host of the cached session
 * @param {string} host the host that was resolved
 * @returns {boolean} true if it is the same host
 */
function isSessionOfHost(sessionHost: string, host: string): boolean {
  return withoutUserInfo(sessionHost) === withoutUserInfo(host);
}

/**
 * List every cached session across all hosts.
 */
export function listSessions(): void {
  const sessions = listCachedSessions();
  if (sessions.length === 0) {
    printMessage('No cached sessions.', 'info');
    return;
  }
  const table = createTable([
    'Host',
    'Realm',
    'Session Type',
    'Subject',
    'Status',
  ]);
  for (const session of sessions) {
    table.push([
      withoutUserInfo(session.host),
      session.realm,
      describeFrodoSessionType(session.tokenType),
      session.subject,
      formatSessionStatus(session),
    ]);
  }
  printMessage(table.toString(), 'data');
}

/**
 * Describe the cached session(s) for one host.
 * @param {string} host Host URL, unique substring, or alias
 */
export async function describeSession(host: string): Promise<void> {
  const { host: resolvedHost, resolved } = await resolveSessionHost(host);
  if (!resolved) {
    printMessage(
      `'${host}' is not a full host URL and could not be resolved to a host from a connection profile.`,
      'error'
    );
    process.exitCode = 1;
    return;
  }
  const shownHost = withoutUserInfo(resolvedHost);
  const sessions = listCachedSessions().filter((session) =>
    isSessionOfHost(session.host, resolvedHost)
  );
  if (sessions.length === 0) {
    printMessage(`No cached session for ${shownHost}`, 'info');
    return;
  }
  // A plain key/value table, hand-built rather than createObjectTable()'s
  // automatic nesting: each session gets a "Session N" heading row (not
  // type/subject — a host can have more than one session of the same type
  // — type and subject are properties inside the block instead), followed
  // by a blank row, then its properties. Headings are one flat level, not
  // nested under each other, so createKeyValueTable() (used the same way
  // AdminOps.ts's OAuth2 client/issuer displays already do) is a better
  // fit here than createObjectTable()'s recursive indentation.
  printMessage(`Cached session(s) for ${shownHost}:\n`, 'info');
  const table = createKeyValueTable();
  for (let index = 0; index < sessions.length; index++) {
    const session = sessions[index];
    const properties: Record<string, string> = {
      'Session Type': describeFrodoSessionType(session.tokenType),
      Subject: session.subject,
      Realm: session.realm,
      'Token Type': describeTokenKind(session.tokenType),
      Status: formatSessionStatus(session),
      ...(await describeSessionDetail(session)),
    };
    // Blank row between sessions (not before the first — the blank line
    // already printed before the table covers that), plus one after every
    // heading, so each session reads as a clearly separated block.
    if (index > 0) {
      table.push(['', '']);
    }
    table.push([c.heading(`Session ${index + 1}`), '']);
    table.push(['', '']);
    for (const [label, value] of Object.entries(properties)) {
      table.push([c.heading(label), value]);
    }
  }
  printMessage(table.toString(), 'data');
}

/**
 * Delete the cached session(s) for one host. v1 scope: clears the local
 * token cache only — no server-side AM session invalidation or OAuth2
 * token revocation. See docs/BROWSER_LOGIN.md.
 * @param {string} host Host URL, unique substring, or alias
 */
export async function deleteSession(host: string): Promise<void> {
  const { host: resolvedHost, resolved } = await resolveSessionHost(host);
  if (!resolved) {
    printMessage(
      `'${host}' is not a full host URL and could not be resolved to a host from a connection profile.`,
      'error'
    );
    process.exitCode = 1;
    return;
  }
  const shownHost = withoutUserInfo(resolvedHost);
  const hadInteractiveSession = listCachedSessions().some(
    (session) =>
      isSessionOfHost(session.host, resolvedHost) &&
      (session.tokenType === 'browserUserBearer' ||
        session.tokenType === 'browserUserSession')
  );
  const deleted = deleteHostTokens(resolvedHost);
  if (!deleted) {
    printMessage(`No cached session for ${shownHost}`, 'info');
    return;
  }
  printMessage(`Deleted cached session for ${shownHost}`);
  if (hadInteractiveSession) {
    printMessage(
      'This only cleared the local session cache. It did not invalidate the session or revoke the token on the server.',
      'info'
    );
  }
}
