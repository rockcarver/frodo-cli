import {
  frodo,
  type DirectConfigurationSessionState,
} from '@rockcarver/frodo-lib';
import { sleep } from '../../utils/configtree/FrConfig';
import { secondsToMilliseconds } from '../../utils/operation/SecondsOption';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import {
  FEATURE_READ_SCOPE,
  isMissingScope,
  readDccAvailability,
  type DccAvailability,
} from './DccAvailabilityOps';
import {
  adviceFor,
  detailsOf,
  phaseOf,
  sessionSentence,
  statusOf,
  type SessionPhase,
} from './DccSessionStates';

/** How often `--wait` reads the state. */
const POLL_INTERVAL_MS = 10000;
/** How long `--wait` waits without `--timeout`: as long as `config promote`. */
const DEFAULT_WAIT_SECONDS = 2700;
/** Members of the body of an error that the message of the error holds already. */
const IN_ERROR_MESSAGE = [
  'code',
  'error',
  'reason',
  'message',
  'detail',
  'error_description',
];

const ABORTED_MESSAGE = `Configuration aborted and direct configuration session ended. Use 'frodo dcc session init' to start a new session.`;
const APPLIED_MESSAGE = `Configuration applied and direct configuration session ended. Use 'frodo dcc session init' to start a new session.`;

/** The scope of init, apply and abort. */
const SESSION_SCOPE = 'fr:idc:direct-configuration:session:*';
/** The scope of state. */
const SESSION_READ_SCOPE = `fr:idc:direct-configuration:session:read (or ${SESSION_SCOPE})`;

/** Why a tenant on which DCC does not apply is such a tenant. */
const NOT_APPLICABLE = {
  'direct-changes':
    'This tenant takes direct changes: Direct Configuration Control (DCC) is not needed here.',
  'not-enabled':
    'Direct Configuration Control (DCC) is not enabled for this environment.',
};

/** A command says that the tenant did not do what it was asked, and how to look. */
function notDone(what: string, response: DirectConfigurationSessionState) {
  printMessage(
    `${what}${statusOf(response)}. Use 'frodo dcc session state' to check.`
  );
}

/** Say on stderr what to do next, and what else the tenant said. */
function explain(response: DirectConfigurationSessionState) {
  const advice = adviceFor(phaseOf(response));
  if (advice) printMessage(advice, 'info');
  const details = detailsOf(response);
  if (details) printMessage(details, 'info');
}

/** The body of the answer that an error, or an error that it wraps, holds. */
function answerOf(error: unknown, depth = 0): unknown {
  if (!error || typeof error !== 'object' || depth > 8) return undefined;
  const { response, originalErrors } = error as {
    response?: { data?: unknown };
    originalErrors?: unknown;
  };
  if (response?.data) {
    return frodo.utils.getPrintableResponseData(error as Error);
  }
  return Array.isArray(originalErrors)
    ? originalErrors
        .map((inner) => answerOf(inner, depth + 1))
        .find((answer) => answer !== undefined)
    : undefined;
}

/**
 * Ask whether DCC applies. A login that cannot read the environment features is
 * told with `--verbose` before the command is sent, so that a command that then
 * works has said it too.
 * @returns {Promise<DccAvailability>} the answer
 */
async function checkDcc(): Promise<DccAvailability> {
  const dcc = await readDccAvailability();
  if (dcc.featureScopeMissing) {
    verboseMessage(
      `Could not read the environment features: the login lacks the scope ${FEATURE_READ_SCOPE} (or fr:idc:feature:*). Sending the command without knowing whether Direct Configuration Control is enabled.`
    );
  }
  return dcc;
}

/**
 * A command that changes the session ends here when DCC does not apply: say why.
 * @param {DccAvailability} dcc whether DCC applies
 * @param {boolean} json print the message as an object, as the other failures are
 * @returns {boolean} true if nothing must be sent
 */
function refused(dcc: DccAvailability, json: boolean): boolean {
  if (dcc.verdict !== 'direct-changes' && dcc.verdict !== 'not-enabled') {
    return false;
  }
  const message = `${NOT_APPLICABLE[dcc.verdict]} Nothing was sent.`;
  printMessage(json ? JSON.stringify({ error: message }) : message, 'error');
  return true;
}

/**
 * Prints the state of a session as one JSON document on stdout, which is what `--json` asks for.
 * @param {DirectConfigurationSessionState} response the state that the tenant answered
 */
function printState(response: DirectConfigurationSessionState): void {
  printMessage(JSON.stringify(response, null, 2), 'data');
}

/**
 * Report a call of the session API that failed, and name the scopes that the login lacks.
 * @param {Error} error what the call raised
 * @param {boolean} json print the error as an object
 * @param {DccAvailability} dcc whether DCC applies
 * @param {string} scope the scope that the call needs
 */
