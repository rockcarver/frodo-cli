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
    'This tenant takes direct changes: Direct Configuration Changes (DCC) is not needed here.',
  'not-enabled':
    'Direct Configuration Changes (DCC) is not enabled for this environment.',
};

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
      `Could not read the environment features: the login lacks the scope ${FEATURE_READ_SCOPE} (or fr:idc:feature:*). Sending the command without knowing whether Direct Configuration Changes is enabled.`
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
      `Could not check whether Direct Configuration Changes is enabled for this environment: the login lacks the scope ${FEATURE_READ_SCOPE} (or fr:idc:feature:*), which only a service account can have.`,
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
      printMessage(response, 'data');
    } else {
      if (response.editable) {
        printMessage(
          `Direct configuration session is active and editable${response.status ? ` (Status: ${response.status})` : ''}. Changes can be applied or aborted.`
        );
      } else {
        printMessage(
          `No active direct configuration session is present${response.status ? ` (Status: ${response.status})` : ''}. Use 'frodo dcc session init' to start a new session.`
        );
      }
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
    if (json) {
      printMessage(response, 'data');
    } else {
      if (response.editable) {
        printMessage(
          `Direct configuration session initialized. Changes can be applied or aborted${response.status ? ` (${response.status})` : ''}.`
        );
      } else {
        printMessage(
          `No active direct configuration session is present. Use 'frodo dcc session init' to start a new session.`
        );
        return false;
      }
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}

/**
 * Apply the configuration of the direct configuration session and end it.
 * @param {boolean} json print the state as one document on stdout instead of a sentence
 * @param {boolean} wait poll the state every 10 seconds until the session is applied (no timeout); `Status:` progress lines go to stderr, so `json` still leaves one document, the final state
 * @returns {Promise<boolean>} a promise that resolves to true if the configuration was applied, false otherwise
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
    // a session that is still editable has not started to apply: nothing to wait for
    if (wait && !response.editable) {
      const pollIntervalSeconds = 10;
      while (response.status !== 'SESSION_APPLIED') {
        await sleep(pollIntervalSeconds * 1000);
        response = await frodo.cloud.env.readDirectConfigurationSessionState();

        printMessage(`Status: ${response.status}`);

        if (response.status === 'ERROR') {
          if (json) printMessage(response, 'data');
          printMessage(
            'Direct Configuration session encountered an error.',
            'error'
          );
          return false;
        }
      }
      if (json) {
        printMessage(response, 'data');
      } else {
        printMessage(APPLIED_MESSAGE);
      }
      return true;
    }
    if (json) {
      printMessage(response, 'data');
      // with wait, the only way here is a session that is still editable
      return !wait;
    }
    if (response.editable) {
      printMessage(
        `Direct configuration session is still active, configuration has likely not been applied.`
      );
      return false;
    }
    printMessage(APPLIED_MESSAGE);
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
    if (json) {
      printMessage(response, 'data');
    } else {
      if (response.editable) {
        printMessage(`Direct configuration session is still active.`);
        return false;
      } else {
        printMessage(
          `Configuration aborted and direct configuration session ended. Use 'frodo dcc session init' to start a new session.`
        );
      }
    }
    return true;
  } catch (error) {
    reportSessionError(error, json, dcc, SESSION_SCOPE);
    return false;
  }
}
