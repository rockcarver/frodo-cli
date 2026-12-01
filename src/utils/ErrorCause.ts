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
    originalErrors?: unknown[];
  };
  let link = error as Link;
  let httpMessage = '';
  for (;;) {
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

/**
 * The text of the error with which frodo-lib refuses to import one of the built-in internal roles
 * (the library calls them internal system roles): `Internal role '<id>' is an internal system role.
 * Use the internal system role functions for this role.` The refusal has no error code, so the
 * message is what there is to recognise it by; the library's own tests pin the text, and a test of
 * this repository (test/unit/BuiltInRoleRefusals.test.js) provokes the real refusal of the
 * installed library, so a release that words it differently fails there, at the pin.
 */
const BUILT_IN_ROLE_REFUSAL =
  /^Internal role '(.+)' is an internal system role\. Use the internal system role functions for this role\.$/;

/** The id that a refusal names, or undefined when the error is anything else. */
function refusedBuiltInRole(error: unknown): string | undefined {
  const { message, originalErrors } = (error ?? {}) as {
    message?: unknown;
    originalErrors?: unknown;
  };
  // only the innermost error of a chain is the refusal itself; an error that wraps another one is not
  if (Array.isArray(originalErrors) && originalErrors.length > 0) {
    return undefined;
  }
  return typeof message === 'string'
    ? BUILT_IN_ROLE_REFUSAL.exec(message)?.[1]
    : undefined;
}

/** The same library error as `node`, with the errors it wraps replaced by `kept`. */
function withNested(node: unknown, kept: unknown[]): unknown {
  const original = node as {
    name?: string;
    message: string;
    code?: string;
    constructor: new (
      message: string,
      originalErrors: unknown[],
      code?: string
    ) => unknown;
  };
  // only the library's own error wraps other errors
  if (original.name !== 'FrodoError') return node;
  return new original.constructor(original.message, kept, original.code);
}

/**
 * Takes the refusals of built-in internal roles out of an error that frodo-lib threw or reported for
 * an import. An old export file (one made before the library kept these roles apart) holds them,
 * and the library refuses each one as a failed item. They are not failures of the import: the
 * command never imports them, whatever the file holds. Every error that wraps nothing but refusals
 * is dropped with them, so what is left names only what really failed. The error that was given is
 * not changed.
 * @param {unknown} error the error of the import (the one error of a file, or the error of a section of a full import)
 * @returns {{ refused: string[]; remaining?: unknown }} the id of every refused role, as the library names it, and the error without them: the error itself when it holds no refusal, undefined when nothing but refusals was in it
 */
export function withoutBuiltInRoleRefusals(error: unknown): {
  refused: string[];
  remaining?: unknown;
} {
  const refused: string[] = [];
  const prune = (node: unknown): unknown => {
    const id = refusedBuiltInRole(node);
    if (id !== undefined) {
      refused.push(id);
      return undefined;
    }
    const nested = (node as { originalErrors?: unknown } | undefined)
      ?.originalErrors;
    if (!Array.isArray(nested) || nested.length === 0) return node;
    const kept = nested.map(prune).filter((item) => item !== undefined);
    if (
      kept.length === nested.length &&
      kept.every((k, i) => k === nested[i])
    ) {
      return node;
    }
    return kept.length === 0 ? undefined : withNested(node, kept);
  };
  return { refused, remaining: prune(error) };
}
