import { frodo } from '@rockcarver/frodo-lib';
import { configManagerImportMappings } from '../../../configManagerOps/FrConfigConnectorMappingOps';
import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import c from '../../../utils/ColorTheme';
import { verboseMessage } from '../../../utils/Console';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/EsvPlaceholderHint';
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
    'frodo config push connector-mappings',
    [],
    deploymentTypes
  );

  program
    .description('Import connector mappings.')
    .addOption(
      selectorOption(
        '-i, --connector-mapping-id <id>',
        'Connector mapping id: the name of the mapping, without the sync/ prefix; imports only the connector mapping with the specified id.',
        ['-n', '--name']
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the connector mappings of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push connector-mappings -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push connector-mappings -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .addHelpText('after', ownedObjectsPushHelp('mappings'))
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
        verboseMessage('Importing connector mappings');
        const outcome = await configManagerImportMappings(
          options.connectorMappingId
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
