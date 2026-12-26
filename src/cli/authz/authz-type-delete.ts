import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteResourceTypeById,
  deleteResourceTypes,
  deleteResourceTypeUsingName,
  previewDeleteResourceType,
  previewDeleteResourceTypes,
} from '../../ops/ResourceTypeOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo authz type delete');

  program
    .description('Delete authorization resource types.')
    .addOption(
      new Option(
        '-i, --type-id <type-id>',
        'Variable id. Cannot be used with -n or -a.'
      ).conflicts(['typeName', 'all'])
    )
    .addOption(
      new Option(
        '-n, --type-name <type-name>',
        'Resource type name. Cannot be used with -i or -a.'
      ).conflicts(['typeId', 'all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all resource types in a realm. Cannot be used with -i or -n.'
      ).conflicts(['typeId', 'typeName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which resource types would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all resource types. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({
      options: ['all', 'typeId', 'typeName'],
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
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all resource types',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // the framework resolves a missing entity option (a pick) inside getTokens
        // (cli record 0038), so log in before the options are read
        const loggedIn = await getTokens();
        // a dry run of one
        if (
          loggedIn &&
          options.dryRun &&
          (options.typeId || options.typeName)
        ) {
          if (
            !(await previewDeleteResourceType(options.typeId, options.typeName))
          )
            process.exitCode = 1;
        }
        // delete by uuid
        else if (loggedIn && options.typeId) {
          verboseMessage('Deleting authorization resource type...');
          const outcome = await deleteResourceTypeById(options.typeId);
          if (!outcome) process.exitCode = 1;
        }
        // delete by name
        else if (loggedIn && options.typeName) {
          verboseMessage('Deleting authorization resource type...');
          const outcome = await deleteResourceTypeUsingName(options.typeName);
          if (!outcome) process.exitCode = 1;
        }
        // --all -a
        else if (loggedIn && options.all) {
          if (
            !(await confirmBulkDelete({
              what: 'all resource types',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(() => previewDeleteResourceTypes()),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            if (!(await previewDeleteResourceTypes(options.allowFailures)))
              process.exitCode = 1;
            return;
          }
          verboseMessage('Deleting all authorization resource types...');
          const outcome = await deleteResourceTypes(options.allowFailures);
          if (!outcome) process.exitCode = 1;
        }
        // No branch ran: with requireOneOf satisfied, the only way
        // here is getTokens() failing -- keep the old exit-1 semantics
        // (the removed else handled auth failure too).
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
