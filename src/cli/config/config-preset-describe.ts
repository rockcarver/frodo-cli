import { Option } from 'commander';
import { BUILT_IN_PRESETS } from '../../ops/ConfigDeletePreset';
import { describePreset } from '../../ops/ConfigPresetOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo config preset describe',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .description(
      'Describe a preset of config delete, with what the built-in presets that it extends put under it.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '--preset <built-in|file>',
        `The name of a built-in preset (${BUILT_IN_PRESETS.join(', ')}) or the file of one (a file called sandbox is ./sandbox).`
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--json',
        'Output in JSON format: a preset file that says the same.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe the built-in preset sandbox:\n` +
        c.command(`  $ frodo config preset describe --preset sandbox\n`) +
        `  Describe the preset of a file, with what it extends:\n` +
        c.command(
          `  $ frodo config preset describe --preset ./sandbox.preset.json --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!describePreset(options.preset, options.json)) process.exitCode = 1;
    });
  return program;
}
