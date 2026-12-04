import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { deleteScope, deleteScopes } from '../../../ops/cloud/iga/IgaScopeOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../../utils/BulkDeleteGuard';
import { printMessage, verboseMessage } from '../../../utils/Console.js';
import { FrodoCommand } from '../../FrodoCommand';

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
      new Option(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n or -a.'
      ).conflicts(['scopeName', 'all'])
    )
    .addOption(
      new Option(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i or -a.'
      ).conflicts(['scopeId', 'all'])
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all scopes. Required with -a when there is no terminal.'
      )
    )
    .addOption(new Option('-a, --all', 'Delete all scopes. Ignored with -n.'))
    .requireOneOf({
      options: ['scopeId', 'scopeName', 'all'],
      purpose: 'which scopes',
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
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all scopes',
            yes: options.yes,
            dryRunAvailable: false,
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
          verboseMessage(
            `Deleting scope ${options.scopeId || options.scopeName}`
          );
          outcome = await deleteScope(options.scopeId, options.scopeName);
        } else if (
          options.all &&
          (await confirmBulkDelete({
            what: 'all scopes',
            yes: options.yes,
            dryRunAvailable: false,
          }))
        ) {
          verboseMessage(`Deleting scope all scopes...`);
          outcome = await deleteScopes(options.allowFailures);
        }
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
