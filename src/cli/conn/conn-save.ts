import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  addExistingServiceAccount,
  findAliasConflict,
  findSavedProvisioning,
  findSavedServiceAccountScopes,
  headerOverridesToRemove,
  parseHeaderOverrides,
  savedScopeChangeLine,
} from '../../ops/ConnectionProfileOps.js';
import { allowCredentialStorage } from '../../ops/CredentialStorageOps';
import { provisionCreds } from '../../ops/LogOps';
import { markSecret } from '../../utils/interactive/SecretOptions';
import c from '../../utils/terminal/ColorTheme';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import {
  allowLocalMasterKeyOption,
  FrodoCommand,
  preferredCredentialOption,
  SecretOption,
} from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { addNewServiceAccount, saveConnectionProfile } = frodo.conn;

export default function setup() {
  const program = new FrodoCommand('frodo conn save', ['realm']);

  program
    .withAlias('add')
    .description('Save connection profiles.')
    .addOption(
      new Option(
        '--no-sa',
        'Do not create and add service account. Cannot be used with --sa-id or --sa-jwk-file.'
      ).conflicts(['saId', 'saJwkFile'])
    )
    .addOption(
      new Option(
        '--log-api-key <key>',
        'Log API key. If specified, must also include --log-api-secret. Cannot be used with --no-log-api.'
      ).conflicts(['logApi'])
    )
    .addOption(
      new SecretOption(
        '--log-api-secret [secret]',
        'Log API secret. If specified, must also include --log-api-key. Cannot be used with --no-log-api.'
      ).conflicts(['logApi'])
    )
    .addOption(
      new Option(
        '--no-log-api',
        'Do not create and add log API key and secret. Cannot be used with --log-api-key or --log-api-secret.'
      ).conflicts(['logApiKey', 'logApiSecret'])
    )
    .addOption(new Option('--no-validate', 'Do not validate connection.'))
    .addOption(
      new Option(
        '--authentication-service <service>',
        'Name of the authentication service/tree to use.'
      )
    )
    .addOption(
      markSecret(
        new Option(
          '--authentication-header-overrides <headers>',
          `Map of headers: '{"host":"am.example.com:8081"}'. These headers are sent with all requests and can be used to override default behavior, for example to set a custom host header for Proxy Connect-protected PingOne Advanced Identity Cloud environments. The values are secrets: they are stored encrypted in the connection profile and masked wherever the command is shown. '{}' removes the saved ones.`
        )
      )
    )
    .addOption(
      markSecret(
        new Option(
          '--configuration-header-overrides <headers>',
          `Map of headers: '{"X-Configuration-Type":"mutable"}'. These headers are sent with all configuration requests and can be used to override default behavior, for example to set a custom configuration header for mutable PingOne Advanced Identity Cloud environments. The values are secrets: they are stored encrypted in the connection profile and masked wherever the command is shown. '{}' removes the saved ones.`
        )
      )
    )
    .addOption(
      new Option('--alias <name>', 'Alias name for this connection profile.')
    )
    .addOption(preferredCredentialOption)
    .addOption(allowLocalMasterKeyOption)
    .addOption(
      new Option(
        '--preferred-device-flow',
        'Only meaningful with --preferred-credential browser: persist a preference for the OAuth2 Device Authorization Grant over the default loopback-redirect flow, so later implicit commands against this host use it without repeating --device.'
      )
    )
    .addOption(
      new Option(
        '--no-preferred-device-flow',
        'Explicitly persist a preference against device flow (loopback-redirect instead). Omit both flags to leave any existing preference untouched.'
      )
    )
    .addHelpText(
      'after',
      `Saving a saved connection again picks up scopes that were granted to its service account since it was saved: ` +
        `frodo conn save <host or alias>.\n` +
        `The service account then signs in and asks for all its default scopes, not only for the saved ones. It does not ` +
        `sign in with --no-validate, with a user name and password, or when the profile prefers another credential ` +
        `(--credential svcacct makes it sign in): the saved scopes then stay as they are, and the command says so.\n\n` +
        `Storing credentials: a PingOne Advanced Identity Cloud environment other than development or other (sandbox, demo), and one ` +
        `that cannot be determined, as with --no-validate of a new connection, does not save a password, a service account ` +
        `key, a log API key or an Amster key while the master key is a file on this computer. Nothing is then saved or ` +
        `created in the tenant. Give the key in FRODO_MASTER_KEY or in a memory file system, with no copy of it on the ` +
        `disk, sign in with 'frodo login --browser --save', or add --allow-local-master-key. A browser session reaches only AM, IDM, ESVs and monitoring; with --device it cannot reach AM either.\n\n` +
        `Usage Examples:\n` +
        `  Create a connection profile with a new log API key and secret and a new service account:\n` +
        c.command(
          `  $ frodo conn save ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        ) +
        `  Create a connection profile using Amster private key credentials (PingAM classic deployments only):\n` +
        c.command(
          `  $ frodo conn save --private-key ${s.amsterPrivateKey} ${s.amClassicBaseUrl}\n`
        ) +
        `  Create a connection profile with a new log API key and secret and a new service account and set an alias:\n` +
        c.command(
          `  $ frodo conn save --alias ${s.alias} ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        ) +
        `  Save an existing service account to an existing or new connection profile:\n` +
        c.command(
          `  $ frodo conn save --sa-id ${s.saId} --sa-jwk-file ${s.saJwkFile} ${s.amBaseUrl}\n`
        ) +
        `  Save an existing service account to an existing or new connection profile and set an alias:\n` +
        c.command(
          `  $ frodo conn save --alias ${s.alias} --sa-id ${s.saId} --sa-jwk-file ${s.saJwkFile} ${s.amBaseUrl}\n`
        ) +
        `  Save an existing service account to an existing connection profile (partial host URL only updates an existing profile):\n` +
        c.command(
          `  $ frodo conn save --sa-id ${s.saId} --sa-jwk-file ${s.saJwkFile} ${s.connId}\n`
        ) +
        `  Save a connection profile for a Proxy Connect-protected PingOne Advanced Identity Cloud environment:\n` +
        c.command(
          `  $ frodo conn save --authentication-header-overrides '{"MY-SECRET-HEADER": "proxyconnect secret header value"}' ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        ) +
        `  Update an existing connection profile with a custom header override for a freshly Proxy Connect-protected PingOne Advanced Identity Cloud environment:\n` +
        c.command(
          `  $ frodo conn save --authentication-header-overrides '{"MY-SECRET-HEADER": "proxyconnect secret header value"}' ${s.connId}\n`
        ) +
        `  Save a connection profile for a mutable PingOne Advanced Identity Cloud environment:\n` +
        c.command(
          `  $ frodo conn save --configuration-header-overrides '{"X-Configuration-Type": "mutable"}' ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        ) +
        `  Update an existing connection profile with a configuration header override for a freshly mutable PingOne Advanced Identity Cloud environment:\n` +
        c.command(
          `  $ frodo conn save --configuration-header-overrides '{"X-Configuration-Type": "mutable"}' ${s.connId}\n`
        ) +
        `  Update an existing connection profile to use Amster private key credentials with a custom Amster journey (PingAM classic deployments only):\n` +
        c.command(
          `  $ frodo conn save --private-key ${s.amsterPrivateKey} --authentication-service ${s.customAmsterService} ${s.classicConnId}\n`
        ) +
        `  Update an existing connection profile (with both a service account and a username/password already saved) to prefer the plain user by default:\n` +
        c.command(
          `  $ frodo conn save --preferred-credential user ${s.connId}\n`
        )
    )
    .action(
      // implement command logic inside action handler
      async (host, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          user,
          password,
          options,
          command
        );
        // Refuse a taken alias now: the service account and the log API key
        // are created in the tenant before the profile is saved, so a failed
        // save would leave them behind.
        const aliasOwner = findAliasConflict(host, options.alias);
        if (aliasOwner) {
          printMessage(
            `Alias '${options.alias}' is already in use by connection profile '${aliasOwner}'. Please use a unique alias.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        state.setLogApiKey(options.logApiKey);
        state.setLogApiSecret(options.logApiSecret);
        if (options.authenticationService) {
          state.setAuthenticationService(options.authenticationService);
        }
        if (options.authenticationHeaderOverrides) {
          state.setAuthenticationHeaderOverrides(
            parseHeaderOverrides(
              options.authenticationHeaderOverrides,
              '--authentication-header-overrides'
            )
          );
        }
        if (options.configurationHeaderOverrides) {
          state.setConfigurationHeaderOverrides(
            parseHeaderOverrides(
              options.configurationHeaderOverrides,
              '--configuration-header-overrides'
            )
          );
        }
        if (options.preferredCredential) {
          state.setPreferredCredential(options.preferredCredential);
        }
        // Tri-state: --preferred-device-flow sets true, --no-preferred-device-flow
        // sets false, neither leaves options.preferredDeviceFlow undefined
        // (and any existing saved preference untouched).
        if (options.preferredDeviceFlow !== undefined) {
          state.setPreferredDeviceFlow(options.preferredDeviceFlow);
        }
        const needAmsterLogin = !!options.privateKey;
        // A saved profile keeps the service account and the log API key it
        // has. Its state is only loaded by some login paths, so ask the saved
        // profile too: creating them again would replace them and leave the
        // old ones behind in the tenant.
        const saved = findSavedProvisioning(host);
        const needSa =
          options.sa &&
          !state.getServiceAccountId() &&
          !state.getServiceAccountJwk() &&
          !saved.serviceAccount;
        const needLogApiKey =
          options.logApi &&
          !state.getLogApiKey() &&
          !state.getLogApiSecret() &&
          !saved.logApiKey &&
          needSa;
        if (saved.serviceAccount && options.sa) {
          verboseMessage(
            `The saved profile already has a service account, so none is created.`
          );
        }
        const forceLoginAsUser = !needAmsterLogin && (needSa || needLogApiKey);
        // A saved service account login asks for the scopes that were saved, so
        // a scope granted since would never be asked for. Saving is the moment
        // to ask for the whole default list again. What the profile holds now
        // is read before the login, which may save it already.
        const scopesBefore = findSavedServiceAccountScopes(host);
        if (options.validate) state.setRenewServiceAccountScopes(true);
        if (
          (options.validate && (await getTokens(forceLoginAsUser))) ||
          !options.validate
        ) {
          verboseMessage(
            `Saving connection profile for tenant ${state.getHost()}...`
          );
          if (options.alias) {
            state.setAlias(options.alias);
          }
          // if cloud deployment add service account. Every Identity Cloud
          // tenant supports service accounts, so there is no feature check
          // that could skip this step silently: a tenant or a login that
          // cannot create one fails with the real error below, and
          // --no-sa opts out.
          const cloud =
            options.validate &&
            state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY;
          if (cloud && options.sa && options.saId && options.saJwkFile) {
            // validate and add existing service account
            verboseMessage(`Validating and adding service account...`);
            if (
              await addExistingServiceAccount(
                options.saId,
                options.saJwkFile,
                options.validate
              )
            ) {
              printMessage(
                `Validated and added service account with id ${options.saId} to profile.`
              );
            } else {
              // The user asked for this service account and the tenant
              // refused it. addExistingServiceAccount() has printed why; the
              // login options already put the id and the key in the state,
              // so saving now would store the rejected key (cli#1262).
              process.exitCode = 1;
              return;
            }
          }
          // add existing service account without validation
          else if (
            !options.validate &&
            options.saId &&
            options.saJwkFile &&
            options.sa
          ) {
            if (
              !(await addExistingServiceAccount(
                options.saId,
                options.saJwkFile,
                options.validate
              ))
            ) {
              // the key file cannot be read: no profile with half a service
              // account (cli#1262); the function has printed why
              process.exitCode = 1;
              return;
            }
          }
          const createSa =
            cloud && options.sa && needSa && !state.getServiceAccountId();
          // what this save would store is judged before anything is made in the tenant
          if (
            !(await allowCredentialStorage(host || state.getHost(), {
              adding: [
                ...(createSa ? ['svcacct' as const] : []),
                ...(cloud && needLogApiKey ? ['logApi' as const] : []),
              ],
              allowLocalMasterKey: options.allowLocalMasterKey,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          // add new service account if none already exists in the profile
          if (createSa) {
            try {
              verboseMessage(`Creating service account...`);
              const sa = await addNewServiceAccount();
              printMessage(
                `Created and added service account ${sa.name} with id ${sa._id} to profile.`
              );
            } catch (error) {
              printError(error);
              process.exitCode = 1;
            }
          }
          // if cloud deployment add log api key and secret
          if (cloud && needLogApiKey) {
            // A log API key and secret from --log-api-key and --log-api-secret
            // are in the state already (see above) and are saved with the
            // profile as they are, so needLogApiKey is false for them. What
            // is left is to create a pair when the profile has none.
            if (!state.getLogApiKey()) {
              try {
                const creds = await provisionCreds();
                if (creds) {
                  state.setLogApiKey(creds.api_key_id as string);
                  state.setLogApiSecret(creds.api_key_secret as string);
                  printMessage(
                    `Created log API key ${creds.api_key_id} and secret.`
                  );
                } else {
                  // provisionCreds() has printed the error already
                  printMessage(
                    'No log API key was created, see the error above.',
                    'error'
                  );
                  process.exitCode = 1;
                }
              } catch (error) {
                printError(error);
                process.exitCode = 1;
              }
            }
          }
          // add existing log api key and secret without validation
          // storing log API key and secret in the connection profile is happening default, therefore no code required here
          try {
            await saveConnectionProfile(host, {
              removeHeaderOverrides: headerOverridesToRemove(options),
            });
            printMessage(`Saved connection profile ${state.getHost()}`);
            const scopeChange = savedScopeChangeLine(
              scopesBefore,
              findSavedServiceAccountScopes(state.getHost())
            );
            if (scopeChange) printMessage(scopeChange, 'info');
            // The library turns the setting off when the service account has
            // signed in: a saved list that was not asked anew is said.
            if (scopesBefore && !options.validate) {
              printMessage(
                '--no-validate signs in with nothing, so the saved scopes of the service account were not renewed.',
                'info'
              );
            } else if (scopesBefore && state.getRenewServiceAccountScopes()) {
              printMessage(
                'The service account did not sign in for this save, so its saved scopes were not renewed. To renew them, save again with only the host or alias and --credential svcacct.',
                'warn'
              );
            }
          } catch (error) {
            printError(error);
            process.exitCode = 1;
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  // the shared login options say it too: a conflict is declared on both
  for (const option of program.options) {
    if (!['saId', 'saJwkFile'].includes(option.attributeName())) continue;
    option.conflicts(['sa']);
    option.description += ' Cannot be used with --no-sa.';
  }

  return program;
}
