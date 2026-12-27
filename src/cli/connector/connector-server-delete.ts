import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { configManagerDeleteRemoteServers } from '../../ops/configManager/FrConfigRemoteServersOps';
import {
  checkBulkDelete,
  checkProceed,
  confirmBulkDelete,
  confirmProceed,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo connector server delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete IDM connector servers.')
    .addOption(
      new Option(
        '-i, --server-id <id>',
        'Name of the connector server to delete, matched exactly (the id of a connector server is its name). Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all connector servers. Cannot be used with -i, --force or --keep-links.'
      ).conflicts(['serverId', 'force', 'keepLinks'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be deleted or changed without deleting or changing anything.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all connector servers, or before deleting a connector server with --force. Without a terminal those two are refused unless -y or -d is given; deleting one without --force never asks.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete the connector server with -i although server clusters or connectors still name it. The connector server is removed from the server clusters that list it, in the same single write that deletes it, and the configuration is read again to check it. Every connector that names it is left alone, it names a connector server that does not exist afterwards. What was changed and what was left is printed. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '--keep-links',
        'With --force: leave the name of the connector server in the server clusters that list it. Only with -i and --force. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .requireOneOf({
      options: ['all', 'serverId'],
      purpose: 'what to delete',
    })
    .addHelpText(
      'after',
      `Without --force, a connector server that a server cluster lists or that a connector uses as its host is not deleted, the command says which and exits with code 1. --allow-failures keeps the exit code at 0 for a write that failed in a delete of all connector servers, never with -i, and never for a refusal, a connector server that does not exist, or a configuration that changed while it was being deleted or did not read back as it was written. An empty answer is not proof that a connector server is unused: the connector server process itself, an OAuth2 client that the platform keeps for it, and a connector server name inside a script are not seen.\n` +
        `Deleting all connector servers does not change any server cluster and does not refuse: a server cluster that lists a deleted connector server lists a name that does not exist afterwards. The plan that -d prints, and that a terminal sees before the question, lists what names them. Each connector server is deleted by its own write, built from the list that was read at the start and not checked afterwards: unlike a named delete, a change that someone else makes to the configuration meanwhile can be overwritten.\n\n` +
        `Usage Examples:\n` +
        `  Delete a connector server (refused if a server cluster or a connector still names it):\n` +
        c.command(`  $ frodo connector server delete -i rcs ${s.connId}\n`) +
        `  Preview the deletion of a connector server and of what names it:\n` +
        c.command(`  $ frodo connector server delete -i rcs -d ${s.connId}\n`) +
        `  Delete a connector server that is named, and remove it from the server clusters, without asking:\n` +
        c.command(
          `  $ frodo connector server delete -i rcs --force -y ${s.connId}\n`
        ) +
        `  Delete it the same way and leave the server clusters as they are:\n` +
        c.command(
          `  $ frodo connector server delete -i rcs --force --keep-links -y ${s.connId}\n`
        ) +
        `  Delete all connector servers without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo connector server delete -a -y ${s.connId}\n`) +
        `  Preview the deletion of all connector servers and of what names them:\n` +
        c.command(`  $ frodo connector server delete -a -d ${s.connId}\n`)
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
        // an id of blanks must never mean "all" or "nothing found"
        if (options.serverId !== undefined && options.serverId.trim() === '') {
          printMessage(
            'The connector server id (-i) must not be empty. To delete all connector servers, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        if (options.keepLinks && !options.force) {
          printMessage(
            '--keep-links applies together with --force only: without --force a connector server that a server cluster lists is not deleted.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a delete of all connector servers, and a forced delete that changes
        // the server clusters that list the connector server, are asked about,
        // as for a command that can change more than the one object it names
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md);
        // a run that nobody can be asked about is refused before the login
        const guardOptions = {
          what: options.serverId
            ? `delete connector server '${options.serverId}'${options.keepLinks ? ' although server clusters and connectors still name it' : ' and change the server clusters that list it'}`
            : 'all connector servers',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        if (options.serverId && options.force && !checkProceed(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        // an unspecified -i gets a picker from the framework after the login
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md, a picker from the framework), so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        const deleteOptions = {
          force: options.force,
          keepLinks: options.keepLinks,
        };
        const showPlan = () =>
          configManagerDeleteRemoteServers(options.serverId, true, false, {
            ...deleteOptions,
            plan: true,
          });
        if (options.serverId) {
          if (
            options.force &&
            !(await confirmProceed({
              ...guardOptions,
              // the plan above says what is changed: the question only points to it
              what: `delete connector server '${options.serverId}' as planned above`,
              warning: `Connector server '${options.serverId}' is deleted and every change listed above is made. This cannot be undone.`,
              showPlan,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(`Deleting connector server '${options.serverId}'.`);
        } else if (options.all) {
          if (!(await confirmBulkDelete({ ...guardOptions, showPlan }))) {
            process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all connector servers.');
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No connector servers found to delete.');
          return;
        }
        const outcome = await configManagerDeleteRemoteServers(
          options.serverId,
          options.dryRun,
          options.allowFailures,
          deleteOptions
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
