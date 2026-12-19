import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  exportEventsToFile,
  exportEventsToFiles,
  exportEventToFile,
} from '../../../ops/cloud/iga/IgaEventOps';
import c from '../../../utils/terminal/ColorTheme';
import {
  printMessage,
  verboseMessage,
} from '../../../utils/terminal/Console.js';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga event export',
    [],
    deploymentTypes
  );

  program
    .description('Export events.')
    .addOption(
      selectorOption(
        '-i, --event-id <event-id>',
        'Event id. Cannot be used with -n, -a, or -A.'
      ).conflicts(['eventName', 'all', 'allSeparate'])
    )
    .addOption(
      selectorOption(
        '-n, --event-name <event-name>',
        'Event name. Will fail if multiple events of the same name (export them by id with -i). Cannot be used with -i, -a, or -A.'
      ).conflicts(['eventId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Name of the export file. Cannot be used with -A. Defaults to <event-id>.event.json with -i, <event-name>.event.json with -n, and allEvents.event.json with -a.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all events to a single file. Cannot be used with -i, -n, or -A.'
      ).conflicts(['eventId', 'eventName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all events as separate files <event-name>.event.json. Event names are not unique: events that share a name get their id in the file name, <event-name>-(<event-id>).event.json. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['eventId', 'eventName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Do not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '-M, --modified-properties',
        'Include modified properties in export (e.g. lastModifiedDate, lastModifiedBy, createdBy, creationDate, etc.)'
      ).default(false, 'false')
    )
    .addOption(
      new Option(
        '--no-deps',
        'Do not include any dependencies (email templates, etc.).'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export the event with the id '${s.eventId}' to a file and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga event export -i ${s.eventId} -f ${s.eventFile} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Export the event named '${s.eventName}' to a file named after the event, using a connection profile:\n` +
        c.command(
          `  $ frodo iga event export -n '${s.eventName}' ${s.connId}\n`
        ) +
        `  Export the event named '${s.eventName}' with its modified properties and without its dependencies:\n` +
        c.command(
          `  $ frodo iga event export -n '${s.eventName}' -M --no-deps ${s.connId}\n`
        ) +
        `  Export all events to one file without metadata:\n` +
        c.command(
          `  $ frodo iga event export -a -f ${s.allEventsFile} -N ${s.connId}\n`
        ) +
        `  Export all events as separate files into a directory:\n` +
        c.command(
          `  $ frodo iga event export -A -D ${s.eventsDirectory} ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['eventId', 'eventName', 'all', 'allSeparate'],
      purpose: 'what to export',
    })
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
        // --event-id -i or --event-name -n
        if (options.eventId || options.eventName) {
          verboseMessage(
            `Exporting event "${options.eventId || options.eventName}"...`
          );
          const outcome = await exportEventToFile(
            options.eventId,
            options.eventName,
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage('Exporting all events to a single file...');
          const outcome = await exportEventsToFile(
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage('Exporting all events to separate files...');
          const outcome = await exportEventsToFiles(
            options.metadata,
            options.allowFailures,
            options.modifiedProperties,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
