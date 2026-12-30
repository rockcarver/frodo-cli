import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportSoftwarePublishersToFile,
  exportSoftwarePublishersToFiles,
  exportSoftwarePublisherToFile,
} from '../../ops/SoftwarePublisherOps';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo oauth publisher export');

  program
    .description('Export OAuth2 software publishers.')
    .addOption(
      selectorOption(
        '-i, --software-publisher-id <software-publisher-id>',
        'Software publisher id (the id of the object). Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the export file. Defaults to <id>.oauth2.publisher.json for a publisher and allAlphaPublishers.oauth2.publisher.json for -a (the realm in its name). Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all software publishers to a single file. Cannot be used with -i or -A.'
      ).conflicts(['softwarePublisherId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all software publishers to separate files (*.oauth2.publisher.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['softwarePublisherId', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['softwarePublisherId', 'all', 'allSeparate'],
      purpose: 'what to export',
    })
    .multiOp()
    .addHelpText(
      'after',
      `The file holds the settings of the publisher (issuer, signing algorithm, key set or key set URL). A secret that it holds, such as private key material in its key set, is encrypted, as in every export.\n\n` +
        `Usage Examples:\n` +
        `  Export the software publisher '${s.softwarePublisherId}' to ${s.softwarePublisherFile} and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo oauth publisher export -i ${s.softwarePublisherId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Export it to a file of your choice using a connection profile:\n` +
        c.command(
          `  $ frodo oauth publisher export -i ${s.softwarePublisherId} -f my-publisher.json ${s.connId}\n`
        ) +
        `  Export all software publishers to a single file:\n` +
        c.command(`  $ frodo oauth publisher export -a ${s.connId}\n`) +
        `  Export all software publishers to separate files:\n` +
        c.command(`  $ frodo oauth publisher export -A ${s.connId}\n`) +
        `  Export all software publishers without metadata:\n` +
        c.command(`  $ frodo oauth publisher export -a -N ${s.connId}\n`)
    )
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
        // an unspecified -i gets a picker from the framework after the login
        // (decision record 0038), so the login comes first
        if (await getTokens()) {
          let outcome: boolean;
          if (options.softwarePublisherId) {
            verboseMessage(
              `Exporting software publisher ${options.softwarePublisherId}...`
            );
            outcome = await exportSoftwarePublisherToFile(
              options.softwarePublisherId,
              options.file,
              options.metadata
            );
          } else if (options.all) {
            verboseMessage(
              'Exporting all software publishers to a single file...'
            );
            outcome = await exportSoftwarePublishersToFile(
              options.file,
              options.metadata
            );
          } else if (options.allSeparate) {
            verboseMessage(
              'Exporting all software publishers to separate files...'
            );
            outcome = await exportSoftwarePublishersToFiles(
              options.metadata,
              options.allowFailures
            );
          } else {
            // the picker had nothing to offer: never fall through to an export of everything
            printMessage(
              'There is no software publisher to choose from.',
              'warn'
            );
            outcome = false;
          }
          if (!outcome) process.exitCode = 1;
        } else {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
