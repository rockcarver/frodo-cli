import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteLocales } from '../../ops/LocaleOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

/** Said before the plan that a question shows: its lines are what a dry run prints, and nothing has been deleted. */
const PLAN_HEADING = 'Plan (nothing is deleted yet):';

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm locale delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete IDM UI locales.')
    .addOption(
      selectorOption(
        '-i, --locale-id <locale-id>',
        'Locale id: the name of the locale without the uilocale/ prefix, for example en, matched exactly (uilocale/en is a locale that does not exist). Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all locales. No locale is spared, the default one included. Cannot be used with -i.'
      ).conflicts(['localeId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which locales would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all locales. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'localeId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A locale is the IDM configuration uilocale/<name>. Only configuration whose id starts with uilocale/ is selected, and none of the locales is spared, the default one included: the user interface falls back to its own text for a language that has no locale.\n` +
        `A locale that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them.\n\n` +
        `Usage Examples:\n` +
        `  Delete the locale en, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo idm locale delete -i en ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which locale would be deleted, and delete nothing:\n` +
        c.command(`  $ frodo idm locale delete -i en -d ${s.connId}\n`) +
        `  Show which locales a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo idm locale delete -a -d ${s.connId}\n`) +
        `  Delete all locales without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo idm locale delete -a -y ${s.connId}\n`)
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
        if (options.localeId !== undefined && options.localeId.trim() === '') {
          printMessage(
            'The locale id (-i) must not be empty. To delete all locales, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all locales';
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
        if (options.localeId) {
          // a named delete never asks; with -d the same function shows the
          // locale and sends no delete
          verboseMessage(`Deleting locale '${options.localeId}'.`);
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // locales belong to the tenant, not to a realm: the question
              // names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: async () => {
                printMessage(PLAN_HEADING);
                return deleteLocales(undefined, true);
              },
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the locales a delete of all of them would remove.'
              : 'Deleting all locales.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No locales found to delete.');
          return;
        }
        const outcome = await deleteLocales(
          options.localeId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
