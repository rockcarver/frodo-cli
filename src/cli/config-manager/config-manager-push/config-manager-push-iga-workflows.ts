import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportIgaWorkflows } from '../../../ops/configManager/FrConfigIgaWorkflowsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push iga-workflows',
    [],
    deploymentTypes
  );
  program
    .description('Import iga-workflows.')
    .addOption(
      selectorOption(
        '-i, --workflow-id <id>',
        'Workflow id. Only import the workflow with this id. Cannot be used with -n.'
      ).conflicts(['workflowName'])
    )
    .addOption(
      selectorOption(
        '-n, --workflow-name <name>',
        'Workflow name. Only import the workflow with this name. Cannot be used with -i.',
        ['--name']
      ).conflicts(['workflowId'])
    )
    .addOption(
      new Option('--draft', 'Push as draft version instead of publishing.')
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the IGA workflows of ./config:\n` +
        c.command(
          `  $ frodo config push iga-workflows -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push iga-workflows -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      const getTokensIsSuccessful = await getTokens(
        false,
        true,
        deploymentTypes
      );
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      if (!state.getIsIGA()) {
        printMessage(
          'Command not supported for non-IGA cloud tenants',
          'error'
        );
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing IGA workflows.');
      const outcome = await configManagerImportIgaWorkflows(
        options.workflowName,
        options.draft,
        options.allowFailures,
        options.workflowId
      );
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
