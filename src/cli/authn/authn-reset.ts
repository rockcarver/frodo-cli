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
  const program = new FrodoCommand('frodo authn reset', [], deploymentTypes);

  program
    .description(
      'Reset the authentication settings of a realm to their default.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which keys would change, by path and never with a value, and change nothing.'
      )
    )
    .addHelpText(
      'after',
      `The settings of the realm are written over with the default that ships with this version of the CLI, read from a new Identity Cloud tenant. The whole object is replaced, so anything added to it is gone. The default journeys, the lockout and the session settings of the realm are replaced, and an external login page URL is removed. It writes only if something differs, reads back what it wrote, and never makes an object that the tenant does not have. It writes nothing if the realm lacks the sign-in journey that the default names (Login), or has it disabled, and names it. It asks no question: run it with -d first, and keep what you have (frodo authn export -f authn-backup.json).\nIt acts in one realm, the realm that is named after the host or the default realm.\nExit code 0: the settings are at their default (reset, or already there; with -d, would be). Exit code 1: they are not: the tenant does not hold them, they cannot be read or written, no default is verified, or the sign-in journey that the default names is missing or disabled.\nfrodo config delete --all --reset returns them only with --include authn.\n\n` +
        `Usage Examples:\n` +
        `  Show which keys would change, and change nothing:\n` +
        c.command(`  $ frodo authn reset -d ${s.connId}\n`) +
        `  Reset the settings of the bravo realm:\n` +
        c.command(`  $ frodo authn reset ${s.connId} bravo\n`) +
        `  Reset them in the alpha realm and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo authn reset ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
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
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        const outcome = await resetSettings('authn', options.dryRun);
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
