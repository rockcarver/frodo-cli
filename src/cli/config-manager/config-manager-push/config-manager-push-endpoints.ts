import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportEndpoints } from '../../../ops/configManager/FrConfigEndpointsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push endpoints',
    [],
    deploymentTypes
  );

  program
    .description('Import custom endpoints objects.')
    .addOption(
      selectorOption(
        '-i, --endpoint-id <id>',
        'Endpoint id, import only the specified endpoint.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '--filename-filter <filenameFilter>',
        'Combine multiple files using comma, use ~ prefix on entry for wildcard match.'
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the custom endpoints of the folder ./config using a connection profile:\n` +
        c.command(`  $ frodo config push endpoints -D ./config ${s.connId}\n`) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push endpoints -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing config entity endpoints');
        const outcome = await configManagerImportEndpoints(
          options.endpointId,
          options.filenameFilter,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
