import { Option } from 'commander';
import { BUILT_IN_PRESETS } from '../../ops/ConfigDeletePreset';
import { describePreset, fileArgument } from '../../ops/ConfigPresetOps';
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
      'Describe a preset of config delete and config reset, with what the built-in presets that it extends put under it.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '-i, --preset-id <id>',
        'The built-in preset to describe. Cannot be used with -f.'
      )
        .choices([...BUILT_IN_PRESETS])
        .conflicts(['file'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'The file of a preset of your own, to describe. Cannot be used with -i.'
      ).conflicts(['presetId'])
    )
    .requireOneOf({
      options: ['presetId', 'file'],
      purpose: 'which preset',
    })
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
        c.command(`  $ frodo config preset describe -i sandbox\n`) +
        `  Describe the preset of a file, with what it extends:\n` +
        c.command(
          `  $ frodo config preset describe -f ./sandbox.preset.json --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      // one of the two is there: -i names a built-in, -f is read as a file whatever its name is
      const preset = options.presetId ?? fileArgument(options.file);
      if (!describePreset(preset, options.json, '--file')) process.exitCode = 1;
    });
  return program;
}
