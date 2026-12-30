import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportServices } from '../../../ops/configManager/FrConfigServiceOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push services');

  program
    .description('Import AM authentication services.')
    .addOption(
      selectorOption('-i, --service-id <id>', 'Id of the service to import.', [
        '-n',
        '--name',
      ])
    )
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the services of the folder ./config to every realm that has a folder of services there:\n` +
        c.command(`  $ frodo config push services -D ./config ${s.connId}\n`) +
        `  Push the services of the folder ./config to the realm ${s.realm} only:\n` +
        c.command(
          `  $ frodo config push services -D ./config ${s.connId} ${s.realm}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push services -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      if (
        refusesRootRealmOfCloud(
          realmOfRun(command, realm),
          'services that this command pushes'
        )
      ) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing services.');
      const outcome = await configManagerImportServices(
        options.serviceId,
        realmOfRun(command, realm),
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
