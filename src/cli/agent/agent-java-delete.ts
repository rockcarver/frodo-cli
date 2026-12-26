import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import {
  deleteJavaAgent,
  deleteJavaAgents,
  previewDeleteAgent,
  previewDeleteAgents,
} from '../../ops/AgentOps';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo agent java delete');

  program
    .description('Delete java agents.')
    .addOption(
      new Option(
        '-i, --agent-id <agent-id>',
        'Agent id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all java agents. Cannot be used with -i.'
      ).conflicts(['agentId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which java agents would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all java agents. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({ options: ['agentId', 'all'], purpose: 'what to delete' })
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
          options.all &&
          !checkBulkDelete({
            what: 'all java agents',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        if (await getTokens()) {
          // delete by id
          if (options.agentId) {
            if (options.dryRun) {
              if (!(await previewDeleteAgent('java agent', options.agentId)))
                process.exitCode = 1;
              return;
            }
            verboseMessage(
              `Deleting agent '${
                options.agentId
              }' in realm "${state.getRealm()}"...`
            );
            const outcome = await deleteJavaAgent(options.agentId);
            if (!outcome) process.exitCode = 1;
          }
          // --all -a
          else if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: 'all java agents',
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: planAfterHeading(() =>
                  previewDeleteAgents('java agent')
                ),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              if (
                !(await previewDeleteAgents(
                  'java agent',
                  options.allowFailures
                ))
              )
                process.exitCode = 1;
              return;
            }
            verboseMessage('Deleting all agents...');
            const outcome = await deleteJavaAgents(options.allowFailures);
            if (!outcome) process.exitCode = 1;
          }
        }
        // No branch ran: with requireOneOf satisfied, the only way
        // here is getTokens() failing -- keep the old exit-1 semantics
        // (the removed else handled auth failure too).
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