function reportSessionError(
  error: Error,
  json: boolean,
  dcc: DccAvailability,
  scope: string
) {
  if (json) {
    printMessage(JSON.stringify({ error: error.message }), 'error');
  } else {
    printError(error);
  }
  if (isMissingScope(error)) {
    printMessage(
      `The login lacks the scope ${scope} that this command needs.`,
      'info'
    );
  }
  if (dcc.featureScopeMissing) {
    printMessage(
      `Could not check whether Direct Configuration Control is enabled for this environment: the login lacks the scope ${FEATURE_READ_SCOPE} (or fr:idc:feature:*), which only a service account can have.`,
      'info'
    );
  }
  const details = detailsOf(answerOf(error), IN_ERROR_MESSAGE);
  if (details) printMessage(details, 'info');
}

/** The sentence of a session that is ready for changes. */
function initializedSentence(
  response: DirectConfigurationSessionState
): string {
  return `Direct configuration session initialized. Changes can be applied or aborted${statusOf(response)}.`;
}

/** The sentence of an apply that was waited for and did not go through. */
function applyFailure(
  response: DirectConfigurationSessionState,
  phase: SessionPhase
): string {
  switch (phase) {
    case 'failed':
      return `Direct configuration session encountered an error${statusOf(response)}.`;
    case 'missing-esv':
      return `The configuration was not applied: ESVs that it names are missing${statusOf(response)}.`;
    case 'none':
      return `The configuration was not applied: the direct configuration session was aborted${statusOf(response)}. Use 'frodo dcc session init' to start a new session.`;
    default:
      return `The configuration was not applied${statusOf(response)}.`;
  }
}

/** What `--wait` waits for after a call of the session API, and what it says. */
type Goal = {
  /** what the session does while it is not there yet */
  busy: SessionPhase;
  /** where it has to get to */
  reached: SessionPhase;
  /** what was waited for, as it ends "waiting for ..." */
  awaited: string;
  done: (response: DirectConfigurationSessionState) => string;
  failed: (
    response: DirectConfigurationSessionState,
    phase: SessionPhase
  ) => string;
};

const INIT_GOAL: Goal = {
  busy: 'initialising',
  reached: 'initialised',
  awaited: 'the direct configuration session to be initialized',
  done: initializedSentence,
  failed: (response) =>
    `The direct configuration session was not initialized${statusOf(response)}.`,
};

const APPLY_GOAL: Goal = {
  busy: 'applying',
  reached: 'applied',
  awaited: 'the configuration to be applied',
  done: () => APPLIED_MESSAGE,
  failed: applyFailure,
};

const ABORT_GOAL: Goal = {
  busy: 'aborting',
  reached: 'none',
  awaited: 'the direct configuration session to end',
  done: () => ABORTED_MESSAGE,
  failed: (response) =>
    `The direct configuration session was not aborted${statusOf(response)}.`,
};

/**
 * Read the state every 10 seconds while the session is busy. A status that
 * Frodo does not know can be a step of what it waits for, so it waits through
 * that too. The time limit ends every wait.
 * @param {SessionPhase} busy what the session does while it is not there yet
 * @param {number} timeoutSeconds how long to wait
 * @returns {Promise<object>} the last state, what it means, and whether the time ran out
 */
async function waitWhile(busy: SessionPhase, timeoutSeconds: number) {
  const end = Date.now() + secondsToMilliseconds(timeoutSeconds);
  for (;;) {
    await sleep(Math.max(0, Math.min(POLL_INTERVAL_MS, end - Date.now())));
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.readDirectConfigurationSessionState();
    printMessage(`Status: ${response.status || 'not reported'}`);
    const phase = phaseOf(response);
    const going = phase === busy || phase === 'unknown';
    if (!going || Date.now() >= end) {
      return { response, phase, timedOut: going };
    }
  }
}

/**
 * Wait for what a call asked the tenant for, and say how that ended. `Status:`
 * progress lines go to stderr, so `json` leaves one document, the final state.
 * @param {Goal} goal what to wait for
 * @param {boolean} json print the final state as one document on stdout
 * @param {number} timeoutSeconds how long to wait
 * @returns {Promise<boolean>} true if the session got there
 */
async function waitFor(
  goal: Goal,
  json: boolean,
  timeoutSeconds: number
): Promise<boolean> {
  let waited: Awaited<ReturnType<typeof waitWhile>>;
  try {
    waited = await waitWhile(goal.busy, timeoutSeconds);
  } catch (error) {
    printMessage(
      `Stopped waiting for ${goal.awaited}: the state could not be read. The tenant was not told to stop: check with 'frodo dcc session state'.`,
      'info'
    );
    throw error;
  }
  const { response, phase, timedOut } = waited;
  if (json) printState(response);
  if (phase === goal.reached) {
    if (!json) printMessage(goal.done(response));
    return true;
  }
  if (timedOut) {
    const unit = timeoutSeconds === 1 ? 'second' : 'seconds';
    printMessage(
      `Timed out after ${timeoutSeconds} ${unit} waiting for ${goal.awaited}${statusOf(response)}. The tenant was not told to stop: check with 'frodo dcc session state'.`,
      'error'
    );
  } else {
    printMessage(goal.failed(response, phase), 'error');
    explain(response);
  }
  return false;
}

