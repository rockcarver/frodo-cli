import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  deleteScope,
  deleteScopes,
  previewScopeDelete,
  printScopePlan,
} from '../../../ops/cloud/iga/IgaScopeOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../../utils/BulkDeleteGuard';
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
    'frodo iga scope delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete scopes.')
    .addOption(
      selectorOption(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n or -a.'
      ).conflicts(['scopeName', 'all'])
    )
    .addOption(
      selectorOption(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i or -a.'
      ).conflicts(['scopeId', 'all'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which scopes would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all scopes. Required with -a when there is no terminal.'
      )
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all scopes. Cannot be used with -i or -n.'
      ).conflicts(['scopeId', 'scopeName'])
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName', 'all'],
      purpose: 'which scopes',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete the scope with the id '${s.scopeId}' and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga scope delete -i ${s.scopeId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Delete the scope named '${s.scopeName}' using a connection profile:\n` +
        c.command(
          `  $ frodo iga scope delete -n '${s.scopeName}' ${s.connId}\n`
        ) +
        `  Show which scope would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo iga scope delete -n '${s.scopeName}' -d ${s.connId}\n`
        ) +
        `  Show which scopes a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo iga scope delete -a -d ${s.connId}\n`) +
        `  Delete all scopes without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo iga scope delete -a -y ${s.connId}\n`)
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
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all scopes',
            yes: options.yes,
            dryRun: options.dryRun,
            dryRunAvailable: true,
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
        let outcome = false;
        if (options.scopeId || options.scopeName) {
          if (options.dryRun) {
            // a preview reads the scope and deletes nothing; a scope that is
            // not there fails it, as it fails the delete
            outcome = await previewScopeDelete(
              options.scopeId,
              options.scopeName
            );
          } else {
            verboseMessage(
              `Deleting scope ${options.scopeId || options.scopeName}`
            );
            outcome = await deleteScope(options.scopeId, options.scopeName);
          }
        } else if (
          options.all &&
          (await confirmBulkDelete({
            what: 'all scopes',
            yes: options.yes,
            dryRun: options.dryRun,
            dryRunAvailable: true,
            showPlan: () => printScopePlan(),
          }))
        ) {
          verboseMessage(
            options.dryRun
              ? 'Showing which scopes would be deleted...'
              : 'Deleting all scopes...'
          );
          outcome = await deleteScopes(options.allowFailures, options.dryRun);
        }
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
