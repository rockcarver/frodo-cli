import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportThemes } from '../../../ops/configManager/FrConfigThemeOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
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

/**
 * The sentence in the description of `push themes` that says what the ESV check does not cover: the library checks the JSON of a
 * theme with its pages put in, and the two script tags of a theme are sent as base64, which the check does not read.
 */
const THEME_SCRIPT_TAGS_ESV_UNCHECKED_SENTENCE =
  'The check described below does not read the two script tags of a theme (journeyFooterScriptTag and accountFooterScriptTag): they are sent as base64, and a placeholder in them is not checked.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push themes',
    [],
    deploymentTypes
  );

  program
    // the list of the group shows the short text, not the sentence below it
    .summary('Import themes.')
    .description(
      `Import themes.\n\n${THEME_SCRIPT_TAGS_ESV_UNCHECKED_SENTENCE}`
    )
    .addOption(
      selectorOption(
        '-i, --theme-id <id>',
        'Theme id. If specified, imports only the theme with the given id. Needs a single realm. Cannot be used with -n.'
      ).conflicts(['themeName'])
    )
    .addOption(
      selectorOption(
        '-n, --theme-name <name>',
        'Theme name. If specified, imports only the theme with the given name. Needs a single realm. Cannot be used with -i.'
      ).conflicts(['themeId'])
    )
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the themes of the folder ./config to every realm that has a folder of themes there:\n` +
        c.command(`  $ frodo config push themes -D ./config ${s.connId}\n`) +
        `  Push only the theme that is named Zion, to the realm ${s.realm}:\n` +
        c.command(
          `  $ frodo config push themes -D ./config -n Zion ${s.connId} ${s.realm}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push themes -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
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
        if (refusesRootRealmOfCloud(realmOfRun(command, realm), 'themes')) {
          process.exitCode = 1;
          return;
        }
        const selected = options.themeId ?? options.themeName;
        verboseMessage(
          selected ? `Importing theme "${selected}"` : 'Importing themes'
        );
        const outcome = await configManagerImportThemes(
          realmOfRun(command, realm),
          options.allowFailures,
          options.themeId,
          options.themeName
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });
  return program;
}
