import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { describeFeature } from '../../ops/FeatureOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { ONE_FEATURE_SOURCE, sourceOption } from './FeatureOptions';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo feature describe',
    ['realm'],
    deploymentTypes
  );

  program
    .description('Describe a feature of IDM or of the environment.')
    .addOption(
      new Option('-i, --feature-id <id>', 'Feature id.').makeOptionMandatory()
    )
    .addOption(sourceOption(ONE_FEATURE_SOURCE))
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe the "${s.featureId}" feature:\n` +
        c.command(
          `  $ frodo feature describe -i ${s.featureId} ${s.amBaseUrl}\n`
        ) +
        `  Describe the "${s.cloudFeatureId}" cloud feature as JSON:\n` +
        c.command(
          `  $ frodo feature describe -i ${s.cloudFeatureId} --json ${s.connId}\n`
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
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage(`Describing feature "${options.featureId}"...`);
          const outcome = await describeFeature(options.featureId, {
            source: options.source,
            json: options.json,
          });
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
