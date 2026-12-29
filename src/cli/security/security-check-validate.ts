import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { validateSecurityChecks } from '../../ops/SecurityOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { policyOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Validate customer layers and profiles, and run inline mitigation simulations.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security check validate',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'check validate'))
    .addOption(
      new Option(
        '-f, --file <file...>',
        'Customer check, layer or profile JSON files.'
      ).makeOptionMandatory()
    )
    .addOption(policyOption())
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Validate a customer layer:\n` +
        c.command(
          `  $ frodo security check validate -f ${s.securityCatalogueFile}\n`
        ) +
        `  Validate a profile file:\n` +
        c.command(
          `  $ frodo security check validate -f ${s.securityProfileFile}\n`
        ) +
        `  Validate it with a policy override and JSON output:\n` +
        c.command(
          `  $ frodo security check validate -f ${s.securityCatalogueFile} --policy ${s.securityPolicyFile} --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      const code = await validateSecurityChecks(options.file, options);
      if (code !== 0) {
        process.exitCode = code;
        return;
      }
    });
  return program;
}
