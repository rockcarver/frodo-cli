import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { configManagerDeleteConnectorDefinitions } from '../../ops/configManager/FrConfigConnectorDefinitionsOps';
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
    'frodo connector delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete IDM connectors.')
    .addOption(
      new Option(
        '-i, --connector-id <id>',
        'Connector id: the name of the connector configuration without the provisioner.openicf/ prefix, matched exactly. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all connectors. Cannot be used with -i or --force.'
      ).conflicts(['connectorId', 'force'])
    )
    .addOption(
      new Option(
        '--deep',
        'Delete the mappings of the connector too, and do not refuse for them. Without it only the connector is deleted. What names those mappings is not looked up.'
      ).default(false, 'false')
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be deleted, and what other objects name it (at most 20 for each connector when all are deleted), without deleting anything.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all connectors, or before deleting one with --force. Without a terminal those two are refused unless -y or -d is given; deleting one without --force never asks.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete the connector with -i although other objects still name it. It deletes the connector (and with --deep its mappings) and nothing else: every other object that names it is left as it is, is listed, and names a connector that does not exist afterwards. It also deletes it when not every source of what names it could be read. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .requireOneOf({
      options: ['all', 'connectorId'],
      purpose: 'what to delete',
    })
    .addHelpText(
      'after',
      `Without --force, a connector that a mapping, an application, a schedule or an authentication module still names is not deleted, the command says which and exits with code 1. --allow-failures keeps the exit code at 0 for a delete that failed in a delete of all connectors, or with -i together with --deep, which takes several operations, but never for a refusal or for a connector that does not exist. An answer that nothing names it is not proof that it is unused: a connector that a script, an endpoint, a reconciliation or a client of the REST API names is not seen. With --deep the mappings of the connector are deleted with it and do not refuse; schedules or applications that name one of those mappings are not looked at.\n` +
        `Deleting all connectors deletes every one of them, and does not refuse for what names them. The plan that -d shows, and the plan before the question on a terminal, list what names each of them (at most 20 for each connector), from one lookup for all; a delete with -y looks up nothing. To switch a connector off instead, use ${c.command('frodo connector disable')}.\n` +
        `A dry run (-d) follows --allow-failures like the run it previews. A plan before the question that has a failure asks nothing, also with --allow-failures: it deletes nothing and exits with code 1.\n\n` +
        `Usage Examples:\n` +
        `  Delete the connector '${s.connectorId}' (refused if other objects still name it):\n` +
        c.command(
          `  $ frodo connector delete -i ${s.connectorId} ${s.amBaseUrl}\n`
        ) +
        `  Preview the deletion of the connector and what names it:\n` +
        c.command(
          `  $ frodo connector delete -i ${s.connectorId} -d ${s.connId}\n`
        ) +
        `  Delete it with its mappings:\n` +
        c.command(
          `  $ frodo connector delete -i ${s.connectorId} --deep ${s.connId}\n`
        ) +
        `  Delete a connector that other objects name, and leave them as they are, without asking:\n` +
        c.command(
          `  $ frodo connector delete -i ${s.connectorId} --force -y ${s.connId}\n`
        ) +
        `  Delete all connectors without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo connector delete -a -y ${s.connId}\n`) +
        `  Preview the deletion of all connectors and what names them:\n` +
        c.command(`  $ frodo connector delete -a -d ${s.connId}\n`)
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
          options.connectorId !== undefined &&
          options.connectorId.trim() === ''
        ) {
          printMessage(
            'The connector id (-i) must not be empty. To delete all connectors, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a delete of all connectors is asked about, as is a forced delete of
        // a named one, which goes ahead although other objects name it
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md);
        // a run that nobody can be asked about is refused before the login
        const guardOptions = {
          what: options.connectorId
            ? `delete connector '${options.connectorId}' although other objects may name it`
            : 'all connectors',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        if (
          options.connectorId &&
          options.force &&
          !checkProceed(guardOptions)
        ) {
          process.exitCode = 1;
          return;
        }
        // an unspecified -i gets a picker from the framework after the login
        // (decision record 0038), so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        const deleteOptions = { force: options.force, deep: options.deep };
        const showPlan = () =>
          configManagerDeleteConnectorDefinitions(
            options.connectorId,
            true,
            false,
            { ...deleteOptions, plan: true }
          );
        if (options.connectorId) {
          if (
            options.force &&
            !(await confirmProceed({
              ...guardOptions,
              warning: `Connector '${options.connectorId}' is deleted, and nothing else is changed${options.deep ? ' except its mappings, which are deleted with it' : ''}. This cannot be undone.`,
              showPlan,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(`Deleting connector '${options.connectorId}'...`);
        } else if (options.all) {
          if (!(await confirmBulkDelete({ ...guardOptions, showPlan }))) {
            process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all connectors...');
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No connectors found to delete.');
          return;
        }
        const outcome = await configManagerDeleteConnectorDefinitions(
          options.connectorId,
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
