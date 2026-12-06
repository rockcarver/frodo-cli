import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  importFirstPolicySetFromFile,
  importPolicySetFromFile,
  importPolicySetsFromFile,
  importPolicySetsFromFiles,
} from '../../ops/PolicySetOps';
import { verboseMessage } from '../../utils/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz set import');

  program
    .description('Import authorization policy sets.')
    .addOption(
      new Option(
        '-i, --set-id <set-id>',
        'Policy set id/name. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the file to import. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all policy sets from single file. Cannot be used with -i or -A.'
      ).conflicts(['setId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all policy sets from separate files (*.policyset.authz.json or *.policyset.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['setId', 'file', 'all'])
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
      options: ['all', 'allSeparate', 'file', 'setId'],
      purpose: 'what to import',
    })
    .multiOp()
    .writesScriptText()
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
        // import
        if (options.setId && (await getTokens())) {
          verboseMessage('Importing authorization policy set from file...');
          const outcome = await importPolicySetFromFile(
            options.setId,
            options.file,
            {
              deps: options.deps,
              prereqs: options.prereqs,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a/--all
        else if (options.all && (await getTokens())) {
          verboseMessage(
            'Importing all authorization policy sets from file...'
          );
          const outcome = await importPolicySetsFromFile(
            options.file,
            {
              deps: options.deps,
              prereqs: options.prereqs,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A/--all-separate
        else if (options.allSeparate && (await getTokens())) {
          verboseMessage(
            'Importing all authorization policy sets from separate files...'
          );
          const outcome = await importPolicySetsFromFiles(
            {
              deps: options.deps,
              prereqs: options.prereqs,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // import first policy set from file
        else if (options.file && (await getTokens())) {
          verboseMessage(
            `Importing first authorization policy set from file "${options.file}"...`
          );
          const outcome = await importFirstPolicySetFromFile(options.file, {
            deps: options.deps,
            prereqs: options.prereqs,
          });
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
