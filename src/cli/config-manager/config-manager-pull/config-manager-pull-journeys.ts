import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportJourneys } from '../../../ops/configManager/FrConfigJourneysOps';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config pull journeys');

  program
    .description('Export journeys.')
    .addOption(
      selectorOption(
        '-i, --journey-id <id>',
        'Journey id. If specified, only exports the journey with the specified id and, unless --no-deps is given, its inner journeys.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '--no-deps',
        'Do not pull the scripts that the journeys use, nor the inner journeys of a journey that is named.'
      )
    )
    .addOption(
      new Option(
        '--clean',
        'Remove what the pull does not write from the folders that it owns, once everything is written: the folder of the journeys of a realm that is pulled whole (only when every journey of the realm could be read), and, with -i, the nodes of each journey that is written. Nothing outside the configuration folder is removed.'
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

      if (await getTokens()) {
        verboseMessage('Exporting journeys...');
        const outcome = await configManagerExportJourneys(
          options.journeyId,
          realmOfRun(command, realm),
          options.deps,
          options.clean,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
