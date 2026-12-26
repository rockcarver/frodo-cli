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
    'frodo something export',
    [],
    deploymentTypes
  );

  program
    .description('Export something.')
    .addOption(
      new Option(
        '-i, --something-id <something-id>',
        '[Something] id. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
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
        'Export all [somethings] to a single file. Cannot be used with -i or -A.'
      ).conflicts(['somethingId', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all [somethings] to separate files (*.[something].json) in the current directory. Cannot be used with -i, -f or -a.'
      ).conflicts(['somethingId', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['somethingId', 'all', 'allSeparate'],
      purpose: 'what to export',
    })
    .multiOp()
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export one of the [somethings] using a connection profile:\n` +
        c.command(`  $ frodo something export -i example-id ${s.connId}\n`) +
        `  Export all [somethings] to a single file and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo something export -a ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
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
