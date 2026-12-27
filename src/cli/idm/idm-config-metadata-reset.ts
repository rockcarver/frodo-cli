import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { resetSettings } from '../../ops/SettingsResetOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm config-metadata reset',
    ['realm'],
    deploymentTypes
  );

  program
    .description('Reset the configuration metadata to its default.')
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which keys would change, by path and never with a value, and change nothing.'
      )
    )
    .addHelpText(
      'after',
      `No default is known for it: a new tenant has no configuration metadata. The command changes nothing, says so and exits with code 1.\n\n` +
        `Usage Examples:\n` +
        `  Try it, which exits with code 1 and changes nothing:\n` +
        c.command(`  $ frodo idm config-metadata reset ${s.connId}\n`)
    )
    .action(
      // implement command logic inside action handler
      async (host, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          user,
          password,
          options,
          command
        );
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        const outcome = await resetSettings('config-metadata', options.dryRun);
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
