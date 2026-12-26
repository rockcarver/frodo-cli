import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteEndpoints } from '../../ops/EndpointOps';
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
    'frodo idm endpoint delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete custom IDM endpoints.')
    .addOption(
      selectorOption(
        '-i, --endpoint-id <endpoint-id>',
        'Endpoint id: the name of the custom endpoint without the endpoint/ prefix, for example zion-health, matched exactly (endpoint/zion-health is an endpoint that does not exist). An endpoint that is spared (see below) is not found. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all custom endpoints, but not the ones that are spared (see below). Cannot be used with -i.'
      ).conflicts(['endpointId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which endpoints would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all custom endpoints. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'endpointId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A custom endpoint is the IDM configuration endpoint/<name>. Only configuration whose id starts with endpoint/ is selected, and three kinds are spared: an endpoint that runs a script from a file, an endpoint whose context starts with util, and endpoint/linkedView. They are spared for a delete by name too: asking for one says that the endpoint is not found. A delete of all of them (-a) also keeps the endpoints of Identity Governance and names each; -i deletes the one you name, one of those included.\n` +
        `An endpoint that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them in a delete of all (-a), never with -i.\n\n` +
        `Usage Examples:\n` +
        `  Delete the custom endpoint zion-health, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo idm endpoint delete -i zion-health ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which endpoint would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo idm endpoint delete -i zion-health -d ${s.connId}\n`
        ) +
        `  Show which endpoints a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo idm endpoint delete -a -d ${s.connId}\n`) +
        `  Delete all custom endpoints without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo idm endpoint delete -a -y ${s.connId}\n`)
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
          options.endpointId !== undefined &&
          options.endpointId.trim() === ''
        ) {
          printMessage(
            'The endpoint id (-i) must not be empty. To delete all custom endpoints, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all custom endpoints';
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
        if (options.endpointId) {
          // a named delete never asks; with -d the same function shows the
          // endpoint and sends no delete
          verboseMessage(`Deleting custom endpoint '${options.endpointId}'.`);
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // endpoints belong to the tenant, not to a realm: the question
              // names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: planAfterHeading(() =>
                deleteEndpoints(undefined, true)
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the endpoints a delete of all of them would remove.'
              : 'Deleting all custom endpoints.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No endpoints found to delete.');
          return;
        }
        const outcome = await deleteEndpoints(
          options.endpointId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
