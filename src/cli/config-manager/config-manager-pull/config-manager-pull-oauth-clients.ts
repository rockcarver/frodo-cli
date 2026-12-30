import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { ownedObjectsHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportOAuth2Clients } from '../../../ops/configManager/FrConfigOAuth2ClientOps';
import {
  refusesFileWithoutRealm,
  refusesRootRealmOfCloud,
} from '../../../ops/configManager/RealmRefusal';
import {
  CLIENT_SECRET_PULL_SENTENCE,
  KEY_SET_PULL_SENTENCE,
} from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { refuseEmptySelector, selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config pull oauth-clients');

  program
    .summary('Export OAuth2 clients, one file per client.')
    .description(
      'Export the OAuth2 clients of all realms or of one realm to realms/<realm>/realm-config/agents/OAuth2Client/<id>.json, one file for each. The agents that "pull agents" handles are not pulled here.'
    )
    .addOption(
      selectorOption(
        '-i, --client-id <id>',
        'OAuth2 client id. If specified, pulls only that client. Needs a single realm (the realm argument). Cannot be used with --config-file.'
      ).conflicts(['configFile'])
    )
    .addOption(
      new Option(
        '--config-file <file>',
        `A JSON file that lists the OAuth2 clients to pull for each realm, with overrides. ex: "${s.oauthClientsConfigFile}". Without it, every OAuth2 client of every realm is pulled. The realm argument (or FRODO_REALM) narrows the pull, also with a file: the entries of the file for other realms are not used, and a file that lists nothing for the realm is refused. Cannot be used with -i.`
      )
        .argParser(refuseEmptySelector)
        .conflicts(['clientId'])
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Pull every OAuth2 client of every realm to realms/<realm>/realm-config/agents/OAuth2Client/<id>.json in the working directory:\n` +
        c.command(`  $ frodo config pull oauth-clients ${s.connId}\n`) +
        `  Pull the OAuth2 clients of one realm:\n` +
        c.command(
          `  $ frodo config pull oauth-clients ${s.connId} ${s.realm}\n`
        ) +
        `  Pull one OAuth2 client of a realm:\n` +
        c.command(
          `  $ frodo config pull oauth-clients -i ${s.oauth2ClientId} ${s.connId} ${s.realm}\n`
        ) +
        `  Pull the OAuth2 clients that ${s.oauthClientsConfigFile} lists, for the realms of the file:\n` +
        c.command(
          `  $ frodo config pull oauth-clients --config-file ${s.oauthClientsConfigFile} ${s.connId}\n`
        ) +
        `  Pull to a config directory other than the working directory:\n` +
        c.command(
          `  $ frodo config pull oauth-clients -D ./config ${s.connId}\n`
        ) +
        `  Succeed although some OAuth2 clients could not be pulled (the failures are still summarised):\n` +
        c.command(
          `  $ frodo config pull oauth-clients --config-file ${s.oauthClientsConfigFile} --allow-failures ${s.connId}\n`
        )
    )
    .addHelpText(
      'after',
      '\nWithout a config file, every OAuth2 client of every realm is pulled, or of the realm that is given. To pull one of them (-i), name the realm too. To pull only some of them, or to apply overrides, create a config file such as ' +
        `${s.oauthClientsConfigFile} and pass it with --config-file.\n` +
        `The config file is in the format of "pull agents", so that one file can serve them all: each command pulls the entries of its own types and skips the others with a warning that names the command that pulls them. "pull all" reads it from its config folder as oauth-clients.json. The config file is never changed.\n` +
        `Config file example:\n` +
        `------------  Example OAuth2 clients export config for ${s.oauthClientsConfigFile} file -----------\n` +
        '{\n' +
        '  "/": {},\n' +
        '  "alpha": {\n' +
        '    "OAuth2Client": [\n' +
        '      {\n' +
        '        "id": "my-policy-client",\n' +
        '        "overrides": {\n' +
        '          "userpassword": "${MY_CLIENT_SECRET}"\n' +
        '        }\n' +
        '      }\n' +
        '    ]\n' +
        '  },\n' +
        '  "bravo": {}\n' +
        '}\n' +
        '* -------------------------------------------------------------------------------------------- \n' +
        `${CLIENT_SECRET_PULL_SENTENCE} ${KEY_SET_PULL_SENTENCE}\n` +
        'The list of the clients of a realm is read page by page, and each page of files is written as it arrives; a page that cannot be read fails the command, also with --allow-failures.\n' +
        'An entry you write is a request: if the OAuth2 client does not exist, that entry fails with the text of the server, the other entries are still pulled, and the command exits with 1 unless --allow-failures is given.\n'
    )
    .addHelpText('after', ownedObjectsHelp('OAuth2 clients'))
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

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      const pulledFrom = realmOfRun(command, realm);
      if (
        options.configFile !== undefined &&
        (refusesRootRealmOfCloud(pulledFrom, 'OAuth2 clients') ||
          refusesFileWithoutRealm(options.configFile, pulledFrom))
      ) {
        process.exitCode = 1;
        return;
      }
      verboseMessage(
        options.clientId
          ? `Exporting OAuth2 client "${options.clientId}".`
          : 'Exporting OAuth2 clients.'
      );
      // the realm narrows the pull, also with a config file (see the operation).
      const outcome = await configManagerExportOAuth2Clients(
        options.configFile ?? null,
        options.allowFailures,
        undefined,
        pulledFrom,
        options.clientId
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
