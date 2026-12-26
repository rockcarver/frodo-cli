import type { Command, OptionValues } from 'commander';

/** The verbs that delete. */
const DELETES = /\b(delete|prune|teardown)$/;

/**
 * The deletes that take several operations for the one object that they name,
 * each with the options under which it does. For them `--allow-failures` keeps
 * its meaning (record 0040): the operations all run, and the option keeps the
 * exit code at 0 for one that failed.
 */
export const DELETES_OF_SEVERAL_OPERATIONS: Readonly<
  Record<string, (options: OptionValues) => boolean>
> = {
  // the objects that the application owns, unless --no-deep
  'frodo app delete': (options) => options.deep !== false,
  // the mappings of the connector
  'frodo connector delete': (options) => options.deep === true,
  // every version of the secret
  'frodo esv secret version prune': () => true,
  // the access, the client, the proxy, the ESV secret and the variable
  'frodo idm remote-proxy teardown': () => true,
  // what names the journey is cleared (--force), its nodes go too (--deep)
  'frodo journey delete': (options) =>
    options.force === true || options.deep === true,
  // the CORS filter is reset as well
  'frodo service cors delete': (options) => options.deep === true,
};

/** `frodo journey delete` for the command of that name, with or without the root command. */
function pathOf(command: Command): string {
  const names: string[] = [];
  for (let c = command; c; c = c.parent) names.unshift(c.name());
  return ['frodo', ...names.filter((name) => name !== 'frodo')].join(' ');
}

/**
 * A delete of one object is one operation: when it fails, the command is not
 * done and exits 1, whatever `--allow-failures` says (record 0074; a pull, an
 * import and a push of one named object do the same). The option is for a run
 * that goes on to the next operation after a failed one, and such a run has
 * none. So the option is off for a delete, a prune or a teardown that names its
 * object with -i or -n, does not take all (-a), and is not one of
 * {@link DELETES_OF_SEVERAL_OPERATIONS}.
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
  if (!named) return;
  if (DELETES_OF_SEVERAL_OPERATIONS[pathOf(command)]?.(command.opts())) return;
  command.setOptionValue('allowFailures', false);
}
