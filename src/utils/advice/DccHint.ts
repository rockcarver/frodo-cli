/**
 * The advice that goes with a write that the tenant refused because it takes no change to static configuration.
 *
 * PingOne Advanced Identity Cloud answers such a write with HTTP 403, with one of two texts: the environment is
 * immutable (the request carried no header of a Direct Configuration Control session), or no mutable session has been
 * initialised (it carried the header, and no session is open). The platform states what is wrong; how to go on is
 * advice in the words of this command line. It lives here, in a module without imports from the console code, so that
 * `printError` can use it without an import cycle.
 */

/** What the answer to a write with the header says when no session is open. */
const NO_SESSION_TEXT = 'a mutable session has not been initialised';

/** What the answer to a write without the header says. */
const IMMUTABLE_TEXT = 'this environment is immutable';

/** How deep to look through the errors that wrap errors. */
const MAX_DEPTH = 8;

/** How to open a session. */
const OPEN_A_SESSION =
  "open one with 'frodo dcc session init' and wait until 'frodo dcc session state' says that it is active";

/** No session is open, and the run works with `--dcc`. */
export const DCC_NO_SESSION_HINT = `No Direct Configuration Control session is open on this tenant: ${OPEN_A_SESSION}, then run the command again.`;

/** The run works without `--dcc`. */
export const DCC_IMMUTABLE_HINT = `This tenant takes no direct changes to static configuration. With Direct Configuration Control: ${OPEN_A_SESSION}, then run the command again with --dcc. Without it, make the change in a development environment and promote it.`;

/** The run works with `--dcc`, and the request is not one that a session changes. */
export const DCC_NOT_COVERED_HINT =
  'A Direct Configuration Control session does not cover this request: --dcc applies to static configuration of the tenant that the command runs on. Make the change in a development environment and promote it.';

/** The same for the tools of an MCP server, whose switch belongs to the server. */
export const DCC_NO_SESSION_MCP_HINT = `No Direct Configuration Control session is open on this tenant: a person can ${OPEN_A_SESSION}.`;

/** The server runs without `--dcc`. */
export const DCC_IMMUTABLE_MCP_HINT = `This tenant takes no direct changes to static configuration. With Direct Configuration Control, a person can ${OPEN_A_SESSION}, and start the server with 'frodo mcp server start --dcc'. Without it, the change is made in a development environment and promoted.`;

type Refusal = 'no-session' | 'immutable';

/** The refusal that an error is, or wraps. */
function refusalIn(error: unknown, depth = 0): Refusal | undefined {
  if (!error || typeof error !== 'object' || depth > MAX_DEPTH) {
    return undefined;
  }
  const { response, httpStatus, httpMessage, originalErrors } = error as {
    response?: { status?: unknown; data?: { message?: unknown } };
    httpStatus?: unknown;
    httpMessage?: unknown;
    originalErrors?: unknown;
  };
  const message = response?.data?.message ?? httpMessage;
  if ((response?.status ?? httpStatus) === 403 && typeof message === 'string') {
    if (message.includes(NO_SESSION_TEXT)) return 'no-session';
    if (message.includes(IMMUTABLE_TEXT)) return 'immutable';
  }
  if (Array.isArray(originalErrors)) {
    for (const inner of originalErrors) {
      const found = refusalIn(inner, depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * The advice for a refused write of static configuration.
 * @param error the error that an operation raised
 * @param dcc whether the run works with `--dcc` (`state.getDirectConfigurationControl()`)
 * @returns the advice, or undefined if the error is not such a refusal
 */
export function dccHintFor(error: unknown, dcc: boolean): string | undefined {
  switch (refusalIn(error)) {
    case 'no-session':
      return DCC_NO_SESSION_HINT;
    case 'immutable':
      return dcc ? DCC_NOT_COVERED_HINT : DCC_IMMUTABLE_HINT;
    default:
      return undefined;
  }
}

/**
 * The same advice in the result of an MCP tool.
 * @param error the error that a tool raised
 * @param dcc whether the server runs with `--dcc`
 * @returns the advice, or undefined if the error is not such a refusal
 */
export function dccMcpHintFor(
  error: unknown,
  dcc: boolean
): string | undefined {
  switch (refusalIn(error)) {
    case 'no-session':
      return DCC_NO_SESSION_MCP_HINT;
    case 'immutable':
      return dcc ? DCC_NOT_COVERED_HINT : DCC_IMMUTABLE_MCP_HINT;
    default:
      return undefined;
  }
}

/** The advice that this run has printed already, so that a run of many writes prints it once. */
const adviceGiven = new Set<string>();

/** Starts a run that gives the advice again. Only a test starts another run in the same process. */
export function startDccHintRun(): void {
  adviceGiven.clear();
}

/**
 * The advice for a refused write of static configuration, once for a run: a push of many objects is refused for each
 * of them, and the way on is the same each time.
 * @param error the error that an operation raised
 * @param dcc whether the run works with `--dcc`
 * @returns the advice the first time the run sees it, undefined later and for any other error
 */
export function dccHintOnce(error: unknown, dcc: boolean): string | undefined {
  const hint = dccHintFor(error, dcc);
  if (!hint || adviceGiven.has(hint)) return undefined;
  adviceGiven.add(hint);
  return hint;
}
