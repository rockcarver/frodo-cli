import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { enableApplication } from '../../ops/ApplicationOps';
import { getTokens } from '../../ops/AuthenticateOps';
import { parseSeconds } from '../../utils/operation/SecondsOption';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo app enable', [], deploymentTypes);

  program
    .description('Enable an application (switch it on).')
    .addOption(
      new Option(
        '-i, --app-id <id>',
        'Application id. Cannot be used with -n.'
      ).conflicts(['appName'])
    )
    .addOption(
      new Option(
        '-n, --app-name <name>',
        'Application name. Cannot be used with -i.'
      ).conflicts(['appId'])
    )
    .addOption(
      new Option(
        '--timeout <seconds>',
        'How long to wait, in seconds, for the connector to answer its connection test after it was switched on. 0 tests once. Without this option the library default applies (30 seconds).'
      ).argParser(parseSeconds)
    )
    .addHelpText(
      'after',
      `Only a provisioning application, one with a connector, can be enabled: its status is the state of its connector (see the Status column of ${c.command('frodo app list -l')}). Enabling waits until the connector answers its connection test.\n\n` +
        `Usage Examples:\n` +
        `  Enable the application '${s.applicationName}':\n` +
        c.command(
          `  $ frodo app enable -n ${s.applicationName} ${s.amBaseUrl}\n`
        ) +
        `  Enable it and wait up to 60 seconds for its connector to answer:\n` +
        c.command(
          `  $ frodo app enable -n ${s.applicationName} --timeout 60 ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['appId', 'appName'],
      purpose: 'which application to enable',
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
        // an unspecified -i/-n gets a picker from the framework after the
        // login (decision record 0038), so the login comes first
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage('Enabling application...');
          const outcome = await enableApplication(
            options.appId,
            options.appName,
            options.timeout
          );
          if (!outcome) process.exitCode = 1;
        } else {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
