import { Option, type Command } from 'commander';
import {
  clearDefaultsByPath,
  getDefaultsPath,
  isConfirmationBypassAttribute,
  isDefaultsEntry,
  isNeverSavedOption,
  isTenantEffectAttribute,
  readDefaultsFile,
} from '../../utils/interactive/DefaultsStore';
import {
  isSecretOption,
  SECRET_MASK,
} from '../../utils/interactive/SecretOptions';
import {
  errorMessage,
  printMessage,
  successMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

/**
 * The option that a saved entry is of, found in the command tree by the path that the store keys by.
 * @param command this command, from which the command of the entry is found
 * @param storePath the path of the command of the entry, as the store keys it
 * @param name the attribute name of the option
 * @returns the option, or undefined when no command of that path declares it
 */
function optionOf(
  command: Command,
  storePath: string,
  name: string
): Option | undefined {
  let found: Command | undefined = command;
  while (found.parent) found = found.parent;
  for (const word of storePath.split(' ').slice(1)) {
    found = found?.commands.find((child) => child.name() === word);
  }
  return found?.options.find((each) => each.attributeName() === name);
}

/**
 * The per-command defaults surface (docs/INTERACTIVE-COMMANDS.md): show or clear the
 * persistent per-command defaults saved via `--prompt --save-defaults`.
 * Local command -- no connection, no auth; the store is a plain JSON
 * file under ~/.frodo.
 */
export default function setup() {
  const program = new FrodoCommand(
    'frodo settings defaults',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program
    .description(
      "Show or clear per-command defaults saved with --prompt --save-defaults (~/.frodo/Defaults.json). Values apply to future runs whenever the option isn't given explicitly, except secrets, the options that answer a confirmation in advance (-y, --yes, --force and -I, --ignore-encrypted-secrets) and the options that change what a run does to a tenant or its connection, or what it shows of a secret (such as -k, --insecure, --allow-failures, --clean, --deep, --prune, --re-uuid and -E, --env): those are never saved and never applied."
    )
    .addOption(
      new Option(
        '--clear <command-path>',
        'Clear the saved defaults of one command, e.g. "frodo journey list".'
      )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      try {
        const { store, problem } = readDefaultsFile();
        if (problem) {
          errorMessage(problem);
          process.exitCode = 1;
          return;
        }
        if (options.clear) {
          const target = String(options.clear).trim();
          if (!Object.hasOwn(store, target)) {
            errorMessage(`No saved defaults for '${target}'.`);
            process.exitCode = 1;
            return;
          }
          // Clearing by verbatim path must work even when the command's
          // option set changed since the save -- hence the path-keyed
          // primitive, not the Command-object one.
          clearDefaultsByPath(target);
          successMessage(`Cleared saved defaults for '${target}'.`);
          return;
        }
        const paths = Object.keys(store).sort();
        if (paths.length === 0) {
          printMessage(
            'No saved defaults. Run any command with --prompt --save-defaults and commit options in the editor to save them.'
          );
          return;
        }
        for (const storePath of paths) {
          if (!isDefaultsEntry(store[storePath])) {
            printMessage(
              `The entry '${storePath}' in ${getDefaultsPath()} is not a set of options and is ignored. --clear "${storePath}" removes it.`,
              'warn'
            );
            continue;
          }
          printMessage(`${storePath}:`);
          for (const [name, value] of Object.entries(store[storePath])) {
            // An entry that an earlier version saved is still in the file but
            // is never applied: say so, so that it does not read as active.
            const option = optionOf(command, storePath, name);
            // `-E, --env` is no secret option, and its values are often secrets
            const secret =
              name === 'env' || (!!option && isSecretOption(option));
            const note = isConfirmationBypassAttribute(name)
              ? ' (ignored: a confirmation bypass is never applied as a default)'
              : isTenantEffectAttribute(name) ||
                  (option && isNeverSavedOption(option))
                ? ' (ignored: an option that changes what a run does to a tenant or its connection is never applied as a default)'
                : secret
                  ? ' (ignored: a secret is never applied as a default)'
                  : '';
            printMessage(
              `  ${name} = ${secret ? SECRET_MASK : JSON.stringify(value)}${note}`
            );
          }
        }
      } catch (error) {
        errorMessage(`${error}`);
        process.exitCode = 1;
      }
    });

  return program;
}
