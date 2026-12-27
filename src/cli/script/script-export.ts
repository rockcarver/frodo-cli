import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportScriptByNameToFile,
  exportScriptsToFile,
  exportScriptsToFiles,
  exportScriptToFile,
} from '../../ops/ScriptOps';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo script export');

  program
    .description('Export scripts.')
    .addOption(
      new Option(
        '-i, --script-id <uuid>',
        'Uuid of the script. Cannot be used with -n, -a, -A or -d.'
      ).conflicts(['scriptName', 'script', 'all', 'allSeparate', 'default'])
    )
    .addOption(
      new Option(
        '-n, --script-name <name>',
        'Name of the script. Cannot be used with -i, -a, -A or -d.'
      ).conflicts(['scriptId', 'script', 'all', 'allSeparate', 'default'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the export file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all scripts to a single file. Cannot be used with -i, -n, -A, -s or --no-deps.'
      ).conflicts(['scriptId', 'scriptName', 'allSeparate', 'script', 'deps'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all scripts to separate files (*.script.json) in the current directory. Cannot be used with -i, -n, -a, -f, -s or --no-deps.'
      ).conflicts(['scriptId', 'scriptName', 'all', 'file', 'script', 'deps'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '-M, --modified-properties',
        'Include modified properties in export (e.g. lastModifiedDate, lastModifiedBy, createdBy, creationDate, etc.)'
      ).default(false, 'false')
    )
    // deprecated option
    .addOption(
      new Option(
        '-s, --script <script>',
        'DEPRECATED! Use -n/--script-name instead. Name of the script. Cannot be used with -i, -n, -a or -A.'
      ).conflicts(['scriptId', 'scriptName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-x, --no-extract',
        'Do not extract the script from the exported file to a separate file.'
      ).default(true, 'true')
    )
    .addOption(
      new Option(
        '-d, --default',
        'Export all scripts including the default scripts. Cannot be used with -i or -n.'
      ).conflicts(['scriptId', 'scriptName'])
    )
    .addOption(
      new Option(
        '--no-deps',
        'Do not include script dependencies (i.e. library scripts). Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '--language <language>',
        'Filter scripts by language when using -a or -A. Use lowercase values such as javascript or groovy.'
      ).choices(['javascript', 'groovy'])
    )
    .addOption(
      new Option(
        '--context <context>',
        'Filter scripts by context when using -a or -A. Values are case-insensitive; kebab-case and underscore formats are both accepted.'
      )
    )
    .addOption(
      new Option(
        '--evaluator-version <version>',
        'Filter scripts by evaluator version when using -a or -A. Combine with other filters to imply AND matching.'
      )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'script', 'scriptId', 'scriptName'],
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
        // export by id
        // On a terminal the framework offers a script to pick, after the
        // login, when none of -i, -n, -a and -A was given (cli record 0038).
        if (!(await getTokens())) {
          process.exitCode = 1;
          return;
        }
        if (options.scriptId) {
          verboseMessage('Exporting script...');
          const outcome = await exportScriptToFile(
            options.scriptId,
            options.file,
            options.metadata,
            options.modifiedProperties,
            options.extract,
            {
              deps: options.deps,
              includeDefault: options.default,
              useStringArrays: true,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // export by name
        else if (options.scriptName || options.script) {
          verboseMessage('Exporting script...');
          const outcome = await exportScriptByNameToFile(
            options.scriptName || options.script,
            options.file,
            options.metadata,
            options.modifiedProperties,
            options.extract,
            {
              deps: options.deps,
              includeDefault: options.default,
              useStringArrays: true,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a / --all
        else if (options.all) {
          verboseMessage('Exporting all scripts to a single file...');
          const outcome = await exportScriptsToFile(
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              includeDefault: options.default,
              useStringArrays: true,
            },
            {
              context: options.context,
              evaluatorVersion: options.evaluatorVersion,
              language: options.language,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A / --all-separate
        else if (options.allSeparate) {
          verboseMessage('Exporting all scripts to separate files...');
          const outcome = await exportScriptsToFiles(
            options.extract,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              includeDefault: options.default,
              useStringArrays: true,
            },
            {
              context: options.context,
              evaluatorVersion: options.evaluatorVersion,
              language: options.language,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }

        // No branch ran: with requireOneOf satisfied, the only way here is a
        // realm with no script to pick from.
        else {
          printMessage('No scripts found to export.', 'error');
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
