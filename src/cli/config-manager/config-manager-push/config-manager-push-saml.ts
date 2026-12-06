import { configManagerImportSaml } from '../../../configManagerOps/FrConfigSamlOps';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { verboseMessage } from '../../../utils/Console';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push saml');
  program
    .description('Import saml configuration.')
    .addOption(
      selectorOption(
        '-i, --entity-id <id>',
        'The entityId of a single SAML entity to import.',
        ['-n', '--name']
      )
    )
    .addHelpText('after', ownedObjectsPushHelp('SAML providers'))
    .multiOp()
    .writesScriptText()
    .usesRealm()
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
