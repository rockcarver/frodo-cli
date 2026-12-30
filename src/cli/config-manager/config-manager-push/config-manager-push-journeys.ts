import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportJourneys } from '../../../ops/configManager/FrConfigJourneysOps';
import { markNeverSaved } from '../../../utils/interactive/DefaultsStore';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push journeys', []);

  program
    .description('Import journeys.')
    .addOption(
      selectorOption(
        '-i, --journey-id <id>',
        'Journey id, imports the specified journey and, unless --no-deps is given, its inner journeys.',
        ['-n', '--name']
      )
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--no-deps',
          'Do not push the scripts that the journeys use, nor the inner journeys of a journey that is named.'
        )
      )
    )
    .addOption(
      new Option('--no-validate', 'Do not validate journeys before import.')
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the journeys of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push journeys -D ./config ${s.connId} ${s.realm}\n`
        ) +
        `  Push them and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo config push journeys -D ./config ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Push journeys whose scripts or nodes name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the push refuses such a journey):\n` +
        c.command(
          `  $ frodo config push journeys -D ./config --allow-unresolved-esv ${s.connId} ${s.realm}\n`
        )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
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

      const getTokensIsSuccessful = await getTokens(false, true);
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing journeys...');
      const outcome = await configManagerImportJourneys(
        options.journeyId,
        realmOfRun(command, realm),
        options.deps,
        options.validate,
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
