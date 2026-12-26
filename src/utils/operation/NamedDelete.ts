import type { Command } from 'commander';

/** The verbs that delete. */
const DELETES = /\b(delete|prune|teardown)$/;

/**
 * A delete that names one object is one operation: when the tenant refuses it,
 * or it cannot be done, the command is not done and exits 1, whatever
 * `--allow-failures` says (record 0074; a pull, an import and a push of one
 * named object do the same). The option is for a run that goes on to the next
 * operation after a failed one, and such a run has none. So the option is off
 * for a delete, a prune or a teardown that names its object with -i or -n and
 * does not take all (-a).
 *
 * One rule in one place, so that no delete command can forget it. It runs after
 * the pickers, because a picked object is a named one.
 * @param {Command} command the command that is about to run
 */
export function refuseForgivenessOfNamedDelete(command: Command): void {
  if (!DELETES.test(command.name())) return;
  if (!command.getOptionValue('allowFailures')) return;
  if (command.getOptionValue('all')) return;
  const named = command.options.some(
    (option) =>
      (option.short === '-i' || option.short === '-n') &&
      command.getOptionValue(option.attributeName()) !== undefined
  );
  if (named) {
    command.setOptionValue('allowFailures', false);
  }
}
