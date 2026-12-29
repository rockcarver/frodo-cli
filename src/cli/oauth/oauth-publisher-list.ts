import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { listSoftwarePublishers } from '../../ops/SoftwarePublisherOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo oauth publisher list');

  program
    .description('List OAuth2 software publishers.')
    .addOption(
      new Option(
        '-l, --long',
        'Long with the issuer, the signing algorithm and the JWKS URI.'
      ).default(false, 'false')
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the id of every software publisher of the realm and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo oauth publisher list ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  List them with the issuer and the signing algorithm using a connection profile:\n` +
        c.command(`  $ frodo oauth publisher list --long ${s.connId}\n`) +
        `  List them as JSON:\n` +
        c.command(`  $ frodo oauth publisher list --json ${s.connId}\n`)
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
          verboseMessage('Listing OAuth2 software publishers...');
          const outcome = await listSoftwarePublishers(
            options.long,
            options.json
          );
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
