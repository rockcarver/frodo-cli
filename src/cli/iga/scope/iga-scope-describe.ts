import { frodo, state } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { describeScope } from '../../../ops/cloud/iga/IgaScopeOps';
import c from '../../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';
import { checkScopeSelectors } from './ScopeSelectors';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga scope describe',
    [],
    deploymentTypes
  );
  program
    .description('Describe scopes.')
    .addOption(
      selectorOption(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n.'
      ).conflicts(['scopeName'])
    )
    .addOption(
      selectorOption(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i.'
      ).conflicts(['scopeId'])
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName'],
      purpose: 'which scope',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe the scope with the id '${s.scopeId}' and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga scope describe -i ${s.scopeId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Describe the scope named '${s.scopeName}' using a connection profile:\n` +
        c.command(
          `  $ frodo iga scope describe -n '${s.scopeName}' ${s.connId}\n`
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
      verboseMessage(
        `Describing scope ${options.scopeId || options.scopeName}...`
      );
      const outcome = await describeScope(options.scopeId, options.scopeName);
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
