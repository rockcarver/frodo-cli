/**
 * The advice for an error of frodo-lib, in the words of the command line.
 *
 * frodo-lib states what is wrong ("Browser login on ForgeOps requires an
 * OAuth2 client id, and none is set.", "requires a Log API key/secret, which is
 * not configured for this connection") and tags the error with a stable code.
 * How to fix it is advice about options, commands and environment variables
 * of this command line, so it lives here (core 0001: the library is the
 * brain, the CLI a thin wrapper; the library does not know its caller).
 *
 * A hint is printed after the error, only for an error that carries one of
 * these codes: after a failed login (`getTokens`), after a delete of a
 * connector server that did not go as planned, and in the result of an MCP
 * tool that failed (`buildErrorResult`). An error of a library that still words
 * the advice itself carries no code, so nothing is printed twice.
 *
 * The PROXY_* codes are those of a request that failed because of its proxy
 * (frodo-lib states which proxy and what it did). Their hints name the
 * variables the proxy support reads, and never print the proxy URL: it can
 * carry credentials.
 */

import type { FrodoError } from '@rockcarver/frodo-lib';
import { AIR_GAPPED_HINT } from '../advice/AirGapHint';
import {
  ESV_PLACEHOLDER_RECOVERY_DOC,
  ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
  ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
} from '../advice/EsvPlaceholderHint';
import { printMessage } from './Console';

/** The identity of an error condition, as frodo-lib names it (`FrodoError.code`). */
export type FrodoErrorCode = NonNullable<FrodoError['code']>;

const PROXY_VARIABLES = 'HTTPS_PROXY or HTTP_PROXY';

const BROWSER_LOGIN_DOC =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/BROWSER_LOGIN.md';

const POST_QUANTUM_DOC =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/POST_QUANTUM.md';

/**
 * One line of advice for each code of frodo-lib, keyed by code. The type makes
 * a code that the library adds a compile error here until it has a hint.
 *
 * Every option, command and environment variable named here must exist in
 * this command line: `ErrorCodeHints.test.js` checks it against the command
 * tree.
 */
