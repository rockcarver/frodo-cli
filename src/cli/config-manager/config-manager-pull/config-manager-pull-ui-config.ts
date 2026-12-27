import { frodo } from '@rockcarver/frodo-lib';
import { getTokens } from '../../../ops/AuthenticateOps';
import { pullToFolder } from '../../../ops/FileSetRuns';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config pull ui-config',
    [],
    deploymentTypes
  );

  program
    .description('Export IDM UI configuration objects.')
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
        verboseMessage('Exporting IDM UI configuration...');
        const outcome = await pullToFolder(
          () => frodo.idm.config.pullUiConfig(),
          'IDM UI configuration'
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
