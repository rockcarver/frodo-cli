import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { ownedObjectsHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportSaml } from '../../../ops/configManager/FrConfigSamlOps';
import {
  refusesFileWithoutRealm,
  refusesRootRealmOfCloud,
} from '../../../ops/configManager/RealmRefusal';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { refuseEmptySelector, selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config pull saml');

  program
    .summary('Export saml.')
    .description(
      'Export saml.\n\nA secret of a provider is not written: the file has a variable ${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>} in its place, which the command names and push saml fills from the variable of that name. AM substitutes no reference to an ESV in a SAML provider, so none is written. The password of basic authentication of a remote provider that a secret label supplies is left out where the realm maps the label.'
    )
    .addOption(
      selectorOption(
        '-i, --entity-id <id>',
        'SAML provider entity id. If specified, pulls only that provider. Needs a single realm (the realm argument). Cannot be used with --cot-id or --config-file.'
      ).conflicts(['cotId', 'configFile'])
    )
    .addOption(
      selectorOption(
        '--cot-id <id>',
        'Circle of trust id. If specified, pulls only that circle of trust. Needs a single realm (the realm argument). Cannot be used with -i or --config-file.'
      ).conflicts(['entityId', 'configFile'])
    )
    .addOption(
      new Option(
        '--config-file <file>',
        'A JSON file that lists the SAML providers and circles of trust to pull, with replacements. Without it, every provider and every circle of trust of every realm is pulled. The realm argument (or FRODO_REALM) narrows the pull, also with a file: the entries of the file for other realms are not used, and a file that lists nothing for the realm is refused. Cannot be used with -i or --cot-id.'
      )
        .argParser(refuseEmptySelector)
        .conflicts(['entityId', 'cotId'])
    )
    .addHelpText(
      'after',
      'HELP MESSAGE:\n' +
        'Without a config file, every SAML provider and every circle of trust of every realm is pulled, or of the realm that is given. To pull one provider (-i) or one circle of trust (--cot-id), name the realm too. To pull only some of them, or to replace values, create a config file such as saml.json and pass it with --config-file.\n' +
        `Example command: frodo config pull saml --config-file saml.json -D ../testDir ${s.connId}\n\n` +
        `Config file example:\n` +
        '-----------------------  Example SAML export config for saml.json file ------------------------\n' +
        '{\n' +
        ' "alpha": {\n' +
        '   "samlProviders": [\n' +
        '     {\n' +
        '       "entityId": "urn:federation:MicrosoftOnline",\n' +
        '       "fileName": "microsoftOnline"\n' +
        '     },\n' +
        '     {\n' +
        '       "entityId": "iSPAzure",\n' +
        '       "replacements": [\n' +
        '         {\n' +
        `         "search": "${s.amBaseUrl}",\n` +
        '         "replacement": "${TENANT_BASE_URL}"\n' +
        '         }\n' +
        '       ]\n' +
        '     }\n' +
        '   ],\n' +
        '   "circlesOfTrust": ["AzureCOT", "affiliation-test"]\n' +
        ' }\n' +
        '}\n' +
        '* -------------------------------------------------------------------------------------------- \n'
    )
    .addHelpText('after', ownedObjectsHelp('SAML providers'))
    .multiOp()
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

      if (await getTokens()) {
        const pulledFrom = realmOfRun(command, realm);
        if (
          options.configFile !== undefined &&
          (refusesRootRealmOfCloud(
            pulledFrom,
            'SAML providers and circles of trust'
          ) ||
            refusesFileWithoutRealm(options.configFile, pulledFrom))
        ) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          options.entityId
            ? `Exporting SAML provider "${options.entityId}".`
            : options.cotId
              ? `Exporting circle of trust "${options.cotId}".`
              : 'Exporting config entity saml'
        );
        // the realm narrows the pull, also with a config file (see the operation).
        const outcome = await configManagerExportSaml(
          options.configFile ?? null,
          options.allowFailures,
          undefined,
          pulledFrom,
          options.entityId,
          options.cotId
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
