import * as s from '../../../help/SampleData';
import { configManagerImportAiAgents } from '../../../ops/AiAgentConfigOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import {
  KEY_SET_PUSH_SENTENCE,
  PLACEHOLDER_VALUES_SENTENCE,
} from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push aiagents');

  program
    .summary('Import AI agents from the files written by pull.')
    .description(
      'Import AI agents from the files realms/<realm>/realm-config/agents/AIAgent/<name>.json that "pull aiagents" writes, from the working directory (-D). An AI agent that does not exist is created and one that does is replaced by the file. Where the tenant has identities for AI agents, the owners and the privileges of a file are written too; a user or an application that a file names must exist on the tenant (push the applications first), and the push names each link that it could not make. A realm that does not offer AI agents is skipped with a warning. ' +
        `${PLACEHOLDER_VALUES_SENTENCE} ` +
        `${KEY_SET_PUSH_SENTENCE} ` +
        'No AI agent is ever deleted.'
    )
    .addOption(
      selectorOption(
        '-i, --ai-agent-id <id>',
        'AI agent id (the id of the object). If specified, pushes only the AI agent of the file with that id. Needs a single realm.',
        ['-n', '--name']
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push all AI agent files of all realms from the working directory to the tenant:\n` +
        c.command(`  $ frodo config push aiagents ${s.connId}\n`) +
        `  Push the AI agent files of one realm:\n` +
        c.command(`  $ frodo config push aiagents ${s.connId} ${s.realm}\n`) +
        `  Push one AI agent of a realm:\n` +
        c.command(
          `  $ frodo config push aiagents -i ${s.aiAgentId} ${s.connId} ${s.realm}\n`
        ) +
        `  Push from a config directory other than the working directory:\n` +
        c.command(`  $ frodo config push aiagents -D ./config ${s.connId}\n`) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push aiagents -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .usesRealm()
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (await getTokens()) {
        if (refusesRootRealmOfCloud(realmOfRun(command, realm), 'AI agents')) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          options.aiAgentId
            ? `Importing AI agent "${options.aiAgentId}".`
            : 'Importing AI agents.'
        );
        const outcome = await configManagerImportAiAgents(
          options.aiAgentId,
          realmOfRun(command, realm),
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
