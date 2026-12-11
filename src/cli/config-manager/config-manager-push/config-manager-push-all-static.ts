import { Option } from 'commander';
import { configManagerImportAllStatic } from '../../../configManagerOps/FrConfigAllOps';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import c from '../../../utils/ColorTheme';
import { verboseMessage } from '../../../utils/Console';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { FrodoCommand, ObjectOption } from '../../FrodoCommand';

/**
 * The steps of `push all-static` that write a configuration file without the ESV check: the library calls they make
 * (`importSubConfigEntity`, `importConfigEntities`, `importEmailTemplates`, `importThemes`,
 * `updateSecretStoreMapping`, `importAuthenticationSettings`, `importServices` and the remote proxies of the
 * deployment) do not reach the guard of frodo-lib. The steps of the other files (the 16 that push a file set and
 * `nodes`) reach it, and `scripts` and `journeys` check script text only. `test/unit/UnresolvedEsvOption.test.js`
 * lists every step of the table in `FrConfigAllOps.ts` with its class and fails for a step that it does not know,
 * so a new step has to be classified before this sentence can be true again.
 */
export const ALL_STATIC_STEPS_WITHOUT_ESV_CHECK = [
  'cors',
  'email-templates',
  'managed-objects',
  'org-privileges',
  'password-policy',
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
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the connector mappings step replaces the sync configuration of the tenant. The command asks first, before any step writes, and only when the tenant holds mappings that the folder lacks (they are deleted); without a terminal it refuses in that case, and sends nothing, unless -y or --dry-run is given. A tree in the application layout, an empty folder sync/mappings and a classic deployment ask nothing, and -y has no effect there. With --dry-run, -y has no effect either: nothing is sent.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing for any step, and ask nothing. It shows which mappings the connector mappings step would replace, add and delete (the tenant holds them and the folder lacks them) and checks the folder of the mappings as the push does (a folder that cannot be used fails with the same words and exit code 1): that is the only step that it looks at. It then names the other steps that a push would run and says that it did not look at them. The ESV placeholders that the files name are not checked against the ESVs of the tenant, for any step: only the push does that.'
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      '\nNote: with a realm, the realm-specific config is pushed for that realm only. The command replaces the configuration it pushes. It asks one question, before the first step writes: the connector mappings step replaces the sync configuration of the tenant and so deletes the mappings that the folder lacks, so when the tenant holds some, a terminal is asked first and the answer no sends nothing at all; without a terminal the command refuses in that case, sends nothing and exits with code 1 (--allow-failures does not change that). -y goes ahead without asking. --dry-run sends nothing for any step and never asks: it shows which mappings the connector mappings step would replace, add and delete, names the other steps that a push would run and says that it did not look at them (it is not a dry run of those). A type whose folder is not in the tree is skipped with a warning; a tree that holds none of them is an error.\n'
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push all static configuration from the folder ./config using a connection profile, without being asked before the connector mappings that the folder lacks are deleted (leave -y out to be asked on a terminal first; it is required without one):\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -y ${s.connId}\n`
        ) +
        `  Push all static configuration for one realm and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -y ${s.amBaseUrl} alpha ${s.username} '${s.password}'\n`
        ) +
        `  Stamp the metadata of the tenant in the same run:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -y -M pushedAt=2026-11-26T00:00:00Z -M versionInfo.version=1.0 ${s.connId}\n`
        ) +
        `  Show which mappings the connector mappings step would replace, add and delete, and which other steps a push would run, without sending anything for any step:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config --dry-run ${s.connId}\n`
        ) +
        `  Report failed steps but exit with code 0:\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -y --allow-failures ${s.connId}\n`
        ) +
        `  Push static configuration whose scripts name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the push refuses such a script):\n` +
        c.command(
          `  $ frodo config push all-static -D ./config -y --allow-unresolved-esv ${s.connId}\n`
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
        yes: options.yes,
        dryRun: options.dryRun,
      });
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
