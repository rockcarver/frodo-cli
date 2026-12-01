import { frodo } from '@rockcarver/frodo-lib';
import { configManagerRestart } from '../../../configManagerOps/FrConfigRestartOps.ts';
import { getTokens } from '../../../ops/AuthenticateOps';
import { checkProceed } from '../../../utils/BulkDeleteGuard';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push restart',
    [],
    deploymentTypes
  );
  program
    .description('Restart the environment.')
    .addOption(
      program.createOption('-s, --status', 'Check restart status only.')
    )
    .addOption(
      program.createOption('--check', 'Only restart if ESVs need loading.')
    )
    .addOption(
      program.createOption('-w, --wait', 'Wait for restart to complete.')
    )
    .addOption(
      program.createOption(
        '-y, --yes',
        'Do not ask for confirmation before the environment restarts. Required when there is no terminal, except with -s, which only reads the status. With --check it is only needed if the check finds ESVs to load.'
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
      // refused before the login, which a refused run does not need. -s only reads the status, and --check
      // asks after its check, when it knows that it would restart (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md, confirmation first)
      if (
        !options.status &&
        !options.check &&
        !checkProceed({
          what: 'restart the environment',
          yes: options.yes,
          dryRunAvailable: false,
        })
      ) {
        process.exitCode = 1;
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
      const outcome = await configManagerRestart(
        options.status,
        options.check,
        options.wait,
        options.yes
      );
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
