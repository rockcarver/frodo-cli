import confirm from '@inquirer/confirm';
import { state } from '@rockcarver/frodo-lib';
import { canPrompt } from './interactive/PromptGateState';
import { printMessage } from './terminal/Console';
import { terminalSafe } from './terminal/TerminalSafe';

/** What to do with a bulk delete: nothing is deleted by a dry run, `--yes` proceeds, a terminal is asked, and anything else is refused. */
export type BulkDeleteGate = 'dry-run' | 'proceed' | 'ask' | 'refuse';

/**
 * Decides whether a delete that can remove more than the one object it names
 * may be carried out (cli record 0037). Nothing is ever deleted without either
 * a yes on the command line or an answer from a person.
 * @param options the parsed `--yes` and `--dry-run` options and whether a person can be asked
 * @returns the gate
 */
export function bulkDeleteGate(options: {
  yes?: boolean;
  dryRun?: boolean;
  interactive: boolean;
}): BulkDeleteGate {
  if (options.dryRun) return 'dry-run';
  if (options.yes) return 'proceed';
  return options.interactive ? 'ask' : 'refuse';
}

/**
 * Refuses a bulk delete that nobody can be asked about, before anything else
 * happens (before the login, which a refused run does not need): without a
 * terminal and without `--yes` a delete of more than one object is an error that
 * names `--yes`. A dry run and `--yes` pass.
 * @param {object} guard what is about to be deleted
 * @param {string} guard.what what is deleted, as a noun phrase: "all scripts"
 * @param {boolean} guard.yes true if `--yes` was given
 * @param {boolean} guard.dryRun true if `--dry-run` was given
 * @param {boolean} guard.dryRunAvailable true if the command has a preview option to name in the refusal
 * @param {string} guard.dryRunOption the preview option to name in the refusal. Default: `--dry-run`
 * @returns {boolean} false, after printing the error, if the delete is refused
 */
export function checkBulkDelete({
  what,
  yes,
  dryRun,
  dryRunAvailable = true,
  dryRunOption = '--dry-run',
}: {
  what: string;
  yes?: boolean;
  dryRun?: boolean;
  dryRunAvailable?: boolean;
  dryRunOption?: string;
}): boolean {
  if (bulkDeleteGate({ yes, dryRun, interactive: canPrompt() }) !== 'refuse') {
    return true;
  }
  printMessage(
    `Refusing to delete ${what} without confirmation: there is no interactive terminal to ask. Pass -y/--yes to delete without asking${dryRunAvailable ? `, or ${dryRunOption} to only show what would be deleted` : ''}.`,
    'error'
  );
  return false;
}

/**
 * Where the delete happens, for the question: the host, and the realm when one
 * is set.
 * @returns host and realm as one string
 */
function describeTarget(): string {
  const host = state.getHost();
  const realm = state.getRealm();
  return realm ? `${host} (realm ${realm})` : `${host}`;
}

/** A question that is answered by typing a text, not by yes or no: for a delete that is hard to undo. */
export type TypedConfirmation = {
  /** The text that has to be typed, exactly as it is shown to the person. */
  phrase: string;
  /** The question in the frame: what is asked. */
  message: string;
  /** What to type and why, a sentence or two under the question. */
  hint?: string;
  /** The footer of the frame: what `--yes` does instead. */
  preview?: string;
  /** What is said after a no, for an action that is no delete: `<aborted>: ...` and what was left alone. Default: a delete. */
  refused?: { aborted: string; untouched: string };
};

/**
 * Asks for a text to be typed: anything else, an empty answer and Escape
 * included, is a no. The comparison ignores the blanks around the text and
 * nothing else.
 * @param {TypedConfirmation} typed what is asked
 * @returns {Promise<boolean>} true if the text that was typed is the phrase
 */
