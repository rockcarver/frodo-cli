import { Option } from 'commander';
import { ESV_PLACEHOLDER_RECOVERY_DOC } from './EsvPlaceholderHint.js';
import { markNeverSaved } from './interactive/DefaultsStore.js';
import { ALLOW_FAILURES_HELP } from './OperationRun.js';

/**
 * The override of the ESV placeholder guard (core 0030): a script text that names an ESV placeholder for an
 * ESV that the tenant does not hold is refused by frodo-lib before it is written, because it can stop AM from
 * starting and then nothing can log in to repair it. The one shared option that lets a person write such a
 * text anyway lives here, so that its flag, its attribute and its help text exist once. It is added to a
 * command with `FrodoCommand.writesScriptText()`, and `FrodoCommand.handleDefaultArgsAndOpts()` is the one
 * place that sets the library's switch from it (`state.setAllowUnresolvedEsvPlaceholders`).
 *
 * It is not `--allow-failures` (record 0040): that option only changes the exit code and never writes a
 * script that the guard refused. A refused script is a failed item of its run, like any other.
 *
 * The MCP server takes the same option on `frodo mcp server start`, for the person who starts it. The library
 * carries the setting to the instances that it makes for a request; no tool has an argument for it.
 */

/** The flag of the shared option. */
export const ALLOW_UNRESOLVED_ESV_OPTION = '--allow-unresolved-esv';

/** The attribute of the parsed options that holds the value of {@link ALLOW_UNRESOLVED_ESV_OPTION}. */
export const ALLOW_UNRESOLVED_ESV_ATTRIBUTE = 'allowUnresolvedEsv';

/** The one help text of the shared option on a command that writes script text. */
export const ALLOW_UNRESOLVED_ESV_HELP =
  'Write script text that names an ESV placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it such a script is refused: it counts as a failed item, the other items still run, and the command exits with code 1. A placeholder like that can stop AM from starting, so use this option only if you know the ESV will exist. It is not --allow-failures, which only changes the exit code and never writes a refused script. Never saved as a default.';

/** The help text of the option on `frodo mcp server start`. */
export const ALLOW_UNRESOLVED_ESV_SERVER_HELP =
  'Let the tools of this server write script text that names an ESV placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it the tools refuse such script text. A placeholder like that can stop AM from starting, and then nothing can log in to repair it, so use this option only if you know the ESV will exist. Only the person who starts the server can set it: no tool call can. Never saved as a default.';

/**
 * The second paragraph of the description of a command that writes script text: what the guard refuses, what it
 * does to the run, the option that writes the text anyway, and the guide. The first paragraph (the text the command
 * had) stays the one line of the list of its group, through `summary()`.
 */
export const ESV_PLACEHOLDER_HELP_PARAGRAPH = `Script text must not name an ESV placeholder (\`&{esv.<name>}\`) of an ESV that does not exist, comments included: it can stop AM from starting. The command refuses such text as a failed item; ${ALLOW_UNRESOLVED_ESV_OPTION} writes it anyway. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/** The sentence that `--allow-failures` says on a command that has the other option, so that neither is taken for the other. */
export const ALLOW_FAILURES_ESV_SENTENCE =
  'It does not write script text that names an ESV that does not exist: that is what --allow-unresolved-esv is for.';

/**
 * The help text of `--allow-failures` on a command that also has the ESV override.
 * @returns the shared help text and one sentence that tells the two options apart
 */
export function allowFailuresHelpWithEsv(): string {
  return `${ALLOW_FAILURES_HELP} ${ALLOW_FAILURES_ESV_SENTENCE}`;
}

/**
 * A new instance of the shared option for a command that writes script text.
 * @returns the option, marked as never saved as a default
 */
export function unresolvedEsvOption(): Option {
  return markNeverSaved(
    new Option(ALLOW_UNRESOLVED_ESV_OPTION, ALLOW_UNRESOLVED_ESV_HELP)
  );
}

/**
 * A new instance of the option for `frodo mcp server start`.
 * @returns the option, marked as never saved as a default
 */
export function unresolvedEsvServerOption(): Option {
  return markNeverSaved(
    new Option(ALLOW_UNRESOLVED_ESV_OPTION, ALLOW_UNRESOLVED_ESV_SERVER_HELP)
  );
}
