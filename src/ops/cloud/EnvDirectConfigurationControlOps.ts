import {
  frodo,
  type DirectConfigurationSessionState,
} from '@rockcarver/frodo-lib';
import { sleep } from '../../utils/configtree/FrConfig';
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

/**
 * What the direct configuration session is doing. `failed` is a status that
 * names an error or a failure, `unknown` any other status that is not listed.
 */
type SessionPhase =
  | 'none'
  | 'initialising'
  | 'initialised'
  | 'applying'
  | 'applied'
  | 'aborting'
  | 'failed'
  | 'unknown';

const PHASE_OF_STATUS: Record<string, SessionPhase> = {
  NO_SESSION: 'none',
  SESSION_INITIALISING: 'initialising',
  SESSION_INITIALISED: 'initialised',
  SESSION_APPLYING: 'applying',
  SESSION_APPLIED: 'applied',
  SESSION_ABORTING: 'aborting',
};

/**
 * Judge an answer of the session API by its `status`. The tenant answers
 * `{ percentComplete, status }`: the `editable` of the library's type is only
 * read from an answer that has no status.
 * @param {DirectConfigurationSessionState} response the answer of the tenant
 * @returns {SessionPhase} what the session is doing
 */
function phaseOf({
  status,
  editable,
}: DirectConfigurationSessionState): SessionPhase {
  if (!status) return editable ? 'initialised' : 'none';
  if (Object.prototype.hasOwnProperty.call(PHASE_OF_STATUS, status)) {
    return PHASE_OF_STATUS[status];
  }
  return /ERROR|FAIL/.test(status) ? 'failed' : 'unknown';
}

/** The status of an answer, as the end of a sentence. */
function statusOf({ status }: DirectConfigurationSessionState): string {
  return status ? ` (Status: ${status})` : '';
}

/**
 * The sentence of `state` about the session.
 * @param {DirectConfigurationSessionState} response the answer of the tenant
 * @returns {string} the sentence
 */
function sessionSentence(response: DirectConfigurationSessionState): string {
  const status = statusOf(response);
  switch (phaseOf(response)) {
    case 'initialised':
      return `Direct configuration session is active and editable${status}. Changes can be applied or aborted.`;
    case 'initialising':
      return `Direct configuration session is being initialized${status}.`;
    case 'applying':
      return `Direct configuration session is being applied${status}.`;
    case 'aborting':
      return `Direct configuration session is being aborted${status}.`;
    case 'failed':
      return `Direct configuration session reports an error${status}.`;
    case 'unknown':
      return `Direct configuration session is in a state that Frodo does not know${status}.`;
    default:
      return `No active direct configuration session is present${status}. Use 'frodo dcc session init' to start a new session.`;
  }
}

/** A command says that the tenant did not do what it was asked, and how to look. */
function notDone(what: string, response: DirectConfigurationSessionState) {
  printMessage(
    `${what}${statusOf(response)}. Use 'frodo dcc session state' to check.`
  );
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
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_READ_SCOPE);
    return false;
  }
}

export async function initDirectConfigurationSession(
  json: boolean = false
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.initDirectConfigurationSession();
    const phase = phaseOf(response);
    if (json) {
      printState(response);
    } else if (phase === 'initialised') {
      printMessage(
        `Direct configuration session initialized. Changes can be applied or aborted${statusOf(response)}.`
      );
    } else if (phase === 'initialising') {
      printMessage(
        `Direct configuration session is being initialized${statusOf(response)}. Use 'frodo dcc session state' to see when it is ready.`
      );
    } else {
      notDone('The direct configuration session was not initialized', response);
    }
    return phase === 'initialised' || phase === 'initialising';
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}

/**
 * Apply the configuration of the direct configuration session and end it.
 * @param {boolean} json print the state as one document on stdout instead of a sentence
 * @param {boolean} wait poll the state every 10 seconds while the tenant says it is applying (no timeout), until it is applied; `Status:` progress lines go to stderr, so `json` still leaves one document, the final state
 * @returns {Promise<boolean>} a promise that resolves to true if the configuration is applied or (without wait) being applied, or the session ended while waiting; false otherwise
 */
export async function applyDirectConfigurationSession(
  json: boolean = false,
  wait: boolean = false
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    let response: DirectConfigurationSessionState =
      await frodo.cloud.env.applyDirectConfigurationSession();
    const phase = phaseOf(response);
    // without a status, an answer that is not editable says the session ends
    const started =
      phase === 'applying' ||
      phase === 'applied' ||
      (!response.status && !response.editable);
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
      return false;
    }
    if (wait && phase !== 'applied') {
      const pollIntervalSeconds = 10;
      let now: SessionPhase;
      do {
        await sleep(pollIntervalSeconds * 1000);
        response = await frodo.cloud.env.readDirectConfigurationSessionState();

        printMessage(`Status: ${response.status}`);
        now = phaseOf(response);
        // an unknown status can be a step of the apply: keep reading
      } while (now === 'applying' || now === 'unknown');

      // the session is applied, or it is gone; any other state says that the
      // apply did not go through
      if (now !== 'applied' && now !== 'none') {
        if (json) printState(response);
        printMessage(
          now === 'failed'
            ? 'Direct Configuration session encountered an error.'
            : `The configuration was not applied${statusOf(response)}.`,
          'error'
        );
        return false;
      }
      // a session that is gone was not seen to be applied: say only that
      if (now === 'none' && !json) {
        printMessage(
          `The direct configuration session has ended${statusOf(response)}. Use 'frodo dcc session init' to start a new session.`
        );
        return true;
      }
    } else if (phase === 'applying' && !json) {
      printMessage(
        `Direct configuration session is being applied${statusOf(response)}. Use 'frodo dcc session state' to see when the configuration is applied.`
      );
      return true;
    }
    if (json) {
      printState(response);
    } else {
      printMessage(APPLIED_MESSAGE);
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}

export async function abortDirectConfigurationSession(
  json: boolean = false
): Promise<boolean> {
  const dcc = await checkDcc();
  if (refused(dcc, json)) return false;
  try {
    const response: DirectConfigurationSessionState =
      await frodo.cloud.env.abortDirectConfigurationSession();
    const phase = phaseOf(response);
    if (json) {
      printState(response);
    } else if (phase === 'aborting') {
      printMessage(
        `Direct configuration session is being aborted${statusOf(response)}. Use 'frodo dcc session state' to see when it has ended.`
      );
    } else if (phase === 'none') {
      printMessage(
        `Configuration aborted and direct configuration session ended. Use 'frodo dcc session init' to start a new session.`
      );
    } else if (phase === 'initialised') {
      printMessage(`Direct configuration session is still active.`);
    } else {
      notDone('The direct configuration session was not aborted', response);
    }
    return phase === 'aborting' || phase === 'none';
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}
