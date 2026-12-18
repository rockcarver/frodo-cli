import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  exportScopesToFile,
  exportScopesToFiles,
  exportScopeToFile,
} from '../../../ops/cloud/iga/IgaScopeOps';
import c from '../../../utils/terminal/ColorTheme';
import {
  printMessage,
  verboseMessage,
} from '../../../utils/terminal/Console.js';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';
import { checkScopeSelectors } from './ScopeSelectors';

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
      selectorOption(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n, -a, or -A.'
      ).conflicts(['scopeName', 'all', 'allSeparate'])
    )
    .addOption(
      selectorOption(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i, -a, or -A.'
      ).conflicts(['scopeId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Name of the export file. Cannot be used with -A. Defaults to <scope-id>.scope.json with -i, <scope-name>.scope.json with -n, and allScopes.scope.json with -a.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all scopes to a single file. Cannot be used with -i, -n, or -A.'
      ).conflicts(['scopeId', 'scopeName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all scopes as separate files <scope-name>.scope.json. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['scopeId', 'scopeName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Do not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '-M, --modified-properties',
        'Include modified properties in export (e.g. lastModifiedDate, lastModifiedBy, createdBy, creationDate, etc.)'
      ).default(false, 'false')
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName', 'all', 'allSeparate'],
      purpose: 'what to export',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export the scope with the id '${s.scopeId}' to a file and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga scope export -i ${s.scopeId} -f ${s.scopeFile} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Export the scope named '${s.scopeName}' to a file named after the scope, using a connection profile:\n` +
        c.command(
          `  $ frodo iga scope export -n '${s.scopeName}' ${s.connId}\n`
        ) +
        `  Export all scopes to one file without metadata:\n` +
        c.command(
          `  $ frodo iga scope export -a -f ${s.allScopesFile} -N ${s.connId}\n`
        ) +
        `  Export all scopes as separate files <scope-name>.scope.json into a directory:\n` +
        c.command(
          `  $ frodo iga scope export -A -D ${s.scopesDirectory} ${s.connId}\n`
        )
    )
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
        // a blank id or name must not be sent to the tenant
        if (!checkScopeSelectors(options)) {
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
        // --scope-id -i or --scope-name -n
        if (options.scopeId || options.scopeName) {
          verboseMessage(
            `Exporting scope "${options.scopeId || options.scopeName}"...`
          );
          const outcome = await exportScopeToFile(
            options.scopeId,
            options.scopeName,
            options.file,
            options.metadata,
            options.modifiedProperties
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage('Exporting all scopes to a single file...');
          const outcome = await exportScopesToFile(
            options.file,
            options.metadata,
            options.modifiedProperties
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage('Exporting all scopes to separate files...');
          const outcome = await exportScopesToFiles(
            options.metadata,
            options.allowFailures,
            options.modifiedProperties
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
