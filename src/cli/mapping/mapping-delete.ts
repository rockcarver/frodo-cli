import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  configManagerDeleteMappings,
  showMappingDeletePlan,
} from '../../ops/configManager/FrConfigConnectorMappingOps';
import { deleteMappings } from '../../ops/MappingOps';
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
  const program = new FrodoCommand('frodo mapping delete', [], deploymentTypes);

  program
    .description('Delete IDM mappings.')
    .addOption(
      new Option(
        '-i, --mapping-id <mapping-id>',
        'Mapping id, with the prefix of the place the mapping is stored in: sync/<name> for a mapping of the sync configuration, mapping/<name> for a mapping configuration. Matched exactly. Cannot be used with -a.'
      ).conflicts(['connectorId', 'managedObjectType', 'all'])
    )
    .addOption(
      new Option(
        '-c, --connector-id <connector-id>',
        'Connector id. If specified, limits mappings to that particular connector; Cannot be used with -i or --force.'
      ).conflicts(['mappingId', 'force'])
    )
    .addOption(
      new Option(
        '-t, --managed-object-type <managed-object-type>',
        'Managed object type. If specified, limits mappings to that particular managed object type. Cannot be used with -i or --force.'
      ).conflicts(['mappingId', 'force'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all mappings. Cannot be used with -i or --force.'
      ).conflicts(['mappingId', 'force'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be deleted, and what other objects name it (at most 20 for each mapping when all are deleted), without deleting anything.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all mappings, or before deleting one with --force. Without a terminal those two are refused unless -y or -d is given; deleting one without --force never asks.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete the mapping with -i although other objects still name it. It deletes the mapping and nothing else: every object that names it is left as it is, is listed, and names a mapping that does not exist afterwards. It also deletes it when not every source of what names it could be read. Cannot be used with -a, -c or -t.'
      ).conflicts(['all', 'connectorId', 'managedObjectType'])
    )
    .requireOneOf({ options: ['all', 'mappingId'], purpose: 'what to delete' })
    .addHelpText(
      'after',
      `Without --force, a mapping that a schedule, another mapping or an application still names is not deleted, the command says which and exits with code 1. --allow-failures keeps the exit code at 0 for a delete that failed in a delete of many mappings (-a or -c), never with -i, and never for a refusal or for a mapping that does not exist. An answer that nothing names it is not proof that it is unused: a mapping that a script, an endpoint or a client of the REST API names is not seen.\n` +
        `Deleting all mappings deletes every one of them (of one connector with -c, of one managed object type with -t), and does not refuse for what names them. The plan that -d shows, and the plan before the question on a terminal, list what names each of them (at most 20 for each mapping), from one lookup for all; a delete with -y looks up nothing.\n\n` +
        `Usage Examples:\n` +
        `  Delete a mapping of the sync configuration (refused if other objects still name it):\n` +
        c.command(
          `  $ frodo mapping delete -i sync/${s.mappingId} ${s.connId}\n`
        ) +
        `  Delete a mapping that is a configuration of its own:\n` +
        c.command(
          `  $ frodo mapping delete -i mapping/${s.mappingId} ${s.connId}\n`
        ) +
        `  Preview the deletion of a mapping and what names it:\n` +
        c.command(
          `  $ frodo mapping delete -i sync/${s.mappingId} -d ${s.connId}\n`
        ) +
        `  Delete a mapping that other objects name, and leave them as they are, without asking:\n` +
        c.command(
          `  $ frodo mapping delete -i sync/${s.mappingId} --force -y ${s.connId}\n`
        ) +
        `  Delete all mappings of a connector without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(
          `  $ frodo mapping delete -a -c ${s.connectorId} -y ${s.connId}\n`
        ) +
        `  Preview the deletion of all mappings and what names them:\n` +
        c.command(`  $ frodo mapping delete -a -d ${s.connId}\n`)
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
        if (
          options.mappingId !== undefined &&
          options.mappingId.trim() === ''
        ) {
          printMessage(
            'The mapping id (-i) must not be empty. To delete all mappings, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a delete of all mappings is asked about, as is a forced delete of a
        // named one, which goes ahead although other objects name it
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md);
        // a run that nobody can be asked about is refused before the login
        const guardOptions = {
          what: options.mappingId
            ? `delete mapping '${options.mappingId}' although other objects may name it`
            : 'all mappings',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        if (options.mappingId && options.force && !checkProceed(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        // The family's picker (record 0038) has run inside getTokens when -i was
        // missing on a terminal, narrowed by -c and -t; a declined pick or a
        // failed load ends up in the else below, like a failed login.
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        // delete by id
        if (options.mappingId) {
          const deleteOptions = {
            force: options.force,
            stores: 'all' as const,
          };
          if (
            options.force &&
            !(await confirmProceed({
              ...guardOptions,
              warning: `Mapping '${options.mappingId}' is deleted, and nothing else is changed. This cannot be undone.`,
              showPlan: () =>
                configManagerDeleteMappings(options.mappingId, true, false, {
                  ...deleteOptions,
                  plan: true,
                }),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(`Deleting mapping ${options.mappingId}...`);
          const outcome = await configManagerDeleteMappings(
            options.mappingId,
            options.dryRun,
            options.allowFailures,
            deleteOptions
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          if (
            !(await confirmBulkDelete({
              ...guardOptions,
              showPlan: () =>
                showMappingDeletePlan(
                  options.connectorId,
                  options.managedObjectType,
                  true
                ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(`Deleting all mappings...`);
          // a dry run is the plan; a real run is the delete that the recordings replay
          const outcome = options.dryRun
            ? await showMappingDeletePlan(
                options.connectorId,
                options.managedObjectType
              )
            : await deleteMappings(
                options.connectorId,
                options.managedObjectType,
                options.allowFailures
              );
          if (!outcome) process.exitCode = 1;
        }
        // Neither was given and the pick found no mapping (an empty list counts
        // as satisfied): there is nothing to delete, and nothing to confirm.
        else {
          printMessage('No mappings found to delete.');
        }
      }
      // end command logic inside action handler
    );

  return program;
}
