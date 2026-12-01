import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteSoftwarePublishers,
  showSoftwarePublisherPlan,
} from '../../ops/SoftwarePublisherOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

/** Said before the plan that a question shows: its lines are what a dry run prints, and nothing has been deleted. */
const PLAN_HEADING = 'Plan (nothing is deleted yet):';

export default function setup() {
  const program = new FrodoCommand('frodo oauth publisher delete');

  program
    .description('Delete OAuth2 software publishers.')
    .addOption(
      selectorOption(
        '-i, --software-publisher-id <software-publisher-id>',
        'Software publisher id (the id of the object), matched exactly, or ignoring case when that is one publisher. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all software publishers of the realm. Cannot be used with -i.'
      ).conflicts(['softwarePublisherId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which software publishers would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all software publishers. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'softwarePublisherId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A software publisher is a trust anchor: a software statement that it signs is accepted when a client registers itself, and once the publisher is deleted such a registration is rejected until a publisher for it exists again. The command works in the one realm of the connection, and only the agents of the type software publisher are selected, never an agent of another type. A realm that does not offer the type has nothing to delete, and with -i it is an error. On an Identity Cloud tenant the root realm has no software publishers. There is no undo.\n` +
        `A publisher that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them.\n\n` +
        `Usage Examples:\n` +
        `  Delete the software publisher ${s.softwarePublisherId} of the realm, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo oauth publisher delete -i ${s.softwarePublisherId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which software publisher would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo oauth publisher delete -i ${s.softwarePublisherId} -d ${s.connId}\n`
        ) +
        `  Show which software publishers a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo oauth publisher delete -a -d ${s.connId}\n`) +
        `  Delete all software publishers of the realm without asking, which is required without a terminal (without -y a terminal is asked first). Registrations that present a software statement signed by these publishers are rejected afterwards:\n` +
        c.command(`  $ frodo oauth publisher delete -a -y ${s.connId}\n`)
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
          options.softwarePublisherId !== undefined &&
          options.softwarePublisherId.trim() === ''
        ) {
          printMessage(
            'The software publisher id (-i) must not be empty. To delete all software publishers, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all software publishers of the realm';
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
        if (!(await getTokens())) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        if (options.softwarePublisherId) {
          // a named delete never asks; with -d the same function shows the
          // publisher and sends no delete
          verboseMessage(
            `Deleting software publisher '${options.softwarePublisherId}'.`
          );
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // the question names the host and the realm: the publishers are
              // the ones of that realm
              showPlan: async () => {
                printMessage(PLAN_HEADING);
                return showSoftwarePublisherPlan(undefined);
              },
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the software publishers a delete of all of them would remove.'
              : 'Deleting all software publishers.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No software publishers found to delete.');
          return;
        }
        const outcome = await deleteSoftwarePublishers(
          options.softwarePublisherId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
