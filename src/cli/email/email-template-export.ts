import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportEmailTemplatesToFile,
  exportEmailTemplatesToFiles,
  exportEmailTemplateToFile,
} from '../../ops/EmailTemplateOps';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo email template export',
    [],
    deploymentTypes
  );

  program
    .description('Export email templates.')
    .addOption(
      new Option(
        '-i, --template-id <template-id>',
        'Email template id/name. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Name of the export file. Defaults to <template-id>.template.email.json. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all email templates to a single file. Cannot be used with -i or -A.'
      ).conflicts(['templateId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all email templates as separate files <template-id>.template.email.json. Cannot be used with -i, -f and -a.'
      ).conflicts(['templateId', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'templateId'],
      purpose: 'what to export',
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
        // export by id/name
        // On a terminal the framework offers an email template to pick, after
        // the login, when none of -i, -a and -A was given (cli record 0038).
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        if (options.templateId) {
          verboseMessage(
            `Exporting email template "${
              options.templateId
            }" from realm "${state.getRealm()}"...`
          );
          const outcome = await exportEmailTemplateToFile(
            options.templateId,
            options.file,
            options.metadata
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage('Exporting all email templates to a single file...');
          const outcome = await exportEmailTemplatesToFile(
            options.file,
            options.metadata
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage('Exporting all email templates to separate files...');
          const outcome = await exportEmailTemplatesToFiles(
            options.metadata,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // No branch ran: with requireOneOf satisfied, the only way here is a
        // realm with no email template to pick from -- exit 1, as before.
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
