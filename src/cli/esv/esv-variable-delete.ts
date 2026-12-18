import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteVariableById,
  deleteVariables,
  previewVariableDelete,
} from '../../ops/cloud/VariablesOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo esv variable delete',
    ['realm'],
    deploymentTypes
  );

  program
    .description('Delete variables.')
    .addOption(
      selectorOption(
        '-i, --variable-id <variable-id>',
        'Variable id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all variable in a realm. Cannot be used with -i.'
      ).conflicts(['variableId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which variables would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all variables. Required with -a when there is no terminal.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete a variable by id:\n` +
        c.command(
          `  $ frodo esv variable delete -i esv-example ${s.connId}\n`
        ) +
        `  Show which variable would be deleted, without deleting it:\n` +
        c.command(
          `  $ frodo esv variable delete -i esv-example -d ${s.connId}\n`
        ) +
        `  Show which variables would be deleted, without deleting any:\n` +
        c.command(`  $ frodo esv variable delete -a -d ${s.connId}\n`) +
        `  Delete all variables without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo esv variable delete -a -y ${s.connId}\n`)
    )
    .requireOneOf({ options: ['all', 'variableId'], purpose: 'what to delete' })
    .multiOp()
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
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all variables',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // The login comes first: a variable that was not given is asked for by
        // the framework once it worked (a variable picker, record 0038), and
        // a declined pick makes getTokens fail.
        if (await getTokens(false, true, deploymentTypes)) {
          if (options.variableId) {
            // a preview reads the variables and deletes nothing; a named
            // variable that is not there fails it, as it fails the delete
            if (options.dryRun) {
              const outcome = await previewVariableDelete(options.variableId);
              if (!outcome) process.exitCode = 1;
              return;
            }
            verboseMessage(`Deleting variable ${options.variableId}...`);
            const outcome = await deleteVariableById(options.variableId);
            if (!outcome) process.exitCode = 1;
          } else if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: 'all variables',
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: () => previewVariableDelete(),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              const outcome = await previewVariableDelete();
              if (!outcome) process.exitCode = 1;
              return;
            }
            verboseMessage('Deleting all variables...');
            const outcome = await deleteVariables(options.allowFailures);
            if (!outcome) process.exitCode = 1;
          } else {
            // neither -i nor -a: the picker had no variable to offer. Never
            // fall through to deleting all variables.
            printMessage('There is no variable to choose from.', 'error');
            process.exitCode = 1;
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
