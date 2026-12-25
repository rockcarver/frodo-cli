import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportCsp } from '../../../ops/configManager/FrConfigCspOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { refuseEmptySelector } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push csp',
    [],
    deploymentTypes
  );

  program
    .description('Import content security policy.')
    .addOption(
      // the option that this command declared before the selectors, kept as it
      // is, but an empty value never selects: it would write both policies
      new Option(
        '-n, --name <name>',
        'Policy name; import only the policy with the specified name.'
      ).argParser(refuseEmptySelector)
    )
    .description('Import content security policy.')
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the content security policy of the folder ./config using a connection profile:\n` +
        c.command(`  $ frodo config push csp -D ./config ${s.connId}\n`) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push csp -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      const getTokensIsSuccessful = await getTokens(
        false,
        true,
        deploymentTypes
      );
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing content security policy...');
      const outcome = await configManagerImportCsp(
        options.name,
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
