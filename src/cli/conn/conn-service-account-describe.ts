import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import {
  createObjectTable,
  printError,
  printMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand, hostArgument } from '../FrodoCommand';
import { withOptionAlias } from '../OptionAlias';

export default function setup() {
  const program = new FrodoCommand(
    'frodo conn service-account describe',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program
    .description(
      'Describe one additional service account on a connection profile.'
    )
    .addArgument(hostArgument)
    .addOption(
      withOptionAlias(
        new Option(
          '--service-account-name <name>',
          'Name of the additional service account to describe.'
        ),
        ['--name']
      ).makeOptionMandatory()
    )
    .addOption(
      new Option('--show-secrets', 'Show the decrypted private key JWK.')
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
        const account = await frodo.conn.getAdditionalServiceAccount(
          host,
          options.serviceAccountName
        );
        const table = createObjectTable(
          {
            name: account.name,
            svcacctId: account.svcacctId,
            svcacctScope: account.svcacctScope,
          },
          {
            name: 'Name',
            svcacctId: 'Service Account Id',
            svcacctScope: 'Scope',
          }
        );
        printMessage(table.toString(), 'data');
        if (options.showSecrets) {
          printMessage(JSON.stringify(account.svcacctJwk), 'data');
        }
      } catch (error) {
        printError(error);
        process.exitCode = 1;
      }
    });

  return program;
}
