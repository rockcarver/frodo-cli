import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  deleteWorkflow,
  deleteWorkflows,
  previewDeleteWorkflow,
  previewDeleteWorkflows,
} from '../../../ops/cloud/iga/IgaWorkflowOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../../utils/operation/PlanHeading';
import {
  printMessage,
  verboseMessage,
} from '../../../utils/terminal/Console.js';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga workflow delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete workflows.')
    .addOption(
      new Option(
        '-i, --workflow-id <workflow-id>',
        'Workflow id. By default, deletes both draft and published unless --draft-only or -p are used exclusively. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(new Option('--draft-only', 'Delete only the draft workflow(s).'))
    .addOption(
      new Option(
        '-p, --published-only',
        'Delete only the published workflow(s).'
      )
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all workflows. By default, deletes both draft and published unless --draft-only or -p are used exclusively. Cannot be used with -i.'
      ).conflicts(['workflowId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which workflows would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all workflows. Required with -a when there is no terminal.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Force delete workflow(s), even if they are associated with request types.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({
      options: ['workflowId', 'all'],
      purpose: 'which workflows',
    })
    .multiOp()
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
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all workflows',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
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
        // delete by id
        if (options.workflowId && options.dryRun) {
          if (
            !(await previewDeleteWorkflow(
              options.workflowId,
              options.draftOnly,
              options.publishedOnly
            ))
          )
            process.exitCode = 1;
        } else if (options.workflowId) {
          verboseMessage('Deleting workflow...');
          const outcome = await deleteWorkflow(
            options.workflowId,
            options.draftOnly,
            options.publishedOnly,
            options.force
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what: 'all workflows',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(() =>
                previewDeleteWorkflows(options.draftOnly, options.publishedOnly)
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            if (
              !(await previewDeleteWorkflows(
                options.draftOnly,
                options.publishedOnly,
                options.allowFailures
              ))
            )
              process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all workflows...');
          const outcome = await deleteWorkflows(
            options.draftOnly,
            options.publishedOnly,
            options.force,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
