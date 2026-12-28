import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { applyDirectConfigurationSession } from '../../ops/cloud/EnvDirectConfigurationControlOps';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { changeNote } from './DccHelp';
import { TIMEOUT_NEEDS_WAIT, waitOptions } from './DccOptions';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo direct-config-session apply',
    [],
    deploymentTypes
  );

  const [wait, timeout] = waitOptions('until the configuration is applied');

  program
    .description('Apply configuration and end a direct configuration session.')
    .addOption(wait)
    .addOption(timeout)
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText('after', changeNote)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Apply configuration and end a direct configuration session with full tenant URL, username, and password:\n` +
        c.command(
          `  $ frodo dcc session apply ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Apply configuration and end a direct configuration session with connection ID:\n` +
        c.command(`  $ frodo dcc session apply ${s.connId}\n`) +
        `  Apply configuration and wait until the direct configuration session is applied, with connection ID:\n` +
        c.command(`  $ frodo dcc session apply --wait ${s.connId}\n`) +
        `  Apply configuration and wait at most 30 minutes until it is applied, with connection ID:\n` +
        c.command(
          `  $ frodo dcc session apply --wait --timeout 1800 ${s.connId}\n`
        ) +
        `  Apply configuration and end a direct configuration session in JSON format with connection ID:\n` +
        c.command(`  $ frodo dcc session apply --json ${s.connId}\n`)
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
        if (options.timeout !== undefined && !options.wait) {
          printMessage(
            options.json
              ? JSON.stringify({ error: TIMEOUT_NEEDS_WAIT })
              : TIMEOUT_NEEDS_WAIT,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage('Applying changes from direct configuration session.');
          const outcome = await applyDirectConfigurationSession(
            options.json,
            options.wait,
            options.timeout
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
