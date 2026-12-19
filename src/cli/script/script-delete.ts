import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteAllScripts,
  deleteScriptId,
  deleteScriptName,
  previewScriptDelete,
  printScriptDeletePlan,
} from '../../ops/ScriptOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { skipsCloudRootRealm } from '../../utils/operation/CloudRootRealm';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand, ListOption } from '../FrodoCommand';
import { refuseEmptySelector, selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo script delete');

  program
    .description('Delete scripts.')
    .addOption(
      selectorOption(
        '-i, --script-id <uuid>',
        'Uuid of the script. If specified, -n or -a cannot be used.'
      ).conflicts(['scriptName', 'all', 'prefix'])
    )
    .addOption(
      selectorOption(
        '-n, --script-name <name>',
        'Name of the script. If specified, -i or -a cannot be used.'
      ).conflicts(['scriptId', 'all', 'prefix'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all non-default scripts in a realm. Cannot be used with -i or -n.'
      ).conflicts(['scriptId', 'scriptName'])
    )
    .addOption(
      new ListOption(
        '-p, --prefix <prefix>',
        'Delete only the non-default scripts whose name starts with a prefix, with -a. Repetition of this flag is allowed. An empty prefix is refused: it would match every script. Cannot be used with -i or -n.'
      )
        // an empty variable must not mean all scripts, as for a selector
        .argParser((value: string, previous: string[] = []) => [
          ...previous,
          refuseEmptySelector(value),
        ])
        .conflicts(['scriptId', 'scriptName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which scripts would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all non-default scripts. Required with -a when there is no terminal.'
      )
    )
    .addOption(
      new Option(
        '--language <language>',
        'Filter scripts by language when using -a. Use lowercase values such as javascript or groovy.'
      ).choices(['javascript', 'groovy'])
    )
    .addOption(
      new Option(
        '--context <context>',
        'Filter scripts by context when using -a. Values are case-insensitive; kebab-case and underscore formats are both accepted.'
      )
    )
    .addOption(
      new Option(
        '--evaluator-version <version>',
        'Filter scripts by evaluator version when using -a. Combine with other filters to imply AND matching.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete a script by name:\n` +
        c.command(`  $ frodo script delete -n 'Example Script' ${s.connId}\n`) +
        `  Delete a script by id, and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo script delete -i 7e3d5f2a-1c4b-4a8e-9f60-3b2d1c0e9a11 ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which script would be deleted, without deleting it:\n` +
        c.command(
          `  $ frodo script delete -n 'Example Script' -d ${s.connId}\n`
        ) +
        `  Show which non-default scripts would be deleted, without deleting any:\n` +
        c.command(`  $ frodo script delete -a -d ${s.connId}\n`) +
        `  Delete the non-default scripts whose names start with a prefix:\n` +
        c.command(`  $ frodo script delete -a -p 'Example' -y ${s.connId}\n`) +
        `  Delete all non-default scripts of a language without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(
          `  $ frodo script delete -a --language groovy -y ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['all', 'scriptId', 'scriptName'],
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
        const prefixes: string[] = options.prefix ?? [];
        const what =
          prefixes.length > 0
            ? `non-default scripts that start with ${prefixes.map((prefix) => `"${prefix}"`).join(' or ')}`
            : 'all non-default scripts';
        const filters = {
          context: options.context,
          evaluatorVersion: options.evaluatorVersion,
          language: options.language,
        };
        if (
          options.all &&
          !checkBulkDelete({
            what,
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // On a terminal the framework offers a script to pick, after the
        // login, when -i and -n were both left out (cli record 0038). A
        // failed login, a declined pick and a failed read all stop here.
        if (!(await getTokens())) {
          process.exitCode = 1;
          return;
        }
        // the root realm of a Cloud tenant is left alone, by the delete and by
        // its dry run alike
        if (
          skipsCloudRootRealm(Boolean(options.scriptName || options.scriptId))
        )
          return;
        if (options.scriptId) {
          // a preview reads the scripts and deletes nothing; a script that is
          // not there, or a default script, fails it as it fails the delete
          if (options.dryRun) {
            const outcome = await previewScriptDelete(
              undefined,
              options.scriptId
            );
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting script ${
              options.scriptId
            } in realm "${state.getRealm()}"...`
          );
          const outcome = await deleteScriptId(options.scriptId);
          if (!outcome) process.exitCode = 1;
        } else if (options.scriptName) {
          if (options.dryRun) {
            const outcome = await previewScriptDelete(options.scriptName);
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting script ${
              options.scriptName
            } in realm "${state.getRealm()}"...`
          );
          const outcome = await deleteScriptName(options.scriptName);
          if (!outcome) process.exitCode = 1;
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: () => printScriptDeletePlan(filters, prefixes),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            const outcome = await printScriptDeletePlan(filters, prefixes);
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all non-default scripts...');
          const outcome = await deleteAllScripts(
            filters,
            options.allowFailures,
            prefixes
          );
          if (!outcome) process.exitCode = 1;
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No scripts found to delete.');
        }
      }
      // end command logic inside action handler
    );

  return program;
}
