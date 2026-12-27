import { frodo } from '@rockcarver/frodo-lib';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportEndpoints } from '../../../ops/configManager/FrConfigEndpointsOps';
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
    'frodo config pull endpoints',
    [],
    deploymentTypes
  );

  program
    .description(
      'Export custom endpoints. The built-in endpoints of Identity Governance are not exported.'
    )
    .addOption(
      selectorOption(
        '-i, --endpoint-id <id>',
        'Endpoint id. If specified, pulls only the endpoint with the given id.',
        ['-n', '--name']
      )
    )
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
        verboseMessage('Exporting custom endpoints.');
        const outcome = await configManagerExportEndpoints(
          options.endpointId,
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
