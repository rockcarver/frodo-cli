import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportManagedObjects } from '../../../ops/configManager/FrConfigManagedObjectsOps';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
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
    'frodo config pull managed-objects',
    [],
    deploymentTypes
  );

  program
    .description('Export managed-objects.')
    .addOption(
      selectorOption(
        '-i, --managed-object-id <id>',
        'Managed object id. If specified, only exports the managed object with the specified id.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '--custom-relationships',
        'Export custom relationship schemas.'
      )
    )
    .multiOp()
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export all managed objects to the folder ./config/managed-objects, one folder for each type:\n` +
        c.command(
          `  $ frodo config pull managed-objects -D ./config ${s.connId}\n`
        ) +
        `  Export one managed object:\n` +
        c.command(
          `  $ frodo config pull managed-objects -D ./config -i ${s.managedObjectType} ${s.connId}\n`
        ) +
        `  Export all managed objects and the custom relationship schemas of their properties:\n` +
        c.command(
          `  $ frodo config pull managed-objects -D ./config --custom-relationships ${s.connId}\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Exporting managed objects...');
        const outcome = await configManagerExportManagedObjects(
          options.managedObjectId,
          options.customRelationships,
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
