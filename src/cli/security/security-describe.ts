import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { describeSecurityFinding } from '../../ops/SecurityOps';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { asOfOption, profileOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Describe one current security finding and its mitigation plans, one for each level of its check. Without a realm, every realm is searched for the finding; with a realm, only that one.';

export default function setup() {
  const program = new FrodoCommand('frodo security describe');
  program
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'describe'))
    .usesRealm()
    .addOption(
      new Option(
        '-i, --finding-id <id>',
        'Security finding id.'
      ).makeOptionMandatory()
    )
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file to compare. Default: .frodo/security-scan/<connection alias or host>.baseline.json, which is refused when it was made for another host or deployment type; a file named here only gets a warning.'
      )
    )
    .addOption(profileOption())
    .addOption(asOfOption())
    .addOption(new Option('--policy <file>', 'Policy override JSON file.'))
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(
      new Option(
        '--allow-custom-automatic',
        'Enable explicitly declared custom automatic mitigation plans.'
      ).default(false)
    )
    .addOption(
      new Option(
        '--no-custom-layer-warning',
        'Silence only run-level custom-layer warnings.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe a finding using a connection profile:\n` +
        c.command(
          `  $ frodo security describe -i ${s.securityFindingId} ${s.connId}\n`
        ) +
        `  Describe it as JSON:\n` +
        c.command(
          `  $ frodo security describe --json -i ${s.securityFindingId} ${s.connId}\n`
        ) +
        `  Describe it as it will be under a profile on a later day:\n` +
        c.command(
          `  $ frodo security describe -i ${s.securityFindingId} --profile ${s.securityProfileId} --as-of ${s.securityAsOf} ${s.connId}\n`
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
        !(await describeSecurityFinding({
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
