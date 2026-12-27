import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { statusSecurityChecks } from '../../ops/SecurityOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { profileOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Show security catalogue versions, hashes, and coverage.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security check status',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'check status'))
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(profileOption())
    .addOption(new Option('--policy <file>', 'Policy override JSON file.'))
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addOption(
      new Option(
        '--allow-custom-automatic',
        'Enable explicitly declared custom automatic mitigation plans.'
      ).default(false)
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show bundled catalogue status:\n` +
        c.command(`  $ frodo security check status\n`) +
        `  Show status including a customer layer:\n` +
        c.command(
          `  $ frodo security check status --catalogue ${s.securityCatalogueFile} --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await statusSecurityChecks(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
