import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { describeScope } from '../../../ops/cloud/iga/IgaScopeOps';
import { printMessage, verboseMessage } from '../../../utils/Console';
import { FrodoCommand } from '../../FrodoCommand';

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
      new Option(
        '-i, --scope-id <scope-id>',
        'Scope id. Cannot be used with -n.'
      ).conflicts(['scopeName'])
    )
    .addOption(
      new Option(
        '-n, --scope-name <scope-name>',
        'Scope name. Cannot be used with -i.'
      ).conflicts(['scopeId'])
    )
    .requireOneOf({
      options: ['scopeId', 'scopeName'],
      purpose: 'which scope',
    })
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
      verboseMessage(
        `Describing scope ${options.scopeId || options.scopeName}...`
      );
      const outcome = await describeScope(options.scopeId, options.scopeName);
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
