/**
 * The advice that goes with a refusal of the ESV placeholder guard.
 *
 * frodo-lib refuses to write a script text, or a configuration object that a push of a
 * file set writes, that names an ESV placeholder for an ESV that the tenant does not hold
 * (code `ESV_PLACEHOLDER_UNRESOLVED`), or whose ESVs it cannot read on a Cloud tenant
 * (code `ESV_PLACEHOLDER_UNVERIFIED`), because such a text can stop AM from starting
 * (core 0030). Its message states the fact and names no option of this command line; the
 * advice is ours (core 0001: the library does not know its caller). The text lives here, in
 * a module without imports from the console code, so that `printError` can use it without
 * an import cycle; `ErrorCodeHints.ts` takes the variant for the MCP tool results.
 *
 * The advice is the same for script text and for a configuration object, and says so: the
 * message above it names which one it was. It differs in one sentence, the way out. The
 * command line says that the option of the command writes it anyway; the tools of an MCP
 * server cannot set it, so their advice says who can.
 *
 * The advice says "can" and "if", never "because": a refused text is not
 * proof that AM would have stopped, and a refusal is not proof that the text is
 * wrong.
 */

/** The code of a placeholder that names an ESV the tenant does not hold. */
export const ESV_PLACEHOLDER_UNRESOLVED_CODE = 'ESV_PLACEHOLDER_UNRESOLVED';

/** The code of a placeholder that could not be checked because the ESVs could not be read. */
export const ESV_PLACEHOLDER_UNVERIFIED_CODE = 'ESV_PLACEHOLDER_UNVERIFIED';

/** The guide for a script text that names an ESV placeholder, and for a 503 after an import. */
export const ESV_PLACEHOLDER_RECOVERY_DOC =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/ESV_PLACEHOLDER_RECOVERY.md';

/**
 * The sentence of a usage example that shows the option `--allow-unresolved-esv` on a command that pushes configuration
 * files. It lives here, in a module without imports, so that the command files can take it without pulling in the
 * console code.
 */
export const ESV_OVERRIDE_EXAMPLE =
  'Write configuration that names an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the command refuses it):';

/** How deep to look through the errors that wrap errors. */
const MAX_DEPTH = 8;

/** What both hints start with: the refusal is for script text and for a configuration object, and the message above names which. */
const NOT_WRITTEN = 'The script text or configuration object was not written';

/**
 * The way out that the hints of a command line end with: the option that the commands which can be refused have, and
 * the guide. Every command that can print a refusal has the option (`writesEsvPlaceholders()`).
 */
const OVERRIDE_SENTENCE =
  'a person can write it anyway with --allow-unresolved-esv.';

/** The way out that the hints of the MCP table end with: the override is a person's, never a tool's. */
const MCP_OVERRIDE_SENTENCE =
  "a person can write it anyway with --allow-unresolved-esv (on 'frodo mcp server start' for the tools of an MCP server; no tool call can set it).";

/**
 * What the advice for a placeholder that the library refused as unresolved says before the way out. The message of the
 * refusal says which of three cases it is (the ESV does not exist, the name has a '-' in it, which is not the documented
 * form, or the ESV is a secret that placeholders may not name), so the advice is true in each of them and uses "if" and
 * "when".
 */
const UNRESOLVED_ADVICE = `${NOT_WRITTEN}: it names an ESV placeholder that frodo could not match to an ESV of this tenant that a placeholder may name, and a placeholder like that can stop AM from starting. The message above says which placeholder and what was found. Create the ESV first if it does not exist, correct the name if it is spelled in a form that is not the documented one (each '-' of an ESV id is a '.' in the name), or take the placeholder out of the script text or the configuration, comments included. If you know the ESV will exist when AM next starts,`;

/** What the advice for a placeholder that could not be checked says before the way out. */
const UNVERIFIED_ADVICE = `${NOT_WRITTEN}: the ESVs of this tenant could not be read, so the placeholder it names could not be checked. Check that the credential of this connection may read ESVs (the scope fr:idc:esv:read) and that the tenant can be reached, then run the command again. If you know that every ESV it names exists,`;

/** The advice of a command line for a placeholder that the library refused as unresolved. */
export const ESV_PLACEHOLDER_UNRESOLVED_HINT = `${UNRESOLVED_ADVICE} ${OVERRIDE_SENTENCE} See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/** The advice of a command line for a placeholder that could not be checked. */
export const ESV_PLACEHOLDER_UNVERIFIED_HINT = `${UNVERIFIED_ADVICE} ${OVERRIDE_SENTENCE} See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/** The advice of the MCP table for a placeholder that the library refused as unresolved. */
export const ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT = `${UNRESOLVED_ADVICE} ${MCP_OVERRIDE_SENTENCE} See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/** The advice of the MCP table for a placeholder that could not be checked. */
export const ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT = `${UNVERIFIED_ADVICE} ${MCP_OVERRIDE_SENTENCE} See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/**
 * The advice for a refusal of the ESV placeholder guard.
 * @param error the error that an operation raised
 * @returns one line of advice, or undefined if neither the error nor an error it wraps carries one of the two codes of the guard
 */
export function esvPlaceholderHintFor(error: unknown): string | undefined {
  const look = (candidate: unknown, depth: number): string | undefined => {
    if (!candidate || typeof candidate !== 'object' || depth > MAX_DEPTH) {
      return undefined;
    }
    const { name, code, originalErrors } = candidate as {
      name?: unknown;
      code?: unknown;
      originalErrors?: unknown;
    };
    if (name === 'FrodoError') {
      if (code === ESV_PLACEHOLDER_UNRESOLVED_CODE) {
        return ESV_PLACEHOLDER_UNRESOLVED_HINT;
      }
      if (code === ESV_PLACEHOLDER_UNVERIFIED_CODE) {
        return ESV_PLACEHOLDER_UNVERIFIED_HINT;
      }
    }
    if (Array.isArray(originalErrors)) {
      for (const inner of originalErrors) {
        const found = look(inner, depth + 1);
        if (found) return found;
      }
    }
    return undefined;
  };
  return look(error, 0);
}

/** The advice that this run has printed already, so that a run prints each piece of advice once. */
const adviceGiven = new Set<string>();

/**
 * Starts a run that gives the advice again. A process is one run of one command, so the advice is given once for
 * it, also for the watcher of `frodo script import -w`, which runs until it is stopped: the message of each refusal
 * names the placeholder, and the way out is the same each time. Only a test starts another run in the same process.
 */
export function startHintRun(): void {
  adviceGiven.clear();
}

/**
 * The advice for a refusal of the ESV placeholder guard, once for a run. The advice is about the whole run, not about
 * one script: a run that refuses ten scripts prints the message of each refusal, which names the placeholder, and the
 * way out once, so that the summary does not drown under the same paragraph.
 * @param error the error that an operation raised
 * @returns the advice the first time this run sees it for such an error, undefined later and for any other error
 */
export function esvPlaceholderHintOnce(error: unknown): string | undefined {
  const hint = esvPlaceholderHintFor(error);
  if (!hint || adviceGiven.has(hint)) return undefined;
  adviceGiven.add(hint);
  return hint;
}
