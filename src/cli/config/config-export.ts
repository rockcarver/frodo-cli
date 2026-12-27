import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportEverythingToFile,
  exportEverythingToFiles,
} from '../../ops/ConfigOps';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config export');

  program
    .summary('Export the full configuration as JSON.')
    .description(
      `Export the full configuration of an Identity Cloud, ForgeOps or Classic deployment as JSON, to a single file (-a) or to separate files (-A).\n` +
        `By default, it exports the global config and the realms (on Identity Cloud alpha and bravo, plus the policies, policy sets and resource types of the root realm), without read-only config such as the application, condition and subject types and the default email templates. On Identity Cloud it also leaves out the realm definitions and the script types, which an import into Identity Cloud skips (an export from Classic or ForgeOps holds them, unless it is limited to the active realm with -r or to --dynamic config). Add -R, --read-only to include all of that. Default scripts need -d, --default.\n` +
        `Additionally, there is a flag to export config for only the specified realm, a flag to export only global config, and many other flags to customize the export. Use the -h or --help to see them all and to also see usage examples.`
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the export file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export everything to a single file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export everything to separate files in the -D directory. Cannot be used with -f or -a.'
      ).conflicts(['file', 'all'])
    )
    .addOption(
      new Option(
        '--use-string-arrays',
        'Where applicable, use string arrays to store multi-line text (e.g. scripts).'
      ).default(false, 'off')
    )
    .addOption(
      new Option(
        '--no-decode',
        'Do not include decoded variable value in variable export.'
      ).default(false, 'false')
    )
    .addOption(
      new Option(
        '-x, --no-extract',
        'Do not extract scripts and server properties from the exported file to a separate file.'
      ).default(true, 'true')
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
        'Include modified properties in export (e.g. lastModifiedDate, lastModifiedBy, createdBy, creationDate, etc.)'
      ).default(false, 'false')
    )
    .addOption(
      new Option(
        '--no-coords',
        'Do not include the x and y coordinate positions of the journey/tree nodes.'
      )
    )
    .addOption(
      new Option(
        '-d, --default',
        'Export all scripts including the default scripts.'
      )
    )
    .addOption(
      new Option(
        '-R, --read-only',
        'Export read-only config (with the exception of default scripts) in addition to the importable config. On Identity Cloud this adds the realm definitions, the script types and the read-only authorization definitions of the root realm (application, condition and subject types, decision combiners, subject attributes).'
      )
    )
    .addOption(
      new Option(
        '-r, --realm-only',
        'Export only the config for the active realm (on Identity Cloud alpha, unless you name another realm after the host). If -g, --global-only is also active, then the global config will also be exported.'
      )
    )
    .addOption(
      new Option(
        '-g, --global-only',
        'Export only the global config. If -r, --realm-only is also active, then the corresponding active realm config will also be exported.'
      )
    )
    .addOption(
      new Option(
        '--include-active-values',
        'Include the currently active (and loaded) secret value in the export. By default, secret values are encrypted server-side in the environment they are exported from. Use --target <host url> to have another environment perform the encryption.'
      )
    )
    .addOption(
      new Option(
        '--target <host url>',
        'Host URL of the environment to perform secret value encryption. The URL must resolve to an existing connection profile. Use this option to generate an export that can be imported into the target environment without requiring admin access to the source environment.'
      )
    )
    .addOption(
      new Option(
        '-c, --only-custom',
        'Only export custom request types (IGA cloud deployments only).'
      )
    )
    .addOption(
      new Option(
        '--static',
        'Export only static configuration: what an environment promotion carries (journeys, scripts, themes and the like). With --dynamic it exports both, which is also what happens without either.'
      )
    )
    .addOption(
      new Option(
        '--dynamic',
        'Export only dynamic configuration: everything that is not static, which is what an environment promotion does not carry (OAuth2 clients, agents, CIMD profiles, policies, SAML providers, ESVs and the like). With --static it exports both, which is also what happens without either.'
      )
    )
    .addHelpText(
      'after',
      c.positive(`How Frodo handles secrets:\n`) +
        c.positive(
          `  Frodo supports exporting and importing of ESV secret values. To leave stuartship of secret values with the cloud environment where they belong, frodo always encrypts values using either encryption keys from the source environment (default) or the target environment (--target parameter). Frodo never exports secrets in the clear.\n\n`
        ) +
        c.positive(`Realms on Identity Cloud:\n`) +
        `  A default export holds the global config, the alpha and bravo realms, and the policies, policy sets and resource types of the root realm; Identity Cloud denies access to most other root realm config. -R, --read-only adds the read-only authorization definitions of the root realm (application, condition and subject types, decision combiners, subject attributes).\n` +
        `  Use -r to limit the export to the active realm and -g to limit it to the global config. Use both for the global config plus the active realm.\n\n` +
        `Usage Examples:\n` +
        `  Export global and realm configuration for version control (e.g. Git) into the current directory.\n` +
        `  Note that -A exports everything to separate files in the -D directory and, unless you add -x (--no-extract), scripts and server properties are extracted into files of their own, which makes changes to them easier to track, and -N removes metadata since it changes every export (you may consider using --no-coords as well if you don't care to track node positions in journeys):\n` +
        c.command(`  $ frodo config export -AND . ${s.connId}\n`) +
        `  Export the global config and only the active realm for version control (on Identity Cloud the active realm is alpha unless you name another one after the connection profile, for example bravo):\n` +
        c.command(`  $ frodo config export -rgAND . ${s.connId}\n`) +
        `  Export global and realm configuration from cloud to be later imported into a classic, on-prem deployment.\n` +
        `  Note -R is needed because a default export from cloud leaves out the realm definitions and the script types, which a classic on-prem deployment can import, and -d adds the default scripts:\n` +
        c.command(`  $ frodo config export -adR ${s.connId}\n`) +
        `  Export only the bravo realm configuration:\n` +
        c.command(`  $ frodo config export -ar ${s.connId} bravo\n`) +
        `  Export only the static configuration, the part an environment promotion carries, to a single file:\n` +
        c.command(`  $ frodo config export -a --static ${s.connId}\n`) +
        `  Export only the dynamic configuration, everything a promotion does not carry:\n` +
        c.command(`  $ frodo config export -a --dynamic ${s.connId}\n`) +
        `  Backup global and realm configuration including active secret values to a single file (Note: only values of active and loaded secrets can be exported):\n` +
        c.command(
          `  $ frodo config export -a --include-active-values ${s.connId}\n`
        ) +
        `  Backup global and realm configuration including active secret values to individual files in a directory structure (Note: only values of active and loaded secrets can be exported):\n` +
        c.command(
          `  $ frodo config export -A -D ${s.connId}-backup --include-active-values ${s.connId}\n`
        ) +
        `  Export global and realm configuration including active secret values for import into another environment.\n` +
        `  The --target parameter instructs frodo to encrypt the exported secret values using the target environment so they can be imported into that target environment without requiring the source environment they were exported from.\n` +
        `  Using the --target parameter, the target environment must be available at the time of export and the person performing the export must have a connection profile for the target environment.\n` +
        `  Without the --target parameter, the source environment must be available at the time of import and the person performing the import must have a connection profile for the source environment.\n` +
        c.command(
          `  $ frodo config export -a --include-active-values --target ${s.connId2} ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['all', 'allSeparate'],
      purpose: 'what to export',
    })
    .multiOp()
    // the realm limits the export only with -r, --realm-only: only then is it
    // worth asking for one, and only on a command line that was incomplete
    // anyway (records 0001 and 0047)
    .realmPickerOnlyWith('realmOnly')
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
        // --all -a
        if (options.all && (await getTokens())) {
          verboseMessage('Exporting everything to a single file...');
          const outcome = await exportEverythingToFile(
            options.file,
            options.metadata,
            options.modifiedProperties,
            {
              useStringArrays: options.useStringArrays,
              noDecode: options.decode,
              coords: options.coords,
              includeDefault: options.default,
              includeActiveValues: options.includeActiveValues,
              target: options.target,
              includeReadOnly: options.readOnly,
              onlyRealm: options.realmOnly,
              onlyGlobal: options.globalOnly,
              onlyCustom: options.onlyCustom,
              includeStatic: options.static || !options.dynamic,
              includeDynamic: options.dynamic || !options.static,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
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
        // --all-separate -A
        else if (options.allSeparate && (await getTokens())) {
          verboseMessage('Exporting everything to separate files...');
          const outcome = await exportEverythingToFiles(
            options.extract,
            options.metadata,
            options.modifiedProperties,
            {
              useStringArrays: options.useStringArrays,
              noDecode: options.decode,
              coords: options.coords,
              includeDefault: options.default,
              includeActiveValues: options.includeActiveValues,
              target: options.target,
              includeReadOnly: options.readOnly,
              onlyRealm: options.realmOnly,
              onlyGlobal: options.globalOnly,
              onlyCustom: options.onlyCustom,
              includeStatic: options.static || !options.dynamic,
              includeDynamic: options.dynamic || !options.static,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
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
