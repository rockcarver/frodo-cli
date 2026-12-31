import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deletePolicySetById,
  deletePolicySets,
  previewDeletePolicySet,
  previewDeletePolicySets,
} from '../../ops/PolicySetOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import {
  DRY_RUN_HELP,
  planAfterHeading,
} from '../../utils/operation/PlanHeading';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz set delete');

  program
    .description('Delete authorization policy sets and every policy in them.')
    .addOption(
      new Option(
        '-i, --set-id <set-id>',
        'Policy set id/name: delete this policy set and every policy in it. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all policy sets in a realm and every policy in them. Cannot be used with -i.'
      ).conflicts(['setId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which policy sets and policies would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all policy sets and their policies. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({ options: ['all', 'setId'], purpose: 'what to delete' })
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
            what: 'all policy sets and their policies',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // the framework resolves a missing entity option (a pick) inside getTokens
        // (cli record 0038), so log in before the options are read
        const loggedIn = await getTokens();
        // delete by id
        if (loggedIn && options.setId) {
          if (options.dryRun) {
            if (!(await previewDeletePolicySet(options.setId)))
              process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting authorization policy set...');
          const outcome = await deletePolicySetById(
            options.setId,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (loggedIn && options.all) {
          if (
            !(await confirmBulkDelete({
              what: 'all policy sets and their policies',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(() => previewDeletePolicySets()),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            if (!(await previewDeletePolicySets(options.allowFailures)))
              process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all authorization policy sets...');
          const outcome = await deletePolicySets(options.allowFailures);
          if (!outcome) process.exitCode = 1;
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
