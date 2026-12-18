import type { OperationRun } from './OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  shownIdInSingleQuotes,
} from './PlainName';
import { printMessage } from './terminal/Console';

/** What a command that deletes each id the tenant lists says about one listed id. */
export interface ListedId {
  /** The run that counts the failed items and prints the summary. */
  run: OperationRun;
  /** What the object is called at the start of the message: `Schedule`, `The software publisher`. */
  subject: string;
  /** The id as the tenant lists it, with any type prefix; the message shows it. */
  listedId: string;
  /** The id as the message shows it, in quotes, when `shownIdInSingleQuotes(listedId)` is not what it should show (a name that is cut). */
  shownId?: string;
  /** The part of the id that goes into the path of the request, which must be a plain name; the listed id when it is left out. */
  pathId?: string;
  /** What names the item in the summary of the failed items (already safe to print). */
  label: string;
  /** Where it was listed, when it matters: ` in realm 'alpha'` (already safe to print). */
  where?: string;
}

/**
 * The words that refuse a listed id, or undefined when it is a plain name: the one place that says it, for the
 * check of {@link refuseListedId} and for a loop that keeps its own list of failed items (the internal roles).
 * @param {Pick<ListedId, 'subject' | 'listedId' | 'shownId' | 'pathId' | 'where'>} listed The listed id, with what the message calls it.
 * @returns {string | undefined} the message, or undefined when the id is a plain name
 */
export function listedIdRefusal(
  listed: Pick<
    ListedId,
    'subject' | 'listedId' | 'shownId' | 'pathId' | 'where'
  >
): string | undefined {
  // a listing can hold an id that is no text (a number, null): it is no plain name, and refusing it is one failed item
  // of the run, not an error that ends the step
  const pathId = listed.pathId ?? listed.listedId;
  if (typeof pathId === 'string' && isPlainName(pathId)) return undefined;
  return `${listed.subject} ${listed.shownId ?? shownIdInSingleQuotes(listed.listedId)} is listed${listed.where ?? ''} with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`;
}

/**
 * The one check that a command which deletes each id the tenant lists makes before it puts an id into the path of
 * a request (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command): an id that is not a plain name
 * (`isPlainName`) would name another object than the one that was listed, so nothing is sent for it, the message says
 * so on the error stream, and the item counts as one failed item of the run (exit code 1, forgiven by
 * `--allow-failures`) while the other items go on. An id that is not text (a number, null) is refused the same way.
 * The plan (`--dry-run`) says the same as the run.
 * @param listed The listed id, with what the message and the summary call it.
 * @returns true when the id was refused and the caller skips it, false when it is a plain name.
 */
export function refuseListedId(listed: ListedId): boolean {
  const refusal = listedIdRefusal(listed);
  if (refusal === undefined) return false;
  printMessage(refusal, 'error');
  listed.run.recordFailure(listed.label, 'its id is not a plain name');
  return true;
}
