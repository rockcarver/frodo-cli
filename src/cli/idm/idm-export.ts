import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportAllConfigEntitiesToFile,
  exportAllConfigEntitiesToFiles,
  exportConfigEntityToFile,
  exportRawConfigEntityToFile,
  warnAboutOfflineConnectorServers,
} from '../../ops/IdmOps';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo idm export', [], deploymentTypes);

  program
    .description('Export IDM configuration objects.')
    .addOption(
      new Option(
        '-i, --entity-id <id>',
        'Config entity id/name. E.g. "managed", "sync", "provisioner-<connector-name>", etc. Cannot be used with -e, -a or -A.'
      ).conflicts(['entitiesFile', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Export file if -x or -a is provided. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-e, --entities-file <entities-file>',
        'Name of the entity file. Cannot be used with -i or --raw.'
      ).conflicts(['entityId', 'raw'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all IDM configuration objects into a single file in directory -D. Cannot be used with -i, -A, -x or --raw.'
      ).conflicts(['entityId', 'allSeparate', 'extract', 'raw'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all IDM configuration objects into separate JSON files in directory -D. Cannot be used with -i, -a, -f or --raw.'
      ).conflicts(['entityId', 'all', 'file', 'raw'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .addOption(
      new Option(
        '-M, --modified-properties',
        'Include modified properties in export (e.g. lastModifiedDate, lastModifiedBy, createdBy, creationDate, etc.). Cannot be used with --raw.'
      )
        .default(false, 'false')
        .conflicts(['raw'])
    )
    .addOption(
      new Option(
        '-x, --no-extract',
        'Do not extract and save idm scripts and save to separate files. Cannot be used with -a.'
      )
        .conflicts(['all'])
        .default(true, 'true')
    )
    .addOption(
      new Option(
        '-r, --raw',
        'Export the configuration object as IDM serves it, without the "idm" wrapper and without metadata, and with the scripts left inline, as with -x. The file is named <id>.json unless -f is given. Import it with "idm import --raw". A secret in it is encrypted (FRODO_EXPORT_KEY), so such a file is not one for the conf directory of IDM. Requires -i. Cannot be used with -a, -A, -e or -M.'
      ).conflicts(['all', 'allSeparate', 'entitiesFile', 'modifiedProperties'])
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export the sync mappings, with the scripts extracted to separate files:\n` +
        c.command(`  $ frodo idm export -i sync ${s.connId}\n`) +
        `  Export every IDM configuration object into a single file:\n` +
        c.command(`  $ frodo idm export -a -f idm-config.json ${s.connId}\n`) +
        `  Export every IDM configuration object into separate files in a directory:\n` +
        c.command(`  $ frodo idm export -A -D ./idm ${s.connId}\n`) +
        `  Export one configuration object as IDM serves it, without the "idm" wrapper, to sync.json (import it with "idm import --raw"):\n` +
        c.command(`  $ frodo idm export -i sync --raw ${s.connId}\n`)
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'entityId'],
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
        const entitiesMessage = options.entitiesFile
          ? ` specified in ${options.entitiesFile}`
          : '';
        const envMessage = options.envFile
          ? ` using ${options.envFile} for variable replacement`
          : '';
        const fileMessage = options.file ? ` into ${options.file}` : '';
        const directoryMessage = state.getDirectory()
          ? ` into separate files in ${state.getDirectory()}`
          : '';
        // export by id/name
        if (
          options.entityId &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting object "${options.entityId}"${envMessage}${fileMessage}...`
          );
          const outcome = options.raw
            ? await exportRawConfigEntityToFile(options.entityId, options.file)
            : await exportConfigEntityToFile(
                options.entityId,
                options.file,
                options.metadata,
                options.extract,
                options.modifiedProperties
              );
          if (!outcome) process.exitCode = 1;
          // --all -a
        } else if (
          options.all &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting IDM configuration objects${entitiesMessage}${envMessage}${fileMessage}...`
          );
          const outcome = await exportAllConfigEntitiesToFile(
            options.file,
            options.entitiesFile,
            options.metadata,
            options.allowFailures,
            options.modifiedProperties
          );
          if (!outcome) process.exitCode = 1;
          await warnAboutOfflineConnectorServers();
        }
        // require --directory -D for all-separate functions
        else if (options.allSeparate && !state.getDirectory()) {
          printMessage(
            '-D or --directory required when using -A or --all-separate',
            'error'
          );
          process.exitCode = 1;
          program.help();
        }
        // --all-separate -A
        else if (
          options.allSeparate &&
          (await getTokens(false, true, deploymentTypes))
        ) {
          verboseMessage(
            `Exporting IDM configuration objects${entitiesMessage}${envMessage}${directoryMessage}...`
          );
          const outcome = await exportAllConfigEntitiesToFiles(
            options.entitiesFile,
            options.metadata,
            options.extract,
            options.allowFailures,
            options.modifiedProperties
          );
          if (!outcome) process.exitCode = 1;
          await warnAboutOfflineConnectorServers();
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
