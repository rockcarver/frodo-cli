import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportCIMDProfiles } from '../../../ops/CIMDProfileConfigOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { PLACEHOLDER_VALUES_RULE } from '../../../utils/domain/PlaceholderValues';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo config push oauth-cimd-profiles');

  program
    .summary('Import CIMD profiles from the files written by pull.')
    .description(
      'Import CIMD profiles from the files realms/<realm>/realm-config/agents/CIMDProfile/<name>.json that "pull oauth-cimd-profiles" writes, from the working directory (-D). A profile that does not exist is created and one that does is replaced by exactly what the file holds: what the file leaves out is removed. Each ${NAME} in a file ' +
        PLACEHOLDER_VALUES_RULE +
        ' No profile is ever deleted. The scripts and journeys that a profile names must exist already, so push those first. A realm or a deployment that does not offer CIMD profiles is skipped with a warning.'
    )
    .addOption(
      selectorOption(
        '-i, --profile-id <id>',
        'CIMD profile id. If specified, pushes only the profile of the file with that id. Needs a single realm.',
        ['-n', '--name']
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push all CIMD profile files of all realms from the working directory to the tenant:\n` +
        c.command(`  $ frodo config push oauth-cimd-profiles ${s.connId}\n`) +
        `  Push the CIMD profile files of one realm:\n` +
        c.command(
          `  $ frodo config push oauth-cimd-profiles ${s.connId} ${s.realm}\n`
        ) +
        `  Push one CIMD profile of a realm:\n` +
        c.command(
          `  $ frodo config push oauth-cimd-profiles -i ${s.cimdProfileId} ${s.connId} ${s.realm}\n`
        ) +
        `  Push from a config directory other than the working directory:\n` +
        c.command(
          `  $ frodo config push oauth-cimd-profiles -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push oauth-cimd-profiles -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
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
        if (
          refusesRootRealmOfCloud(realmOfRun(command, realm), 'CIMD profiles')
        ) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          options.profileId
            ? `Importing CIMD profile "${options.profileId}".`
            : 'Importing CIMD profiles.'
        );
        const outcome = await configManagerImportCIMDProfiles(
          options.profileId,
          realmOfRun(command, realm),
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
