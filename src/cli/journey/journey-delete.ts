import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { configManagerDeleteJourneys } from '../../ops/configManager/FrConfigJourneysOps';
import {
  checkBulkDelete,
  checkProceed,
  confirmBulkDelete,
  confirmProceed,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

export default function setup() {
  const program = new FrodoCommand('frodo journey delete');

  program
    .description('Delete journeys/trees.')
    .multiOp()
    .addOption(
      new Option(
        '-i, --journey-id <journey>',
        'Name of a journey/tree, matched exactly. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all the journeys/trees in a realm, and then every orphaned node of the realm. Cannot be used with -i, --force or --keep-links.'
      ).conflicts(['journeyId', 'force', 'keepLinks'])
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
        'Do not ask for confirmation before deleting all journeys, or before deleting a journey with --force. Without a terminal those two are refused unless -y or -d is given; deleting one without --force never asks.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete the journey with -i although other objects still name it. First the journey is cleared in the OAuth2 clients, SAML providers and AI agents that name it, and removed from the themes that link it. Every other object that names it is left alone, it names a journey that does not exist afterwards. What was cleared and what was left is printed. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '--keep-links',
        'With --force: leave the links of the themes to the journey as they are. Only with -i and --force. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '--deep',
        'Deep delete. Also delete journey node artifacts (for older AM versions).'
      )
    )
    .addOption(
      new Option(
        '--no-deep',
        'Deprecated compatibility flag. Deep delete is disabled by default.'
      ).hideHelp()
    )
    .requireOneOf({ options: ['all', 'journeyId'], purpose: 'what to delete' })
    .addHelpText(
      'after',
      `Without --force, a journey that another journey, a realm setting, an OAuth2 client, a SAML provider, an AI agent, an agent group, a CIMD profile, a theme or a policy still names is not deleted, the command says which and exits with code 1. --allow-failures keeps the exit code at 0 for a delete that failed in a delete of all journeys, or with -i together with --force or --deep, which take several operations, but never for a refusal, a journey that does not exist, or a failed clearing, restore or unlink. An answer that nothing names it is not proof that it is unused: a journey that an application, an SDK or a link starts by its name, or a journey name inside a script or a URL, is not seen.\n` +
        `Deleting all journeys deletes the journeys that the realm uses for login too, and every orphaned node of the realm. A dry run lists the orphaned nodes that exist now. The command acts in one realm: the realm argument, or the default realm of the connection.\n\n` +
        `Usage Examples:\n` +
        `  Delete a journey using a connection profile (refused if other objects still name it):\n` +
        c.command(`  $ frodo journey delete -i ${s.journeyId} ${s.connId}\n`) +
        `  Preview the deletion of a journey and what names it:\n` +
        c.command(
          `  $ frodo journey delete -i ${s.journeyId} -d ${s.connId}\n`
        ) +
        `  Delete a journey that other objects name, after clearing it in them, without asking:\n` +
        c.command(
          `  $ frodo journey delete -i ${s.journeyId} --force -y ${s.connId}\n`
        ) +
        `  Delete it the same way and leave the links of the themes as they are:\n` +
        c.command(
          `  $ frodo journey delete -i ${s.journeyId} --force --keep-links -y ${s.connId}\n`
        ) +
        `  Delete all journeys in a realm and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo journey delete -a -y ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Preview the deletion of all journeys and of the orphaned nodes:\n` +
        c.command(`  $ frodo journey delete -a -d ${s.connId}\n`) +
        `  Deep-delete a journey and its node artifacts:\n` +
        c.command(
          `  $ frodo journey delete -i ${s.journeyId} --deep ${s.connId}\n`
        )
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
          options.journeyId !== undefined &&
          options.journeyId.trim() === ''
        ) {
          printMessage(
            'The journey id (-i) must not be empty. To delete all journeys, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        if (options.keepLinks && !options.force) {
          printMessage(
            '--keep-links applies together with --force only: without --force a journey that a theme links is not deleted.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a delete of all journeys, and a forced delete that changes the
        // objects naming the journey, are asked about, as for a command that
        // can change more than the one object it names
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md);
        // a run that nobody can be asked about is refused before the login
        const guardOptions = {
          what: options.journeyId
            ? `delete journey '${options.journeyId}' and change the objects that name it`
            : 'all journeys (the journeys that the realm uses for login included) and all orphaned nodes of the realm',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        if (options.journeyId && options.force && !checkProceed(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        // On a terminal the framework offers a journey to pick, after the
        // login, when -i was left out (cli record 0038). A failed login, a
        // declined pick and a failed read all stop here.
        if (!(await getTokens())) {
          process.exitCode = 1;
          return;
        }
        // the realm of the run: the realm argument, or the default of the connection
        const realmOfRun = state.getRealm();
        // the login always leaves a concrete realm; an unset one would read as
        // "every realm" in the delete, so the command stops here, before any request
        if (!realmOfRun || realmOfRun === DEFAULT_REALM_KEY) {
          printMessage(
            'The realm of this run is not set, so nothing is deleted: the command does not run in every realm. Name the realm as an argument.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // Default to shallow delete. --deep explicitly opts into legacy deep behavior.
        const deleteOptions = {
          force: options.force,
          keepLinks: options.keepLinks,
          deep: options.deep === true,
        };
        const showPlan = () =>
          configManagerDeleteJourneys(
            options.journeyId,
            realmOfRun,
            true,
            false,
            {
              ...deleteOptions,
              plan: true,
            }
          );
        if (options.journeyId) {
          if (
            options.force &&
            !(await confirmProceed({
              ...guardOptions,
              warning: `Journey '${options.journeyId}' is deleted and every change listed above is made. This cannot be undone.`,
              showPlan,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting journey ${options.journeyId} in realm "${realmOfRun}"...`
          );
        } else if (options.all) {
          if (!(await confirmBulkDelete({ ...guardOptions, showPlan }))) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(`Deleting all journeys in realm "${realmOfRun}"...`);
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No journeys found to delete.');
          return;
        }
        const outcome = await configManagerDeleteJourneys(
          options.journeyId,
          realmOfRun,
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
