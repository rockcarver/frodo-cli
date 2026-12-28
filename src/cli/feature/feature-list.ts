import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { listFeatures } from '../../ops/FeatureOps';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { sourceOption } from './FeatureOptions';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  // Features are tenant-wide, not realm-scoped (confirmed via Ping's own
  // docs), so realm is omitted here.
  const program = new FrodoCommand(
    'frodo feature list',
    ['realm'],
    deploymentTypes
  );

  program
    .description(
      'List features: the tenant-configuration features of IDM and the features of the environment (cloud).'
    )
    .addOption(
      new Option(
        '-l, --long',
        'Long with all fields: id, source, status, installed and available versions. Cannot be used with --json.'
      )
        .default(false)
        .conflicts(['json'])
    )
    .addOption(
      new Option(
        '--json',
        'Output in JSON format: the rows and, for each source, whether it was read. Cannot be used with -l, --long.'
      ).conflicts(['long'])
    )
    .addOption(
      sourceOption(
        'List the features of one source only, and read no other: idm (IDM tenant-configuration features) or cloud (features of the environment).'
      )
    )
    .addHelpText(
      'after',
      `Reading the cloud features needs the scope fr:idc:feature:read, which only a service account can carry. A login without it lists the IDM features and says so.\n\n` +
        `Without -l, --long the output is the ids alone, sorted; an id that both sources hold is printed once. The platform gives an IDM feature no status: the status that -l, --long and "frodo feature describe" print for one is read from its installed version, and --json holds none.\n\n` +
        `Usage Examples:\n` +
        `  List the ids of the features of both sources:\n` +
        c.command(`  $ frodo feature list ${s.amBaseUrl}\n`) +
        `  List them with their source, status and versions:\n` +
        c.command(`  $ frodo feature list --long ${s.connId}\n`) +
        `  List the features of the environment as JSON:\n` +
        c.command(`  $ frodo feature list --source cloud --json ${s.connId}\n`)
    )
    .action(
      // implement command logic inside action handler
      async (host, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          user,
          password,
          options,
          command
        );
        if (await getTokens(false, true, deploymentTypes)) {
          verboseMessage(`Listing features...`);
          const outcome = await listFeatures({
            long: options.long,
            json: options.json,
            source: options.source,
          });
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
