import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { createSecurityBaseline } from '../../ops/SecurityOps';
import c from '../../utils/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline create');
  program
    .description(
      'Create a baseline from a current security scan (EXPERIMENTAL).'
    )
    .addOption(new Option('-b, --baseline <file>', 'Baseline file to create.'))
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
        `  Create a baseline using a connection profile:\n` +
        c.command(`  $ frodo security baseline create ${s.connId}\n`) +
        `  Create it at an explicit path:\n` +
        c.command(
          `  $ frodo security baseline create -b ${s.securityBaselineFile} ${s.connId}\n`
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
      if (!(await createSecurityBaseline(options))) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
