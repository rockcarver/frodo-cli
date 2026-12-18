import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import {
  configManagerDeleteApplications,
  showApplicationDeletePlan,
} from '../../ops/ApplicationConfigDeleteOps';
import {
  deleteApplication,
  deleteApplications,
} from '../../ops/ApplicationOps';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const {
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  DEFAULT_REALM_KEY,
} = frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo app delete', [], deploymentTypes);

  program
    .description('Delete applications.')
    .addOption(
      new Option(
        '-i, --app-id <id>',
        'Application id: the id that the application has on the tenant. Deletes only that application, without asking. Cannot be used with -n or -a.'
      ).conflicts(['appName', 'all'])
    )
    .addOption(
      new Option(
        '-n, --app-name <name>',
        'Application name. Deletes only the application with the given name, without asking. Cannot be used with -i or -a.'
      ).conflicts(['appId', 'all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all applications of the realm. Cannot be used with -i or -n.'
      ).conflicts(['appId', 'appName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which applications and objects would be deleted without deleting them. Cannot be used with --no-deep.'
      ).conflicts(['deep'])
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all applications. Without a terminal -a is refused unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '--no-deep',
        'No deep delete: only the application record is deleted, and the objects that it owns stay. This leaves orphaned configuration artifacts behind. Cannot be used with -d.'
      ).conflicts(['dryRun'])
    )
    .addHelpText(
      'after',
      c.warning(`Important Note:\n`) +
        `  The ${c.command('frodo app')} command to manage OAuth2 clients in v1.x has been renamed to ${c.command('frodo oauth client')} in v2.x\n` +
        `  The ${c.command('frodo app')} command in v2.x manages the new applications created using the new application templates in ForgeRock Identity Cloud. To manage oauth clients, use the ${c.command('frodo oauth client')} command.\n\n` +
        `Deleting an application deletes the application record first, then the objects it owns (the OAuth2 client, the SAML providers, the connector and its mappings). An owned object that another application still names is kept. The scripts and circles of trust that an application uses are never deleted. An application whose connector is active is not deleted: switch it off first with ${c.command('frodo app disable')}. The glossary schemas, request forms and request types of Identity Governance tenants are not deleted by this command. With --no-deep only the application record is deleted, and nothing is checked. The command acts in one realm: the realm argument, or the default realm of the connection.\n\n` +
        `Usage Examples:\n` +
        `  Delete application 'myApp':\n` +
        c.command(`  $ frodo app delete -i 'myApp' ${s.amBaseUrl}\n`) +
        `  Delete one application by its name:\n` +
        c.command(
          `  $ frodo app delete -n "${s.pullApplicationName}" ${s.connId}\n`
        ) +
        `  Preview the deletion of one application and of the objects it owns:\n` +
        c.command(
          `  $ frodo app delete -n "${s.pullApplicationName}" -d ${s.connId}\n`
        ) +
        `  Delete only the record of an application and leave the objects it owns:\n` +
        c.command(`  $ frodo app delete -i 'myApp' --no-deep ${s.connId}\n`) +
        `  Delete all applications without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo app delete -a -y ${s.connId}\n`) +
        `  Preview the deletion of all applications and of the objects they own:\n` +
        c.command(`  $ frodo app delete -a -d ${s.connId}\n`)
    )
    .requireOneOf({
      options: ['all', 'appId', 'appName'],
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
        // an id or a name of blanks must never mean "all" or "nothing found"
        for (const [value, what] of [
          [options.appId, 'application id (-i)'],
          [options.appName, 'application name (-n)'],
        ]) {
          if (typeof value === 'string' && value.trim() === '') {
            printMessage(
              `The ${what} must not be empty. To delete all applications, use -a.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
        }
        // --no-deep is the record-only delete that this command always had: it
        // has no plan, so -d cannot be used with it (declared on both options)
        const recordOnly = options.deep === false;
        // a delete of all applications is asked about, and a run that nobody
        // can be asked about is refused before the login
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const guardOptions = {
          what: recordOnly
            ? 'all applications'
            : 'all applications and the objects they own',
          yes: options.yes,
          dryRun: options.dryRun,
          dryRunAvailable: !recordOnly,
        };
        if (options.all && !checkBulkDelete(guardOptions)) {
          process.exitCode = 1;
          return;
        }
        // an unspecified -i/-n gets a picker from the framework after the
        // login (decision record 0038), so the login comes first
        if (!(await getTokens(false, true, deploymentTypes))) {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
          return;
        }
        // the realm of the run: the realm argument, or the default of the connection
        const realmOfRun = state.getRealm();
        // the login always leaves a concrete realm; an unset one would read as
        // "every realm" in the delete, so the command stops here, before any request
        if (!realmOfRun || realmOfRun === DEFAULT_REALM_KEY) {
          printMessage(
            'The realm of this run is not set, so nothing is deleted: the command does not run in every realm. Name the realm as an argument.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        if (options.appId || options.appName) {
          verboseMessage('Deleting application...');
          const outcome = recordOnly
            ? await deleteApplication(
                options.appId,
                options.appName,
                options.deep
              )
            : await configManagerDeleteApplications(
                options.appName,
                realmOfRun,
                options.dryRun,
                options.allowFailures,
                options.appId
              );
          if (!outcome) process.exitCode = 1;
        } else if (options.all) {
          if (
            !(await confirmBulkDelete({
              ...guardOptions,
              showPlan: recordOnly
                ? undefined
                : () => showApplicationDeletePlan(undefined, realmOfRun),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all applications...');
          const outcome = recordOnly
            ? await deleteApplications(options.deep, options.allowFailures)
            : await configManagerDeleteApplications(
                undefined,
                realmOfRun,
                options.dryRun,
                options.allowFailures
              );
          if (!outcome) process.exitCode = 1;
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No applications found to delete.');
        }
      }
      // end command logic inside action handler
    );

  return program;
}
