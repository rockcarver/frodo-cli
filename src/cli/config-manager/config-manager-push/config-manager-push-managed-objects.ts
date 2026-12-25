import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportManagedObjects } from '../../../ops/configManager/FrConfigManagedObjectsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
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

/**
 * What the push does that the shared help of `--allow-failures` and `--allow-unresolved-esv` ("the other items still run") does not say
 * of it. A push without `-i` is one request for the whole folder, as the push of the connector mappings is for its folder.
 */
const WHAT_THE_PUSH_DOES =
  'Without -i the whole folder is sent in one request that replaces the managed configuration of the tenant: the types that the folder lacks are deleted, and when one type or file cannot be used or is refused (for an ESV placeholder, for example) nothing is sent and the command exits with code 1, so the other items do not run and --allow-failures does not change that. With -i only that type is merged into the configuration, and --allow-failures keeps exit code 0 only when a custom relationship schema file fails after its type was written.';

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
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import all managed objects and the custom relationship schemas in their schema folders:\n` +
        c.command(`  $ frodo config push managed-objects ${s.connId}\n`) +
        `  Import one managed object and its custom relationship schemas:\n` +
        c.command(
          `  $ frodo config push managed-objects -i ${s.managedObjectType} ${s.connId}\n`
        ) +
        `  Import all managed objects, and exit with code 0 although some relationship schemas could not be written:\n` +
        c.command(
          `  $ frodo config push managed-objects --allow-failures ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push managed-objects --allow-unresolved-esv ${s.connId}\n`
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

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing managed objects');
        const outcome = await configManagerImportManagedObjects(
          options.managedObjectId,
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
