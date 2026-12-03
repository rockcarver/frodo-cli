import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteCirclesOfTrust,
  type CircleOfTrustDeleteSelector,
} from '../../ops/CirclesOfTrustOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/Console';
import { planAfterHeading } from '../../utils/PlanHeading';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const WHAT = 'all circles of trust';

export default function setup() {
  const program = new FrodoCommand('frodo saml cot delete');

  program
    .description('Delete SAML circles of trust.')
    .addOption(
      selectorOption(
        '-i, --cot-id <cot-id>',
        'Circle of trust id, matched exactly. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all circles of trust of the realm. Cannot be used with -i.'
      ).conflicts(['cotId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which circles of trust would be deleted and which providers each one lists, and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all circles of trust. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'cotId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A circle of trust lists the entity providers that trust each other. Deleting it never deletes those providers, and it is not refused because it lists some: they stay, but without the circle there is no federation between them through it. The plan before the question, a dry run and each delete print the providers that the circle lists. ${c.command('frodo saml delete')} deletes entity providers.\n` +
        `A circle of trust belongs to a realm: the command acts in the realm of the connection. A circle of trust that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them.\n\n` +
        `Usage Examples:\n` +
        `  Delete the circle of trust '${s.circleOfTrustId}' and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Delete a circle of trust by id:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} ${s.connId}\n`
        ) +
        `  Show which circle of trust would be deleted and which providers it lists, and delete nothing:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} -d ${s.connId}\n`
        ) +
        `  Show which circles of trust a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo saml cot delete -a -d ${s.connId}\n`) +
        `  Delete all circles of trust of the realm without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo saml cot delete -a -y ${s.connId}\n`)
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
        if (options.cotId !== undefined && options.cotId.trim() === '') {
          printMessage(
            'The circle of trust id (-i) must not be empty. To delete all circles of trust, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        if (
          options.all &&
          !checkBulkDelete({
            what: WHAT,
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
        if (!(await getTokens())) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        let selector: CircleOfTrustDeleteSelector;
        if (options.cotId) {
          // a named delete never asks; with -d the same function shows the
          // circle and the providers it lists, and sends no delete
          selector = { cotId: options.cotId };
          verboseMessage(`Deleting circle of trust '${options.cotId}'...`);
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what: WHAT,
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(() =>
                deleteCirclesOfTrust({ all: true }, true)
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          selector = { all: true };
          verboseMessage(
            options.dryRun
              ? 'Showing the circles of trust a delete of all of them would remove...'
              : 'Deleting all circles of trust...'
          );
        } else {
          // the pick had nothing to offer: the realm has no circle of trust
          printMessage('No circles of trust found to delete.');
          return;
        }
        const outcome = await deleteCirclesOfTrust(
          selector,
          options.dryRun,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