export async function readDirectConfigurationSessionState(
  json: boolean = false
): Promise<boolean> {
  const dcc = await checkDcc();
  // state changes nothing: it says that DCC does not apply and is done
  if (dcc.verdict === 'direct-changes' || dcc.verdict === 'not-enabled') {
    const message = NOT_APPLICABLE[dcc.verdict];
    if (json) {
      const report = {
        editable: false,
        applicable: false,
        reason: dcc.verdict,
        message,
      };
      printMessage(JSON.stringify(report, null, 2), 'data');
    } else {
      printMessage(message);
    }
    return true;
  }
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.readDirectConfigurationSessionState();
    if (json) {
      printState(response);
    } else {
      printMessage(sessionSentence(response));
      const phase = phaseOf(response);
      if (phase === 'failed' || phase === 'missing-esv') explain(response);
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_READ_SCOPE);
    return false;
  }
}

/**
 * Start a direct configuration session.
 * @param {boolean} json print the state as one document on stdout instead of a sentence
 * @param {boolean} wait poll the state until the session is initialized
 * @param {number} timeoutSeconds how long `wait` waits
 * @returns {Promise<boolean>} true if the session is initialized or (without wait) being initialized
 */
export async function initDirectConfigurationSession(
  json: boolean = false,
  wait: boolean = false,
  timeoutSeconds: number = DEFAULT_WAIT_SECONDS
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.initDirectConfigurationSession();
    const phase = phaseOf(response);
    const accepted = phase === 'initialised' || phase === 'initialising';
    // printed before the first sleep: a script that is stopped during the wait
    // can then tell that the tenant took its request, and the session is its own
    if (wait && accepted && response.status) {
      printMessage(`Status: ${response.status}`);
    }
    if (wait && phase === 'initialising') {
      return await waitFor(INIT_GOAL, json, timeoutSeconds);
    }
    if (json) {
      printState(response);
    } else if (phase === 'initialised') {
      printMessage(initializedSentence(response));
    } else if (phase === 'initialising') {
      printMessage(
        `Direct configuration session is being initialized${statusOf(response)}. Use 'frodo dcc session state' to see when it is ready.`
      );
    } else {
      notDone('The direct configuration session was not initialized', response);
    }
    if (!accepted) explain(response);
    return accepted;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}

/**
 * Apply the configuration of the direct configuration session and end it.
 * @param {boolean} json print the state as one document on stdout instead of a sentence
 * @param {boolean} wait poll the state until the configuration is applied
 * @param {number} timeoutSeconds how long `wait` waits
 * @returns {Promise<boolean>} true if the configuration is applied or (without wait) being applied
 */
export async function applyDirectConfigurationSession(
  json: boolean = false,
  wait: boolean = false,
  timeoutSeconds: number = DEFAULT_WAIT_SECONDS
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.applyDirectConfigurationSession();
    const phase = phaseOf(response);
    // without a status, an answer that is not editable says the session ends
    const started =
      phase === 'applying' ||
      phase === 'applied' ||
      (!response.status && phase === 'none');
    if (!started) {
      if (json) {
        printState(response);
      } else if (phase === 'initialised') {
        printMessage(
          `Direct configuration session is still active, configuration has likely not been applied.`
        );
      } else {
        notDone('The configuration is not being applied', response);
      }
      if (phase === 'none') {
        printMessage(
          `There is no session to apply: start one with 'frodo dcc session init'.`,
          'info'
        );
      }
      explain(response);
      return false;
    }
    if (wait && phase !== 'applied') {
      return await waitFor(APPLY_GOAL, json, timeoutSeconds);
    }
    if (json) {
      printState(response);
    } else if (phase === 'applying') {
      printMessage(
        `Direct configuration session is being applied${statusOf(response)}. Use 'frodo dcc session state' to see when the configuration is applied.`
      );
    } else {
      printMessage(APPLIED_MESSAGE);
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}

/**
 * Abort the direct configuration session.
 * @param {boolean} json print the state as one document on stdout instead of a sentence
 * @param {boolean} wait poll the state until the session has ended
 * @param {number} timeoutSeconds how long `wait` waits
 * @returns {Promise<boolean>} true if the session has ended or (without wait) is being aborted
 */
export async function abortDirectConfigurationSession(
  json: boolean = false,
  wait: boolean = false,
  timeoutSeconds: number = DEFAULT_WAIT_SECONDS
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.abortDirectConfigurationSession();
    const phase = phaseOf(response);
    if (wait && phase === 'aborting') {
      return await waitFor(ABORT_GOAL, json, timeoutSeconds);
    }
    const accepted = phase === 'aborting' || phase === 'none';
    if (json) {
      printState(response);
    } else if (phase === 'aborting') {
      printMessage(
        `Direct configuration session is being aborted${statusOf(response)}. Use 'frodo dcc session state' to see when it has ended.`
      );
    } else if (phase === 'none') {
      printMessage(ABORTED_MESSAGE);
    } else if (phase === 'initialised') {
      printMessage(`Direct configuration session is still active.`);
    } else {
      notDone('The direct configuration session was not aborted', response);
    }
    if (!accepted) explain(response);
    return accepted;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}
