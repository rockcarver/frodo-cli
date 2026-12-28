import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  importEntityfromFile,
  importEverythingFromFile,
  importEverythingFromFiles,
} from '../../ops/ConfigOps';
import { deletionGate } from '../../ops/IdmReplacementGuard';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import {
  checkCleanImport,
  CLEAN_HELP,
  confirmCleanImport,
} from '../../utils/operation/CleanImport';
import { DRY_RUN_CHANGE_HELP } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config import');

  program
    .summary('Import the full configuration from JSON.')
    .description(
      'Import the full configuration from JSON.\n\nThe configuration objects of Identity Management are written as they are, so what one holds a list of is deleted where the import lacks it: the managed object types of "managed", the connector mappings of "sync", the themes of "ui/themerealm", the versions of the terms and conditions of "selfservice.terms", the security questions of "selfservice.kba", the connector servers, clients and groups of "provisioner.openicf.connectorinfoprovider", and the organization privileges of "privilegeAssignments", "privileges" and "<realm>OrgPrivileges". The import of IGA workflows also removes the request form assignments to workflow nodes that are gone after it. When the import would delete something, a terminal is asked first, before anything is sent, and the answer no sends nothing; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).'
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the file to import. Cannot be used with -A. If included without -a, it will import the single entity within the file.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all configuration from the single file -f. Cannot be used with -A or -g.'
      ).conflicts(['allSeparate', 'global'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all configuration from separate (.json) files in the (working) directory -D. Cannot be used with -f, -a or -g.'
      ).conflicts(['file', 'all', 'global'])
    )
    .addOption(new Option('--clean', CLEAN_HELP))
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before --clean deletes services, or before the import deletes what it lacks of the lists above, which is asked only when there is something to delete. Without a terminal a command that would ask is refused unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing and ask nothing: show what the import would delete of the lists above, and which request form assignments it would remove. It does not look at anything else that the import holds. --clean deletes nothing with it.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .addOption(
      new Option(
        '--re-uuid-journeys',
        'Generate new UUIDs for all journey nodes during import.'
      ).default(false, 'off')
    )
    .addOption(
      new Option(
        '--re-uuid-scripts',
        'Create new UUIDs for the scripts upon import. Use this to duplicate scripts or create a new versions of the same scripts.'
      ).default(false, 'off')
    )
    .addOption(
      new Option(
        '--re-uuid-custom-nodes',
        'Create new UUIDs for the custom nodes upon import. Use this to duplicate custom nodes or create a new versions of the same custom nodes.'
      ).default(false, 'off')
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--default',
          'Import all scripts including the default scripts.'
        )
      )
    )
    .addOption(
      new Option(
        '-c, --only-custom',
        'Only import custom request types (IGA cloud deployments only).'
      )
    )
    .addOption(
      new Option(
        '--include-active-values',
        'Import any secret values contained in the import file. By default, secret values are encrypted server-side in the environment they are exported from. Use --source <host url> to import a file exported from another environment than the one you are importing to.'
      )
    )
    .addOption(
      new Option('--no-validate', 'Do not validate journeys during import.')
    )
    .addOption(
      new Option(
        '--source <host url>',
        'Host URL of the environment which performed secret value encryption. The URL must resolve to an existing connection profile. Use this option to import a file that was exported from a different source environment than the one you are importing to.'
      )
    )
    .addOption(
      new Option(
        '-g, --global',
        'Import global entity. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '--static',
        'Import only static configuration: what an environment promotion carries (journeys, scripts, themes and the like). With --dynamic it imports both, which is also what happens without either.'
      )
    )
    .addOption(
      new Option(
        '--dynamic',
        'Import only dynamic configuration: everything that is not static, which is what an environment promotion does not carry (OAuth2 clients, agents, CIMD profiles, policies, SAML providers, ESVs and the like). With --static it imports both, which is also what happens without either.'
      )
    )
    .addHelpText(
      'after',
      c.positive(`How Frodo handles secrets:\n`) +
        c.positive(
          `  Frodo supports exporting and importing of ESV secret values. To leave stuartship of secret values with the cloud environment where they belong, frodo always encrypts values using either encryption keys from the source environment (default) or the target environment (--target parameter). Frodo never exports secrets in the clear.\n\n`
        ) +
        c.positive(`Realms on Identity Cloud:\n`) +
        `  Frodo imports every realm it finds in the export. A default export from Identity Cloud holds a root realm (its policies, policy sets and resource types, and with -R, --read-only its read-only authorization definitions), and importing it makes Frodo attempt the root realm of the target. Identity Cloud denies access to most other root realm config.\n` +
        `  To leave the root realm out, remove the realm/root directory (with -a: the root realm from the file) before you import.\n\n` +
        `Usage Examples:\n` +
        `  The examples pass -y so that they ask nothing: without it a terminal is asked before the import deletes anything.\n` +
        `  Show what an import would delete, without sending anything:\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --dry-run ${s.connId}\n`
        ) +
        `  Restore global and active realm configuration including active secret values from a single file (Note: config export must have been performed using the --include-active-values option):\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --include-active-values -y ${s.connId}\n`
        ) +
        `  Restore global and active realm configuration including active secret values from separate files in a directory structure (Note: config export must have been performed using the --include-active-values option):\n` +
        c.command(
          `  $ frodo config import -A -D ${s.connId}-backup --include-active-values -y ${s.connId}\n`
        ) +
        `  Import the global config and the realm from a directory that was exported for version control, for example with frodo config export -rgAND (see the examples of that command):\n` +
        c.command(`  $ frodo config import -A -D . -y ${s.connId}\n`) +
        `  Import only the static configuration, the part an environment promotion carries, from a single file:\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --static -y ${s.connId}\n`
        ) +
        `  Import only the dynamic configuration, everything a promotion does not carry:\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --dynamic ${s.connId}\n`
        ) +
        `  Import configuration whose scripts name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the import refuses such a script):\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --allow-unresolved-esv -y ${s.connId}\n`
        ) +
        `  Import global and active realm configuration including active secret values, wich were exported from another environment using the --include-active-values option but without using the --target parameter, therefore requiring the --source parameter on import:\n` +
        `  The --source parameter instructs frodo to decrypt the secret values during import using the source environment, which was used to encrypt them.\n` +
        `  Using the --source parameter, the source environment must be available at the time of import and the person performing the import must have a connection profile for the source environment.\n` +
        c.command(
          `  $ frodo config import -a -f Alpha.everything.json --include-active-values --source ${s.connId} -y ${s.connId2}\n`
        )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'file'],
      purpose: 'what to import',
    })
    .multiOp()
    .writesEsvPlaceholders()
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
        const importOptions = {
          reUuidJourneys: options.reUuidJourneys,
          reUuidScripts: options.reUuidScripts,
          reUuidCustomNodes: options.reUuidCustomNodes,
          cleanServices: options.clean,
          includeDefault: options.default,
          includeActiveValues: options.includeActiveValues,
          source: options.source,
          onlyCustom: options.onlyCustom,
          validateJourneys: options.validate,
          includeStatic: options.static || !options.dynamic,
          includeDynamic: options.dynamic || !options.static,
        };
        // asked before anything is sent, after the data was read
        const gate = deletionGate({
          yes: options.yes,
          dryRun: options.dryRun,
        });
        // Require --file -f for all function
        if (options.all && !options.file) {
          printMessage('-f or --file required when using -a or --all', 'error');
          process.exitCode = 1;
          program.help();
        }
        // require --directory -D for all-separate function
        else if (options.allSeparate && !state.getDirectory()) {
          printMessage(
            '-D or --directory required when using -A or --all-separate',
            'error'
          );
          process.exitCode = 1;
          program.help();
        }
        // unrecognized combination of options or no options
        else if (!(options.all || options.allSeparate || options.file)) {
          verboseMessage(
            'Unrecognized combination of options or no options...'
          );
          process.exitCode = 1;
          program.help();
        }
        // a run that nobody can be asked about is refused before the login
        else if (
          options.clean &&
          !options.dryRun &&
          !checkCleanImport(options.yes, true)
        ) {
          process.exitCode = 1;
        }
        // a failed login has printed its reason: that is the whole answer
        else if (!(await getTokens())) {
          process.exitCode = 1;
        }
        // --clean deletes services: a terminal is asked before anything is written
        else if (
          options.clean &&
          !options.dryRun &&
          !(await confirmCleanImport(options.yes))
        ) {
          process.exitCode = 1;
        }
        // --all -a
        else if (options.all) {
          verboseMessage('Importing everything from a single file...');
          const outcome = await importEverythingFromFile(
            options.file,
            importOptions,
            options.allowFailures,
            gate
          );
          if (!outcome) process.exitCode = 1;
        }
        // --all-separate -A
        else if (options.allSeparate) {
          verboseMessage('Importing everything from separate files...');
          const outcome = await importEverythingFromFiles(
            importOptions,
            options.allowFailures,
            gate
          );
          if (!outcome) process.exitCode = 1;
        }
        // Import entity from file
        else {
          verboseMessage('Importing config entity from file...');
          const outcome = await importEntityfromFile(
            options.file,
            options.global,
            importOptions,
            gate
          );
          if (!outcome) process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
