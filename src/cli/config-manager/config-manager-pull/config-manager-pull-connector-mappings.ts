import { frodo } from '@rockcarver/frodo-lib';
import { ownedObjectsHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportMappings } from '../../../ops/configManager/FrConfigConnectorMappingOps';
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
    'frodo config pull connector-mappings',
    [],
    deploymentTypes
  );

  program
    .description('Export connector mappings.')
    .addOption(
      selectorOption(
        '-i, --connector-mapping-id <id>',
        'Connector mapping id: the name of the mapping, without the sync/ prefix. If specified, only exports the mapping with the specified id.'
      )
    )
    .addHelpText('after', ownedObjectsHelp('mappings'))
    .multiOp()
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
        verboseMessage(
          options.connectorMappingId
            ? `Exporting connector mapping "${options.connectorMappingId}"`
            : 'Exporting connector mappings'
        );
        const outcome = await configManagerExportMappings(
          options.connectorMappingId,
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
