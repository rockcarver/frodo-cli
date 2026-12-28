import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportManagedObjects } from '../../../ops/configManager/FrConfigManagedObjectsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { DRY_RUN_CHANGE_HELP } from '../../../utils/operation/PlanHeading';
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

/**
 * What the push does that the shared help of `--allow-failures` and `--allow-unresolved-esv` ("the other items still run") does not say
 * of it. A push without `-i` is one request for the whole folder, as the push of the connector mappings is for its folder.
 */
const WHAT_THE_PUSH_DOES =
  'Without -i the whole folder is sent in one request that replaces the managed configuration of the tenant: the types that the folder lacks are deleted. When the tenant holds such a type, a terminal is asked first and the answer no sends nothing; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking). When one type or file cannot be used or is refused (for an ESV placeholder, for example) nothing is sent and the command exits with code 1, so the other items do not run and --allow-failures does not change that. With -i only that type is merged into the configuration, and it exits with code 1 when anything of it fails, whatever --allow-failures says.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push managed-objects',
    [],
    deploymentTypes
  );

  program
    // the list of the group shows the short text, not the paragraph below it
    .summary('Import managed objects and their custom relationship schemas.')
    .description(
      `Import managed objects and their custom relationship schemas.\n\n${WHAT_THE_PUSH_DOES}`
    )
    .addOption(
      selectorOption(
        '-i, --managed-object-id <id>',
        'Managed object id; imports only the specified managed object.',
        ['-n', '--name']
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the managed configuration of the tenant is replaced. Only a push of all the managed objects asks, and only when the tenant holds types that the folder lacks (they are deleted); without a terminal it refuses in that case unless -y or -d is given. Has no effect with -i.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Only without -i: show which managed object types a push of the whole folder would replace, add and delete (the tenant holds them and the folder lacks them), and check the folder as the push does (a folder that cannot be used fails with the same words and exit code 1), without sending anything. The ESV placeholders that the files name are not checked against the ESVs of the tenant: only the push does that.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show which managed object types a push of the folder ./config would replace, add and delete, without sending anything:\n` +
        c.command(
          `  $ frodo config push managed-objects -D ./config --dry-run ${s.connId}\n`
        ) +
        `  Import all managed objects and the custom relationship schemas in their schema folders: this replaces the managed configuration and deletes the types that the folder lacks. Without -y a terminal is asked first when types would be deleted; -y is required without a terminal:\n` +
        c.command(`  $ frodo config push managed-objects -y ${s.connId}\n`) +
        `  Import one managed object and its custom relationship schemas:\n` +
        c.command(
          `  $ frodo config push managed-objects -i ${s.managedObjectType} ${s.connId}\n`
        ) +
        `  Import all managed objects, and exit with code 0 although some relationship schemas could not be written:\n` +
        c.command(
          `  $ frodo config push managed-objects -y --allow-failures ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push managed-objects -y --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .multiOp()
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

      if (options.dryRun && options.managedObjectId) {
        // a dry run that went on to push would be worse than none
        printMessage(
          '--dry-run only shows what a push of all the managed objects would replace and delete. Leave -i out, or leave --dry-run out to push the one type.',
          'error'
        );
        process.exitCode = 1;
        return;
      }

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing managed objects');
        const outcome = await configManagerImportManagedObjects(
          options.managedObjectId,
          options.allowFailures,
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
