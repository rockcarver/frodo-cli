import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { describeSecurityCheck } from '../../ops/SecurityOps';
import c from '../../utils/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security checks describe',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .description(
      'Describe a security check and its inline tests (EXPERIMENTAL).'
    )
    .argument('<id>', 'Security check id.')
    .addOption(new Option('--json', 'Output the complete definition as JSON.'))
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
        c.command(`  $ frodo security checks describe ${s.securityCheckId}\n`) +
        `  Describe that check against a policy override:\n` +
        c.command(
          `  $ frodo security checks describe ${s.securityCheckId} --policy ${s.securityPolicyFile}\n`
        )
    )
    .action(async (id, options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await describeSecurityCheck(id, options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
