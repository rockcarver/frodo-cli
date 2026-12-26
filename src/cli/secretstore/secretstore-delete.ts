import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteSecretStore,
  deleteSecretStores,
  previewDeleteSecretStore,
  previewDeleteSecretStores,
} from '../../ops/SecretStoreOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLASSIC_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo secretstore delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete secret stores.')
    .addOption(
      new Option(
        '-i, --secretstore-id <secretstore-id>',
        'Secret store id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-t, --secretstore-type <secretstore-type>',
        'Secret store type id of the secret store. Only necessary if there are multiple secret stores with the same secret store id. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(new Option('-g, --global', 'Delete global secret stores.'))
    .addOption(
      new Option(
        '-a, --all',
        'Delete all secret stores. Cannot be used with -i or -t.'
      ).conflicts(['secretstoreId', 'secretstoreType'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which secret stores would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all secret stores. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({
      options: ['all', 'secretstoreId'],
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
            what: 'all secret stores',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        // The login comes first: a secret store that was not given is asked
        // for by the framework once it worked (a secret store picker, record
        // 0038), and a declined pick makes getTokens fail.
        if (await getTokens(false, true, deploymentTypes)) {
          if (options.secretstoreId && options.dryRun) {
            if (
              !(await previewDeleteSecretStore(
                options.secretstoreId,
                options.secretstoreType,
                options.global
              ))
            )
              process.exitCode = 1;
          } else if (options.secretstoreId) {
            verboseMessage(`Deleting secret store ${options.secretstoreId}...`);
            const outcome = await deleteSecretStore(
              options.secretstoreId,
              options.secretstoreType,
              options.global
            );
            if (!outcome) process.exitCode = 1;
          } else if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: 'all secret stores',
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: planAfterHeading(() =>
                  previewDeleteSecretStores(options.global)
                ),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              if (
                !(await previewDeleteSecretStores(
                  options.global,
                  options.allowFailures
                ))
              )
                process.exitCode = 1;
              return;
            }
            verboseMessage(
              `Deleting all${options.global ? ' global' : ''} secret stores...`
            );
            const outcome = await deleteSecretStores(
              options.global,
              options.allowFailures
            );
            if (!outcome) process.exitCode = 1;
          } else {
            // neither -i nor -a: the picker had no secret store to offer.
            // Never fall through to deleting all secret stores.
            printMessage('There is no secret store to choose from.', 'error');
            process.exitCode = 1;
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );
  return program;
}
