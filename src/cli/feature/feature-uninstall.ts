import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { uninstallFeatureCli } from '../../ops/FeatureOps';
import { checkProceed } from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import {
  ONE_FEATURE_SOURCE,
  sourceOption,
  TIMEOUT_NEEDS_WAIT,
  waitOptions,
} from './FeatureOptions';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo feature uninstall',
    ['realm'],
    deploymentTypes
  );

  program
    .description(
      'Uninstall a cloud feature (a feature of the environment). The install of an IDM feature cannot be undone, so an IDM feature is refused.'
    )
    .addOption(
      new Option('-i, --feature-id <id>', 'Feature id.').makeOptionMandatory()
    )
    .addOption(new Option('-y, --yes', 'Answer y/yes to all prompts.'))
    .addOption(sourceOption(ONE_FEATURE_SOURCE));
  for (const option of waitOptions('uninstalled')) program.addOption(option);
  program
    .addHelpText(
      'after',
      `Uninstalling needs a service account with the scope fr:idc:feature:*.\n\n` +
        `Usage Examples:\n` +
        `  Uninstall the "${s.cloudFeatureId}" cloud feature:\n` +
        c.command(
          `  $ frodo feature uninstall -i ${s.cloudFeatureId} -y ${s.connId}\n`
        ) +
        `  Uninstall it and wait up to 10 minutes until the platform reports it uninstalled:\n` +
        c.command(
          `  $ frodo feature uninstall -i ${s.cloudFeatureId} -y --wait --timeout 600 ${s.connId}\n`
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
        if (options.timeout !== undefined && !options.wait) {
          printMessage(TIMEOUT_NEEDS_WAIT, 'error');
          process.exitCode = 1;
          return;
        }
        // nobody to ask and no -y: refused before the login
        if (
          !checkProceed({
            what: `uninstall the feature "${options.featureId}"`,
            yes: options.yes,
            dryRunAvailable: false,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage(`Uninstalling feature "${options.featureId}"...`);
          const outcome = await uninstallFeatureCli(
            options.featureId,
            options.yes,
            {
              source: options.source,
              wait: options.wait,
              timeoutSeconds: options.timeout,
            }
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
