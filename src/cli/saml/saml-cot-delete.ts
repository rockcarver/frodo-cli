import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteCirclesOfTrust,
  printCirclesOfTrustDeletePlan,
  type CircleOfTrustDeleteSelector,
} from '../../ops/CirclesOfTrustOps';
import {
  checkBulkDelete,
  checkProceed,
  confirmBulkDelete,
  confirmProceed,
} from '../../utils/BulkDeleteGuard';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const WHAT = 'all circles of trust that list no existing provider';

export default function setup() {
  const program = new FrodoCommand('frodo saml cot delete');

  program
    .description('Delete SAML circles of trust.')
    .addOption(
      selectorOption(
        '-i, --cot-id <cot-id>',
        'Circle of trust id, matched exactly. A circle that lists providers that exist is refused unless --force is given. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all circles of trust of the realm that list no existing provider, and keep the others, which are named. Cannot be used with -i or --force.'
      ).conflicts(['cotId', 'force'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which circles of trust would be deleted, which would be kept and which providers each one lists (and which of those do not exist), and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all circles of trust that list no existing provider, or before deleting one with --force. Without a terminal those two are refused unless -y or -d is given; deleting one without --force never asks. It does not make a circle of trust that lists providers that exist deletable: only --force does.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete the circle of trust with -i although it lists providers that exist. It deletes the circle and nothing else: the providers stay. A circle whose providers cannot be read is not deleted. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .requireOneOf({
      options: ['all', 'cotId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `A circle of trust lists the entity providers that trust each other. A provider that a circle lists counts only if it exists: the command reads the SAML entity providers of the realm (one request more), and an entry for a provider that is not there any more does not count, so a circle that lists only such entries is deleted without --force. An entry that is not for a SAML 2.0 entity provider (one that ends in |wsfed, or has no ending) counts as a provider that exists, because the command can only look up SAML 2.0 entity providers. An empty list is believed: the realm holds no entity provider, so every entry for one is an entry for a provider that does not exist. The entity providers are read only when a selected circle lists something: circles that list nothing are deleted without any read, also when that read would fail; when some selected circle does list something and the read fails (the realm says that SAML is not available, the request fails, or the answer is not the whole list of providers: not a page, a page that was cut, or items that are not providers), no circle of the run is deleted, those that list nothing included. Without --force a circle of trust that lists a provider that exists is not deleted: -i exits with code 1 and names the providers, and -a keeps such a circle, names it, deletes the others and exits with code 1 at the end; -y does not change that, and --allow-failures never forgives it. With --force and -i the circle is deleted and the providers it lists stay, but without the circle there is no federation between them through it. A circle whose providers cannot be read (the tenant does not say them) is never deleted, also with --force. The plan before the question, a dry run (which shows what --force would do) and each delete print the providers that the circle lists and the ones that do not exist. ${c.command('frodo saml delete')} deletes entity providers.\n` +
        `A circle of trust that the tenant lists with an id that is not a plain name (one with a /, \\, ?, #, %, or ; in it, a control character, a .., or a blank at its start or end) is never sent to the tenant: with -a it is named, counts as one failed circle, and the others are still deleted; the plan and --dry-run say the same. It makes the command exit with code 1, and --allow-failures forgives it like a failed delete, but never when a circle was kept.\n` +
        `A circle of trust belongs to a realm: the command acts in the realm of the connection. A circle of trust that is not there exits with code 1, also with --dry-run and --allow-failures. The command runs every delete, prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for a delete that failed in a delete of all (-a), never with -i.\n\n` +
        `Usage Examples:\n` +
        `  Delete the circle of trust '${s.circleOfTrustId}' (refused if it lists providers that exist) and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Delete a circle of trust by id:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} ${s.connId}\n`
        ) +
        `  Show whether the circle of trust would be deleted or refused, which providers it lists and what --force would do, and delete nothing:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} -d ${s.connId}\n`
        ) +
        `  Delete a circle of trust that lists providers that exist, and leave the providers as they are, without asking:\n` +
        c.command(
          `  $ frodo saml cot delete -i ${s.circleOfTrustId} --force -y ${s.connId}\n`
        ) +
        `  Show which circles of trust a delete of all of them would delete and which it would keep, and delete nothing:\n` +
        c.command(`  $ frodo saml cot delete -a -d ${s.connId}\n`) +
        `  Delete all circles of trust that list no existing provider without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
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
        // a delete of all circles is asked about, as is a forced delete of a
        // named one, which goes ahead although it lists providers that exist
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md);
        // a run that nobody can be asked about is refused before the login
        const guardOptions = {
          what: options.cotId
            ? `delete circle of trust '${options.cotId}' although it may list providers that exist`
            : WHAT,
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        if (options.cotId && options.force && !checkProceed(guardOptions)) {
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
          // a named delete never asks, unless it is forced; with -d the same
          // function shows the circle and the providers it lists, and sends no
          // delete
          if (
            options.force &&
            !(await confirmProceed({
              ...guardOptions,
              warning: `Circle of trust '${options.cotId}' is deleted, and nothing else is changed: the providers it lists stay. This cannot be undone.`,
              showPlan: planAfterHeading(() =>
                deleteCirclesOfTrust(
                  { cotId: options.cotId },
                  true,
                  false,
                  true
                )
              ),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          selector = { cotId: options.cotId };
          verboseMessage(`Deleting circle of trust '${options.cotId}'...`);
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              ...guardOptions,
              showPlan: planAfterHeading(printCirclesOfTrustDeletePlan),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          selector = { all: true };
          verboseMessage(
            options.dryRun
              ? 'Showing the circles of trust a delete of all of them would delete and keep...'
              : 'Deleting all circles of trust that list no existing provider...'
          );
        } else {
          // the pick had nothing to offer: the realm has no circle of trust
          printMessage('No circles of trust found to delete.');
          return;
        }
        const outcome = await deleteCirclesOfTrust(
          selector,
          options.dryRun,
          options.allowFailures,
          options.force
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
