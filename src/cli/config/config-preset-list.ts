import { Option } from 'commander';
import { listPresets } from '../../ops/ConfigPresetOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo config preset list',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .description('List the built-in presets of config delete and config reset.')
    .withStability('experimental')
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the built-in presets:\n` +
        c.command(`  $ frodo config preset list\n`) +
        `  List them as JSON:\n` +
        c.command(`  $ frodo config preset list --json\n`)
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!listPresets(options.json)) process.exitCode = 1;
    });
  return program;
}
