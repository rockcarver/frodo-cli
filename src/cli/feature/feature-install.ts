import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { installFeatureCli } from '../../ops/FeatureOps';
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
    'frodo feature install',
    ['realm'],
    deploymentTypes
  );

  program
    .description(
      'Install a feature. The install of an IDM feature is IRREVERSIBLE: uninstalling or disabling it once installed requires contacting Ping support and rolling back the tenant. A cloud feature can be uninstalled again.'
    )
    .addOption(
      new Option('-i, --feature-id <id>', 'Feature id.').makeOptionMandatory()
    )
    .addOption(new Option('-y, --yes', 'Answer y/yes to all prompts.'))
    .addOption(sourceOption(ONE_FEATURE_SOURCE));
  for (const option of waitOptions('installed')) program.addOption(option);
  program
    .addHelpText(
      'after',
      `Installing a cloud feature needs a service account with the scope fr:idc:feature:*.\n\n` +
        `Usage Examples:\n` +
        `  Install the "${s.featureId}" feature:\n` +
        c.command(
          `  $ frodo feature install -i ${s.featureId} -y ${s.amBaseUrl}\n`
        ) +
        `  Install the "${s.cloudFeatureId}" cloud feature and wait until the platform reports it installed:\n` +
        c.command(
          `  $ frodo feature install -i ${s.cloudFeatureId} -y --wait ${s.connId}\n`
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
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage(`Installing feature "${options.featureId}"...`);
          const outcome = await installFeatureCli(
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
