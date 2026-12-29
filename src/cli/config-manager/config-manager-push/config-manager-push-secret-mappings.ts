import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportSecretMappings } from '../../../ops/configManager/FrConfigSecretMappingsOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push secretstore-mappings',
    [],
    deploymentTypes
  );

  program
    .description('Import secret mappings.')
    .addOption(
      selectorOption(
        '-i, --secret-mapping-id <id>',
        'Secret mapping id. It will only import the secret mapping with the specified id.',
        ['-n', '--name']
      )
    )
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the secret mappings of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push secretstore-mappings -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push secretstore-mappings -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      if (options.secretMappingId && (!realm || realm === DEFAULT_REALM_KEY)) {
        printMessage(
          'The -i, --secret-mapping-id option requires a realm argument to be specified.',
          'error'
        );
        process.exitCode = 1;
        program.help();
        return;
      }

      const getTokensIsSuccessful = await getTokens(
        false,
        true,
        deploymentTypes
      );
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      if (
        refusesRootRealmOfCloud(realmOfRun(command, realm), 'secret mappings')
      ) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing secret mappings configuration.');
      const outcome = await configManagerImportSecretMappings(
        options.secretMappingId,
        realmOfRun(command, realm),
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
