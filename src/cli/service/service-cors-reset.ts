import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { resetCors } from '../../ops/CorsOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo service cors reset',
    ['realm'],
    deploymentTypes
  );

  program
    .description('Reset the IDM CORS filter to its default values.')
    .withStability('experimental')
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which keys would change, by path and never with a value, and change nothing.'
      )
    )
    .addHelpText(
      'after',
      `initParams and urlPatterns of the IDM CORS filter (servletfilter/cors) are set to their default values and every other key stays, the filter class among them. Origins that were added to the filter are removed. It writes only if something differs, and it never deletes or makes the filter. It asks no question: run it with -d first, and keep what you have (frodo idm export -i servletfilter/cors --raw, which frodo idm import -i servletfilter/cors --raw puts back). The CORS service of AM and its named configurations are not touched (frodo service cors delete).\n` +
        `Exit code 0: the filter is at its default values (reset, or already there; with -d, would be). Exit code 1: it is not: the tenant has no such filter, or it cannot be read or written.\n` +
        `frodo service cors delete -a --deep and frodo config delete --all --reset reset it in the same way.\n\n` +
        `Usage Examples:\n` +
        `  Show which values would change, and change nothing:\n` +
        c.command(`  $ frodo service cors reset -d ${s.connId}\n`) +
        `  Reset the IDM CORS filter:\n` +
        c.command(`  $ frodo service cors reset ${s.connId}\n`) +
        `  Reset it and log in with AM base URL, username and password:\n` +
        c.command(
          `  $ frodo service cors reset ${s.amBaseUrl} ${s.username} '${s.password}'\n`
        )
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
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        const outcome = await resetCors(options.dryRun);
        if (!outcome) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
