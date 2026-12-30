import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { describeCustomNode } from '../../ops/NodeOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo node describe');

  program
    .description('Describe custom nodes.')
    .addOption(
      new Option(
        '-i, --node-id <node-id>',
        'Custom node id or service name. Cannot be used with -n.'
      ).conflicts(['nodeName'])
    )
    .addOption(
      new Option(
        '-n, --node-name <node-name>',
        'Custom node display name. Cannot be used with -i.'
      ).conflicts(['nodeId'])
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .requireOneOf({
      options: ['nodeId', 'nodeName'],
      purpose: 'which custom node',
    })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );
      // -i or -n is required; the else is getTokens() failing.
      if (await getTokens()) {
        verboseMessage(
          `Describing custom node ${options.nodeName ? options.nodeName : options.nodeId}...`
        );
        const outcome = await describeCustomNode(
          options.nodeId,
          options.nodeName,
          options.json
        );
        if (!outcome) process.exitCode = 1;
      } else {
        process.exitCode = 1;
      }
    });

  return program;
}
