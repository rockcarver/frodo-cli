import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  deleteEvent,
  deleteEvents,
  previewEventDelete,
  printEventPlan,
} from '../../../ops/cloud/iga/IgaEventOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../../utils/BulkDeleteGuard';
import c from '../../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/Console.js';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga event delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete events.')
    .addOption(
      selectorOption(
        '-i, --event-id <event-id>',
        'Event id. Cannot be used with -n or -a.'
      ).conflicts(['eventName', 'all'])
    )
    .addOption(
      selectorOption(
        '-n, --event-name <event-name>',
        'Event name. Will fail if multiple events of the same name. Cannot be used with -i or -a.'
      ).conflicts(['eventId', 'all'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which events would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all events. Required with -a when there is no terminal.'
      )
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all events. Ignored with -i or -n.'
      ).conflicts(['eventId', 'eventName'])
    )
    .requireOneOf({
      options: ['eventId', 'eventName', 'all'],
      purpose: 'which events',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete the event with the id '${s.genericUuid}' and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga event delete -i ${s.genericUuid} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Delete the event named '${s.genericName}' using a connection profile:\n` +
        c.command(
          `  $ frodo iga event delete -n '${s.genericName}' ${s.connId}\n`
        ) +
        `  Show which event would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo iga event delete -n '${s.genericName}' -d ${s.connId}\n`
        ) +
        `  Show which events a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo iga event delete -a -d ${s.connId}\n`) +
        `  Delete all events without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo iga event delete -a -y ${s.connId}\n`)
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
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all events',
            yes: options.yes,
            dryRun: options.dryRun,
            dryRunAvailable: true,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        const getTokensIsSuccessful = await getTokens(
          false,
          true,
          deploymentTypes
        );
        if (!getTokensIsSuccessful) {
          process.exitCode = 1;
          return;
        }
        if (!state.getIsIGA()) {
          printMessage(
            'Command not supported for non-IGA cloud tenants',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        let outcome = false;
        if (options.eventId || options.eventName) {
          if (options.dryRun) {
            // a preview reads the event and deletes nothing; a event that is
            // not there fails it, as it fails the delete
            outcome = await previewEventDelete(
              options.eventId,
              options.eventName
            );
          } else {
            verboseMessage(
              `Deleting event ${options.eventId || options.eventName}`
            );
            outcome = await deleteEvent(options.eventId, options.eventName);
          }
        } else if (
          options.all &&
          (await confirmBulkDelete({
            what: 'all events',
            yes: options.yes,
            dryRun: options.dryRun,
            dryRunAvailable: true,
            showPlan: () => printEventPlan(),
          }))
        ) {
          verboseMessage(
            options.dryRun
              ? 'Showing which events would be deleted...'
              : 'Deleting all events...'
          );
          outcome = await deleteEvents(options.allowFailures, options.dryRun);
        }
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
