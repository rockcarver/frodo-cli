import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { diffSecurityBaseline } from '../../ops/SecurityOps';
import c from '../../utils/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline diff');
  program
    .description(
      'Compare current security findings with a baseline (EXPERIMENTAL).'
    )
    .addOption(new Option('-b, --baseline <file>', 'Baseline file to compare.'))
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
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Diff current findings against the default baseline:\n` +
        c.command(`  $ frodo security baseline diff ${s.connId}\n`) +
        `  Diff against an explicit baseline and emit JSON:\n` +
        c.command(
          `  $ frodo security baseline diff --json -b ${s.securityBaselineFile} ${s.connId}\n`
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
      const code = await diffSecurityBaseline(options);
      if (code !== 0) {
        process.exitCode = code;
        return;
      }
    });
  return program;
}
