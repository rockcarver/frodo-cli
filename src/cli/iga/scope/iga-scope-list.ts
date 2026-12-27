import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { listScopes } from '../../../ops/cloud/iga/IgaScopeOps';
import c from '../../../utils/terminal/ColorTheme';
import {
  printMessage,
  verboseMessage,
} from '../../../utils/terminal/Console.js';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand('frodo iga scope list', [], deploymentTypes);

  program
    .description('List scopes.')
    .addOption(
      new Option('-l, --long', 'Long with all fields.').default(false, 'false')
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the names of all scopes and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga scope list ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  List all scopes with all fields using a connection profile:\n` +
        c.command(`  $ frodo iga scope list -l ${s.connId}\n`)
    )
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
        verboseMessage(`Listing scopes ...`);
        const outcome = await listScopes(options.long);
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