async function askTyped(typed: TypedConfirmation): Promise<boolean> {
  // loaded when it is needed, so that a module that imports this guard does not
  // load the prompt components (and the library behind them) for a delete that
  // asks yes or no
  const { promptInput } = await import('./interactive/PromptGate');
  const answer = await promptInput({
    message: typed.message,
    hint: typed.hint,
    preview: typed.preview,
  });
  if (typeof answer === 'string' && answer.trim() === typed.phrase) return true;
  const { aborted, untouched } = typed.refused ?? {
    aborted: 'Delete aborted',
    untouched: 'Nothing was deleted.',
  };
  printMessage(
    answer
      ? `${aborted}: what was typed is not '${typed.phrase}'. ${untouched}`
      : `${aborted}.`,
    'warn'
  );
  return false;
}

/**
 * The one place that guards a delete of more than one object: with a terminal
 * it says what will be deleted and where, shows the plan when the command can,
 * and asks (the default answer is no); without a terminal it refuses and names
 * `--yes`. A dry run and `--yes` pass without a question. With `typed` the
 * question is a text to type, not a yes or no (for a delete of everything).
 * @param {object} guard what is about to be deleted
 * @param {string} guard.what what is deleted, as a noun phrase: "all scripts", 'scripts that start with "Test"'
 * @param {boolean} guard.yes true if `--yes` was given
 * @param {boolean} guard.dryRun true if `--dry-run` was given
 * @param {boolean} guard.dryRunAvailable true if the command has a preview option to name in the refusal
 * @param {string} guard.dryRunOption the preview option to name in the refusal. Default: `--dry-run`
 * @param {() => Promise<boolean>} guard.showPlan optional: prints what would be deleted and resolves to false if that failed
 * @param {string} guard.warning optional: the whole warning line shown above the question, for a command whose question does not read well as "This permanently deletes <what> from <host and realm>." (a command that deletes and also resets something, or one that ignores the realm). Default: that sentence
 * @param {TypedConfirmation} guard.typed optional: ask for this text to be typed instead of yes or no
 * @returns {Promise<boolean>} a promise that resolves to true if the delete may go ahead; the reason has been printed otherwise
 */
export async function confirmBulkDelete({
  what,
  yes,
  dryRun,
  dryRunAvailable = true,
  dryRunOption,
  showPlan,
  warning,
  typed,
}: {
  what: string;
  yes?: boolean;
  dryRun?: boolean;
  dryRunAvailable?: boolean;
  dryRunOption?: string;
  showPlan?: () => Promise<boolean>;
  warning?: string;
  typed?: TypedConfirmation;
}): Promise<boolean> {
  if (!checkBulkDelete({ what, yes, dryRun, dryRunAvailable, dryRunOption })) {
    return false;
  }
  if (dryRun || yes) return true;
  if (showPlan && !(await showPlan())) return false;
  printMessage(
    warning ?? `This permanently deletes ${what} from ${describeTarget()}.`,
    'warn'
  );
  if (typed) return askTyped(typed);
  const answered = await confirm({
    message: terminalSafe(`Delete ${what}? This cannot be undone. Continue?`),
    default: false,
  });
  if (!answered) printMessage('Delete aborted.', 'warn');
  return answered;
}

/**
 * Refuses an action that gives access or changes several things at once, and
 * that nobody can be asked about, before anything else happens: without a
 * terminal and without `--yes` it is an error that names `--yes` and
 * `--dry-run`. The counterpart of `checkBulkDelete` for an action that does not
 * delete, such as setting up a remote proxy.
 * @param {object} guard what is about to be done
 * @param {string} guard.what what is done, as a verb phrase: "set up a remote proxy"
 * @param {boolean} guard.yes true if `--yes` was given
 * @param {boolean} guard.dryRun true if `--dry-run` was given
 * @param {boolean} guard.dryRunAvailable true if the command has a preview option to name in the refusal. Default: true
 * @returns {boolean} false, after printing the error, if the action is refused
 */
