import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { DEPLOYMENT_TYPES } = frodo.utils.constants;

const deploymentTypes = DEPLOYMENT_TYPES;

export default function setup() {
  const program = new FrodoCommand(
    'frodo something else describe',
    [],
    deploymentTypes
  );

  program
    .description('Describe something else.')
    // a describe that needs an id declares it required (or in a one-of group);
    // one that describes all without it says so in the help
    .addOption(
      new Option('-i, --else-id <else-id>', '[Else] id.').makeOptionMandatory()
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe one of the [elses] using a connection profile:\n` +
        c.command(
          `  $ frodo something else describe -i example-id ${s.connId}\n`
        ) +
        `  Print it as JSON and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo something else describe -i example-id --json ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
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
        if (await getTokens(false, true, deploymentTypes)) {
          // code goes here
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
