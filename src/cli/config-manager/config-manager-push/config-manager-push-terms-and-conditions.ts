import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportTermsAndConditions } from '../../../ops/configManager/FrConfigTermsAndConditionsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { DRY_RUN_CHANGE_HELP } from '../../../utils/operation/PlanHeading';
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
    .summary('Import terms and conditions.')
    .description(
      'Import terms and conditions.\n\nThe file replaces the terms and conditions of the tenant, so the versions that it lacks are deleted: when the tenant holds such a version, a terminal is asked first and the answer no sends nothing; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).'
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the terms and conditions of the tenant are replaced. The command asks only when the tenant holds versions that the file lacks (they are deleted); without a terminal it refuses in that case unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing: show which versions the push would replace, add and delete. It does not check what else the push checks, such as ESV placeholders and the files of the texts.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the terms and conditions of the folder ./config using a connection profile (-y: without being asked before versions that the file lacks are deleted):\n` +
        c.command(
          `  $ frodo config push terms-and-conditions -D ./config -y ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push terms-and-conditions -D ./config -y --allow-unresolved-esv ${s.connId}\n`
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
        const outcome = await configManagerImportTermsAndConditions({
          yes: options.yes,
          dryRun: options.dryRun,
        });
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
