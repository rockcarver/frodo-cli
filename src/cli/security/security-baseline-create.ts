import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { createSecurityBaseline } from '../../ops/SecurityOps';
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
  'Create a baseline from a current security scan. Without a realm, the baseline holds every realm; with a realm, only that one.';

export default function setup() {
  const program = new FrodoCommand('frodo security baseline create');
  program
    .summary(DESCRIPTION)
    .description(
      securityDescription(
        `${DESCRIPTION}\n\nWith a realm named, what belongs to no realm (Identity Management, Cloud Environment) is written only with --include-none-realm; what was found and not written is said.`,
        'baseline create'
      )
    )
    .usesRealm()
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file to create. Default: .frodo/security-scan/<connection alias or host>.baseline.json. A file that exists is never replaced.'
      )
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
        `  Create a baseline using a connection profile:\n` +
        c.command(`  $ frodo security baseline create ${s.connId}\n`) +
        `  Create it at an explicit path:\n` +
        c.command(
          `  $ frodo security baseline create -b ${s.securityBaselineFile} ${s.connId}\n`
        ) +
        `  Create it for one realm, with what belongs to no realm:\n` +
        c.command(
          `  $ frodo security baseline create --include-none-realm ${s.connId} ${s.realm}\n`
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
        !(await createSecurityBaseline({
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
