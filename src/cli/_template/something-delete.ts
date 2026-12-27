import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import {
  DRY_RUN_HELP,
  planAfterHeading,
} from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { DEPLOYMENT_TYPES } = frodo.utils.constants;

const deploymentTypes = DEPLOYMENT_TYPES;

export default function setup() {
  const program = new FrodoCommand(
    'frodo something delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete something.')
    .addOption(
      new Option(
        '-i, --something-id <something-id>',
        '[Something] id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all [somethings]. Cannot be used with -i.'
      ).conflicts(['somethingId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which [somethings] would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all [somethings]. Required with -a when there is no terminal.'
      )
    )
    // Declare which option combinations select a target. Commands with an
    // "Unrecognized combination of options..." else-branch MUST carry one of
    // these (enforced by src/cli/app.commandWiring.test.ts). The resolver
    // prompts interactively when the rule is unsatisfied and errors + help
    // + exit 1 otherwise.
    .requireOneOf({
      options: ['somethingId', 'all'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText('after', DRY_RUN_HELP)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete one of the [somethings] using a connection profile:\n` +
        c.command(`  $ frodo something delete -i example-id ${s.connId}\n`) +
        `  Show which [somethings] a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo something delete -a -d ${s.connId}\n`) +
        `  Delete all [somethings] without asking, which is required without a terminal, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo something delete -a -y ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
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
            what: 'all [somethings]',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        if (options.somethingId) {
          // one named object never asks. With -d it is read and named
          // (previewDeleteOne of src/utils/operation/DeletePreview.ts) and
          // nothing is deleted
          // code goes here
        } else if (options.all) {
          // the list of what would be deleted (previewDeleteAll), which is the
          // plan of the question and the whole of a dry run
          const preview = async (): Promise<boolean> => {
            // code goes here
            return true;
          };
          if (
            !(await confirmBulkDelete({
              what: 'all [somethings]',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(preview),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            if (!(await preview())) process.exitCode = 1;
            return;
          }
          // delete each one as an operation of an OperationRun, which reports
          // what failed: pass it options.allowFailures (cli record 0040), and
          // the same to previewDeleteAll for a dry run
        }
      }
      // end command logic inside action handler
    );

  return program;
}
