import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteTermsAndConditions } from '../../ops/TermsAndConditionsOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

/** Said before the plan that a question shows: its lines are what a dry run prints, and nothing has been deleted. */
const PLAN_HEADING = 'Plan (nothing is deleted yet):';

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm terms-and-conditions delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete versions of the IDM terms and conditions.')
    .addOption(
      selectorOption(
        '-i, --version-id <version-id>',
        'Version of the terms and conditions, for example 0.1, matched exactly. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all versions of the terms and conditions. The entity itself stays. Cannot be used with -i.'
      ).conflicts(['versionId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which versions would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all versions. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'versionId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `The versions of the terms and conditions are kept in one IDM configuration, selfservice.terms, and a version is deleted by writing that configuration again without it, one write for each version. Only the versions are removed: the configuration itself and its other fields stay, the field active among them, so after the active version is deleted active names a version that does not exist any more. A concurrent change of the configuration while the command runs can be lost. To remove the whole configuration, use frodo idm delete -i selfservice.terms.\n` +
        `A version that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them.\n\n` +
        `Usage Examples:\n` +
        `  Delete version 0.1 of the terms and conditions, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo idm terms-and-conditions delete -i 0.1 ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which version would be deleted, and delete nothing:\n` +
        c.command(
          `  $ frodo idm terms-and-conditions delete -i 0.1 -d ${s.connId}\n`
        ) +
        `  Show which versions a delete of all of them would remove, and delete nothing:\n` +
        c.command(
          `  $ frodo idm terms-and-conditions delete -a -d ${s.connId}\n`
        ) +
        `  Delete all versions without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(
          `  $ frodo idm terms-and-conditions delete -a -y ${s.connId}\n`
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
        // an id of blanks must never mean "all" or "nothing found"
        if (
          options.versionId !== undefined &&
          options.versionId.trim() === ''
        ) {
          printMessage(
            'The version (-i) must not be empty. To delete all versions, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const what = 'all versions of the terms and conditions';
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
        // an unspecified -i gets a picker from the framework after the login
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md),
        // so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        if (options.versionId) {
          // a named delete never asks; with -d the same function shows the
          // version and sends no delete
          verboseMessage(
            `Deleting version '${options.versionId}' of the terms and conditions.`
          );
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what,
              yes: options.yes,
              dryRun: options.dryRun,
              // the terms and conditions belong to the tenant, not to a realm: the
              // question names the host only
              warning: `This permanently deletes ${what} from ${state.getHost()}.`,
              showPlan: async () => {
                printMessage(PLAN_HEADING);
                return deleteTermsAndConditions(undefined, true);
              },
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the versions a delete of all of them would remove.'
              : 'Deleting all versions of the terms and conditions.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No terms and conditions versions found to delete.');
          return;
        }
        const outcome = await deleteTermsAndConditions(
          options.versionId,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
