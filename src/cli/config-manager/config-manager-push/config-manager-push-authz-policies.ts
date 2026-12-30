import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportAuthzPolicies } from '../../../ops/configManager/FrConfigAuthzPoliciesOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { PUSH_REALM_SENTENCE } from '../../../utils/configtree/RealmLimit';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push authz-policies');
  program
    .summary('Import authorization policies.')
    .description(`Import authorization policies.\n\n${PUSH_REALM_SENTENCE}`)
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the authorization policies of every realm folder of ./config:\n` +
        c.command(
          `  $ frodo config push authz-policies -D ./config ${s.connId}\n`
        ) +
        `  Push the authorization policies of one realm only:\n` +
        c.command(
          `  $ frodo config push authz-policies -D ./config ${s.connId} ${s.realm}\n`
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
      options.allowFailures,
      realmOfRun(command, realm)
    );
    if (!outcome) process.exitCode = 1;
  });

  return program;
}
