import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { listSecurityProfiles } from '../../ops/SecurityProfileOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'List bundled and custom security profiles.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security profile list',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'profile list'))
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the profiles:\n` +
        c.command(`  $ frodo security profile list\n`) +
        `  List them as JSON, knowing the checks of a customer layer:\n` +
        c.command(
          `  $ frodo security profile list --catalogue ${s.securityCatalogueFile} --json\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await listSecurityProfiles(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
