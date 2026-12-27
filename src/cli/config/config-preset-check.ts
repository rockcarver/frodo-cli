import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { checkPreset } from '../../ops/ConfigPresetOps';
import { positionalValue } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const {
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
} = frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config preset check',
    ['realm'],
    deploymentTypes
  );
  program
    .description(
      'Check a preset file: without a tenant for mistakes in it, with one for what each entry matches and which are not found there. Nothing is changed.'
    )
    .withStability('experimental')
    .addOption(
      new Option('-f, --file <file>', 'The preset file.').makeOptionMandatory()
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    // the file alone is checked without a tenant: there is nothing to connect to then
    .skipConnectionPromptsWhen(
      (command) => !positionalValue(command, 'host') && !state.getHost()
    )
    .addHelpText(
      'after',
      `The exit code is 1 for a file that cannot be used, and with a tenant for a require that it does not meet or a read that fails. What a preset names that the tenant does not have is listed and is no error.\n\n` +
        `Usage Examples:\n` +
        `  Check a preset file without a tenant:\n` +
        c.command(`  $ frodo config preset check -f ./sandbox.preset.json\n`) +
        `  Check what it matches on a tenant:\n` +
        c.command(
          `  $ frodo config preset check -f ./sandbox.preset.json ${s.connId}\n`
        )
    )
    .action(async (host, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(host, user, password, options, command);
      const online = !!state.getHost();
      if (online && !(await getTokens(false, true, deploymentTypes))) {
        process.exitCode = 1;
        return;
      }
      if (
        !(await checkPreset(options.file, {
          online,
          asJson: options.json,
        }))
      ) {
        process.exitCode = 1;
      }
    });
  return program;
}
