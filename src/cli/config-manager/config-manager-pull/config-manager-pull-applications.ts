import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { configManagerExportApplications } from '../../../ops/ApplicationConfigOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import {
  APPLICATION_KEY_SET_PULL_SENTENCE,
  CLIENT_WITHOUT_SECRET_SENTENCE,
} from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config pull apps',
    [],
    deploymentTypes
  );

  program
    .summary(
      'Export applications, one folder per application with the objects it owns.'
    )
    .description(
      'Export applications: one folder realms/<realm>/applications/<name>/ for each, with the application and the objects it owns (the OAuth2 client, the SAML providers, the connector and its mappings). The scripts and circles of trust that an application uses are exported where "pull scripts" and "pull saml" export them. In the place of each encrypted value of a connector, and of each text at or below a member named secret, password, sharedKey, clientSecret, apiKey, accessToken, bindPassword, keyStorePassword, ldapPassword, privateKey, token, proxyPassword, httpProxyPassword, trustStorePassword, alternateKeyStorePassword, clientCertPassword, domainConnectPassword, keyPassword, passphrase, credentials, customSensitiveConfiguration, secretKey, secretAccessKey, refreshToken, authToken, bearerToken, oauthClientSecret, oauthRefreshToken, adminApiKey, aicClientPrivateKey, jwtKey, jwtPem or toolsInventoryUrl in the configuration properties of a connector (there also key), a reference to an ESV is written, as "pull connectors" writes it; a boolean, null, an empty text and a reference without a default stay in the file as they are, and a number there is an error, with no file for what holds it. A secret of a SAML provider is written as a variable, ${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>}, as "pull saml" writes it, because AM substitutes no reference to an ESV in a SAML provider; the password of basic authentication of a remote provider that a secret label supplies is left out where the realm maps the label. Any other secret of the application or of its OAuth2 client is written as a variable, ${APPLICATIONS_<REALM>_<NAME>_...}, and a warning names it. The secret of the OAuth2 client of a confidential application is the placeholder ${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET} (the realm and the client id in upper case; a checksum ends it when the id holds anything but letters, digits and hyphens, the realm anything but letters and digits, or it would be longer than 100 characters). ' +
        CLIENT_WITHOUT_SECRET_SENTENCE +
        ' Members, owners and roles of an application, and the glossary values and request forms of Identity Governance tenants, are not exported. ' +
        APPLICATION_KEY_SET_PULL_SENTENCE
    )
    .addOption(
      selectorOption(
        '-i, --app-id <id>',
        'Application id. If specified, pulls only the application with the given id. Needs a single realm. Cannot be used with -n.'
      ).conflicts(['appName'])
    )
    .addOption(
      selectorOption(
        '-n, --app-name <name>',
        'Application name. If specified, pulls only the application with the given name. Needs a single realm. Cannot be used with -i.',
        ['--name']
      ).conflicts(['appId'])
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Pull all applications of all realms to realms/<realm>/applications/<name>/:\n` +
        c.command(`  $ frodo config pull apps ${s.connId}\n`) +
        `  Pull all applications of one realm:\n` +
        c.command(`  $ frodo config pull apps ${s.connId} ${s.realm}\n`) +
        `  Pull one application of a realm:\n` +
        c.command(
          `  $ frodo config pull apps -n "${s.pullApplicationName}" ${s.connId} ${s.realm}\n`
        )
    )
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

      if (await getTokens(false, true, deploymentTypes)) {
        const selected = options.appId ?? options.appName;
        verboseMessage(
          selected
            ? `Exporting application "${selected}".`
            : 'Exporting applications.'
        );
        const outcome = await configManagerExportApplications(
          options.appName,
          realmOfRun(command, realm),
          false,
          options.allowFailures,
          undefined,
          options.appId
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
