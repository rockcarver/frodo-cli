import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { describePolicySet } from '../../ops/PolicySetOps';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz set describe');

  program
    .description('Describe authorization policy sets.')
    .addOption(
      new Option(
        '-i, --set-id <set-id>',
        'Policy set id/name.'
      ).makeOptionMandatory()
    )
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
        // the framework resolves a missing entity option (a pick) inside getTokens
        // (cli record 0038), so log in before the options are read
        const loggedIn = await getTokens();
        // setId is mandatory (above); the only way no branch runs is
        // getTokens() failing.
        if (loggedIn && options.setId) {
          verboseMessage(
            `Describing authorization policy set ${options.setId}...`
          );
          const outcome = await describePolicySet(options.setId, options.json);
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
