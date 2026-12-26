import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { describeSecurityCheck } from '../../ops/SecurityOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { profileOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Describe a security check and its inline tests.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security check describe',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'check describe'))
    .addOption(
      new Option(
        '-i, --check-id <id>',
        'Security check id.'
      ).makeOptionMandatory()
    )
    .addOption(new Option('--json', 'Output the complete definition as JSON.'))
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
        `  Describe a bundled check:\n` +
        c.command(
          `  $ frodo security check describe -i ${s.securityCheckId}\n`
        ) +
        `  Describe that check against a policy override:\n` +
        c.command(
          `  $ frodo security check describe -i ${s.securityCheckId} --policy ${s.securityPolicyFile}\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await describeSecurityCheck(options.checkId, options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
