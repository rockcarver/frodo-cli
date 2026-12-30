import fs from 'fs';
import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { allowCredentialStorage } from '../../ops/CredentialStorageOps';
import c from '../../utils/terminal/ColorTheme';
import {
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  succeedSpinner,
} from '../../utils/terminal/Console';
import {
  allowLocalMasterKeyOption,
  FrodoCommand,
  hostArgument,
  requirePqcOption,
} from '../FrodoCommand';
import { withOptionAlias } from '../OptionAlias';

const { validateServiceAccount } = frodo.cloud.serviceAccount;
const { loadConnectionProfileByHost, readCredentialStoragePolicy } = frodo.conn;

export default function setup() {
  const program = new FrodoCommand(
    'frodo conn service-account add',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program
    .description(
      'Add a named, independently-addressable service account to a connection profile, alongside (not instead of) its own single primary service account.'
    )
    .addArgument(hostArgument)
    .addOption(
      withOptionAlias(
        new Option(
          '--service-account-name <name>',
          'Unique name for this additional service account, within this profile. Used later to address it (e.g. by an MCP claim-to-credential mapping).'
        ),
        ['--name']
      ).makeOptionMandatory()
    )
    .addOption(
      new Option('--sa-id <id>', 'Service account uuid.').makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--sa-jwk-file <file>',
        'Path to the service account private key JWK file.'
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--scope <scope>',
        'Granted OAuth2 scope, if known. Advisory only — not enforced by this command.'
      )
    )
    .addOption(
      new Option(
        '--no-validate',
        'Do not validate the service account against the target host before saving.'
      )
    )
    // a local command that does connect: the validation logs the service account in
    .addOption(requirePqcOption)
    .addOption(allowLocalMasterKeyOption)
    .addHelpText(
      'after',
      `To learn the environment of a connection that does not hold its name yet, the connection is signed in once ` +
        `(a browser login when it prefers one).\n\n` +
        `Usage Examples:\n` +
        `  Add a named additional service account to an existing connection profile:\n` +
        c.command(
          `  $ frodo conn service-account add --service-account-name readonly-sa --sa-id ${s.saId} --sa-jwk-file ${s.saJwkFile} ${s.amBaseUrl}\n`
        )
    )
    .action(async (host: string, options: any, command: FrodoCommand) => {
      command.handleDefaultArgsAndOpts(host, options, command);
      try {
        // `handleDefaultArgsAndOpts` only sets state's host to whatever
        // was typed verbatim (alias, substring, or full URL) -- it never
        // resolves it. Every other call below (`addAdditionalServiceAccount`
        // etc.) takes `host` as an explicit argument and resolves it
        // internally, but `validateServiceAccount` takes no host argument
        // at all and reads `state.getHost()` directly, so an unresolved
        // alias reached it as a literal string and failed to parse as a
        // URL. Resolving here first (the same step `getTokens()` would
        // otherwise do as a side effect, which this command calls only to
        // learn the environment -- it validates a *different* credential than
        // the profile's own primary one) fixes that for every ambient-state
        // read below, not just this one.
        await loadConnectionProfileByHost(host);
        const jwk = JSON.parse(fs.readFileSync(options.saJwkFile, 'utf8'));
        if (options.validate) {
          showSpinner(`Validating service account ${options.saId}...`);
          const token = await validateServiceAccount(options.saId, jwk);
          if (!token) {
            failSpinner(`Failed to validate service account ${options.saId}.`);
            process.exitCode = 1;
            return;
          }
          succeedSpinner(
            `Successfully validated service account ${options.saId}.`
          );
        }
        const adding = ['svcacct' as const];
        // a profile that an older version saved does not hold the name of its environment: its own sign-in reads it
        if (options.validate) {
          const policy = await readCredentialStoragePolicy(host, { adding });
          if (policy.refused && !policy.environment) await getTokens();
        }
        if (
          !(await allowCredentialStorage(host, {
            adding,
            allowLocalMasterKey: options.allowLocalMasterKey,
          }))
        ) {
          process.exitCode = 1;
          return;
        }
        await frodo.conn.addAdditionalServiceAccount(
          host,
          options.serviceAccountName,
          options.saId,
          jwk,
          options.scope
        );
        printMessage(
          `Added additional service account '${options.serviceAccountName}' to connection profile ${host}.`
        );
      } catch (error) {
        printError(error);
        process.exitCode = 1;
      }
    });

  return program;
}
