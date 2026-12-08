import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { updateSecurityBaseline } from '../../ops/SecurityOps';
import c from '../../utils/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline update');
  program
    .description(
      'Update an existing baseline from a current security scan (EXPERIMENTAL).'
    )
    .addOption(new Option('-b, --baseline <file>', 'Baseline file to update.'))
    .addOption(
      new Option(
        '--prune',
        'Drop resolved findings from the baseline.'
      ).default(false)
    )
    .addOption(new Option('--policy <file>', 'Policy override JSON file.'))
    .addOption(
      new Option(
        '--catalogue <file...>',
        'Customer catalogue layer JSON files.'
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
        `  Update a baseline using a connection profile:\n` +
        c.command(`  $ frodo security baseline update ${s.connId}\n`) +
        `  Update it and prune resolved findings:\n` +
        c.command(
          `  $ frodo security baseline update --prune -b ${s.securityBaselineFile} ${s.connId}\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );
      if (!(await getTokens())) {
        process.exitCode = 1;
        return;
      }
      if (!(await updateSecurityBaseline(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
