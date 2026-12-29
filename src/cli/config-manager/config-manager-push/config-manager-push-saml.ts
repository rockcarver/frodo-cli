import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportSaml } from '../../../ops/configManager/FrConfigSamlOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push saml');
  program
    .summary('Import saml configuration.')
    .description(
      'Import saml configuration.\n\nA secret of a provider is filled from the variable that its file holds (a pull writes ${SAML_PROVIDERS_...}). A reference to an ESV at a secret is refused, as written or as a placeholder filled it, and nothing is sent for that provider, also with --allow-unresolved-esv: AM substitutes no reference to an ESV in a SAML provider.'
    )
    .addOption(
      selectorOption(
        '-i, --entity-id <id>',
        'The entityId of a single SAML entity to import. Of the circles of trust only the ones that list it are imported.',
        ['-n', '--name']
      )
    )
    .addHelpText('after', ownedObjectsPushHelp('SAML providers'))
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the SAML providers and circles of trust of the folder ./config to every realm that has a folder of SAML configuration there:\n` +
        c.command(`  $ frodo config push saml -D ./config ${s.connId}\n`) +
        `  Push only the provider with the entity id iSPAzure, and the circles of trust of the realm ${s.realm} that list it:\n` +
        c.command(
          `  $ frodo config push saml -D ./config -i iSPAzure ${s.connId} ${s.realm}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push saml -D ./config --allow-unresolved-esv ${s.connId}\n`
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
      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      if (
        refusesRootRealmOfCloud(
          realmOfRun(command, realm),
          'SAML providers and circles of trust'
        )
      ) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing SAML configuration.');
      const outcome = await configManagerImportSaml(
        realmOfRun(command, realm),
        options.entityId,
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
