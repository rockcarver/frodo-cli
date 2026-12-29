import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  importFirstSoftwarePublisherFromFile,
  importSoftwarePublisherFromFile,
  importSoftwarePublishersFromFile,
  importSoftwarePublishersFromFiles,
} from '../../ops/SoftwarePublisherOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo oauth publisher import');

  program
    .description('Import OAuth2 software publishers.')
    .addOption(
      selectorOption(
        '-i, --software-publisher-id <software-publisher-id>',
        'Software publisher id: import this one from the file given with -f. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the import file. Without -i or -a the first software publisher of the file is imported. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all software publishers from the file given with -f. Cannot be used with -i or -A.'
      ).conflicts(['softwarePublisherId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all software publishers from separate files (*.oauth2.publisher.json, *.softwarePublisher.json as a full export writes them, and *.publisher.agent.json of earlier versions) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['softwarePublisherId', 'file', 'all'])
    )
    .requireOneOf({
      options: ['file', 'allSeparate'],
      purpose: 'what to import',
    })
    .multiOp()
    .addHelpText(
      'after',
      `Importing a software publisher changes who may register clients: a software statement that it signs is accepted when a client registers itself. Check the issuer and the key set or key set URL of the file first. A publisher that does not exist is created, one that does is replaced.\n` +
        `The files of ${c.command('frodo config export')}, and those of ${c.command('frodo agent export')} of earlier versions, that hold software publishers import as well.\n\n` +
        `Usage Examples:\n` +
        `  Import the software publisher '${s.softwarePublisherId}' from a file and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo oauth publisher import -i ${s.softwarePublisherId} -f ${s.softwarePublisherFile} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Import the first software publisher of a file using a connection profile:\n` +
        c.command(
          `  $ frodo oauth publisher import -f ${s.softwarePublisherFile} ${s.connId}\n`
        ) +
        `  Import all software publishers from a single file:\n` +
        c.command(
          `  $ frodo oauth publisher import -a -f ${s.allSoftwarePublishersFile} ${s.connId}\n`
        ) +
        `  Import all software publishers from separate files in the current directory:\n` +
        c.command(`  $ frodo oauth publisher import -A ${s.connId}\n`)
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
        if (await getTokens()) {
          let outcome: boolean;
          if (options.allSeparate) {
            verboseMessage(
              'Importing all software publishers from separate files in the current directory...'
            );
            outcome = await importSoftwarePublishersFromFiles(
              options.allowFailures
            );
          } else if (options.softwarePublisherId) {
            verboseMessage(
              `Importing software publisher ${options.softwarePublisherId}...`
            );
            outcome = await importSoftwarePublisherFromFile(
              options.softwarePublisherId,
              options.file
            );
          } else if (options.all) {
            verboseMessage(
              `Importing all software publishers from a single file (${options.file})...`
            );
            outcome = await importSoftwarePublishersFromFile(
              options.file,
              options.allowFailures
            );
          } else {
            verboseMessage(
              `Importing the first software publisher from file "${options.file}"...`
            );
            outcome = await importFirstSoftwarePublisherFromFile(options.file);
          }
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
