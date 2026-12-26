import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { diffSecurityBaseline, printNoJsonReport } from '../../ops/SecurityOps';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import {
  asOfOption,
  profileOption,
  realmOnlyOption,
} from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Compare current security findings with a baseline. Without a realm, every realm is compared; with a realm, only that one.';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline diff');
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'baseline diff'))
    .usesRealm()
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file to compare. Default: .frodo/security-scan/<connection alias or host>.baseline.json, which is refused when it was made for another host or deployment type; a file named here only gets a warning.'
      )
    )
    .addOption(profileOption())
    .addOption(asOfOption())
    .addOption(realmOnlyOption())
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
    .addOption(
      new Option(
        '--json',
        'Output in JSON format: an array with the report of each realm that was scanned, or the report itself when a realm is named. A run that scanned no realm holds [], whatever stopped it.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Diff current findings against the default baseline:\n` +
        c.command(`  $ frodo security baseline diff ${s.connId}\n`) +
        `  Diff against an explicit baseline and emit JSON:\n` +
        c.command(
          `  $ frodo security baseline diff --json -b ${s.securityBaselineFile} ${s.connId}\n`
        ) +
        `  See what a later day will bring:\n` +
        c.command(
          `  $ frodo security baseline diff --as-of ${s.securityAsOf} ${s.connId}\n`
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
        printNoJsonReport(options);
        process.exitCode = 1;
        return;
      }
      const code = await diffSecurityBaseline({
        ...options,
        realm: realmOfRun(command, realm),
      });
      if (code !== 0) {
        process.exitCode = code;
        return;
      }
    });
  return program;
}
