import { configManagerImportAgents } from '../../../configManagerOps/FrConfigOauth2AgentOps';
import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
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

/**
 * The notice a run prints (`Deprecated feature in use: 'frodo config push oauth2-agents'. ...`).
 * The command names are checked against the command tree by
 * test/unit/ConfigManagerOauth2AgentsDeprecation.test.js, so a rename of one of them fails there.
 */
export const PUSH_OAUTH2_AGENTS_DEPRECATION_MESSAGE =
  'This command is deprecated and will be removed in a future major release. ' +
  'It does what "frodo config push oauth-clients" and "frodo config push agents" do together; use them instead.';

export default function setup() {
  const program = new FrodoCommand('frodo config push oauth2-agents');

  program
    // the list of the group shows the short text, not the sentence below it
    .summary(
      'Deprecated: pushes what "push oauth-clients" and "push agents" push together.'
    )
    .description(
      `Deprecated: pushes what "push oauth-clients" and "push agents" push together.\n\n${PUSH_REALM_SENTENCE}`
    )
    .withStability(
      'deprecated',
      undefined,
      PUSH_OAUTH2_AGENTS_DEPRECATION_MESSAGE
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push every agent file of the tree in the working directory (realms/<realm>/realm-config/agents/<type>/<id>.json) to the tenant:\n` +
        c.command(`  $ frodo config push oauth2-agents ${s.connId}\n`) +
        `  Push from a config directory other than the working directory:\n` +
        c.command(
          `  $ frodo config push oauth2-agents -D ./config ${s.connId}\n`
        ) +
        `  Succeed although some agents could not be pushed (the failures are still summarised):\n` +
        c.command(
          `  $ frodo config push oauth2-agents --allow-failures ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push oauth2-agents -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .addHelpText(
      'after',
      '\nThe folders of these agent types are pushed: IdentityGatewayAgent, J2EEAgent, WebAgent, 2.2_Agent, SharedAgent, OAuth2Client, RemoteConsentAgent, SoapSTSAgent (it exists only in classic deployments) and OAuth2Thing (it exists only where the deployment has enabled it), as realms/<realm>/realm-config/agents/<type>/<id>.json.\n' +
        'The agent types CIMDProfile, TrustedJwtIssuer, SoftwarePublisher and AIAgent have a kind of their own: "frodo config push oauth-cimd-profiles", "frodo config push oauth-issuers", "frodo config push oauth-software-publishers" and "frodo config push aiagents". The folders of those types are skipped here with a warning; no file in them is read or changed.\n' +
        `Each \${NAME} in a file ${PLACEHOLDER_VALUES_RULE} The agents with a password (IdentityGatewayAgent, J2EEAgent, WebAgent, 2.2_Agent and SharedAgent) are pulled with an override that holds such a placeholder. ${CLIENT_SECRET_PUSH_SENTENCE} ${KEY_SET_PUSH_SENTENCE}\n` +
        'A file you push is a request: if the deployment cannot serve its type (SoapSTSAgent outside a classic deployment, OAuth2Thing where it is not enabled), that file fails with the text of the library or of the server, the other files are still pushed, and the command exits with 1 unless --allow-failures is given. The kind for CIMD profiles is different: a deployment that does not have them is skipped with a note unless a name is given.\n'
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
      if (refusesRootRealmOfCloud(pushedTo, 'agents or OAuth2 clients')) {
        process.exitCode = 1;
        return;
      }

      verboseMessage('Importing agents.');
      const outcome = await configManagerImportAgents(
        options.allowFailures,
        'both',
        pushedTo
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
