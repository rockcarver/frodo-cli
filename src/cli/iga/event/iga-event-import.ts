import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  importEventFromFile,
  importEventsFromFile,
  importEventsFromFiles,
  importFirstEventFromFile,
} from '../../../ops/cloud/iga/IgaEventOps';
import c from '../../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/Console.js';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga event import',
    [],
    deploymentTypes
  );

  program
    .description('Import events.')
    .addOption(
      selectorOption(
        '-i, --event-id <event-id>',
        'Event id. Cannot be used with -n, -a, or -A.'
      ).conflicts(['eventName', 'all', 'allSeparate'])
    )
    .addOption(
      selectorOption(
        '-n, --event-name <event-name>',
        'Event name. The file must hold one event of that name: if it holds several, none is imported, and the message names their ids (import one with -i). Cannot be used with -i, -a, or -A.'
      ).conflicts(['eventId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the import file. Required with -i, -n and -a. Used alone, it imports the first event of the file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all events from a single file. Ignored with -i, -n, or -A.'
      ).conflicts(['eventId', 'eventName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all events from separate files *.event.json. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['eventId', 'eventName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '--no-deps',
        'Do not import any dependencies (email templates, etc.).'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import event by id:\n` +
        c.command(
          `  $ frodo iga event import -i ${s.genericUuid} -f ${s.genericUuid}.event.json\n`
        ) +
        `  Import event by name:\n` +
        c.command(
          `  $ frodo iga event import -n ${s.genericName} -f ${s.genericName}.event.json\n`
        ) +
        `  Import first event in file with no dependencies:\n` +
        c.command(
          `  $ frodo iga event import --no-deps -f ${s.genericName}.event.json\n`
        ) +
        `  Import all events in file:\n` +
        c.command(
          `  $ frodo iga event import -a -f ${s.genericName}.event.json\n`
        ) +
        `  Import all events from separate files in directory:\n` +
        c.command(`  $ frodo iga event import -A -D eventsDirectory\n`)
    )
    .requireOneOf({
      options: ['eventId', 'eventName', 'file', 'all', 'allSeparate'],
      purpose: 'what to import',
    })
    .multiOp()
    .action(
      // implement program logic inside action handler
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
          (options.eventId || options.eventName || options.all) &&
          !options.file
        ) {
          printMessage(
            '-f, --file required with -i, --event-id, -n, --event-name, -a, and --all flags',
            'error'
          );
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
        // import by id/name
        if (options.eventId || options.eventName) {
          verboseMessage(
            `Importing event "${options.eventId || options.eventName}"...`
          );
          const outcome = await importEventFromFile(
            options.file,
            options.eventId,
            options.eventName,
            options.allowFailures,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage(
            `Importing all events from a single file (${options.file})...`
          );
          const outcome = await importEventsFromFile(
            options.file,
            options.allowFailures,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage(
            'Importing all events from separate files (*.event.json) in current directory...'
          );
          const outcome = await importEventsFromFiles(options.allowFailures, {
            deps: options.deps,
          });
          if (!outcome) process.exitCode = 1;
        }
        // import first event from file
        else if (options.file) {
          verboseMessage(
            `Importing first event from file "${options.file}"...`
          );
          const outcome = await importFirstEventFromFile(options.file, {
            deps: options.deps,
          });
          if (!outcome) process.exitCode = 1;
        }
      }
      // end program logic inside action handler
    );

  return program;
}
