/**
 * The command line's part of the requirement for post-quantum TLS (`--require-pqc`, `FRODO_REQUIRE_PQC`): the requirement
 * itself, and what it refuses, are the library's (`state.setRequirePqc`, which holds every request of the library). Here
 * it is put in force before the first connection, and the requests that the command line makes itself are held to it.
 */
import {
  frodo,
  state,
  type FrodoError,
  type TlsInfo,
} from '@rockcarver/frodo-lib';
import { printError, verboseMessage } from '../utils/terminal/Console';

/** The option that requires post-quantum TLS. */
export const REQUIRE_PQC_FLAG = '--require-pqc';

/** How many redirects a request of the command line follows. */
const MAX_REDIRECTS = 20;

/** The status codes of a redirect that a request follows. */
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** What a TLS stack says when the two sides have no version or key exchange group in common. */
const HANDSHAKE_REFUSAL =
  /handshake[ _]failure|protocol[ _]version|unsupported[ _]protocol|wrong[ _]curve|no[ _]suitable[ _]key[ _]share|illegal[ _]parameter/i;

/**
 * Require post-quantum TLS from here on, for this process and the ones it starts.
 */
export function requirePqc(): void {
  // the web console starts its engines as processes of their own, with the environment of this one
  process.env.FRODO_REQUIRE_PQC = '1';
  state.setRequirePqc(true);
}

/**
 * Put the requirement in force before anything is sent: the update check of a start runs before the command line is
 * parsed. It is asked of the command line as it stands, so that a value that is spelled like the option asks for it too,
 * which only makes the run stricter.
 * @param {string[]} argv the command line
 * @returns {boolean} true if post-quantum TLS is required
 */
export function applyPqcSwitchToState(argv: string[] = process.argv): boolean {
  if (argv.includes(REQUIRE_PQC_FLAG)) requirePqc();
  // with the variable alone the library applies the TLS settings at its first request; a request of the command line
  // itself can come before that
  else if (state.getRequirePqc()) state.setRequirePqc(true);
  return state.getRequirePqc();
}

/** A host name of this computer, as the `hostname` of a URL writes it. */
export function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  );
}

/**
 * Whether the environment names a proxy for a plain HTTP request to the address. `fetch` uses that proxy when Node.js is
 * told to (NODE_USE_ENV_PROXY, or --use-env-proxy in NODE_OPTIONS or on its command line) and the library uses it
 * always, so a named proxy counts however Node.js was started, unless NO_PROXY names the address.
 */
function usesProxyForHttp(url: URL): boolean {
  if (!(process.env.http_proxy || process.env.HTTP_PROXY)) return false;
  // an empty no_proxy counts before NO_PROXY, as it does for fetch
  const exempt = process.env.no_proxy ?? process.env.NO_PROXY ?? '';
  return !exempt
    .split(/[,\s]+/)
    .some((entry) =>
      ['*', url.hostname, url.host].includes(entry.toLowerCase())
    );
}

/**
 * Refuse an address that cannot meet the requirement, by the rules that the library holds its own requests to.
 * @param {URL} url the address
 * @throws {Error} for plain HTTP to another computer or through a proxy, and when certificates are not checked
 */
function assertAllowed(url: URL): void {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error(
      `Post-quantum TLS is required, and a connection that does not check the certificate of the server is refused: the environment variable NODE_TLS_REJECT_UNAUTHORIZED is 0. Nothing was sent to ${url.host}.`
    );
  }
  if (url.protocol === 'https:') return;
  let advice = '';
  if (url.protocol === 'http:' && isLoopback(url.hostname)) {
    if (!usesProxyForHttp(url)) return;
    advice = ` HTTP_PROXY names a proxy: name ${url.hostname} in NO_PROXY to reach it without one.`;
  }
  throw new Error(
    `Post-quantum TLS is required, and ${url.protocol}//${url.host} is not encrypted. Only an address of this computer that no proxy is used for is accepted over plain HTTP. Nothing was sent to it.${advice}`
  );
}

/** `fetch`, with a failed handshake said as what it is under the requirement. */
async function send(url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    const cause = (error as { cause?: { code?: unknown; message?: unknown } })
      .cause;
    if (
      HANDSHAKE_REFUSAL.test(
        `${String(cause?.code ?? '')} ${String(cause?.message ?? '')}`
      )
    ) {
      throw new Error(
        `The TLS handshake with ${url.host} failed. Post-quantum TLS is required, so only TLS 1.3 with the key exchange group X25519MLKEM768 was offered: the server, or a proxy that ends TLS on the way, may not support it.`,
        { cause: error }
      );
    }
    throw error;
  }
}

/**
 * `fetch` for the requests that the command line makes itself. Without the requirement it is `fetch`. With it, plain
 * HTTP is refused as the library refuses it, also where a redirect leads to it: the redirects are followed here, one
 * address at a time.
 * @param {string} url the address
 * @param {RequestInit} init as for `fetch`
 * @returns {Promise<Response>} the answer
 */
export async function fetchWithPqcRequirement(
  url: string,
  init?: RequestInit
): Promise<Response> {
  if (!state.getRequirePqc()) return init ? fetch(url, init) : fetch(url);
  let target = new URL(url);
  assertAllowed(target);
  // a caller that wants no redirect followed gets that from fetch itself
  if (init?.redirect === 'error' || init?.redirect === 'manual') {
    return send(target, init);
  }
  const method = (init?.method ?? 'GET').toUpperCase();
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await send(target, { ...init, redirect: 'manual' });
    const location = response.headers.get('location');
    if (!REDIRECTS.has(response.status) || !location) return response;
    // only a read is repeated at another address
    if (method !== 'GET' && method !== 'HEAD') {
      throw new Error(
        `The ${method} request to ${target.host} was answered with a redirect, which is not followed.`
      );
    }
    target = new URL(location, target);
    assertAllowed(target);
  }
  throw new Error(`Too many redirects from ${new URL(url).host}.`);
}

/**
 * What TLS negotiated for the connection to the host: the version, the cipher and, where the runtime names it, the key
 * exchange group, which is what shows whether the key exchange was post-quantum. It is an addition to what a command
 * says, so a failure to read it does not fail the command; under the requirement, where the answer is the proof, the
 * failure is shown.
 * @returns {Promise<TlsInfo | undefined>} what was negotiated, or undefined over plain HTTP and when it cannot be read
 */
export async function readNegotiatedTls(): Promise<TlsInfo | undefined> {
  try {
    return (await frodo.info.getTlsInfo()) ?? undefined;
  } catch (error) {
    if (state.getRequirePqc()) printError(error);
    else {
      const why = (error as FrodoError).getCombinedMessage?.() ?? error.message;
      verboseMessage(`Cannot read the TLS settings: ${why}`);
    }
    return undefined;
  }
}
