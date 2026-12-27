import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportOAuth2ClientsToFile,
  exportOAuth2ClientsToFiles,
  exportOAuth2ClientToFile,
} from '../../ops/OAuth2ClientOps';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo oauth client export');

  program
    .description('Export OAuth2 clients.')
    .addOption(
      new Option(
        '-i, --app-id <app-id>',
        'App id. Cannot be used with -a or -A.'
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
        'Export all OAuth2 apps to a single file. Cannot be used with -i or -A.'
      ).conflicts(['appId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all OAuth2 apps to separate files (*.oauth2.app.json) in the current directory. Cannot be used with -i, -a or -f.'
      ).conflicts(['appId', 'all', 'file'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .addOption(
      new Option('--no-deps', 'Do not include any dependencies (scripts).')
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'appId'],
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
        if (await getTokens()) {
          // export
          if (options.appId) {
            verboseMessage('Exporting OAuth2 client...');
            const outcome = await exportOAuth2ClientToFile(
              options.appId,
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
            verboseMessage('Exporting all OAuth2 clients to file...');
            const outcome = await exportOAuth2ClientsToFile(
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
            verboseMessage('Exporting all clients to separate files...');
            const outcome = await exportOAuth2ClientsToFiles(
              options.metadata,
              {
                useStringArrays: true,
                deps: options.deps,
              },
              options.allowFailures
            );
            if (!outcome) process.exitCode = 1;
          }
          // No branch ran: with requireOneOf satisfied, the only way here is a
          // picker that had nothing to offer (an empty list).
          else {
            process.exitCode = 1;
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
