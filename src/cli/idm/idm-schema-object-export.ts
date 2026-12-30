import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportConfigEntityToFile,
  exportManagedObjectsToFiles,
  exportManagedObjectToFile,
  warnAboutOfflineConnectorServers,
} from '../../ops/IdmOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm schema object export',
    [],
    deploymentTypes
  );

  program
    .description('Export IDM managed object schema definition.')
    .addOption(
      new Option(
        '-a, --all',
        'Export all IDM configuration managed objects into a single file in directory -D. Cannot be used with -o, -A or -x.'
      ).conflicts(['managedObject', 'allSeparate', 'extract'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all managed object schema definitions into separate JSON files in directory -D. Cannot be used with -o, -f, -a or -x.'
      ).conflicts(['managedObject', 'file', 'all', 'extract'])
    )
    .addOption(
      new Option(
        '-o, --managed-object <type>',
        'Managed object type. Cannot be used with -a or A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Export file if -x or -a are included. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Do not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '-x, --no-extract',
        'Do not extract and save idm scripts to separate files. Cannot be used with -a or -A.'
      )
        .conflicts(['all', 'allSeparate'])
        .default(true, 'true')
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export the "${s.managedObjectTitle}" managed object type:\n` +
        c.command(
          `  $ frodo idm schema object export -o ${s.managedObjectType} ${s.amBaseUrl}\n`
        ) +
        `  Export it to a specific file:\n` +
        c.command(
          `  $ frodo idm schema object export -o ${s.managedObjectType} -f ${s.managedObjectType}.managed.object.json ${s.connId}\n`
        ) +
        `  Export every managed object type into a single file:\n` +
        c.command(
          `  $ frodo idm schema object export -a -f all-managed-objects.json ${s.connId}\n`
        ) +
        `  Export every managed object type into separate files, one per type:\n` +
        c.command(
          `  $ frodo idm schema object export -A -D ./managed-objects ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'managedObject'],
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
        const envMessage = options.envFile
          ? ` using ${options.envFile} for variable replacement`
          : '';
        const fileMessage = options.file ? ` into ${options.file}` : '';
        const directoryMessage = state.getDirectory()
          ? ` into separate files in ${state.getDirectory()}`
          : '';
        // -o, --managed-object <type>
        if (
          options.managedObject &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting managed object "${options.managedObject}"${envMessage}${fileMessage}...`
          );
          const outcome = await exportManagedObjectToFile(
            options.managedObject,
            options.file,
            options.extract
          );
          if (!outcome) process.exitCode = 1;
        } // -a, --all
        else if (
          options.all &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting managed objects ${envMessage}${fileMessage}...`
          );
          const outcome = await exportConfigEntityToFile(
            'managed',
            options.file,
            options.metadata,
            false
          );
          if (!outcome) process.exitCode = 1;
        } // -A, --all-separate
        else if (
          options.allSeparate &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting managed objects ${envMessage}${directoryMessage}...`
          );
          const outcome = await exportManagedObjectsToFiles(
            options.metadata,
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
          await warnAboutOfflineConnectorServers();
        } // unrecognized combination of options or no options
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
