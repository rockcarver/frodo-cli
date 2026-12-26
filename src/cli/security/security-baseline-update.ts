import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { updateSecurityBaseline } from '../../ops/SecurityOps';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import {
  includeNoneRealmOption,
  profileOption,
  realmOnlyOption,
} from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Update an existing baseline from a current security scan. Without a realm, every realm is scanned and updated; with a realm, only that one.';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline update');
  program
    .summary(DESCRIPTION)
    .description(
      securityDescription(
        `${DESCRIPTION}\n\nWith a realm named, what belongs to no realm (Identity Management, Cloud Environment) is written only with --include-none-realm; what was found and not written is said.`,
        'baseline update'
      )
    )
    .usesRealm()
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file to update. Default: .frodo/security-scan/<connection alias or host>.baseline.json, which is refused when it was made for another host or deployment type; a file named here only gets a warning.'
      )
    )
    .addOption(
      new Option(
        '--prune',
        'Drop resolved and superseded records from the baseline; withdrawn records are kept.'
      ).default(false)
    )
    .addOption(profileOption())
    .addOption(realmOnlyOption(true))
    .addOption(includeNoneRealmOption())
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
        `  Update a baseline using a connection profile:\n` +
        c.command(`  $ frodo security baseline update ${s.connId}\n`) +
        `  Update it and prune the resolved and superseded records:\n` +
        c.command(
          `  $ frodo security baseline update --prune -b ${s.securityBaselineFile} ${s.connId}\n`
        ) +
        `  Update one realm, and what belongs to no realm:\n` +
        c.command(
          `  $ frodo security baseline update --include-none-realm ${s.connId} ${s.realm}\n`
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
      if (
        !(await updateSecurityBaseline({
          ...options,
          realm: realmOfRun(command, realm),
        }))
      ) {
        process.exitCode = 1;
        return;
      }
    });
  return program;
}
