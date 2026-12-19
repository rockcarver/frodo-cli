import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  importFirstScopeFromFile,
  importScopeFromFile,
  importScopesFromFile,
  importScopesFromFiles,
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
    'frodo iga scope import',
    [],
    deploymentTypes
  );

  program
    .description('Import scopes.')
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
        '-f, --file <file>',
        'Name of the import file. Required with -i, -n and -a. Used alone, it imports the first scope of the file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all scopes from a single file. Cannot be used with -i, -n, or -A.'
      ).conflicts(['scopeId', 'scopeName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all scopes from separate files (*.scope.json) in the current directory. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['scopeId', 'scopeName', 'file', 'all'])
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName', 'file', 'all', 'allSeparate'],
      purpose: 'what to import',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import the scope with the id '${s.scopeId}' from a file and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga scope import -i ${s.scopeId} -f ${s.scopeFile} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Import the scope named '${s.scopeName}' from a file using a connection profile:\n` +
        c.command(
          `  $ frodo iga scope import -n '${s.scopeName}' -f ${s.allScopesFile} ${s.connId}\n`
        ) +
        `  Import the first scope of a file:\n` +
        c.command(
          `  $ frodo iga scope import -f ${s.scopeFile} ${s.connId}\n`
        ) +
        `  Import all scopes from one file:\n` +
        c.command(
          `  $ frodo iga scope import -a -f ${s.allScopesFile} ${s.connId}\n`
        ) +
        `  Import all scopes from the separate files *.scope.json of a directory:\n` +
        c.command(
          `  $ frodo iga scope import -A -D ${s.scopesDirectory} ${s.connId}\n`
        )
    )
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
        // a blank id or name must not be sent to the tenant
        if (!checkScopeSelectors(options)) {
          process.exitCode = 1;
          return;
        }
        if (
          (options.scopeId || options.scopeName || options.all) &&
          !options.file
        ) {
          printMessage(
            '-f, --file required with -i, --scope-id, -n, --scope-name, -a, and --all flags',
            'error'
          );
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
        // import by id/name
        if (options.scopeId || options.scopeName) {
          verboseMessage(
            `Importing scope "${options.scopeId || options.scopeName}"...`
          );
          const outcome = await importScopeFromFile(
            options.file,
            options.scopeId,
            options.scopeName
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage(
            `Importing all scopes from a single file (${options.file})...`
          );
          const outcome = await importScopesFromFile(
            options.file,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage(
            'Importing all scopes from separate files (*.scope.json) in current directory...'
          );
          const outcome = await importScopesFromFiles(options.allowFailures);
          if (!outcome) process.exitCode = 1;
        }
        // import first scope from file
        else if (options.file) {
          verboseMessage(
            `Importing first scope from file "${options.file}"...`
          );
          const outcome = await importFirstScopeFromFile(options.file);
          if (!outcome) process.exitCode = 1;
        }
      }
      // end program logic inside action handler
    );

  return program;
}
