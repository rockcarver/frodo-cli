import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import {
  exportAgentsToFile,
  exportAgentsToFiles,
  exportAgentToFile,
} from '../../ops/AgentOps.js';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  NOT_AGENTS_OF_THIS_COMMAND,
  notAgentsOfBulkOption,
} from '../../utils/domain/AgentHelpText';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

const { CLASSIC_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;
const globalDeploymentTypes = [
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo agent export');

  program
    .summary('Export agents.')
    .description(`Export agents. ${NOT_AGENTS_OF_THIS_COMMAND}`)
    .addOption(
      new Option(
        '-i, --agent-id <agent-id>',
        'Agent id. Cannot be used with -a or -A.'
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
        `Export all agents to a single file. Cannot be used with -i or -A. ${notAgentsOfBulkOption('export', '-a')}`
      ).conflicts(['agentId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        `Export all agents to separate files (*.<type>.agent.json) in the current directory. Cannot be used with -i, -f or -a. ${notAgentsOfBulkOption('export', '-A')}`
      ).conflicts(['agentId', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .addOption(new Option('-g, --global', 'Export global agents.'))
    .requireOneOf({
      options: ['agentId', 'all', 'allSeparate', 'global'],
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
        if (
          await getTokens(
            false,
            true,
            options.global ? globalDeploymentTypes : undefined
          )
        ) {
          // export
          if (options.agentId) {
            verboseMessage('Exporting agent...');
            const outcome = await exportAgentToFile(
              options.agentId,
              options.file,
              options.global,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // --all -a
          else if (options.all) {
            verboseMessage('Exporting all agents to a single file...');
            const outcome = await exportAgentsToFile(
              options.file,
              options.global,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // --all-separate -A
          else if (options.allSeparate) {
            verboseMessage('Exporting all agents to separate files...');
            const outcome = await exportAgentsToFiles(
              options.global,
              options.metadata,
              options.allowFailures
            );
            if (!outcome) process.exitCode = 1;
          }
        }
        // No branch ran: with requireOneOf satisfied, the only way
        // here is getTokens() failing -- keep the old exit-1 semantics
        // (the removed else handled auth failure too).
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
