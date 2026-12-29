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
    'frodo idm ui-config reset',
    ['realm'],
    deploymentTypes
  );

  program
    .description('Reset the configuration of the hosted UI to its default.')
    .withStability('experimental')
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which keys would change, by path and never with a value, and change nothing.'
      )
    )
    .addHelpText(
      'after',
      `The settings are written over with the default that ships with this version of the CLI, read from a new Identity Cloud tenant. The whole object is replaced, so anything added to it is gone. Settings, links and role entries that were added to the UI are removed. It writes only if something differs, reads back what it wrote, and never makes an object that the tenant does not have. It writes nothing if the root realm lacks the admin client that the default names (idmAdminClient), and names it. It asks no question: run it with -d first, and keep what you have (frodo idm export -i ui/configuration --raw, which frodo idm import -i ui/configuration --raw puts back).\nExit code 0: the settings are at their default (reset, or already there; with -d, would be). Exit code 1: they are not: the tenant does not hold them, they cannot be read or written, no default is verified, or the admin client that the default names is missing.\nfrodo config delete --all --reset returns them as well.\n\n` +
        `Usage Examples:\n` +
        `  Show which keys would change, and change nothing:\n` +
        c.command(`  $ frodo idm ui-config reset -d ${s.connId}\n`) +
        `  Reset the settings:\n` +
        c.command(`  $ frodo idm ui-config reset ${s.connId}\n`) +
        `  Reset them and log in with AM base URL, username and password:\n` +
        c.command(
          `  $ frodo idm ui-config reset ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        )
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
        const outcome = await resetSettings('ui-config', options.dryRun);
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
