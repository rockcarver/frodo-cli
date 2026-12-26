import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { DEPLOYMENT_TYPES } = frodo.utils.constants;

const deploymentTypes = DEPLOYMENT_TYPES;

export default function setup() {
  const program = new FrodoCommand(
    'frodo something else import',
    [],
    deploymentTypes
  );

  program
    .description('Import something else.')
    .addOption(
      new Option(
        '-i, --else-id <else-id>',
        '[Else] id. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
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
        'Import all [elses] from single file. Cannot be used with -i or -A.'
      ).conflicts(['elseId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all [elses] from separate files (*.[else].json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['elseId', 'file', 'all'])
    )
    // Declare which option combinations select what to import. Commands
    // with an "Unrecognized combination of options..." else-branch MUST
    // carry one of these (enforced by src/cli/app.commandWiring.test.ts).
    .requireOneOf({
      options: ['elseId', 'all', 'allSeparate', 'file'],
      purpose: 'what to import',
    })
    .multiOp()
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Import all [elses] of a file using a connection profile:\n` +
        c.command(
          `  $ frodo something else import -a -f example.json ${s.connId}\n`
        ) +
        `  Import all [elses] of the separate files of a folder and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo something else import -A -D example-folder ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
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
        if (await getTokens(false, true, deploymentTypes)) {
          // code goes here: pass options.allowFailures to the ops function, which
          // runs each item through an OperationRun (cli record 0040)
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
