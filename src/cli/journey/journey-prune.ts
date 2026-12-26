import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { previewOrphanedNodes, pruneOrphanedNodes } from '../../ops/JourneyOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { OperationRun } from '../../utils/OperationRun';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo journey prune');

  program
    .description(
      'Prune orphaned configuration artifacts left behind after deleting authentication trees. A terminal is asked before anything is deleted.'
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which orphaned nodes would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting the orphaned nodes. Required when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show which orphaned nodes would be deleted, using a connection profile, and delete nothing:\n` +
        c.command(`  $ frodo journey prune -d ${s.connId}\n`) +
        `  Delete the orphaned nodes without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo journey prune -y ${s.connId}\n`) +
        `  Show which orphaned nodes would be deleted, and log in with AM base URL, realm, username, and password:\n` +
        c.command(
          `  $ frodo journey prune -d ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
    .multiOp()
    .action(
      // implement command logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          !checkBulkDelete({
            what: 'all orphaned nodes',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        if (!(await getTokens())) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          `Pruning orphaned configuration artifacts in realm "${state.getRealm()}"...`
        );
        const outcome = await pruneOrphanedNodes(
          (nodes) =>
            confirmBulkDelete({
              what: `${nodes.length} orphaned ${nodes.length === 1 ? 'node' : 'nodes'}`,
              yes: options.yes,
              dryRun: options.dryRun,
              // a plan with a refused node asks nothing
              showPlan: planAfterHeading(async () => {
                const plan = new OperationRun({ unit: 'node' });
                previewOrphanedNodes(plan, nodes);
                return plan.finish();
              }),
            }),
          options.allowFailures,
          options.dryRun
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
