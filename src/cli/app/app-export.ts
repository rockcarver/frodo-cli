import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import {
  exportApplicationsToFile,
  exportApplicationsToFiles,
  exportApplicationToFile,
} from '../../ops/ApplicationOps';
import { getTokens } from '../../ops/AuthenticateOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo app export', [], deploymentTypes);

  program
    .description('Export applications.')
    .addOption(
      new Option(
        '-i, --app-id <id>',
        'Application id. Cannot be used with -n, -a or -A.'
      ).conflicts(['appName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --app-name <name>',
        'Application name. Cannot be used with -i, -a or -A.'
      ).conflicts(['appId', 'all', 'allSeparate'])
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
        'Export all applications to a single file. Cannot be used with -i, -n or -A.'
      ).conflicts(['appId', 'appName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all applications to separate files (*.application.json) in the current directory. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['appId', 'appName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '--no-deps',
        'Do not include any dependencies (scripts, OAuth2 clients, SAML providers, circles of trust, connectors, mappings, and on Identity Governance tenants the glossary and request forms).'
      )
    )
    .addHelpText(
      'after',
      c.warning(`Important Note:\n`) +
        `  The ${c.command('frodo app')} command to manage OAuth2 clients in v1.x has been renamed to ${c.command('frodo oauth client')} in v2.x\n` +
        `  The ${c.command('frodo app')} command in v2.x manages the new applications created using the new application templates in ForgeRock Identity Cloud. To manage oauth clients, use the ${c.command('frodo oauth client')} command.\n\n` +
        `Usage Examples:\n` +
        `  Export all applications to a single export file with an auto-generated filename using a connection profile:\n` +
        c.command(`  $ frodo app export -a ${s.connId}\n`) +
        `  Export all applications to a single export file with a custom filename:\n` +
        c.command(
          `  $ frodo app export -a -f ./allMyApplications.application.json ${s.connId}\n`
        ) +
        `  Export all applications to separate export files with an auto-generated filenames:\n` +
        c.command(`  $ frodo app export -A ${s.connId}\n`) +
        `  Export all applications without dependencies to a single export file:\n` +
        c.command(`  $ frodo app export --no-deps -a ${s.connId}\n`) +
        `  Export the application 'myApp' to a file with an auto-generated filename of 'myApp.application.json':\n` +
        c.command(`  $ frodo app export -i myApp ${s.connId}\n`)
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'appId', 'appName'],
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
        // the framework offers a picker for a missing -i/-n after the login
        // (decision record 0038), so the login comes before the branches
        if (await getTokens(false, true, deploymentTypes)) {
          // -i/--app-id or -n/--app-name
          if (options.appId || options.appName) {
            verboseMessage('Exporting application...');
            const outcome = await exportApplicationToFile(
              options.appId,
              options.appName,
              options.file,
              options.metadata,
              {
                useStringArrays: true,
                deps: options.deps,
              }
            );
            if (!outcome) process.exitCode = 1;
          }
          // -a/--all
          else if (options.all) {
            verboseMessage('Exporting all applications to file...');
            const outcome = await exportApplicationsToFile(
              options.file,
              options.metadata,
              {
                useStringArrays: true,
                deps: options.deps,
              }
            );
            if (!outcome) process.exitCode = 1;
          }
          // -A/--all-separate
          else if (options.allSeparate) {
            verboseMessage('Exporting all applications to separate files...');
            const outcome = await exportApplicationsToFiles(
              options.metadata,
              {
                useStringArrays: true,
                deps: options.deps,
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
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
