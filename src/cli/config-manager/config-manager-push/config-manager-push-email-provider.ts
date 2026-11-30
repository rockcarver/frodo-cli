import { frodo } from '@rockcarver/frodo-lib';
import { getTokens } from '../../../ops/AuthenticateOps';
import { pushFromFolder } from '../../../ops/FileSetRuns';
import { verboseMessage } from '../../../utils/Console';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push email-provider',
    [],
    deploymentTypes
  );

  program
    .description('Import email provider configuration.')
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
        verboseMessage('Importing email provider configuration.');
        const outcome = await pushFromFolder(
          (reader) => frodo.idm.config.pushEmailProviderConfig(reader),
          'email provider configuration'
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
