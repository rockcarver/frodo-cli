import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import {
  deleteAgent,
  deleteAgents,
  previewDeleteAgent,
  previewDeleteAgents,
} from '../../ops/AgentOps';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import {
  NOT_AGENTS_OF_THIS_COMMAND,
  notAgentsOfBulkOption,
} from '../../utils/domain/AgentHelpText';
import { DRY_RUN_HELP, PLAN_HEADING } from '../../utils/operation/PlanHeading';
import { printMessage, verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

/** What a delete of all agents deletes, for the question. */
const WHAT = 'all agents';

export default function setup() {
  const program = new FrodoCommand('frodo agent delete');

  program
    .summary('Delete agents.')
    .description(`Delete agents. ${NOT_AGENTS_OF_THIS_COMMAND}`)
    .addOption(
      new Option(
        '-i, --agent-id <agent-id>',
        'Agent id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        `Delete all agents. Cannot be used with -i. ${notAgentsOfBulkOption('delete', '-a')}`
      ).conflicts(['agentId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which agents would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all agents. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({ options: ['agentId', 'all'], purpose: 'which agents' })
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
            what: WHAT,
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // The family's picker (record 0038) has run inside getTokens when -i was
        // missing on a terminal; a declined pick or a failed load ends up in the
        // else below, like a failed login.
        if (await getTokens()) {
          // delete by id
          if (options.agentId) {
            if (options.dryRun) {
              if (!(await previewDeleteAgent('agent', options.agentId)))
                process.exitCode = 1;
              return;
            }
            verboseMessage(
              `Deleting agent '${
                options.agentId
              }' in realm "${state.getRealm()}"...`
            );
            const outcome = await deleteAgent(options.agentId);
            if (!outcome) process.exitCode = 1;
          }
          // --all -a
          else if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: WHAT,
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: async () => {
                  printMessage(PLAN_HEADING);
                  return previewDeleteAgents('agent');
                },
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              if (!(await previewDeleteAgents('agent', options.allowFailures)))
                process.exitCode = 1;
              return;
            }
            verboseMessage(
              `Deleting all agents in realm "${state.getRealm()}"...`
            );
            const outcome = await deleteAgents(options.allowFailures);
            if (!outcome) process.exitCode = 1;
          }
          // Neither was given and the pick found no agent (an empty list counts as
          // satisfied): there is nothing to delete, and nothing to confirm.
          else {
            printMessage('No agents found to delete.');
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
