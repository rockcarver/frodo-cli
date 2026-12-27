import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportPoliciesByPolicySetToFile,
  exportPoliciesByPolicySetToFiles,
  exportPoliciesToFile,
  exportPoliciesToFiles,
  exportPolicyToFile,
} from '../../ops/PolicyOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz policy export');

  program
    .description('Export authorization policies.')
    .addOption(
      new Option(
        '-i, --policy-id <policy-id>',
        'Policy id. Cannot be used with --set-id, -a or -A.'
      ).conflicts(['setId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '--set-id <set-id>',
        'Export policies in policy set only. Only with -a or -A. Cannot be used with -i.'
      ).conflicts(['policyId'])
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
        'Export policies to a single file. Cannot be used with -i or -A.'
      ).conflicts(['policyId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export policies to separate files (*.policy.authz.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['policyId', 'file', 'all'])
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
      new Option('--no-deps', 'Do not include dependencies (scripts).')
    )
    .addOption(
      new Option(
        '--prereqs',
        'Include prerequisites (policy sets, resource types).'
      )
    )
    // --set-id is not a member of the group: it narrows -a and -A and never
    // selects what to export on its own, as it does not for `delete`
    // (frodo-cli#1163)
    .requireOneOf({
      options: ['all', 'allSeparate', 'policyId'],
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
        if (loggedIn && options.policyId) {
          verboseMessage('Exporting authorization policy to file...');
          const outcome = await exportPolicyToFile(
            options.policyId,
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              useStringArrays: true,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a/--all by policy set
        else if (loggedIn && options.setId && options.all) {
          verboseMessage(
            `Exporting all authorization policies in policy set ${options.setId} to file...`
          );
          const outcome = await exportPoliciesByPolicySetToFile(
            options.setId,
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              useStringArrays: true,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a/--all
        else if (loggedIn && options.all) {
          verboseMessage('Exporting all authorization policies to file...');
          const outcome = await exportPoliciesToFile(
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              useStringArrays: true,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A/--all-separate by policy set
        else if (loggedIn && options.setId && options.allSeparate) {
          verboseMessage(
            `Exporting all authorization policies in policy set ${options.setId} to separate files...`
          );
          const outcome = await exportPoliciesByPolicySetToFiles(
            options.setId,
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              useStringArrays: true,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A/--all-separate
        else if (loggedIn && options.allSeparate) {
          verboseMessage(
            'Exporting all authorization policies to separate files...'
          );
          const outcome = await exportPoliciesToFiles(
            options.metadata,
            options.modifiedProperties,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              useStringArrays: true,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // unrecognized combination of options or no options
        else {
          verboseMessage(
            'Unrecognized combination of options or no options...'
          );
          process.exitCode = 1;
          program.help();
        }
      }
      // end command logic inside action handler
    );

  return program;
}
