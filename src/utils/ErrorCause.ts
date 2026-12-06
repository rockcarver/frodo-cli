import {
  ESV_PLACEHOLDER_UNRESOLVED_CODE,
  ESV_PLACEHOLDER_UNVERIFIED_CODE,
} from './EsvPlaceholderHint';

/**
 * The way out of a refusal of the ESV placeholder guard, once for a run (see `EsvPlaceholderHint`). It is exported
 * here too, so that an ops file that prints what went wrong takes the cause and the advice from one module: the
 * unit tests of those files load this module as it is and replace the others.
 */
export { esvPlaceholderHintOnce } from './EsvPlaceholderHint';

/**
 * What went wrong, in one line, for the reason of a failure in a summary (see
 * `OperationRun`). A FrodoError of the library wraps the error that caused it,
 * and its own message only says what was being done ("Error deleting alpha realm
 * themes"). The line worth showing is at the bottom of that chain: the message
 * the server answered with (the deepest `httpMessage`), otherwise the message of
 * the innermost error.
 * @param {unknown} error the error that was caught
 * @returns {string} the first line of the cause
 */
export function causeOf(error: unknown): string {
  type Link = {
    message?: string;
    httpMessage?: string;
    code?: unknown;
    originalErrors?: unknown[];
  };
  let link = error as Link;
  let httpMessage = '';
  for (;;) {
    // The refusal of the ESV placeholder guard says which placeholder it is about; the errors under it
    // (the reads of the ESVs that failed) say why it could not check, and are not the line worth showing.
    if (
      link?.code === ESV_PLACEHOLDER_UNRESOLVED_CODE ||
      link?.code === ESV_PLACEHOLDER_UNVERIFIED_CODE
    ) {
      httpMessage = '';
      break;
    }
    if (typeof link?.httpMessage === 'string' && link.httpMessage) {
      httpMessage = link.httpMessage;
    }
    if (!Array.isArray(link?.originalErrors) || !link.originalErrors.length) {
      break;
    }
    link = link.originalErrors[0] as Link;
  }
  const text =
    httpMessage ||
    (typeof link?.message === 'string' ? link.message : String(link));
  return text.split('\n')[0].trim();
}

/**
 * Whether the server answered a read with "404 Not Found". A FrodoError of the
 * library wraps the error that caused it, and a read that calls another read
 * wraps twice, so every link of the chain is asked, at any depth. Only a
 * confirmed 404 counts: a refused request (401, 403), a server error or a
 * network failure is not "nothing there" and must still fail.
 * @param {unknown} error the error that was caught
 * @returns {boolean} true if the error or any error it wraps is an HTTP 404
 */
export function isNotFoundError(error: unknown): boolean {
  type Link = {
    httpStatus?: unknown;
    response?: { status?: unknown };
    originalErrors?: unknown;
  };
  const seen = new Set<unknown>();
  const visit = (link: unknown): boolean => {
    if (!link || typeof link !== 'object' || seen.has(link)) return false;
    seen.add(link);
    const { httpStatus, response, originalErrors } = link as Link;
    if (httpStatus === 404 || response?.status === 404) return true;
    return Array.isArray(originalErrors) && originalErrors.some(visit);
  };
  return visit(error);
}
