import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportVariables } from '../../../ops/configManager/FrConfigVariableOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push variables',
    [],
    deploymentTypes
  );
  program
    .description('Import variables.')
    .addOption(
      selectorOption(
        '-i, --variable-id <id>',
        'Variable id; import only the specified variable (the id that a file holds). If omitted, all variables are imported.',
        ['-n', '--name']
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push every variable of the folder ./config using a connection profile, taking the values of the placeholders from a file:\n` +
        c.command(
          `  $ frodo config push variables -D ./config --env-file ${s.esvVariablesEnvFile} ${s.connId}\n`
        ) +
        `  Push one variable, giving its value on the command line:\n` +
        c.command(
          `  $ frodo config push variables -D ./config -i ${s.esvVariableId} -E ${s.esvVariableSetting} ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push variables -D ./config --env-file ${s.esvVariablesEnvFile} --allow-unresolved-esv ${s.connId}\n`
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
      verboseMessage('Importing variables');
      const outcome = await configManagerImportVariables(
        options.variableId,
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
