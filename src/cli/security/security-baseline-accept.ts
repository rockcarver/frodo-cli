import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { acceptSecurityBaseline } from '../../ops/SecurityOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { withOptionAlias } from '../OptionAlias';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Accept one finding or a whole check in a local baseline.';

export default function setup() {
  const program = new FrodoCommand(
    'frodo security baseline accept',
    ['host', 'realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'baseline accept'))
    .addOption(
      withOptionAlias(
        new Option('-i, --finding-id <id>', 'Security finding id.'),
        ['--id']
      )
    )
    .addOption(
      new Option('--check <id>', 'Accept every finding for this check id.')
    )
    .addOption(
      new Option(
        '--realm <realm>',
        'Accept only the findings of this realm. Needed with --check when the baseline holds that check in more than one realm.'
      )
    )
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file to update. This command has no connection to name a default file after.'
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--reason <text>',
        'Reason for accepting the risk.'
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--owner <who>',
        'Accountable acknowledgement owner.'
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--expires <date>',
        'Expiry date (YYYY-MM-DD); defaults to 90 days.'
      )
    )
    .requireOneOf({
      options: ['findingId', 'check'],
      purpose: 'a finding or a check to accept',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Accept one finding with the default 90-day expiry:\n` +
        c.command(
          `  $ frodo security baseline accept -i ${s.securityFindingId} -b ${s.securityBaselineFile} --reason '${s.securityReason}' --owner ${s.securityOwner}\n`
        ) +
        `  Accept one check until an explicit date:\n` +
        c.command(
          `  $ frodo security baseline accept --check ${s.securityCheckId} -b ${s.securityBaselineFile} --reason '${s.securityReason}' --owner ${s.securityOwner} --expires ${s.securityExpiry}\n`
        )
    )
    .action(async (options, command) => {
      command.handleDefaultArgsAndOpts(options, command);
      if (!(await acceptSecurityBaseline(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
