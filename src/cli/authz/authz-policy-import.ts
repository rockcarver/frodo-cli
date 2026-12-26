import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  importFirstPolicyFromFile,
  importPoliciesFromFile,
  importPoliciesFromFiles,
  importPolicyFromFile,
} from '../../ops/PolicyOps';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz policy import');

  program
    .description('Import authorization policies.')
    .addOption(
      new Option(
        '-i, --policy-id <policy-id>',
        'Policy id. If specified, only one policy is imported. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option('--set-id <set-id>', 'Import policies into this policy set.')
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
        'Import all policies from single file. Cannot be used with -i or -A.'
      ).conflicts(['policyId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all policies from separate files (*.policy.authz.json or *.policy.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['policyId', 'file', 'all'])
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--no-deps',
          'Do not import dependencies (scripts) even if they are available in the import file.'
        )
      )
    )
    .addOption(
      new Option(
        '--prereqs',
        'Import prerequisites (policy sets, resource types) if they are available in the import file.'
      )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'file', 'policyId'],
      purpose: 'what to import',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import all authorization policies from separate files in the current directory using a connection profile:\n` +
        c.command(`  $ frodo authz policy import -A ${s.connId} ${s.realm}\n`) +
        `  Import them and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo authz policy import -A ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Import authorization policies whose scripts name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the import refuses such a script):\n` +
        c.command(
          `  $ frodo authz policy import -A --allow-unresolved-esv ${s.connId} ${s.realm}\n`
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
        // import
        if (options.policyId && (await getTokens())) {
          verboseMessage('Importing authorization policy from file...');
          const outcome = await importPolicyFromFile(
            options.policyId,
            options.file,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              policySetName: options.setId,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a/--all
        else if (options.all && (await getTokens())) {
          verboseMessage('Importing all authorization policies from file...');
          const outcome = await importPoliciesFromFile(
            options.file,
            {
              deps: options.deps,
              prereqs: options.prereqs,
              policySetName: options.setId,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A/--all-separate
        else if (options.allSeparate && (await getTokens())) {
          verboseMessage(
            'Importing all authorization policies from separate files...'
          );
          const outcome = await importPoliciesFromFiles(
            {
              deps: options.deps,
              prereqs: options.prereqs,
              policySetName: options.setId,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // import first policy set from file
        else if (options.file && (await getTokens())) {
          verboseMessage(
            `Importing first authorization policy from file "${options.file}"...`
          );
          const outcome = await importFirstPolicyFromFile(options.file, {
            deps: options.deps,
            prereqs: options.prereqs,
            policySetName: options.setId,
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
