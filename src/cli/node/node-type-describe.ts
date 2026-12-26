import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { describeNodeType } from '../../ops/NodeOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo node type describe');

  program
    .description(
      "Describe a node type's configurable-property schema (standard or custom)."
    )
    .addOption(
      new Option(
        '-t, --node-type <node-type>',
        'Standard node type, e.g. PasswordCollectorNode. Cannot be used with -i or -n.'
      ).conflicts(['nodeId', 'nodeName'])
    )
    .addOption(
      new Option(
        '-v, --node-type-version <node-type-version>',
        'Standard node type version.'
      ).default('1.0', '1.0')
    )
    .addOption(
      new Option(
        '-i, --node-id <node-id>',
        'Custom node id or service name. Cannot be used with -n or -t.'
      ).conflicts(['nodeName', 'nodeType'])
    )
    .addOption(
      new Option(
        '-n, --node-name <node-name>',
        'Custom node display name. Cannot be used with -i or -t.'
      ).conflicts(['nodeId', 'nodeType'])
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .requireOneOf({
      options: ['nodeType', 'nodeId', 'nodeName'],
      purpose: 'which node type',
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
      // one of -t, -i and -n is required, and -t cannot be used with the two
      // others, so a custom node is what is left
      if (!(await getTokens())) {
        process.exitCode = 1;
        return;
      }
      let outcome: boolean;
      if (options.nodeType) {
        verboseMessage(`Describing node type ${options.nodeType}...`);
        outcome = await describeNodeType(
          options.nodeType,
          options.nodeTypeVersion,
          undefined,
          undefined,
          options.json
        );
      } else {
        verboseMessage(
          `Describing custom node ${options.nodeName ? options.nodeName : options.nodeId}...`
        );
        outcome = await describeNodeType(
          undefined,
          undefined,
          options.nodeId,
          options.nodeName,
          options.json
        );
      }
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
