import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportKba } from '../../../ops/configManager/FrConfigGuardedPush';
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
    'frodo config push kba',
    [],
    deploymentTypes
  );

  program
    .summary('Import kba configuration.')
    .description(
      'Import kba configuration.\n\nThe file replaces the security questions of the tenant, so the questions that it lacks are deleted: when the tenant holds such a question, a terminal is asked first and the answer no sends nothing; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).'
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the security questions of the tenant are replaced. The command asks only when the tenant holds questions that the file lacks (they are deleted); without a terminal it refuses in that case unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing: show which security questions the push would replace, add and delete. It does not check what else the push checks, such as ESV placeholders.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the KBA configuration of the folder ./config using a connection profile (-y: without being asked before questions that the file lacks are deleted):\n` +
        c.command(`  $ frodo config push kba -D ./config -y ${s.connId}\n`) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push kba -D ./config -y --allow-unresolved-esv ${s.connId}\n`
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
        verboseMessage('Importing kba configuration.');
        const outcome = await configManagerImportKba({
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
