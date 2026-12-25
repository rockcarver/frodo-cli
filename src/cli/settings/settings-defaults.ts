import { Option, type Command } from 'commander';
import {
  clearDefaultsByPath,
  isConfirmationBypassAttribute,
  isTenantEffectAttribute,
  readDefaultsStore,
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
 * Whether a saved entry holds a secret that the listing must not print: the value of an option that is a secret, and of
 * `-E, --env`, which fills placeholders and often with secrets. An earlier version may have saved either.
 * @param command this command, from which the command of the entry is found
 * @param storePath the path of the command of the entry, as the store keys it
 * @param name the attribute name of the option
 * @returns true if the value is not printed
 */
function holdsSecret(
  command: Command,
  storePath: string,
  name: string
): boolean {
  if (name === 'env') return true;
  let found: Command | undefined = command;
  while (found.parent) found = found.parent;
  for (const word of storePath.split(' ').slice(1)) {
    found = found?.commands.find((child) => child.name() === word);
  }
  const option = found?.options.find((each) => each.attributeName() === name);
  return !!option && isSecretOption(option);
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
        if (options.clear) {
          const target = String(options.clear).trim();
          if (!readDefaultsStore()[target]) {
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
        const store = readDefaultsStore();
        const paths = Object.keys(store).sort();
        if (paths.length === 0) {
          printMessage(
            'No saved defaults. Run any command with --prompt --save-defaults and commit options in the editor to save them.'
          );
          return;
        }
        for (const storePath of paths) {
          printMessage(`${storePath}:`);
          for (const [name, value] of Object.entries(store[storePath])) {
            // An entry that an earlier version saved is still in the file but
            // is never applied: say so, so that it does not read as active.
            const secret = holdsSecret(command, storePath, name);
            const note = isConfirmationBypassAttribute(name)
              ? ' (ignored: a confirmation bypass is never applied as a default)'
              : isTenantEffectAttribute(name)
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
