import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportScripts } from '../../../ops/configManager/FrConfigScriptOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { withOptionAlias } from '../../OptionAlias';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push scripts');

  program
    .description('Import scripts.')
    .addOption(
      selectorOption(
        '-i, --script-id <id>',
        'Script id, import only the specified script. Cannot be used with -n.'
      ).conflicts(['scriptName'])
    )
    .addOption(
      selectorOption(
        '-n, --script-name <name>',
        'Script name, import only the specified script. Cannot be used with -i.',
        ['--name']
      ).conflicts(['scriptId'])
    )
    .addOption(
      withOptionAlias(
        new Option(
          '--filename-filter <filenameFilter>',
          'Filename Filter (combine multiples using comma, use ~ prefix on entry for wildcard match).'
        ),
        ['--filenameFilter']
      )
    );

  program.addHelpText(
    'after',
    `Usage Examples:\n` +
      `  Push the scripts of the folder ./config using a connection profile:\n` +
      c.command(
        `  $ frodo config push scripts -D ./config ${s.connId} ${s.realm}\n`
      ) +
      `  Push scripts that name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the push refuses such a script):\n` +
      c.command(
        `  $ frodo config push scripts -D ./config --allow-unresolved-esv ${s.connId} ${s.realm}\n`
      )
  );

  program.multiOp().writesEsvPlaceholders();

  program.usesRealm();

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
    if (refusesRootRealmOfCloud(realmOfRun(command, realm), 'scripts')) {
      process.exitCode = 1;
      return;
    }
    verboseMessage('Importing scripts');
    const outcome = await configManagerImportScripts(
      realmOfRun(command, realm),
      options.scriptName,
      options.filenameFilter,
      options.allowFailures,
      options.scriptId
    );
    if (!outcome) process.exitCode = 1;
  });

  return program;
}
