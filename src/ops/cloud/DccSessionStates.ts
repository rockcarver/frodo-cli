import {
  state,
  type DirectConfigurationSessionState,
} from '@rockcarver/frodo-lib';

/**
 * The statuses of a direct configuration session and what each one means for
 * the `frodo dcc session` commands. The tenant answers
 * `{ percentComplete, status }`, and may add more, which a failure prints.
 */

/**
 * What the direct configuration session is doing. `missing-esv` is an apply
 * that failed for ESVs that the tenant lacks, `failed` another status that
 * names an error or a failure, `unknown` any status that is not listed.
 */
export type SessionPhase =
  | 'none'
  | 'initialising'
  | 'initialised'
  | 'applying'
  | 'applied'
  | 'aborting'
  | 'missing-esv'
  | 'failed'
  | 'unknown';

const PHASE_OF_STATUS: Record<string, SessionPhase> = {
  NO_SESSION: 'none',
  SESSION_INITIALISE_REQUESTED: 'initialising',
  SESSION_INITIALISING: 'initialising',
  SESSION_INITIALISED: 'initialised',
  MUTABLE_COMMIT_REQUESTED: 'applying',
  MUTABLE_COMMIT_FINISHED: 'applying',
  MUTABLE_RESTART_REQUESTED: 'applying',
  MUTABLE_RESTART_PROGRESSING: 'applying',
  MUTABLE_RESTART_FINISHED: 'applying',
  USERSTORE_COMMIT_REQUESTED: 'applying',
  USERSTORE_COMMIT_FINISHED: 'applying',
  SESSION_APPLY_REQUESTED: 'applying',
  SESSION_APPLYING: 'applying',
  SESSION_APPLIED: 'applied',
  SESSION_ABORT_REQUESTED: 'aborting',
  SESSION_ABORT_PROGRESSING: 'aborting',
  SESSION_ABORTING: 'aborting',
  MISSING_ESV: 'missing-esv',
  ERROR: 'failed',
};

/** Members of an answer that say where the session is, not what went wrong. */
const STATE_MEMBERS = ['status', 'percentComplete', 'editable'];

/**
 * Judge an answer of the session API by its `status`. The `editable` of the
 * library's type is only read from an answer that has no status; an answer
 * that has neither says nothing.
 * @param {DirectConfigurationSessionState} response the answer of the tenant
 * @returns {SessionPhase} what the session is doing
 */
export function phaseOf(
  response: DirectConfigurationSessionState
): SessionPhase {
  const { status, editable } = response;
  if (!status) {
    if (typeof editable !== 'boolean') return 'unknown';
    return editable ? 'initialised' : 'none';
  }
  if (Object.prototype.hasOwnProperty.call(PHASE_OF_STATUS, status)) {
    return PHASE_OF_STATUS[status];
  }
  return /ERROR|FAIL/.test(status) ? 'failed' : 'unknown';
}

/** The status of an answer, as the end of a sentence. */
export function statusOf({ status }: DirectConfigurationSessionState): string {
  return status ? ` (Status: ${status})` : '';
}

/**
 * The sentence of `state` about the session.
 * @param {DirectConfigurationSessionState} response the answer of the tenant
 * @returns {string} the sentence
 */
export function sessionSentence(
  response: DirectConfigurationSessionState
): string {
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
    case 'missing-esv':
      return `Direct configuration session was not applied: ESVs that the configuration names are missing${status}.`;
    case 'failed':
      return `Direct configuration session reports an error${status}.`;
    case 'unknown':
      return `Direct configuration session is in a state that Frodo does not know${status}.`;
    default:
      return `No active direct configuration session is present${status}. Use 'frodo dcc session init' to start a new session.`;
  }
}

/**
 * What to do about a status that stands in the way of a command.
 * @param {SessionPhase} phase what the session is doing
 * @returns {string | undefined} the advice, or undefined if there is none
 */
export function adviceFor(phase: SessionPhase): string | undefined {
  switch (phase) {
    case 'missing-esv':
      return `Create the missing ESVs ('frodo esv variable create', 'frodo esv secret create'), then run 'frodo dcc session apply' again, or drop the changes with 'frodo dcc session abort'.`;
    case 'failed':
      return `Find the cause in the audit and debug logs ('frodo log fetch -c am-mutable,idm-mutable -l ERROR ${state.getHost()}') and fix it. Then run 'frodo dcc session abort' and start again with 'frodo dcc session init'.`;
    case 'applying':
    case 'aborting':
      return `Wait until 'frodo dcc session state' says that the session has ended.`;
    default:
      return undefined;
  }
}

/** A value of an answer that says something. */
function isSet(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  return !Array.isArray(value) || value.length > 0;
}

/** A member of an answer as lines: a list of names has one name per line. */
function memberLines(name: string, value: unknown): string {
  if (Array.isArray(value) && value.every((item) => typeof item !== 'object')) {
    return [`  ${name}:`, ...value.map((item) => `    ${item}`)].join('\n');
  }
  return `  ${name}: ${typeof value === 'object' ? JSON.stringify(value) : value}`;
}

/**
 * What the tenant said besides the status, for example the names of the ESVs
 * that are missing.
 * @param {unknown} answer the answer of the tenant, or the body of an error
 * @param {string[]} said members that have been printed already
 * @returns {string | undefined} the lines, or undefined if there is nothing more
 */
export function detailsOf(
  answer: unknown,
  said: string[] = []
): string | undefined {
  if (!answer || typeof answer !== 'object') return undefined;
  const lines = Object.entries(answer)
    .filter(
      ([name, value]) =>
        !STATE_MEMBERS.includes(name) && !said.includes(name) && isSet(value)
    )
    .map(([name, value]) => memberLines(name, value));
  return lines.length
    ? `Details from the tenant:\n${lines.join('\n')}`
    : undefined;
}
