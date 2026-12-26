import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteRoles,
  type RoleDeleteSelector,
} from '../../ops/InternalRoleOps';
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
  const program = new FrodoCommand('frodo role delete', [], deploymentTypes);

  program
    .description('Delete internal roles.')
    .addOption(
      selectorOption(
        '-i, --role-id <role-id>',
        'Internal role id, matched exactly. Cannot be used with -n or -a.'
      ).conflicts(['roleName', 'all'])
    )
    .addOption(
      selectorOption(
        '-n, --role-name <role-name>',
        'Internal role name, matched exactly. If more than one role has the name, nothing is deleted and the ids are listed. Cannot be used with -i or -a.'
      ).conflicts(['roleId', 'all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all internal roles except the internal system roles, which are kept. Cannot be used with -i or -n.'
      ).conflicts(['roleId', 'roleName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which internal roles would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all internal roles. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'roleId', 'roleName'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `The internal system roles are never deleted by this command: they are the built-in roles that IDM defines when it first starts (openidm-admin, openidm-authorized, openidm-cert, openidm-prometheus, openidm-reg, openidm-tasks-manager and platform-provisioning), told apart by their id and not by what they grant. -a keeps them and says so, one "Keeping internal system role" line for each that the tenant has, and -i or -n that names one exits with code 1 (also with --dry-run and --allow-failures) and deletes nothing. A role that is named like a system role but has an id of its own can be deleted with -i.\n` +
        `An internal role that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them in a delete of all (-a), never with -i.\n\n` +
        `Usage Examples:\n` +
        `  Delete the internal role '${s.internalRoleName}' by name, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo role delete -n ${s.internalRoleName} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Delete an internal role by id:\n` +
        c.command(
          `  $ frodo role delete -i ${s.internalRoleId} ${s.connId}\n`
        ) +
        `  Show which internal role would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo role delete -n ${s.internalRoleName} -d ${s.connId}\n`
        ) +
        `  Show which internal roles a delete of all of them would remove, which it would keep, and delete nothing:\n` +
        c.command(`  $ frodo role delete -a -d ${s.connId}\n`) +
        `  Delete all internal roles except the internal system roles without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo role delete -a -y ${s.connId}\n`)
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
        // a name or id of blanks must never mean "all" or "nothing found"
        for (const [kind, value] of [
          ['id', options.roleId],
          ['name', options.roleName],
        ]) {
          if (value !== undefined && value.trim() === '') {
            printMessage(
              `The internal role ${kind} (-${kind === 'id' ? 'i' : 'n'}) must not be empty. To delete all internal roles, use -a.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all internal roles except the internal system roles';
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
        // an unspecified -i or -n gets a picker from the framework after the login
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md),
        // so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        let selector: RoleDeleteSelector;
        if (options.roleId) {
          // a named delete never asks; with -d the same function shows the
          // role and sends no delete
          selector = { roleId: options.roleId };
          verboseMessage(`Deleting internal role with id '${options.roleId}'.`);
        } else if (options.roleName) {
          selector = { roleName: options.roleName };
          verboseMessage(
            `Deleting internal role with name '${options.roleName}'.`
          );
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // internal roles belong to the tenant, not to a realm: the
              // question names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: planAfterHeading(() =>
                deleteRoles({ all: true }, true)
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          selector = { all: true };
          verboseMessage(
            options.dryRun
              ? 'Showing the internal roles a delete of all of them would remove.'
              : 'Deleting all internal roles except the internal system roles.'
          );
        } else {
          // the pick had nothing to offer: no role at all, or no role that a
          // name can select (-i has them all)
          printMessage(
            'No internal role can be picked. A role is picked by name only if its name is not empty, is not the name of another role and is not the name or id of an internal system role: delete any other role with -i and its id.'
          );
          return;
        }
        const outcome = await deleteRoles(
          selector,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
