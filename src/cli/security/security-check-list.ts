import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { listSecurityChecks } from '../../ops/SecurityOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { policyOption, profileOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'List bundled and custom security checks.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security check list',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'check list'))
    .addOption(
      new Option('-l, --long', 'Long with all fields.').default(false, 'false')
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(profileOption())
    .addOption(policyOption())
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addOption(
      new Option('--skipped', 'Show definitions not loaded and why.').default(
        false
      )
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
        `  List the ids of the bundled checks:\n` +
        c.command(`  $ frodo security check list\n`) +
        `  List each check with its family, risk and mitigation:\n` +
        c.command(`  $ frodo security check list -l\n`) +
        `  List checks including a customer layer:\n` +
        c.command(
          `  $ frodo security check list --catalogue ${s.securityCatalogueFile}\n`
        ) +
        `  Check a policy file, and see each value of it that is not the default:\n` +
        c.command(
          `  $ frodo security check list --policy ${s.securityPolicyFile}\n`
        ) +
        `  List each check with the risk that a profile gives it today:\n` +
        c.command(
          `  $ frodo security check list -l --profile ${s.securityProfileId}\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await listSecurityChecks(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
