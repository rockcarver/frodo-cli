import fs from 'fs';
import path from 'path';
import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  confirmSchemaChange,
  getIdmImportDataFromIdmDirectory,
  getSchemaBearingObjectNames,
  importAllConfigEntitiesFromFiles,
  importConfigEntityByIdFromFile,
  importManagedObjectFromFile,
  schemaImportGate,
  warnSchemaChanges,
} from '../../ops/IdmOps';
import { DRY_RUN_CHANGE_HELP } from '../../utils/operation/PlanHeading';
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
  const program = new FrodoCommand(
    'frodo idm schema object import',
    [],
    deploymentTypes
  );

  program
    .summary('Import IDM managed object schema definition.')
    .description(
      'Import IDM managed object schema definition.\n\nWith -f and -D the managed configuration is written as a whole, so the managed object types that the import lacks are deleted (with -D every other configuration of the directory is written too, so what it lacks of the lists in them is deleted: connector mappings, themes, terms and conditions versions, security questions, connector servers and organization privileges). When the tenant holds something that the import would delete, a terminal is asked first, before anything is sent; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).'
    )
    .addOption(new Option('-f, --file [file]', 'Import file.'))
    .addOption(
      new Option(
        '-o, --managed-object',
        'Import a single managed object type. Requires -f to specify the file.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Answer y/yes to all prompts: the one about schema changes, and the ones before the import deletes anything.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing and ask nothing: show what the import would replace, add and delete, and which types it defines the schema of.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import the "${s.managedObjectTitle}" managed object type, exported earlier with -o:\n` +
        c.command(
          `  $ frodo idm schema object import -o -f ${s.managedObjectType}.managed.object.json -y ${s.amBaseUrl}\n`
        ) +
        `  Import every managed object type from a single file, exported earlier with -a:\n` +
        c.command(
          `  $ frodo idm schema object import -f all-managed-objects.json -y ${s.connId}\n`
        ) +
        `  Import every managed object type from a directory of separate files, exported earlier with -A:\n` +
        c.command(
          `  $ frodo idm schema object import -D ./managed-objects -y ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['directory', 'file'],
      purpose: 'where to import from',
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
        const fileMessage = options.file ? ` from ${options.file}` : '';
        const directoryMessage = state.getDirectory()
          ? ` from separate files in ${state.getDirectory()}`
          : '';
        const gate = schemaImportGate({
          yes: options.yes,
          dryRun: options.dryRun,
        });

        // require -D --directory or -f --file to import managed objects
        if (!state.getDirectory() && !options.file) {
          printMessage(
            '-D, --directory or -f, --file required to import managed objects',
            'error'
          );
          // `program.help()` calls `process.exit()` internally, reading
          // whatever `process.exitCode` already is at that point (defaulting
          // to 0) -- it must be set *before* this call, not after, or the
          // command silently exits 0 despite the error just printed.
          process.exitCode = 1;
          program.help();
        }
        // a failed login has printed its reason: that is the whole answer
        else if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
        } // -o, --managed-object
        else if (options.managedObject && options.file) {
          const fileData = fs.readFileSync(
            path.resolve(process.cwd(), options.file),
            'utf8'
          );
          const object = JSON.parse(fileData);
          // one type is merged into the configuration, so nothing is deleted
          const names = getSchemaBearingObjectNames([object]);
          warnSchemaChanges(names);
          if (
            !options.dryRun &&
            names.length > 0 &&
            !(await confirmSchemaChange(options.yes === true))
          ) {
            printMessage('Import aborted.', 'warn');
            process.exitCode = 1;
            return;
          }
          verboseMessage(
            `Importing managed object ${envMessage}${fileMessage}...`
          );
          const outcome = await importManagedObjectFromFile(
            options.file,
            undefined,
            options.dryRun
          );
          if (!outcome) process.exitCode = 1;
        } else if (options.file) {
          verboseMessage(
            `Importing IDM configuration objects ${envMessage}${fileMessage}`
          );
          const outcome = await importConfigEntityByIdFromFile(
            'managed',
            options.file,
            false,
            gate
          );
          if (!outcome) process.exitCode = 1;
        } else {
          // the directory with the separate files of every config entity: a file of it that cannot be read ends the command
          // here, before anything is sent
          await getIdmImportDataFromIdmDirectory(state.getDirectory());
          verboseMessage(
            `Importing IDM configuration objects ${envMessage}${directoryMessage}`
          );
          const outcome = await importAllConfigEntitiesFromFiles(
            undefined,
            false,
            options.allowFailures,
            gate
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
