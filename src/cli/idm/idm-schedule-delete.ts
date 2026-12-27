import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteSchedules } from '../../ops/ScheduleOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm schedule delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete IDM schedules.')
    .addOption(
      selectorOption(
        '-i, --schedule-id <schedule-id>',
        'Schedule id: the name of the schedule without the schedule/ prefix, for example zion-sync, matched exactly (schedule/zion-sync is a schedule that does not exist). Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all schedules, but not the ones of Identity Governance (see below). Every other schedule is deleted, the ones the platform ships included. Cannot be used with -i.'
      ).conflicts(['scheduleId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which schedules would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all schedules. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'scheduleId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A schedule is the IDM configuration schedule/<name>. Only configuration whose id starts with schedule/ is selected: the settings of the scheduler itself (scheduler) are never selected. A delete of all of them (-a) keeps the schedules of Identity Governance and names each; -i deletes the one you name, one of those included.\n` +
        `A schedule that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them in a delete of all (-a), never with -i.\n\n` +
        `Usage Examples:\n` +
        `  Delete the schedule zion-sync, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo idm schedule delete -i zion-sync ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which schedule would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo idm schedule delete -i zion-sync -d ${s.connId}\n`
        ) +
        `  Show which schedules a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo idm schedule delete -a -d ${s.connId}\n`) +
        `  Delete all schedules without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo idm schedule delete -a -y ${s.connId}\n`)
    )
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
        // an id of blanks must never mean "all" or "nothing found"
        if (
          options.scheduleId !== undefined &&
          options.scheduleId.trim() === ''
        ) {
          printMessage(
            'The schedule id (-i) must not be empty. To delete all schedules, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all schedules';
        if (
          options.all &&
          !checkBulkDelete({
            what,
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // an unspecified -i gets a picker from the framework after the login
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md),
        // so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        if (options.scheduleId) {
          // a named delete never asks; with -d the same function shows the
          // schedule and sends no delete
          verboseMessage(`Deleting schedule '${options.scheduleId}'.`);
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // schedules belong to the tenant, not to a realm: the question
              // names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: planAfterHeading(() =>
                deleteSchedules(undefined, true)
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the schedules a delete of all of them would remove.'
              : 'Deleting all schedules.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No schedules found to delete.');
          return;
        }
        const outcome = await deleteSchedules(
          options.scheduleId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
