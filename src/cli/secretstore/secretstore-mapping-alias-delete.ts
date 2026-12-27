import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteSecretStoreMappingAlias,
  deleteSecretStoreMappingAliases,
  previewDeleteSecretStoreMappingAliases,
} from '../../ops/SecretStoreOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { canPrompt } from '../../utils/interactive/PromptGateState';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const {
  DEPLOYMENT_TYPES,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
} = frodo.utils.constants;

const deploymentTypes = DEPLOYMENT_TYPES;
const globalDeploymentTypes = [
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

const { canSecretStoreHaveMappings } = frodo.secretStore;

export default function setup() {
  const program = new FrodoCommand(
    'frodo secretstore mapping alias delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete secret store mapping aliases.')
    .addOption(
      new Option(
        '-i, --secretstore-id <secretstore-id>',
        'Secret store id of the secret store where the mapping belongs.'
      )
    )
    .addOption(
      new Option(
        '-t, --secretstore-type <secretstore-type>',
        'Secret store type id. Only necessary if there are multiple secret stores with the same secret store id.'
      )
    )
    .addOption(
      new Option('-s, --secret-id <secret-id>', 'Secret label of the mapping.')
    )
    .addOption(
      new Option(
        '-a, --alias <alias>',
        'The alias to delete. Cannot be used with --all.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '--all',
        'Delete all aliases except for the active one in the mapping. Cannot be used with -a.'
      ).conflicts(['alias'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which aliases would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all aliases except the active one. Required with --all when there is no terminal.'
      )
    )
    .addOption(
      new Option(
        '-g, --global',
        'Delete aliases for global secret stores. For classic deployments only.'
      )
    )
    .requireOneOf({
      options: [
        'alias',
        'all',
        'global',
        'secretId',
        'secretstoreId',
        'secretstoreType',
      ],
      purpose: 'what to delete',
    })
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
            what: 'all aliases except the active one',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        const tokenTypes = options.global
          ? globalDeploymentTypes
          : deploymentTypes;
        const typeHasNoMappings =
          options.secretstoreType &&
          !canSecretStoreHaveMappings(options.secretstoreType);
        // What was not given is asked for by the framework once the login
        // worked (a secret store and mapping picker, record 0038), so in a
        // terminal the login comes first. Without a terminal nothing is asked
        // and the command runs as it always did.
        let loggedIn = false;
        if (
          !typeHasNoMappings &&
          canPrompt() &&
          (!options.secretstoreId || !options.secretId)
        ) {
          if (!(await getTokens(false, true, tokenTypes))) {
            process.exitCode = 1;
            return;
          }
          loggedIn = true;
        }
        const login = async () =>
          loggedIn || (await getTokens(false, true, tokenTypes));
        if (typeHasNoMappings) {
          printMessage(
            `'${options.secretstoreType}' does not have mappings.`,
            'error'
          );
          process.exitCode = 1;
        } else if (
          options.secretstoreId &&
          options.secretId &&
          options.alias &&
          (await login())
        ) {
          if (options.dryRun) {
            if (
              !(await previewDeleteSecretStoreMappingAliases(
                options.secretstoreId,
                options.secretstoreType,
                options.secretId,
                options.global,
                options.alias
              ))
            )
              process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting alias ${options.alias} from secret store mapping ${options.secretId} from secret store ${options.secretstoreId}...`
          );
          const outcome = await deleteSecretStoreMappingAlias(
            options.secretstoreId,
            options.secretstoreType,
            options.secretId,
            options.alias,
            options.global
          );
          if (!outcome) process.exitCode = 1;
        } else if (
          options.secretstoreId &&
          options.secretId &&
          options.all &&
          (await login())
        ) {
          const preview = () =>
            previewDeleteSecretStoreMappingAliases(
              options.secretstoreId,
              options.secretstoreType,
              options.secretId,
              options.global
            );
          if (
            !(await confirmBulkDelete({
              what: 'all aliases except the active one',
              yes: options.yes,
              dryRun: options.dryRun,
              showPlan: planAfterHeading(preview),
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          if (options.dryRun) {
            if (!(await preview())) process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Deleting all aliases except active one from secret store mapping ${options.secretId} from secret store ${options.secretstoreId}...`
          );
          const outcome = await deleteSecretStoreMappingAliases(
            options.secretstoreId,
            options.secretstoreType,
            options.secretId,
            options.global
          );
          if (!outcome) process.exitCode = 1;
        } else {
          printMessage(
            'Unrecognized combination of options or no options...',
            'error'
          );
          program.outputHelp();
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );
  return program;
}
