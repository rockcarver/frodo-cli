import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportOAuth2Clients } from '../../../ops/configManager/FrConfigOAuth2ClientOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { PUSH_REALM_SENTENCE } from '../../../utils/configtree/RealmLimit';
import {
  CLIENT_SECRET_PUSH_SENTENCE,
  KEY_SET_PUSH_SENTENCE,
  PLACEHOLDER_VALUES_RULE,
} from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push oauth-clients');

  program
    .summary('Import OAuth2 clients from the files written by pull.')
    .description(
      `Import the OAuth2 clients from the files realms/<realm>/realm-config/agents/OAuth2Client/<id>.json that "pull oauth-clients" writes, from the working directory (-D). The agents that "push agents" handles are not pushed here.\n\n${PUSH_REALM_SENTENCE}`
    )
    .addOption(
      selectorOption(
        '-i, --client-id <id>',
        'OAuth2 client id. If specified, pushes only the client of the file that holds that id. Needs a single realm (the realm argument, or a tree with one realm folder).'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push every OAuth2 client file of the tree in the working directory (realms/<realm>/realm-config/agents/OAuth2Client/<id>.json) to the tenant:\n` +
        c.command(`  $ frodo config push oauth-clients ${s.connId}\n`) +
        `  Push the OAuth2 client files of one realm only:\n` +
        c.command(
          `  $ frodo config push oauth-clients ${s.connId} ${s.realm}\n`
        ) +
        `  Push one OAuth2 client of a realm:\n` +
        c.command(
          `  $ frodo config push oauth-clients -i ${s.oauth2ClientId} ${s.connId} ${s.realm}\n`
        ) +
        `  Push from a config directory other than the working directory:\n` +
        c.command(
          `  $ frodo config push oauth-clients -D ./config ${s.connId}\n`
        ) +
        `  Succeed although some OAuth2 clients could not be pushed (the failures are still summarised):\n` +
        c.command(
          `  $ frodo config push oauth-clients --allow-failures ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push oauth-clients -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .addHelpText(
      'after',
      '\nThe files in the folder realms/<realm>/realm-config/agents/OAuth2Client are pushed. The folders of the agent types that "push agents" handles are not read here: "push agents" pushes them.\n' +
        'The agent types CIMDProfile, TrustedJwtIssuer, SoftwarePublisher and AIAgent have a command of their own: "frodo config push oauth-cimd-profiles", "frodo config push oauth-issuers", "frodo config push oauth-software-publishers" and "frodo config push aiagents". Their folders are not read here.\n' +
        `Each \${NAME} in a file ${PLACEHOLDER_VALUES_RULE} ${CLIENT_SECRET_PUSH_SENTENCE} ${KEY_SET_PUSH_SENTENCE}\n` +
        'A file you push is a request: if the deployment cannot serve it, that file fails with the text of the library or of the server, the other files are still pushed, and the command exits with 1 unless --allow-failures is given.\n'
    )
    .addHelpText('after', ownedObjectsPushHelp('OAuth2 clients'))
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }

      const pushedTo = realmOfRun(command, realm);
      if (refusesRootRealmOfCloud(pushedTo, 'OAuth2 clients')) {
        process.exitCode = 1;
        return;
      }

      verboseMessage(
        options.clientId
          ? `Importing OAuth2 client "${options.clientId}".`
          : 'Importing OAuth2 clients.'
      );
      const outcome = await configManagerImportOAuth2Clients(
        options.allowFailures,
        pushedTo,
        options.clientId
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
