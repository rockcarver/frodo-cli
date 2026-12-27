import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { describeSecurityProfile } from '../../ops/SecurityProfileOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Describe a security profile: its dates and what it changes.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security profile describe',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'profile describe'))
    .addOption(
      new Option(
        '-i, --profile-id <id>',
        'Security profile id.'
      ).makeOptionMandatory()
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe a bundled profile:\n` +
        c.command(
          `  $ frodo security profile describe -i ${s.securityProfileId}\n`
        ) +
        `  Describe it as JSON:\n` +
        c.command(
          `  $ frodo security profile describe -i ${s.securityProfileId} --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await describeSecurityProfile(options.profileId, options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
