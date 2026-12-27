import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportAuthzPolicies } from '../../../ops/configManager/FrConfigAuthzPoliciesOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push authz-policies');
  program
    .description('Import authorization policies.')
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the authorization policies of every realm folder of ./config:\n` +
        c.command(
          `  $ frodo config push authz-policies -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push authz-policies -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    );

  program.action(async (host, realm, user, password, options, command) => {
    command.handleDefaultArgsAndOpts(
      host,
      realm,
      user,
      password,
      options,
      command
    );

    const getTokensIsSuccessful = await getTokens();
    if (!getTokensIsSuccessful) {
      process.exitCode = 1;
      return;
    }
    printMessage(`Importing authorization policies...`);
    const outcome = await configManagerImportAuthzPolicies(
      options.allowFailures
    );
    if (!outcome) process.exitCode = 1;
  });

  return program;
}
