import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  importScriptsFromFile,
  importScriptsFromFiles,
} from '../../ops/ScriptOps';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import c from '../../utils/terminal/ColorTheme';
import { printError, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo script import');

  program
    .description('Import scripts.')
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the file to import. Cannot be used with -A or -w.'
      ).conflicts(['allSeparate', 'watch'])
    )
    .addOption(
      new Option(
        '-i, --script-id <uuid>',
        'Uuid of the script. Cannot be used with -n or -A.'
      ).conflicts(['scriptName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --script-name <name>',
        'Name of the script. Cannot be used with -i or -A.'
      ).conflicts(['scriptId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '--re-uuid',
        'Re-UUID. Create a new UUID for the script upon import. Use this to duplicate a script or create a new version of the same script. Note that you must also choose a new name using -n/--script-name to avoid import errors.'
      ).default(false, 'false')
    )
    // deprecated option
    .addOption(
      new Option(
        '-s, --script <script>',
        'DEPRECATED! Use -n/--script-name instead. Name of the script.'
      )
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all scripts from separate files (*.script.json) in the current directory. Cannot be used with -i, -n, -f or --no-deps.'
      ).conflicts(['scriptId', 'scriptName', 'file', 'deps'])
    )
    .addOption(
      new Option(
        '-w, --watch',
        'Watch for changes to the script files and import the scripts automatically when the file changes. Can only be used with -A. Cannot be used with -f.'
      )
        .conflicts(['file'])
        .default(false, 'false')
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--default',
          'Import all scripts including the default scripts.'
        )
      )
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--no-deps',
          'Do not include script dependencies (i.e. library scripts). Can only be used with -n or -i. Cannot be used with -A.'
        ).conflicts(['allSeparate'])
      )
    )
    .requireOneOf({
      options: ['allSeparate', 'file'],
      purpose: 'what to import',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import all scripts from separate files (*.script.json) in the current directory using a connection profile:\n` +
        c.command(`  $ frodo script import -A ${s.connId} ${s.realm}\n`) +
        `  Import scripts that name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the import refuses such a script):\n` +
        c.command(
          `  $ frodo script import -A --allow-unresolved-esv ${s.connId} ${s.realm}\n`
        )
    )
    .multiOp()
    .writesEsvPlaceholders()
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

        if (options.file && (await getTokens())) {
          verboseMessage(
            `Importing script(s) into realm "${state.getRealm()}"...`
          );
          const outcome = await importScriptsFromFile(
            options.scriptId,
            options.scriptName || options.script,
            options.file,
            {
              deps: options.deps,
              reUuid: options.reUuid,
              includeDefault: options.default,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        } else if (options.allSeparate && (await getTokens())) {
          verboseMessage(
            `Importing all script files into realm "${state.getRealm()}"...`
          );
          try {
            const outcome = await importScriptsFromFiles(
              options.watch,
              {
                deps: options.deps,
                reUuid: options.reUuid,
                includeDefault: options.default,
              },
              true,
              options.allowFailures
            );
            if (!outcome) process.exitCode = 1;
          } catch (error) {
            printError(error);
            process.exitCode = 1;
          }
        }
        // No branch ran: with requireOneOf satisfied, the only way
        // here is getTokens() failing -- keep the old exit-1 semantics
        // (the removed else handled auth failure too).
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
