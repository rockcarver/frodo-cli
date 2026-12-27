/**
 * The host name of a tenant: what a run over a whole tenant shows in its plan and asks to be typed to confirm.
 * @param {string} host the host of the connection, a URL or a name
 * @returns {string} the host name, or the text as it is when it is no URL
 */
export function hostNameOf(host: string): string {
  try {
    return new URL(host).hostname || host;
  } catch {
    return host;
  }
}
