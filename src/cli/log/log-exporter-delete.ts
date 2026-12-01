import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteLogExporters } from '../../ops/LogExporterOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

/** Said when -i names an exporter and -c does not say which category it is in. */
const NEEDS_CATEGORY =
  'The telemetry exporter id (-i) needs its category (-c), for example -c otlp: an id can exist in both categories.';

/** Said before the plan that a question shows: its lines are what a dry run prints, and nothing has been deleted. */
const PLAN_HEADING = 'Plan (nothing is deleted yet):';

export default function setup() {
  const program = new FrodoCommand(
    'frodo log exporter delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete telemetry exporters.')
    .addOption(
      selectorOption(
        '-i, --exporter-id <exporter-id>',
        'Id of the exporter to delete, matched exactly. Needs -c, because an id can exist in both categories; the picker on a terminal offers without -c the exporters whose id exists in one category only. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-c, --category <category>',
        'Category of the exporters: otlp or splunk. Needed with -i, because an id can exist in both categories. With -a it limits the delete to that category; without it the exporters of every category are deleted.'
      ).choices(['otlp', 'splunk'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all telemetry exporters, or all of one category with -c. Cannot be used with -i.'
      ).conflicts(['exporterId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which exporters would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all exporters. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'exporterId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `An exporter that is not there exits with code 1, also with --dry-run and --allow-failures. The command prints the category and the id of each exporter, never what is configured in it. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them. It works on Cloud only.\n\n` +
        `Usage Examples:\n` +
        `  Delete the OTLP exporter test-otlp, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo log exporter delete -c otlp -i test-otlp ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which exporter would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo log exporter delete -c otlp -i test-otlp -d ${s.connId}\n`
        ) +
        `  Show which exporters a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo log exporter delete -a -d ${s.connId}\n`) +
        `  Delete all telemetry exporters without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo log exporter delete -a -y ${s.connId}\n`) +
        `  Delete all OTLP exporters without asking:\n` +
        c.command(`  $ frodo log exporter delete -a -c otlp -y ${s.connId}\n`)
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
          options.exporterId !== undefined &&
          options.exporterId.trim() === ''
        ) {
          printMessage(
            'The telemetry exporter id (-i) must not be empty. To delete all exporters, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // the category of a typed exporter id is a requirement that depends on
        // -i, which the declared requirements cannot say: it is refused before
        // the login. An id that the picker chose arrives after the login, with
        // no category: the picker offers only ids that exist in one category,
        // and the operation finds the category itself
        if (options.exporterId !== undefined && !options.category) {
          printMessage(NEEDS_CATEGORY, 'error');
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = options.category
          ? `all telemetry exporters in category '${options.category}'`
          : 'all telemetry exporters';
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
        if (options.exporterId) {
          // a named delete never asks; with -d the same function shows the
          // exporter and sends no delete
          verboseMessage(
            `Deleting telemetry exporter '${options.category ? `${options.category}/` : ''}${options.exporterId}'.`
          );
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // the exporters belong to the tenant, not to a realm: the
              // question names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: async () => {
                printMessage(PLAN_HEADING);
                return deleteLogExporters(options.category, undefined, true);
              },
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the telemetry exporters a delete of all of them would remove.'
              : 'Deleting all telemetry exporters.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No telemetry exporters found to delete.');
          return;
        }
        const outcome = await deleteLogExporters(
          options.category,
          options.exporterId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
