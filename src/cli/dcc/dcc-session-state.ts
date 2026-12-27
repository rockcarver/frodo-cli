import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { readDirectConfigurationSessionState } from '../../ops/cloud/EnvDirectConfigurationControlOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { stateNote } from './DccHelp';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo direct-config-session state',
    [],
    deploymentTypes
  );

  program
    .description('Retrieve the state of the direct configuration session.')
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText('after', stateNote)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Retrieve the state of the direct configuration session with full tenant URL, username, and password:\n` +
        c.command(
          `  $ frodo dcc session state ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Retrieve the state of the direct configuration session with connection ID:\n` +
        c.command(`  $ frodo dcc session state ${s.connId}\n`) +
        `  Retrieve the state of the direct configuration session in JSON format with connection ID:\n` +
        c.command(`  $ frodo dcc session state --json ${s.connId}\n`)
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
          verboseMessage('Reading direct configuration session state.');
          const outcome = await readDirectConfigurationSessionState(
            options.json
          );
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
