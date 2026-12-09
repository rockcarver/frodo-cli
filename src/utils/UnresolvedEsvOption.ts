import { Option } from 'commander';
import { ESV_PLACEHOLDER_RECOVERY_DOC } from './EsvPlaceholderHint.js';
import { markNeverSaved } from './interactive/DefaultsStore.js';
import { ALLOW_FAILURES_HELP } from './OperationRun.js';

/**
 * The override of the ESV placeholder guard (core 0030): a script text, or a configuration file that a push
 * writes, that names an ESV placeholder for an ESV that the tenant does not hold is refused by frodo-lib before
 * it is written, because it can stop AM from starting and then nothing can log in to repair it. The one shared
 * option that lets a person write it anyway lives here, so that its flag, its attribute and its help text exist
 * once. It is added to a command with `FrodoCommand.writesEsvPlaceholders()`, and
 * `FrodoCommand.handleDefaultArgsAndOpts()` is the one place that sets the library's switch from it
 * (`state.setAllowUnresolvedEsvPlaceholders`).
 *
 * It is not `--allow-failures` (record 0040): that option only changes the exit code and never writes what the
 * guard refused. A refused script or file is a failed item of its run, like any other.
 *
 * The MCP server takes the same option on `frodo mcp server start`, for the person who starts it. The library
 * carries the setting to the instances that it makes for a request; no tool has an argument for it.
 */

/** The flag of the shared option. */
export const ALLOW_UNRESOLVED_ESV_OPTION = '--allow-unresolved-esv';

/** The attribute of the parsed options that holds the value of {@link ALLOW_UNRESOLVED_ESV_OPTION}. */
export const ALLOW_UNRESOLVED_ESV_ATTRIBUTE = 'allowUnresolvedEsv';

/** What the guard refuses, in the words of every text about it: the same for every command that has the option. */
const REFUSED_THING = 'a script text or a configuration file';

/** The one help text of the shared option on every command that writes text or files that can name an ESV placeholder. */
export const ALLOW_UNRESOLVED_ESV_HELP = `Write ${REFUSED_THING} that names an ESV placeholder (\`&{esv.<name>}\`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it the command refuses it: it counts as a failed item, the other items still run, and the command exits with code 1. A placeholder like that can stop AM from starting, so use this option only if you know the ESV will exist. Never saved as a default.`;

/** The help text of the option on `frodo mcp server start`. */
export const ALLOW_UNRESOLVED_ESV_SERVER_HELP =
  'Let the tools of this server write script text that names an ESV placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it the tools refuse such script text. A placeholder like that can stop AM from starting, and then nothing can log in to repair it, so use this option only if you know the ESV will exist. Only the person who starts the server can set it: no tool call can. Never saved as a default.';

/**
 * The last paragraph of the description of a command that writes text or files that can name an ESV placeholder:
 * what the guard refuses, what the command does with it, the option that writes it anyway, and the guide. The
 * first paragraph (the text the command had) stays the one line of the list of its group, through `summary()`.
 * It says "when the command finds one", so that it is true of a command whose library call checks the script text
 * it writes and of one that also checks every file it pushes.
 */
export const ESV_PLACEHOLDER_HELP_PARAGRAPH = `${REFUSED_THING[0].toUpperCase()}${REFUSED_THING.slice(1)} that names an ESV placeholder (\`&{esv.<name>}\`) of an ESV that does not exist, comments included, can stop AM from starting. When the command finds one, it does not write it and counts it as a failed item; ${ALLOW_UNRESOLVED_ESV_OPTION} writes it anyway. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

/** The sentence that `--allow-failures` says on a command that has the other option, so that neither is taken for the other. */
export const ALLOW_FAILURES_ESV_SENTENCE = `It does not write ${REFUSED_THING} that names an ESV that does not exist: that is what ${ALLOW_UNRESOLVED_ESV_OPTION} is for.`;

/**
 * The help text of `--allow-failures` on a command that also has the ESV override.
 * @returns the shared help text and one sentence that tells the two options apart
 */
export function allowFailuresHelpWithEsv(): string {
  return `${ALLOW_FAILURES_HELP} ${ALLOW_FAILURES_ESV_SENTENCE}`;
}

/**
 * A new instance of the shared option for a command that writes text or files that can name an ESV placeholder.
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
