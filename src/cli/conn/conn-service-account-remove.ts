import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { printError, printMessage } from '../../utils/terminal/Console';
import { FrodoCommand, hostArgument } from '../FrodoCommand';
import { withOptionAlias } from '../OptionAlias';

export default function setup() {
  const program = new FrodoCommand(
    'frodo conn service-account remove',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program
    .description(
      'Remove a named additional service account from a connection profile.'
    )
    .addArgument(hostArgument)
    .addOption(
      withOptionAlias(
        new Option(
          '--service-account-name <name>',
          'Name of the additional service account to remove.'
        ),
        ['--name']
      ).makeOptionMandatory()
    )
    .action(async (host: string, options: any, command: FrodoCommand) => {
      command.handleDefaultArgsAndOpts(host, options, command);
      // An unspecified --service-account-name is asked for by the framework, from the service
      // accounts saved on the profile and without a login (record 0038). A
      // profile with none leaves it unset.
      if (!options.serviceAccountName) {
        printMessage(
          'There is no additional service account to choose from.',
          'error'
        );
        process.exitCode = 1;
        return;
      }
      try {
        frodo.conn.removeAdditionalServiceAccount(
          host,
          options.serviceAccountName
        );
        printMessage(
          `Removed additional service account '${options.serviceAccountName}' from connection profile ${host}.`
        );
      } catch (error) {
        printError(error);
        process.exitCode = 1;
      }
    });

  return program;
}
