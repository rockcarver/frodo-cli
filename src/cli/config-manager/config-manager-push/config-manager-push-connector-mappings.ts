import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { ownedObjectsPushHelp } from '../../../ops/ApplicationOwnedObjectsHelp';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportMappings } from '../../../ops/configManager/FrConfigConnectorMappingOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push connector-mappings',
    [],
    deploymentTypes
  );

  program
    .description('Import connector mappings.')
    .addOption(
      selectorOption(
        '-i, --connector-mapping-id <id>',
        'Connector mapping id: the name of the mapping, without the sync/ prefix; imports only the connector mapping with the specified id, which is added to the sync configuration of the tenant or replaces the mapping with that name there (nothing is deleted). Without -i all the mappings of the folder replace the sync configuration: the mappings that the tenant holds and the folder lacks are deleted.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the sync configuration is replaced. Only a push of all the mappings asks, and only when the tenant holds mappings that the folder lacks (they are deleted); without a terminal it refuses in that case unless -y or -d is given. Has no effect with -i.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Only without -i: show which mappings a push of all the mappings would replace, add and delete (the tenant holds them and the folder lacks them), and check the folder as the push does (a folder that cannot be used fails with the same words and exit code 1), without pushing anything. The ESV placeholders that the files name are not checked against the ESVs of the tenant: only the push does that.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push one connector mapping of the folder ./config (it is added to the sync configuration, and nothing is deleted):\n` +
        c.command(
          `  $ frodo config push connector-mappings -i ${s.mappingId} -D ./config ${s.connId}\n`
        ) +
        `  Show what a push of all the mappings of the folder ./config would replace, add and delete, without pushing anything:\n` +
        c.command(
          `  $ frodo config push connector-mappings -D ./config --dry-run ${s.connId}\n`
        ) +
        `  Push all the mappings of the folder ./config: this replaces the sync configuration and deletes the mappings that the folder lacks. Without -y a terminal is asked first when mappings would be deleted; -y is required without a terminal:\n` +
        c.command(
          `  $ frodo config push connector-mappings -D ./config -y ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push connector-mappings -D ./config -y --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .addHelpText('after', ownedObjectsPushHelp('mappings'))
    .writesEsvPlaceholders({ files: true })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (options.dryRun && options.connectorMappingId) {
        // a dry run that went on to push would be worse than none
        printMessage(
          '--dry-run only shows what a push of all the mappings would replace and delete. Leave -i out, or leave --dry-run out to push the one mapping.',
          'error'
        );
        process.exitCode = 1;
        return;
      }

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing connector mappings');
        const outcome = await configManagerImportMappings(
          options.connectorMappingId,
          { yes: options.yes, dryRun: options.dryRun }
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
