import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportVariables } from '../../../ops/configManager/FrConfigVariableOps';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config pull variables',
    [],
    deploymentTypes
  );

  program
    .description('Export variables.')
    .addOption(
      selectorOption(
        '-i, --variable-id <id>',
        'Variable id. If specified, only exports the variable with the specified id (and reports or dumps only that variable).'
      )
    )
    .addOption(
      new Option(
        '-r, --report',
        'Output variables as a CSV report. Cannot be used with --dump.'
      ).conflicts(['dump'])
    )
    .addOption(
      new Option(
        '--dump',
        'Dump decoded variable values to the console. Cannot be used with -r.'
      ).conflicts(['report'])
    )
    .multiOp()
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
        verboseMessage(
          options.variableId !== undefined
            ? `Exporting variable "${options.variableId}"...`
            : 'Exporting variables...'
        );
        const outcome = await configManagerExportVariables(
          options.report,
          options.dump,
          options.allowFailures,
          options.variableId
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
