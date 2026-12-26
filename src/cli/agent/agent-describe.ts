import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { describeAgent, describeAgents } from '../../ops/AgentOps.js';
import { getTokens } from '../../ops/AuthenticateOps';
import { NOT_AGENTS_OF_THIS_COMMAND } from '../../utils/domain/AgentHelpText';
import { FrodoCommand } from '../FrodoCommand';

const { CLASSIC_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;
const globalDeploymentTypes = [
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo agent describe');

  program
    .summary('Describe agents.')
    .description(`Describe agents. ${NOT_AGENTS_OF_THIS_COMMAND}`)
    .addOption(
      new Option(
        '-i, --agent-id <agent-id>',
        'Agent id. Without it all agents are described.'
      )
    )
    .addOption(new Option('-g, --global', 'Describe global agent.'))
    .addOption(new Option('--json', 'Output in JSON format.'))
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
          // describe single agent
          if (options.agentId) {
            const outcome = await describeAgent(
              options.agentId,
              options.global,
              options.json
            );
            if (!outcome) process.exitCode = 1;
          }
          // describe all agents
          else {
            const outcome = await describeAgents(options.global, options.json);
            if (!outcome) process.exitCode = 1;
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
