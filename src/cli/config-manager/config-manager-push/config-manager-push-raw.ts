import { Option } from 'commander';
import { configManagerImportRaw } from '../../../configManagerOps/FrConfigRawOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import { refusesUnknownRealm } from '../../../ops/configManager/RealmRefusal';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push raw');

  program
    .summary('Import raw configurations.')
    .description(
      'Import raw configurations.\n\nA realm argument (or FRODO_REALM) limits the push to the files whose path is of that realm (/am/json/realms/root/realms/<realm>/...) and of no realm; without one every file of the raw folder is pushed.'
    )
    .addOption(
      new Option(
        '--path <path>',
        'The path of the service object configuration.'
      )
    )
    .addOption(
      new Option(
        '--stdin',
        'Read configuration from standard input. Requires --path.'
      )
    )
    .multiOp()
    .usesRealm()
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (options.stdin && !options.path) {
        printMessage(
          'The --path option is required when using --stdin.',
          'error'
        );
        process.exitCode = 1;
        return;
      }

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }

      const pushedTo = realmOfRun(command, realm);
      // a typed mistake would leave every file of a realm alone and succeed
      if (await refusesUnknownRealm(pushedTo)) {
        process.exitCode = 1;
        return;
      }

      verboseMessage('Importing raw configurations.');
      const outcome = await configManagerImportRaw(
        options.path,
        options.stdin,
        options.allowFailures,
        pushedTo
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
