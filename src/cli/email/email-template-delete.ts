import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteEmailTemplates,
  previewEmailTemplateDelete,
} from '../../ops/EmailTemplateOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo email template delete');

  program
    .description('Delete email templates.')
    .addOption(
      selectorOption(
        '-i, --template-id <template-id>',
        'Email template id/name. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all email templates, but not the ones of Identity Governance. Cannot be used with -i.'
      ).conflicts(['templateId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which email templates would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all email templates. Required with -a when there is no terminal.'
      )
    )
    .addHelpText(
      'after',
      `A delete of all email templates (-a) keeps the ones of Identity Governance and names each; -i deletes the one you name, one of those included.\n\n` +
        `Usage Examples:\n` +
        `  Delete an email template by id:\n` +
        c.command(
          `  $ frodo email template delete -i welcome ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which email template would be deleted, without deleting it:\n` +
        c.command(
          `  $ frodo email template delete -i welcome -d ${s.connId}\n`
        ) +
        `  Show which email templates would be deleted, without deleting any:\n` +
        c.command(`  $ frodo email template delete -a -d ${s.connId}\n`) +
        `  Delete all email templates without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo email template delete -a -y ${s.connId}\n`)
    )
    .requireOneOf({ options: ['all', 'templateId'], purpose: 'what to delete' })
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
            what: 'all email templates',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // On a terminal the framework offers an email template to pick, after
        // the login, when -i was left out (cli record 0038). A failed login, a
        // declined pick and a failed read all stop here.
        if (!(await getTokens())) {
          process.exitCode = 1;
          return;
        }
        // delete by id
        if (options.templateId) {
          // a preview reads the email templates and deletes nothing; one that
          // is not there fails it, as it fails the delete
          if (options.dryRun) {
            const outcome = await previewEmailTemplateDelete(
              options.templateId
            );
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting email template...');
          const outcome = await deleteEmailTemplates(
            options.templateId,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          if (
            !(await confirmBulkDelete({
              what: 'all email templates',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: () => previewEmailTemplateDelete(),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            const outcome = await previewEmailTemplateDelete();
            if (!outcome) process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all email templates...');
          const outcome = await deleteEmailTemplates(
            undefined,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        } else {
          // an empty list leaves nothing to pick from
          printMessage('No email templates found to delete.');
        }
      }
      // end command logic inside action handler
    );

  return program;
}