export function checkProceed({
  what,
  yes,
  dryRun,
  dryRunAvailable = true,
}: {
  what: string;
  yes?: boolean;
  dryRun?: boolean;
  dryRunAvailable?: boolean;
}): boolean {
  if (bulkDeleteGate({ yes, dryRun, interactive: canPrompt() }) !== 'refuse') {
    return true;
  }
  printMessage(
    `Refusing to ${what} without confirmation: there is no interactive terminal to ask. Pass -y/--yes to go ahead without asking${dryRunAvailable ? ', or --dry-run to only show what would be done' : ''}.`,
    'error'
  );
  return false;
}

/**
 * The one place that asks before an action that gives access or changes
 * several things at once: with a terminal it shows the plan and the warning
 * and asks (the default answer is no); without one it refuses and names
 * `--yes`. A dry run and `--yes` pass without a question.
 * @param {object} guard what is about to be done
 * @param {string} guard.what what is done, as a verb phrase: "set up a remote proxy"
 * @param {boolean} guard.yes true if `--yes` was given
 * @param {boolean} guard.dryRun true if `--dry-run` was given
 * @param {boolean} guard.dryRunAvailable true if the command has a preview option to name in the refusal. Default: true
 * @param {string} guard.warning what the user should know before agreeing, shown above the question
 * @param {string} guard.declined what is said after a no. Default: `Nothing was changed.`
 * @param {() => Promise<boolean>} guard.showPlan optional: prints what would be done and resolves to false if that failed
 * @param {TypedConfirmation} guard.typed optional: ask for this text to be typed instead of yes or no
 * @returns {Promise<boolean>} a promise that resolves to true if the action may go ahead; the reason has been printed otherwise
 */
export async function confirmProceed({
  what,
  yes,
  dryRun,
  dryRunAvailable = true,
  warning,
  declined = 'Nothing was changed.',
  showPlan,
  typed,
}: {
  what: string;
  yes?: boolean;
  dryRun?: boolean;
  dryRunAvailable?: boolean;
  warning?: string;
  declined?: string;
  showPlan?: () => Promise<boolean>;
  typed?: TypedConfirmation;
}): Promise<boolean> {
  if (!checkProceed({ what, yes, dryRun, dryRunAvailable })) return false;
  if (dryRun || yes) return true;
  if (showPlan && !(await showPlan())) return false;
  if (warning) printMessage(warning, 'warn');
  if (typed) return askTyped(typed);
  const answered = await confirm({
    message: terminalSafe(
      `${what.charAt(0).toUpperCase()}${what.slice(1)}? Continue?`
    ),
    default: false,
  });
  if (!answered) printMessage(declined, 'warn');
  return answered;
}

/**
 * Asks before a change that a command announces in words of its own, such as a
 * change of a managed object schema or the install of a feature: with a
 * terminal it asks (the default answer is no); where nobody can
 * be asked (no terminal, `--no-prompt`, `FRODO_NO_PROMPT`) it refuses and names
 * `--yes`. `--yes` passes without a question.
 * @param {object} guard what is about to be changed
 * @param {string} guard.warning optional: printed first, also with `--yes`
 * @param {string} guard.question the yes or no question
 * @param {boolean} guard.yes true if `--yes` was given
 * @param {string} guard.hint what the refusal says to do instead. Default: `Use -y/--yes to proceed non-interactively.`
 * @returns {Promise<boolean>} a promise that resolves to true if the change may go ahead; the refusal has been printed otherwise
 */
export async function confirmChange({
  warning,
  question,
  yes,
  hint = 'Use -y/--yes to proceed non-interactively.',
}: {
  warning?: string;
  question: string;
  yes?: boolean;
  hint?: string;
}): Promise<boolean> {
  if (warning) printMessage(warning, 'warn');
  if (yes) return true;
  if (!canPrompt()) {
    printMessage(
      `\nRefusing to prompt for confirmation without an interactive terminal. ${hint}`,
      'error'
    );
    return false;
  }
  return confirm({ message: terminalSafe(question), default: false });
}
