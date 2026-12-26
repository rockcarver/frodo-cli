import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteOauth2ClientById,
  deleteOauth2Clients,
  previewDeleteOauth2Client,
  previewDeleteOauth2Clients,
} from '../../ops/OAuth2ClientOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo oauth client delete');

  program
    .description('Delete OAuth2 clients.')
    .addOption(
      new Option(
        '-i, --app-id <id>',
        'OAuth2 client id/name. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all OAuth2 clients in a realm. Cannot be used with -i.'
      ).conflicts(['appId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which OAuth2 clients would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all OAuth2 clients. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({ options: ['all', 'appId'], purpose: 'what to delete' })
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
            what: 'all OAuth2 clients',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // an unspecified appId gets a picker from the framework after the
        // login (decision record 0038), so the login comes first
        if (await getTokens()) {
          if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: 'all OAuth2 clients',
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: planAfterHeading(() => previewDeleteOauth2Clients()),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              if (!(await previewDeleteOauth2Clients(options.allowFailures)))
                process.exitCode = 1;
              return;
            }
            verboseMessage('Deleting all OAuth2 clients...');
            const outcome = await deleteOauth2Clients(options.allowFailures);
            if (!outcome) process.exitCode = 1;
          } else if (options.appId && options.dryRun) {
            if (!(await previewDeleteOauth2Client(options.appId)))
              process.exitCode = 1;
          } else if (options.appId) {
            const outcome = await deleteOauth2ClientById(options.appId);
            if (!outcome) process.exitCode = 1;
          } else {
            // the picker had nothing to offer
            verboseMessage('No OAuth2 client to delete.');
            process.exitCode = 1;
          }
        } else {
          // getTokens() failed, or the user declined the pick
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
