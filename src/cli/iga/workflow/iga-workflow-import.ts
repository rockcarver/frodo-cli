import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  importFirstWorkflowFromFile,
  importWorkflowFromFile,
  importWorkflowsFromFile,
  importWorkflowsFromFiles,
} from '../../../ops/cloud/iga/IgaWorkflowOps';
import { markNeverSaved } from '../../../utils/interactive/DefaultsStore';
import {
  printMessage,
  verboseMessage,
} from '../../../utils/terminal/Console.js';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga workflow import',
    [],
    deploymentTypes
  );

  program
    .description('Import workflows.')
    .addOption(
      new Option(
        '-i, --workflow-id <workflow-id>',
        'Workflow id. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the import file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all workflows from single file. Cannot be used with -i or -A.'
      ).conflicts(['workflowId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all workflows from separate files (*.workflow.json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['workflowId', 'file', 'all'])
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--no-deps',
          'Do not import any dependencies (email templates, request forms, events, etc.).'
        )
      )
    )
    .requireOneOf({
      options: ['workflowId', 'all', 'allSeparate', 'file'],
      purpose: 'what to import',
    })
    .multiOp()
    .action(
      // implement program logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        const isImportById = options.workflowId && options.file;
        const isImportAll = options.all && options.file;
        const isImportAllSeparate = options.allSeparate && !options.file;
        const isImportFirst = !!options.file;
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
        // import by id
        if (isImportById) {
          verboseMessage(`Importing workflow "${options.workflowId}"...`);
          const outcome = await importWorkflowFromFile(
            options.workflowId,
            options.file,
            {
              deps: options.deps,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (isImportAll) {
          verboseMessage(
            `Importing all workflows from a single file (${options.file})...`
          );
          const outcome = await importWorkflowsFromFile(
            options.file,
            {
              deps: options.deps,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (isImportAllSeparate) {
          verboseMessage(
            'Importing all workflows from separate files (*.workflow.json) in current directory...'
          );
          const outcome = await importWorkflowsFromFiles(
            {
              deps: options.deps,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // import first workflow from file
        else if (isImportFirst) {
          verboseMessage(
            `Importing first workflow from file "${options.file}"...`
          );
          const outcome = await importFirstWorkflowFromFile(options.file, {
            deps: options.deps,
          });
          if (!outcome) process.exitCode = 1;
        }
      }
      // end program logic inside action handler
    );

  return program;
}
