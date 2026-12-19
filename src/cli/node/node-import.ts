import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { trackLogin } from '../../ops/AuthenticateOps';
import {
  importCustomNodeFromFile,
  importCustomNodesFromFile,
  importCustomNodesFromFiles,
  importFirstCustomNodeFromFile,
} from '../../ops/NodeOps';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo node import');
  program
    .description('Import custom nodes.')
    .addOption(
      new Option(
        '-i, --node-id <node-id>',
        'Custom node id or service name. Cannot be used with -n, -a or -A.'
      ).conflicts(['nodeName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --node-name <node-name>',
        'Custom node display name. Cannot be used with -i, -a or -A.'
      ).conflicts(['nodeId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the file to import. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all custom nodes from single file. Cannot be used with -i, -n or -A.'
      ).conflicts(['nodeId', 'nodeName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all custom nodes from separate files (*.nodeTypes.json) in the current directory. Cannot be used with -i, -n, -f or -a.'
      ).conflicts(['nodeId', 'nodeName', 'file', 'all'])
    )
    .addOption(
      new Option(
        '--re-uuid',
        'Re-UUID. Create a new UUID (and service name) for the custom node upon import. Use this to duplicate a custom node or create a new version of the same custom node. Note that you must also choose a new display name using -n/--node-name to avoid import errors.'
      ).default(false, 'false')
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'file', 'nodeId', 'nodeName'],
      purpose: 'what to import',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import all custom nodes from separate files in the current directory using a connection profile:\n` +
        c.command(`  $ frodo node import -A ${s.connId}\n`) +
        `  Import them and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo node import -A ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Import custom nodes whose scripts name an ESV that does not exist yet (only if you know it will exist when AM next starts; without the option the import refuses such a script):\n` +
        c.command(
          `  $ frodo node import -A --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .multiOp()
    .writesEsvPlaceholders()
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );
      // a failed login has said why: it must not be reported as unrecognized options
      const { login, loginFailed } = trackLogin();
      // import by id or name
      if (
        (options.nodeId || options.nodeName) &&
        options.file &&
        (await login())
      ) {
        verboseMessage(
          `Importing custom node ${options.nodeId || options.nodeName}...`
        );
        const outcome = await importCustomNodeFromFile(
          options.nodeId,
          options.nodeName,
          options.file,
          {
            reUuid: options.reUuid,
            wait: false,
          }
        );
        if (!outcome) process.exitCode = 1;
      }
      // --all -a
      else if (options.all && options.file && (await login())) {
        verboseMessage(
          `Importing all custom nodes from a single file (${options.file})...`
        );
        const outcome = await importCustomNodesFromFile(
          options.file,
          {
            reUuid: options.reUuid,
            wait: false,
          },
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // --all-separate -A
      else if (options.allSeparate && (await login())) {
        verboseMessage('Importing all custom nodes from separate files...');
        const outcome = await importCustomNodesFromFiles(
          {
            reUuid: options.reUuid,
            wait: false,
          },
          options.allowFailures
        );
        if (!outcome) process.exitCode = 1;
      }
      // import first node in file
      else if (options.file && (await login())) {
        verboseMessage('Importing first custom node in file...');
        const outcome = await importFirstCustomNodeFromFile(options.file, {
          reUuid: options.reUuid,
          wait: false,
        });
        if (!outcome) process.exitCode = 1;
      }
      // a failed login has been reported by getTokens
      else if (loginFailed()) {
        process.exitCode = 1;
      }
      // unrecognized combination of options or no options
      else {
        printMessage(
          'Unrecognized combination of options or no options...',
          'error'
        );
        process.exitCode = 1;
        program.help();
      }
    });
  return program;
}
