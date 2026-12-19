import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportRealmById,
  exportRealmByName,
  exportRealmsToFile,
  exportRealmsToFiles,
} from '../../ops/RealmOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo realm export');

  program
    .description('Export realms.')
    .addOption(
      new Option(
        '-i, --realm-id <realm-id>',
        'Realm id. If specified, -n, -a, and -A cannot be used.'
      ).conflicts(['realmName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --realm-name <realm-name>',
        'Realm name. If specified, -i, -a or -A cannot be used.'
      ).conflicts(['realmId', 'all', 'allSeparate'])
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
        'Export all realms to a single file. Cannot be used with -i, -n or -A.'
      ).conflicts(['realmId', 'realmName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all realms to separate files (*.realm.json) in the current directory. Cannot be used with -i, -n or -a.'
      ).conflicts(['realmId', 'realmName', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'realmId', 'realmName'],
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
          // export by id
          if (options.realmId) {
            verboseMessage('Exporting realm...');
            const outcome = await exportRealmById(
              options.realmId,
              options.file,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // export by name
          else if (options.realmName) {
            verboseMessage('Exporting realm...');
            const outcome = await exportRealmByName(
              options.realmName,
              options.file,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // -a / --all
          else if (options.all) {
            verboseMessage('Exporting all realms to a single file...');
            const outcome = await exportRealmsToFile(
              options.file,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // -A / --all-separate
          else if (options.allSeparate) {
            verboseMessage('Exporting all realms to separate files...');
            const outcome = await exportRealmsToFiles(
              options.metadata,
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
