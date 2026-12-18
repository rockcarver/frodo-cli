import { Option } from 'commander';
import {
  readSettings,
  setGuidedMode,
} from '../../utils/settings/SettingsStore';
import {
  errorMessage,
  printMessage,
  successMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo settings guided',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program
    .description(
      'Show or set guided mode: run the full interactive flow (connection page, options editor) by default on every interactive command.'
    )
    .addOption(
      new Option(
        '--on',
        'Enable guided mode (same as passing --prompt on every command).'
      ).default(false)
    )
    .addOption(
      new Option(
        '--off',
        'Disable guided mode; --prompt stays available per-invocation.'
      ).default(false)
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      try {
        if (options.on && options.off) {
          errorMessage('Pass either --on or --off, not both.');
          process.exitCode = 1;
          return;
        }
        if (options.on) {
          setGuidedMode(true);
          successMessage('Guided mode enabled.');
        } else if (options.off) {
          setGuidedMode(false);
          successMessage('Guided mode disabled.');
        }
        const state = readSettings().guidedMode ? 'enabled' : 'disabled';
        printMessage(
          `Guided mode is ${state}. ${
            state === 'enabled'
              ? 'Every interactive command opens the options editor after resolving missing input; pass --no-prompt to skip all prompting.'
              : 'Pass --prompt on a command to edit its optional options for that invocation.'
          }`
        );
      } catch (error) {
        errorMessage(`${error}`);
        process.exitCode = 1;
      }
    });

  return program;
}
