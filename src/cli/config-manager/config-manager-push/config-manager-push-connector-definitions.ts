import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportConnectors } from '../../../ops/configManager/FrConfigConnectorDefinitionsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push connectors',
    [],
    deploymentTypes
  );

  program
    .description('Import connector definitions.')
    .addOption(
      selectorOption(
        '-i, --connector-id <id>',
        'Connector definition id, without the type prefix; imports only the specified connector definition.',
        ['-n', '--name']
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the connector definitions of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push connectors -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push connectors -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .addHelpText('after', ownedObjectsPushHelp('connectors'))
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing connector definitions');
        const outcome = await configManagerImportConnectors(
          options.connectorId,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        process.exitCode = 1;
      }
    });

  return program;
}
