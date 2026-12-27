import c from '../../utils/terminal/ColorTheme';
import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './settings-update-check-describe';
import DisableCmd from './settings-update-check-disable';
import EnableCmd from './settings-update-check-enable';

export default function setup() {
  const program = new FrodoStubCommand('update-check')
    .description(
      'Manage the automatic update check. Either the persisted setting or FRODO_NO_UPDATE_CHECK can disable it.'
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show the effective state and its source:\n` +
        c.command(`  $ frodo settings update-check describe\n`) +
        `  Disable automatic update checks:\n` +
        c.command(`  $ frodo settings update-check disable\n`) +
        `  Enable automatic update checks unless FRODO_NO_UPDATE_CHECK disables them:\n` +
        c.command(`  $ frodo settings update-check enable\n`)
    );

  program.addCommand(
    DescribeCmd().name('describe').withAlias('show', 'transition')
  );
  program.addCommand(EnableCmd().name('enable'));
  program.addCommand(DisableCmd().name('disable'));
  return program;
}