export const ERROR_CODE_HINTS: Record<FrodoErrorCode, string> = {
  BROWSER_LOGIN_NO_SESSION: `Run 'frodo login --browser' first.`,
  LOGIN_NO_STORED_PASSWORD: `Pass the password as the password argument (or set FRODO_PASSWORD), or leave out the user to use the stored connection profile as it is.`,
  BROWSER_LOGIN_DEPLOYMENT_TYPE_UNKNOWN: `Pass --type cloud, forgeops or classic, or save a connection profile for this host with a deployment type set.`,
  BROWSER_LOGIN_REDIRECT_URI_NOT_SUPPORTED: `Pass --login-client-id with your own registered OAuth2 client if you need a different redirect URI.`,
  BROWSER_LOGIN_FORGEOPS_CLIENT_ID_REQUIRED: `Pass --login-client-id (or set FRODO_LOGIN_CLIENT_ID) with a public client registered in the realm's own OAuth2 provider. 'frodo login setup' creates one. See ${BROWSER_LOGIN_DOC}`,
  BROWSER_LOGIN_CLASSIC_CLIENT_ID_REQUIRED: `Pass --login-client-id (or set FRODO_LOGIN_CLIENT_ID) with a public client registered in the realm's own OAuth2 provider; it needs a session-capture script. 'frodo login setup' creates both. See ${BROWSER_LOGIN_DOC}`,
  BROWSER_LOGIN_CLASSIC_SESSION_CAPTURE_REQUIRED: `Use --browser, not --device, and run 'frodo login setup' to set up the client and its session-capture script. See ${BROWSER_LOGIN_DOC}`,
  LOG_API_CREDENTIAL_MISSING: `Set FRODO_LOG_KEY and FRODO_LOG_SECRET for the server, or add the key and secret to the connection profile with 'frodo conn set --log-api-key <key> --log-api-secret <secret>'.`,
  PROXY_AUTHENTICATION_REQUIRED: `Check the user name and password in the proxy URL of ${PROXY_VARIABLES} (http://user:password@host:port, special characters percent-encoded). If the tenant is reachable without the proxy, list its host in NO_PROXY.`,
  PROXY_TUNNEL_REFUSED: `Check that the proxy allows connections to the tenant's host and port. If the tenant is reachable without the proxy, list its host in NO_PROXY.`,
  PROXY_CONNECTION_REFUSED: `Check the address and port of the proxy in ${PROXY_VARIABLES}, and that the proxy is running and reachable from this machine.`,
  PROXY_CONNECTION_CLOSED: `Check that ${PROXY_VARIABLES} point at a proxy, with the scheme it speaks (http or https). Then check that the proxy allows the tenant's host.`,
  PROXY_UNREACHABLE: `Check the host name of the proxy in ${PROXY_VARIABLES} for typos, and that this machine can reach it (network, VPN, DNS).`,
  INSUFFICIENT_SCOPE: `The credential of this connection lacks a scope that the operation needs (named above). Log in with a service account that is granted it ('frodo conn save' saves a service account with the connection profile); browser login cannot obtain every scope.`,
  NO_AM_SESSION: `A device login (--device) carries no Access Management session, so Access Management cannot be used with it. Log in with 'frodo login --browser', or use a service account ('frodo conn save' saves one with the connection profile).`,
  DEVICE_LOGIN_TOKEN_NOT_ISSUED: `A device login that asks for the scope fr:am:* can be approved and still fail when the token is issued. Pass --login-scope without fr:am:*, or use 'frodo login --browser' or a service account when you need Access Management.`,
  CIMD_PROFILES_NOT_AVAILABLE: `This deployment does not offer CIMD profiles: its AM does not list the CIMDProfile agent type. PingOne Advanced Identity Cloud tenants on a current version do; a self-hosted deployment needs a PingAM version that includes them.`,
  LOG_API_RATE_LIMITED: `The Log API allows 60 requests per minute for each environment, shared with everything else that reads its logs. Wait a minute and run the command again. 'frodo log tail' waits out the limit by itself, and its --keep-trying option keeps a tail following through longer outages.`,
  AIR_GAPPED: AIR_GAPPED_HINT,
  REQUEST_PATH_REFUSED: `A value that was given (an id, a name or a path) would have made a request leave its route: the request was not sent. Give an id or a name as the tenant lists it, without a . or .. part, a slash, a backslash, a ? or a #.`,
  OPERATION_NOT_AVAILABLE: `PingOne Advanced Identity Cloud does not offer this operation in this realm, for example SAML2 providers, agents or OAuth2 clients in the root realm. The realm is not empty and your credential is not at fault: choose another realm, or leave this type out.`,
  ESV_PLACEHOLDER_UNRESOLVED: ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
  ESV_PLACEHOLDER_UNVERIFIED: ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
  NODE_VERSION_INVALID: `The node type version is not a version, and nothing was sent. Give it as two or three numbers joined by dots, such as 2.0 (at most 12 characters), or leave it out, or give latest, to use the default version.`,
  CONNECTOR_SERVER_NOT_FOUND: `Give the name of a connector server as the tenant has it: 'frodo config pull connector-servers' writes the connector servers to a file.`,
  CONNECTOR_SERVER_CONFIG_CHANGED: `Nothing was deleted. Read the connector servers and their clusters again, and repeat the delete if it is still what you want.`,
  CONNECTOR_SERVER_CONFIG_RESTORED: `Nothing was deleted. Check that nobody else is changing the connector servers, then repeat the delete.`,
  CONNECTOR_SERVER_CONFIG_STATE_UNKNOWN: `Check the connector servers and the server clusters before you change anything else: 'frodo config pull connector-servers' writes them to a file.`,
  MASKED_VALUE_NOT_KEPT: `Nothing was sent. Give the secret itself in the place of <frodo:masked>. To read secrets with the tools, the person who runs the MCP server starts it with 'frodo mcp server start --show-secrets'.`,
  ENCRYPTED_SECRET_NOT_KEPT: `Nothing was sent. Set FRODO_EXPORT_KEY to the key that the export was encrypted with (the export key, or the content of the master key file of the machine that made the export) and import again, or put the secret itself in the file in the place of the encrypted entry.`,
  PQC_RUNTIME_UNSUPPORTED: `Run frodo as the release binary, or on a Node.js 26 that is built with OpenSSL 3.5 or later. To connect without the requirement, leave out --require-pqc and unset FRODO_REQUIRE_PQC. See ${POST_QUANTUM_DOC}`,
  PQC_INSECURE_REFUSED: `Leave out -k (--insecure) and unset NODE_TLS_REJECT_UNAUTHORIZED. A connection profile that was saved with -k keeps allowing insecure connections: delete it ('frodo conn delete') and save it again without -k. For a certificate of your own authority, set NODE_EXTRA_CA_CERTS to its file.`,
  PQC_PLAIN_HTTP_REFUSED: `Use the https: address. Plain HTTP is accepted only for an address of this computer that no proxy is used for.`,
  PQC_HANDSHAKE_FAILED: `The server, or a proxy that ends TLS on the way, has to offer TLS 1.3 with the key exchange group X25519MLKEM768. If the tenant is reachable without the proxy, list its host in NO_PROXY. To accept a classical key exchange instead, leave out --require-pqc and unset FRODO_REQUIRE_PQC. See ${POST_QUANTUM_DOC}`,
  CREDENTIAL_STORAGE_REFUSED: `Nothing was saved or created in the tenant. Sign in with 'frodo login --browser --save', which saves no password or key, or keep the master key elsewhere (FRODO_MASTER_KEY from a secret manager, or a key file in a memory file system named by FRODO_MASTER_KEY_PATH) with no copy of it on the disk, or save them anyway with 'frodo conn save --allow-local-master-key'. A browser session reaches only AM, IDM, ESVs and monitoring; with --device it cannot reach AM either.`,
  SIGNING_ALGORITHM_NOT_ACCEPTED: `Use a service account with an RSA key or an EC P-256 key (PingOne Advanced Identity Cloud accepts RS256 and ES256): give it with --sa-id and --sa-jwk-file, or save a connection profile with 'frodo conn save', which creates one with an RSA key.`,
};

