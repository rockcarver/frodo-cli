import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  exportScopesToFile,
  exportScopesToFiles,
  exportScopeToFile,
} from '../../../ops/cloud/iga/IgaScopeOps';
import { printMessage, verboseMessage } from '../../../utils/Console.js';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga scope export',
    [],
    deploymentTypes
  );

  program
    .description('Export scopes.')
    .addOption(
      new Option(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n, -a, or -A.'
      ).conflicts(['scopeName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i, -a, or -A.'
      ).conflicts(['scopeId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Name of the export file. Cannot be used with -A. Defaults to <scope-id>.scope.json.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all scopes to a single file. Ignored with -i, -n, or -A.'
      ).conflicts(['scopeId', 'scopeName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all scopes as separate files <scope-id>.scope.json. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['scopeId', 'scopeName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Do not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName', 'all', 'allSeparate'],
      purpose: 'what to export',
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
        // --scope-id -i or --scope-name -n
        if (options.scopeId || options.scopeName) {
          verboseMessage(
            `Exporting scope "${options.scopeId || options.scopeName}"...`
          );
          const outcome = await exportScopeToFile(
            options.scopeId,
            options.scopeName,
            options.file,
            options.metadata
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage('Exporting all scopes to a single file...');
          const outcome = await exportScopesToFile(
            options.file,
            options.metadata
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage('Exporting all scopes to separate files...');
          const outcome = await exportScopesToFiles(
            options.metadata,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
