import { Option } from 'commander';
import { listPresetTypes } from '../../ops/ConfigPresetOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo config preset type list',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .description(
      'List every type that a preset names: whether it belongs to a realm or to the tenant, holds objects or settings, what a delete does with it without a preset, and what a pattern is matched against.'
    )
    .withStability('experimental')
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the types:\n` +
        c.command(`  $ frodo config preset type list\n`) +
        `  List them as JSON:\n` +
        c.command(`  $ frodo config preset type list --json\n`)
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!listPresetTypes(options.json)) process.exitCode = 1;
    });
  return program;
}
