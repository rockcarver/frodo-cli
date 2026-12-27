import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteTheme,
  deleteThemeByName,
  deleteThemes,
  previewThemeDelete,
} from '../../ops/ThemeOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { skipsCloudRootRealm } from '../../utils/operation/CloudRootRealm';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo theme delete', [], deploymentTypes);

  program
    .description('Delete themes.')
    .addOption(
      selectorOption(
        '-i, --theme-id <uuid>',
        'Uuid of the theme. Cannot be used with -n or -a.'
      ).conflicts(['themeName', 'all'])
    )
    .addOption(
      selectorOption(
        '-n, --theme-name <name>',
        'Name of the theme. Cannot be used with -i or -a.'
      ).conflicts(['themeId', 'all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all the themes in the realm. Cannot be used with -i or -n.'
      ).conflicts(['themeId', 'themeName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which themes would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all themes. Required with -a when there is no terminal.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete a theme by name:\n` +
        c.command(`  $ frodo theme delete -n 'Zion Theme' ${s.connId}\n`) +
        `  Delete a theme by id:\n` +
        c.command(
          `  $ frodo theme delete -i 1f2ed8a6-9b1c-4d67-8c5e-b4b8c9a7f001 ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which theme would be deleted, without deleting it:\n` +
        c.command(`  $ frodo theme delete -n 'Zion Theme' -d ${s.connId}\n`) +
        `  Show which themes would be deleted, without deleting any:\n` +
        c.command(`  $ frodo theme delete -a -d ${s.connId}\n`) +
        `  Delete all themes of the realm without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo theme delete -a -y ${s.connId}\n`)
    )
    .requireOneOf({
      options: ['all', 'themeId', 'themeName'],
      purpose: 'what to delete',
    })
    .multiOp()
    .action(
      // implement command logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all themes',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // On a terminal the framework offers a theme to pick, after the
        // login, when -i and -n were both left out (cli record 0038). A
        // failed login, a declined pick and a failed read all stop here.
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        // the root realm of a Cloud tenant is left alone, by the delete and by
        // its dry run alike
        if (skipsCloudRootRealm(Boolean(options.themeName || options.themeId)))
          return;
        // delete by name
        if (options.themeName) {
          // a preview reads the theme and deletes nothing; one that is not
          // there fails it, as it fails the delete
          if (options.dryRun) {
            const outcome = await previewThemeDelete(options.themeName);
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting theme with name "${
              options.themeName
            }" from realm "${state.getRealm()}"...`
          );
          const outcome = await deleteThemeByName(options.themeName);
          if (!outcome) process.exitCode = 1;
        }
        // delete by id
        else if (options.themeId) {
          if (options.dryRun) {
            const outcome = await previewThemeDelete(
              undefined,
              options.themeId
            );
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting theme with id "${
              options.themeId
            }" from realm "${state.getRealm()}"...`
          );
          const outcome = await deleteTheme(options.themeId);
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what: 'all themes',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: () => previewThemeDelete(),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            const outcome = await previewThemeDelete();
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting all themes from realm "${state.getRealm()}"...`
          );
          const outcome = await deleteThemes(options.allowFailures);
          if (!outcome) process.exitCode = 1;
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No themes found to delete.');
        }
      }
      // end command logic inside action handler
    );

  return program;
}
