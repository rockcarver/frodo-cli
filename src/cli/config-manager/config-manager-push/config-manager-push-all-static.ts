import { configManagerImportAllStatic } from '../../../configManagerOps/FrConfigAllOps';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import c from '../../../utils/ColorTheme';
import { verboseMessage } from '../../../utils/Console';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { FrodoCommand, ObjectOption } from '../../FrodoCommand';

/**
 * The steps of `push all-static` that write a configuration file without the ESV check: the library calls they make
 * (`importConnectors`, `importSubConfigEntity`, `importConfigEntities`, `importEmailTemplates`, `importThemes`,
 * `updateSecretStoreMapping`, `importAuthenticationSettings`, `importServices` and the remote proxies of the
 * deployment) do not reach the guard of frodo-lib. The steps of the other files (the 14 that push a file set and
 * `nodes`) reach it, and `scripts` and `journeys` check script text only. `test/unit/UnresolvedEsvOption.test.js`
 * lists every step of the table in `FrConfigAllOps.ts` with its class and fails for a step that it does not know,
 * so a new step has to be classified before this sentence can be true again.
 */
export const ALL_STATIC_STEPS_WITHOUT_ESV_CHECK = [
  'connectors',
  'connector-mappings',
  'cors',
  'email-templates',
  'managed-objects',
  'org-privileges',
  'password-policy',
  'remote-proxies',
  'themes',
  'secretstore-mappings',
  'authn',
  'services',
] as const;

/** The sentence in the description of `push all-static` that says which steps the ESV check does not cover. */
export const ALL_STATIC_ESV_UNCHECKED_SENTENCE = `The check described below is not made on every step: the files of the steps ${ALL_STATIC_STEPS_WITHOUT_ESV_CHECK.slice(0, -1).join(', ')} and ${ALL_STATIC_STEPS_WITHOUT_ESV_CHECK[ALL_STATIC_STEPS_WITHOUT_ESV_CHECK.length - 1]} are written without this check, and the journeys step checks only the script text in a journey.`;

export default function setup() {
  const program = new FrodoCommand('frodo config push all-static');
  program
    // the list of the group shows the short text, not the sentence below it
    .summary('Import all static configuration.')
    .description(
      `Import all static configuration.\n\n${ALL_STATIC_ESV_UNCHECKED_SENTENCE}`
    )
    .addOption(
      new ObjectOption(
        '-M, --metadata <value>',
        'Configuration metadata written to custom-config.metadata; set properties using dot notation, for example: -M.pushedAt 2026-11-26T00:00:00Z -M.versionInfo.version 1.0 --metadata.versionInfo.stable. Without it the metadata of the tenant is left as it is. A classic deployment has no metadata step: there the option has no effect, and the command says so.'
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      '\nNote: with a realm, the realm-specific config is pushed for that realm only. The command replaces the configuration it pushes and asks no question. A type whose folder is not in the tree is skipped with a warning; a tree that holds none of them is an error.\n'
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push all static configuration from the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config ${s.connId}\n`
        ) +
        `  Push it for one realm and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config ${s.amBaseUrl} alpha ${s.username} '${s.password}'\n`
        ) +
        `  Stamp the metadata of the tenant in the same run:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -M pushedAt=2026-11-26T00:00:00Z -M versionInfo.version=1.0 ${s.connId}\n`
        ) +
        `  Report failed steps but exit with code 0:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config --allow-failures ${s.connId}\n`
        ) +
        `  Push static configuration whose scripts name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the push refuses such a script):\n` +
        c.command(
          `  $ frodo config push all-static -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .usesRealm({ tenantWide: true })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (!(await getTokens())) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing all static config');
      const outcome = await configManagerImportAllStatic({
        realm: realmOfRun(command, realm),
        allowFailures: options.allowFailures,
        metadata: options.metadata,
      });
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
