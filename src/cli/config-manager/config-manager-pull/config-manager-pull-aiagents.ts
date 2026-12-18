import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { configManagerExportAiAgents } from '../../../ops/AiAgentConfigOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  KEY_SET_PULL_SENTENCE,
  PLACEHOLDER_VALUES_SENTENCE,
} from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config pull aiagents');

  program
    .summary('Export AI agents, one file per AI agent.')
    .description(
      'Export the AI agents of all realms or of one realm to realms/<realm>/realm-config/agents/AIAgent/<name>.json, one file for each. A file holds the AI agent in the plain shape that "pull agents" writes for the other agent types and, where the tenant has them, the owners and the privileges of its identity. ' +
        `${KEY_SET_PULL_SENTENCE} ` +
        'A realm that does not offer AI agents has nothing to export. AI agents are dynamic configuration: they are part of "pull all" and not of "pull all-static".'
    )
    .addOption(
      selectorOption(
        '-i, --ai-agent-id <id>',
        'AI agent id, the id of the object. If specified, pulls only that AI agent. Needs a single realm.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '--config-file <file>',
        `A JSON file with overrides for values that differ between environments, e.g. "${s.aiAgentsOverridesFile}".`
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Pull all AI agents of all realms to realms/<realm>/realm-config/agents/AIAgent/<name>.json:\n` +
        c.command(`  $ frodo config pull aiagents ${s.connId}\n`) +
        `  Pull the AI agents of one realm:\n` +
        c.command(`  $ frodo config pull aiagents ${s.connId} ${s.realm}\n`) +
        `  Pull one AI agent of a realm:\n` +
        c.command(
          `  $ frodo config pull aiagents -i ${s.aiAgentId} ${s.connId} ${s.realm}\n`
        ) +
        `  Replace values that differ between environments with placeholders from a file:\n` +
        c.command(
          `  $ frodo config pull aiagents --config-file ${s.aiAgentsOverridesFile} ${s.connId}\n`
        )
    )
    .addHelpText(
      'after',
      `\nOverrides file example (${s.aiAgentsOverridesFile}): for each realm a list of AI agents and the values to merge into them, in the form of the file.\n` +
        '{\n' +
        '  "alpha": [\n' +
        '    {\n' +
        `      "id": "${s.aiAgentId}",\n` +
        '      "overrides": {\n' +
        '        "advancedOAuth2ClientConfig": {\n' +
        '          "treeName": "${ORACLE_ASSISTANT_TREE_NAME}"\n' +
        '        }\n' +
        '      }\n' +
        '    }\n' +
        '  ]\n' +
        '}\n' +
        `When the files are pushed: ${PLACEHOLDER_VALUES_SENTENCE}\n`
    )
    .multiOp()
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
        verboseMessage(
          options.aiAgentId
            ? `Exporting AI agent "${options.aiAgentId}".`
            : 'Exporting AI agents.'
        );
        const outcome = await configManagerExportAiAgents(
          options.aiAgentId,
          realmOfRun(command, realm),
          false,
          options.allowFailures,
          options.configFile
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
