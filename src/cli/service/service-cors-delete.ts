import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { deleteCors } from '../../ops/CorsOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

const { CLASSIC_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

export default function setup() {
  const program = new FrodoCommand('frodo service cors delete');

  program
    .description('Delete CORS configurations.')
    // declared first, as the conflict with -i is reported from the option that
    // comes first
    .addOption(
      new Option(
        '--deep',
        'Also reset the IDM CORS filter to its default values (Cloud and ForgeOps; a classic deployment has none). Nothing is deleted by this option. Only with -a; cannot be used with -i.'
      ).conflicts(['corsId'])
    )
    .addOption(
      selectorOption(
        '-i, --cors-id <cors-id>',
        'CORS configuration id (its name, for example cors); delete only that configuration. Cannot be used with -a.'
      ).conflicts(['all', 'deep'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all named CORS configurations, the one that a new tenant starts with included. Cannot be used with -i.'
      ).conflicts(['corsId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be deleted or reset, without changing anything.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all CORS configurations. Required with -a when there is no terminal.'
      )
    )
    .requireOneOf({
      options: ['all', 'corsId'],
      purpose: 'what to delete',
    })
    .multiOp()
    .addHelpText(
      'after',
      `With -a every named CORS configuration is deleted, the one that a new tenant starts with included; browsers that were allowed by a deleted configuration are refused until one allows them again. The IDM CORS filter is not touched unless --deep is given. The CORS service entry itself (the switch that turns the CORS filter of AM on and off) is not changed by this command.\n` +
        `--deep sets initParams and urlPatterns of the IDM CORS filter to the default values and keeps every other key, the filter class among them; it writes only if something differs, and it never deletes the filter. No document states the default values: they are the ones that Cloud and ForgeOps tenants answer with. A classic deployment has no IDM, so the filter is skipped there.\n` +
        `A configuration that is not in the list exits with code 1, also with --dry-run and --allow-failures. The id that the tenant lists is what is deleted, so a value that is written as a path is a configuration that does not exist, and a listed id that is not a plain name (no slash, backslash, question mark, hash, percent sign, semicolon, double dot, blank at its start or end, control character, lone surrogate, text direction control or invisible separator) is never sent: it counts as failed. Every configuration, and the reset of the filter, is one operation of the summary: one that fails does not stop the others, the command prints one summary and exits with code 1 if any failed; --allow-failures keeps the exit code at 0 for them in a delete of all (-a), and with -i only together with --deep.\n\n` +
        `Usage Examples:\n` +
        `  Delete the CORS configuration cors, and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo service cors delete -i cors ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which configuration would be deleted, and delete nothing:\n` +
        c.command(`  $ frodo service cors delete -i cors -d ${s.connId}\n`) +
        `  Show which configurations a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo service cors delete -a -d ${s.connId}\n`) +
        `  Delete all named CORS configurations without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo service cors delete -a -y ${s.connId}\n`) +
        `  Delete all named CORS configurations and reset the IDM CORS filter to its default values (nothing is deleted by --deep):\n` +
        c.command(`  $ frodo service cors delete -a --deep -y ${s.connId}\n`) +
        `  Show what --deep would reset, and change nothing:\n` +
        c.command(`  $ frodo service cors delete -a --deep -d ${s.connId}\n`)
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
        if (options.corsId !== undefined && options.corsId.trim() === '') {
          printMessage(
            'The CORS configuration id (-i) must not be empty. To delete all CORS configurations, use -a.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a run that nobody can be asked about is refused before the login
        // (a command that can delete more than the one object it names asks first:
        // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const guardOptions = {
          what: options.deep
            ? 'all CORS configurations and reset the IDM CORS filter to its default values'
            : 'all CORS configurations',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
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
        if (options.corsId) {
          // a named delete never asks; with -d the same function shows the
          // configuration and sends no delete
          verboseMessage(`Deleting CORS configuration '${options.corsId}'.`);
        } else if (options.all) {
          // the plan names the configurations and what --deep resets, so the
          // question says what it is about
          const showPlan = () =>
            deleteCors(undefined, true, false, {
              deep: options.deep,
              plan: true,
            });
          // the question is about the tenant and not about a realm, which CORS
          // ignores, and it says what --deep resets in a sentence of its own; a
          // classic deployment has no IDM CORS filter, so its question leaves the
          // reset out (the refusal before the login cannot know the deployment)
          const resets =
            options.deep &&
            state.getDeploymentType() !== CLASSIC_DEPLOYMENT_TYPE_KEY;
          const warning = `This permanently deletes all CORS configurations from ${state.getHost()}${resets ? ' and resets the IDM CORS filter to its default values' : ''}.`;
          if (
            !(await confirmBulkDelete({
              ...guardOptions,
              what: resets ? guardOptions.what : 'all CORS configurations',
              warning,
              showPlan,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            options.dryRun
              ? 'Showing the CORS configurations a delete of all of them would remove.'
              : 'Deleting all CORS configurations.'
          );
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No CORS configurations found to delete.');
          return;
        }
        const outcome = await deleteCors(
          options.corsId,
          options.dryRun,
          options.allowFailures,
          { deep: options.deep }
        );
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
