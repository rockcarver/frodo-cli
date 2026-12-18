import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportPolicySetsToFile,
  exportPolicySetsToFiles,
  exportPolicySetToFile,
} from '../../ops/PolicySetOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz set export');

  program
    .description('Export authorization policy sets.')
    .addOption(
      new Option(
        '-i, --set-id <set-id>',
        'Policy set id/name. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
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
        'Export all applications/policy sets to a single file. Cannot be used with -i or -A.'
      ).conflicts(['setId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all applications/policy sets to separate files (*.authz.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['setId', 'file', 'all'])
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
    .addOption(
      new Option(
        '--no-deps',
        'Do not include any dependencies (policies, scripts).'
      )
    )
    .addOption(
      new Option('--prereqs', 'Include prerequisites (resource types).')
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'setId'],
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
        // the framework resolves a missing entity option (a pick) inside getTokens
        // (cli record 0038), so log in before the options are read
        const loggedIn = await getTokens();
        // export
        if (loggedIn && options.setId) {
          verboseMessage('Exporting authorization policy set to file...');
          const outcome = await exportPolicySetToFile(
            options.setId,
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              useStringArrays: true,
              deps: options.deps,
              prereqs: options.prereqs,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a/--all
        else if (loggedIn && options.all) {
          verboseMessage('Exporting all authorization policy sets to file...');
          const outcome = await exportPolicySetsToFile(
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              useStringArrays: true,
              deps: options.deps,
              prereqs: options.prereqs,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A/--all-separate
        else if (loggedIn && options.allSeparate) {
          verboseMessage(
            'Exporting all authorization policy sets to separate files...'
          );
          const outcome = await exportPolicySetsToFiles(
            options.metadata,
            options.modifiedProperties,
            {
              useStringArrays: true,
              deps: options.deps,
              prereqs: options.prereqs,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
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
