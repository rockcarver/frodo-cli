import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportTermsAndConditions } from '../../../ops/configManager/FrConfigTermsAndConditionsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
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
    'frodo config push terms-and-conditions',
    [],
    deploymentTypes
  );

  program
    .description('Import terms and conditions.')
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the terms and conditions of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push terms-and-conditions -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push terms-and-conditions -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Exporting config entity ui-configuration');
        const outcome = await configManagerImportTermsAndConditions();
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
