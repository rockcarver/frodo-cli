import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  describeResourceType,
  describeResourceTypeByName,
} from '../../ops/ResourceTypeOps';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz type describe');

  program
    .description('Describe authorization resource types.')
    .addOption(
      new Option(
        '-i, --type-id <type-uuid>',
        'Resource type uuid. Cannot be used with -n.'
      ).conflicts(['typeName'])
    )
    .addOption(
      new Option(
        '-n, --type-name <type-name>',
        'Resource type name. Cannot be used with -i.'
      ).conflicts(['typeId'])
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .requireOneOf({
      options: ['typeId', 'typeName'],
      purpose: 'what to describe',
    })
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
        // the framework resolves a missing entity option (a pick) inside getTokens
        // (cli record 0038), so log in before the options are read
        const loggedIn = await getTokens();
        if (loggedIn && options.typeId) {
          verboseMessage(`Describing authorization resource type by uuid...`);
          const outcome = await describeResourceType(
            options.typeId,
            options.json
          );
          if (!outcome) process.exitCode = 1;
        } else if (loggedIn && options.typeName) {
          verboseMessage(`Describing authorization resource type by name...`);
          const outcome = await describeResourceTypeByName(
            options.typeName,
            options.json
          );
          if (!outcome) process.exitCode = 1;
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