/** How deep to look through the errors that wrap errors. */
const MAX_DEPTH = 8;

/**
 * True for an error of a class that extends `FrodoError`. A class of the
 * library that does names itself (the refusal of a request path is a
 * `RequestPathRefusedError`), so the name alone does not tell an error of the
 * library. The class is looked for by its name along the prototype chain, as
 * the name is looked for in the error: nothing of the library is imported at run
 * time.
 */
function extendsFrodoError(candidate: object): boolean {
  for (
    let prototype: unknown = Object.getPrototypeOf(candidate);
    prototype;
    prototype = Object.getPrototypeOf(prototype)
  ) {
    const constructor = Object.hasOwn(prototype as object, 'constructor')
      ? (prototype as { constructor?: { name?: unknown } }).constructor
      : undefined;
    if (constructor?.name === 'FrodoError') return true;
  }
  return false;
}

/**
 * The code of the condition an error reports: its own, or that of an error it
 * wraps (frodo-lib wraps a login failure as "Error getting tokens").
 * Only a code that has a hint counts. Transport errors have a `code` of their
 * own (`ECONNREFUSED`); only a `FrodoError` (or an error of a class that extends
 * it) is asked.
 * @param error the error that a login raised
 * @returns the code, or undefined if the error carries none that has a hint
 */
export function errorCodeOf(error: unknown): FrodoErrorCode | undefined {
  const look = (
    candidate: unknown,
    depth: number
  ): FrodoErrorCode | undefined => {
    if (!candidate || typeof candidate !== 'object' || depth > MAX_DEPTH) {
      return undefined;
    }
    const { name, code, originalErrors } = candidate as {
      name?: unknown;
      code?: unknown;
      originalErrors?: unknown;
    };
    if (
      (name === 'FrodoError' || extendsFrodoError(candidate)) &&
      typeof code === 'string' &&
      Object.hasOwn(ERROR_CODE_HINTS, code)
    ) {
      return code as FrodoErrorCode;
    }
    if (Array.isArray(originalErrors)) {
      for (const inner of originalErrors) {
        const found = look(inner, depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return look(error, 0);
}

/**
 * The advice for an answer of 503 (core 0030). When AM answers 503 soon after an import, a script that names an ESV
 * that does not exist can be the reason (one report; the documentation names a reference to an ESV that does not
 * exist as a cause of system errors), and then nothing can log in to repair it. The command line does not know that
 * this is the reason, so the advice says "if", and links the recovery guide. It is the CLI's: the library words the
 * facts and never names a guide.
 */
export const SERVICE_UNAVAILABLE_HINT = `If you changed configuration just before, an unresolved ESV placeholder in a script can stop AM from starting: see ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/**
 * Whether an error is an answer of 503 (Service Unavailable), or wraps one. The status is read from what the error
 * says it is: an HTTP error that carries a response, or the `httpStatus` of a `FrodoError` that wraps one directly.
 * The wording of a message is not read.
 * @param error the error that an operation raised
 * @returns true if the error, or an error that it wraps, answers with the status 503
 */
export function isServiceUnavailable(error: unknown): boolean {
  const look = (candidate: unknown, depth: number): boolean => {
    if (!candidate || typeof candidate !== 'object' || depth > MAX_DEPTH) {
      return false;
    }
    const { httpStatus, response, originalErrors } = candidate as {
      httpStatus?: unknown;
      response?: { status?: unknown } | null;
      originalErrors?: unknown;
    };
    if (httpStatus === 503 || response?.status === 503) return true;
    return (
      Array.isArray(originalErrors) &&
      originalErrors.some((inner) => look(inner, depth + 1))
    );
  };
  return look(error, 0);
}

/**
 * The advice for a failed login, or for a tool of the MCP server that failed.
 * The hint for a code of the library comes first; an answer of 503 gets the
 * advice for it when no code has one.
 * @param error the error that a login raised
 * @returns one line of advice, or undefined if the error carries no code that has a hint and is no answer of 503
 */
export function errorHintFor(error: unknown): string | undefined {
  const code = errorCodeOf(error);
  if (code) return ERROR_CODE_HINTS[code];
  return isServiceUnavailable(error) ? SERVICE_UNAVAILABLE_HINT : undefined;
}

/**
 * Prints the advice for an error, after the error itself.
 * @param error the error that a login or an operation raised
 */
export function printErrorHint(error: unknown): void {
  const hint = errorHintFor(error);
  if (hint) printMessage(hint, 'info');
}
