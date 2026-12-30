import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { readNegotiatedTls } from '../../ops/PqcOps';
import {
  accessNoticeLines,
  isInteractiveFlow,
} from '../../utils/AccessProfileText';
import c from '../../utils/terminal/ColorTheme';
import {
  createObjectTable,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { withOptionAlias } from '../OptionAlias';

const { getInfo } = frodo.info;

export default function setup() {
  const program = new FrodoCommand('info', ['realm']);
  program
    .description(
      'Print versions and connection details; the tokens with --show-secrets.'
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(
      new Option(
        '--show-secrets',
        'Show the session token and the bearer token.'
      )
    )
    .addOption(
      withOptionAlias(
        new Option(
          '-s, --script-friendly',
          'Send output of operation to STDOUT in a script-friendly format (JSON) which can be piped to other commands. User messages/warnings are output to STDERR, and are not piped. For example, to only get bearer token: \n<<< frodo info my-tenant -s --show-secrets 2>/dev/null | jq -r .bearerToken >>>'
        ),
        ['--scriptFriendly']
      )
        .default(false, 'Output as plain text')
        .hideHelp()
    )
    .addHelpText(
      'after',
      `The output includes the TLS version, the cipher and the key exchange group of the connection to the host.\n\n` +
        `The session token and the bearer token are credentials: they are printed only with --show-secrets. Without it neither the text nor the JSON output holds them.\n\n` +
        `Usage Examples:\n` +
        `  Show human-readable output and login using AM base URL, username, and password (note the quotes around password to allow special characters):\n` +
        c.command(
          `  $ frodo info ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        ) +
        `  Show human-readable output and login using a connection profile (identified by the full AM base URL):\n` +
        c.command(`  $ frodo info ${s.amBaseUrl}\n`) +
        `  Show human-readable output and login using a connection profile (identified by a unique substring of the AM base URL or a saved alias):\n` +
        c.command(`  $ frodo info ${s.connId}\n`) +
        `  Show JSON output and login using the AM base URL's unique substring to identify the connection profile:\n` +
        c.command(`  $ frodo info --json ${s.connId}\n`) +
        `  Show the session token and the bearer token too:\n` +
        c.command(`  $ frodo info --show-secrets ${s.connId}\n`) +
        `  Get the tokens for a script, as the members sessionToken and bearerToken of the JSON output:\n` +
        c.command(`  $ frodo info --json --show-secrets ${s.connId}\n`)
    )
    .action(async (host, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(host, user, password, options, command);
      if (await getTokens()) {
        const info = await getInfo();
        // The session token and the bearer token are credentials: a run that
        // does not ask for them prints neither, in no form of the output.
        if (!options.showSecrets) {
          delete info.sessionToken;
          delete info.bearerToken;
        }
        // What an interactive login can do (browser or device): the library's
        // access profile of the session. A service account or a user session
        // prints what it always printed.
        const profile = frodo.login.getAccessProfile();
        const accessProfile =
          profile && isInteractiveFlow(profile.flow) ? profile : undefined;
        const tls = await readNegotiatedTls();
        if (!options.scriptFriendly && !options.json) {
          verboseMessage('Printing info and versions...');
          // the tokens are no rows of the table: they follow it
          delete info.sessionToken;
          delete info.bearerToken;
          const labels = {
            amVersion: 'AM Version',
            authenticatedSubject: 'Subject (Type)',
            config_promotion_done: 'Promotion Done',
            cookieName: 'Cookie Name',
            deploymentType: 'Deployment Type',
            host: 'Host URL',
            immutable: 'Immutable',
            locked: 'Locked',
            placeholder_management: 'Placeholder Management',
            region: 'Region',
            tier: 'Tier',
            tlsVersion: 'TLS Version',
            tlsCipher: 'TLS Cipher',
            tlsKeyExchangeGroup: 'Key Exchange Group',
          };
          // a UAT reports the tier `staging`: its display name says which it is
          const tier = info.promotionTierInfo?.tierDisplayName || info.tier;
          const table = createObjectTable(
            {
              ...info,
              ...(tier && { tier }),
              ...(tls && { tlsVersion: tls.protocol, tlsCipher: tls.cipher }),
              ...(tls?.keyExchangeGroup && {
                tlsKeyExchangeGroup: tls.keyExchangeGroup,
              }),
            },
            labels
          );
          printMessage(`\n${table.toString()}`);
          if (options.showSecrets) {
            if (state.getCookieValue()) {
              printMessage(`\nSession token:`, 'info');
              printMessage(`${state.getCookieValue()}`);
            }
            if (state.getBearerToken()) {
              printMessage(`\nBearer token:`, 'info');
              printMessage(`${state.getBearerToken()}`);
            }
          }
          if (accessProfile) {
            const [heading, ...rest] = accessNoticeLines(accessProfile);
            printMessage(`\n${heading}`, 'info');
            for (const line of rest) printMessage(line);
          }
        } else {
          printMessage(
            JSON.stringify(
              {
                ...info,
                ...(accessProfile && { accessProfile }),
                ...(tls && { tls }),
              },
              null,
              2
            ),
            'data'
          );
        }
      } else {
        process.exitCode = 1;
      }
    });
  return program;
}
