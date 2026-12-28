import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportAllStatic } from '../../../ops/configManager/FrConfigAllOps';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand, ObjectOption } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push all-static');
  program
    // the list of the group shows the short text, not the paragraph below it
    .summary('Import all static configuration.')
    .description('Import all static configuration.')
    .addOption(
      new ObjectOption(
        '-M, --metadata <value>',
        'Configuration metadata written to custom-config.metadata; set properties using dot notation, for example: -M.pushedAt 2026-11-26T00:00:00Z -M.versionInfo.version 1.0 --metadata.versionInfo.stable. Without it the metadata of the tenant is left as it is. A classic deployment has no metadata step: there the option has no effect, and the command says so.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the managed objects, connector mappings, connector servers, organization privileges, kba and terms and conditions steps replace their configurations. The command asks first, before any step writes, for each of these steps only when the tenant holds what its folder lacks (managed object types, mappings, connector servers, privileges, security questions, versions: they are deleted); without a terminal it refuses in that case, and sends nothing, unless -y or --dry-run is given. The mappings of a tree in the application layout, an empty folder of a step and a classic deployment ask nothing, and -y has no effect there. With --dry-run, -y has no effect either: nothing is sent.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing for any step, and ask nothing. It shows what the managed objects, connector mappings, connector servers, organization privileges, kba and terms and conditions steps would replace, add and delete (the tenant holds it and the folder lacks it), and checks the folders of the managed objects and of the mappings as the push does (a folder that cannot be used fails with the same words and exit code 1): those are the only steps that it looks at. It then names the other steps that a push would run and says that it did not look at them. The ESV placeholders that the files name are not checked against the ESVs of the tenant, for any step: only the push does that.'
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      '\nNote: with a realm, the realm-specific config is pushed for that realm only. The command replaces the configuration it pushes. It asks before the first step writes: the managed objects step replaces the managed configuration of the tenant and so deletes the managed object types that the folder lacks, the connector mappings step replaces its sync configuration and so deletes the mappings that the folder lacks, and the connector servers, organization privileges, kba and terms and conditions steps delete the connector servers, privileges, security questions and versions that their files lack. When the tenant holds some, a terminal is asked first, once for each of these steps, and the answer no sends nothing at all; without a terminal the command says what each would delete, sends nothing and exits with code 1 (--allow-failures does not change that). -y goes ahead without asking. --dry-run sends nothing for any step and never asks: it shows what these steps would replace, add and delete, names the other steps that a push would run and says that it did not look at them (it is not a dry run of those). A type whose folder is not in the tree is skipped with a warning; a tree that holds none of them is an error. Push the objects that name secret labels before their mappings, and run `frodo config push secretstore-mappings` after them: this command pushes no OAuth2 client and writes the secret mappings before the services and journeys, and a tenant refuses the mapping of a secret label of a client until a client names the label.\n'
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push all static configuration from the folder ./config using a connection profile, without being asked before what the folder lacks is deleted (leave -y out to be asked on a terminal first; it is required without one):\n` +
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
        `  Show what a push would replace, add and delete, and which other steps it would run, without sending anything for any step:\n` +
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
