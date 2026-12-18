import { Option } from 'commander';
import { ESV_PLACEHOLDER_RECOVERY_DOC } from '../advice/EsvPlaceholderHint.js';
import { markNeverSaved } from '../interactive/DefaultsStore.js';
import { ALLOW_FAILURES_HELP, ALLOW_FAILURES_OPTION } from '../OperationRun.js';

/**
 * The override of the ESV placeholder guard (core 0030): a script text that names an ESV placeholder for an ESV
 * that the tenant does not hold is refused by frodo-lib before it is written, and so is a configuration file
 * that a push of a file set writes, because it can stop AM from starting and then nothing can log in to repair
 * it. The one shared option that lets a person write it anyway lives here, so that its flag, its attribute and
 * its help texts exist once. It is added to a command with `FrodoCommand.writesEsvPlaceholders()`, and
 * `FrodoCommand.handleDefaultArgsAndOpts()` is the one place that sets the library's switch from it
 * (`state.setAllowUnresolvedEsvPlaceholders`).
 *
 * The help of the option says what the library does on that command: a command that reaches the guard of script
 * text only says script text, and a command that also pushes a file set says both ({@link esvPlaceholderTexts}).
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

/**
 * What a command's library calls guard, which decides what its help may say (core 0030): the guard of every
 * command refuses a script text, but only the `config push` commands that push a file set also reach the
 * guard of a configuration object. A command that writes configuration through the older import paths (the ten
 * imports, and `config push` apps, journeys and scripts) writes a file that names a missing ESV without a word, so
 * its help must not claim that the command refuses one.
 */
export interface EsvPlaceholderCoverage {
  /** The library also refuses the configuration files that the command pushes, not only script text. */
  files: boolean;
  /**
   * The command runs several items and has `--allow-failures`: a refused item is a failed item of the run, and the
   * other items still run. A command that pushes one object has no other items.
   */
  items: boolean;
}

/** The three texts that the option puts on a command, true of the class of that command. */
export interface EsvPlaceholderTexts {
  /** The help of the option `--allow-unresolved-esv`. */
  optionHelp: string;
  /** The last paragraph of the description of the command: what is refused, what the command does, the way out, the guide. */
  paragraph: string;
  /** The sentence that the help of `--allow-failures` ends with, so that neither option is taken for the other. */
  allowFailuresSentence: string;
}

/**
 * The texts of the option for one class of command. The class decides three things, and nothing else changes the
 * words: whether the command also refuses configuration files (`files`), and whether it runs several items
 * (`items`). The words of the class that refuses script text and runs several items are the ones the ten imports and
 * `config push` apps, journeys and scripts have had since the option was added; they are kept as they were.
 * @param coverage what the library guard covers on this command, and whether the command runs several items
 * @returns the help of the option, the paragraph of the description, and the sentence of `--allow-failures`
 */
export function esvPlaceholderTexts({
  files,
  items,
}: EsvPlaceholderCoverage): EsvPlaceholderTexts {
  const placeholder = '`&{esv.<name>}`';
  const wrote = files ? 'a script text or a configuration file' : 'script text';
  const refused = files ? 'the command refuses it' : 'such a script is refused';
  const withoutIt = items
    ? ': it counts as a failed item, the other items still run, and the command exits with code 1'
    : files
      ? ' and exits with code 1'
      : ' and the command exits with code 1';
  const notFailures = items
    ? ` It is not ${ALLOW_FAILURES_OPTION}, which only changes the exit code and never writes a refused ${files ? 'script text or configuration file' : 'script'}.`
    : '';
  const optionHelp = `Write ${wrote} that names an ESV placeholder (${placeholder}) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it ${refused}${withoutIt}. A placeholder like that can stop AM from starting, so use this option only if you know the ESV will exist.${notFailures} Never saved as a default.`;

  const lead = files
    ? `A script text or a configuration file that names an ESV placeholder (${placeholder}) of an ESV that does not exist, comments included, can stop AM from starting.`
    : `Script text must not name an ESV placeholder (${placeholder}) of an ESV that does not exist, comments included: it can stop AM from starting.`;
  const what = files ? 'it' : 'such text';
  const outcome = items ? 'as a failed item' : 'and exits with code 1';
  const paragraph = `${lead} The command refuses ${what} ${outcome}; ${ALLOW_UNRESOLVED_ESV_OPTION} writes it anyway. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`;

  const allowFailuresSentence = `It does not write ${wrote} that names an ESV that does not exist: that is what ${ALLOW_UNRESOLVED_ESV_OPTION} is for.`;
  return { optionHelp, paragraph, allowFailuresSentence };
}

/** The help text of the option on `frodo mcp server start`. */
export const ALLOW_UNRESOLVED_ESV_SERVER_HELP =
  'Let the tools of this server write script text that names an ESV placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it the tools refuse such script text. A placeholder like that can stop AM from starting, and then nothing can log in to repair it, so use this option only if you know the ESV will exist. Only the person who starts the server can set it: no tool call can. Never saved as a default.';

/**
 * The help text of `--allow-failures` on a command that also has the ESV override.
 * @param coverage what the library guard covers on this command
 * @returns the shared help text and one sentence that tells the two options apart
 */
export function allowFailuresHelpWithEsv(
  coverage: EsvPlaceholderCoverage
): string {
  return `${ALLOW_FAILURES_HELP} ${esvPlaceholderTexts(coverage).allowFailuresSentence}`;
}

/**
 * A new instance of the shared option for a command that writes text or files that can name an ESV placeholder.
 * @param coverage what the library guard covers on this command, and whether it runs several items
 * @returns the option, marked as never saved as a default
 */
export function unresolvedEsvOption(coverage: EsvPlaceholderCoverage): Option {
  return markNeverSaved(
    new Option(
      ALLOW_UNRESOLVED_ESV_OPTION,
      esvPlaceholderTexts(coverage).optionHelp
    )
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
