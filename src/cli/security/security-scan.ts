import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { printNoJsonReport, scanSecurity } from '../../ops/SecurityOps';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import {
  FrodoCommand,
  isExpandedHelpRequested,
  isFullHelpRequested,
} from '../FrodoCommand';
import {
  asOfOption,
  policyOption,
  profileOption,
  realmOnlyOption,
} from './SecurityCommandOptions.js';
import {
  SECURITY_WORKFLOW_HELP,
  securityDescription,
} from './SecurityWorkflowHelp.js';

const BASELINE_HELP =
  'Baseline file to compare. Default: .frodo/security-scan/<connection alias or host>.baseline.json, which is refused when it was made for another host or deployment type; a file named here only gets a warning.';
const risks = ['critical', 'high', 'medium', 'low', 'review', 'info'];

/**
 * The five steps, from `-hh` on. They come after the usage examples of `-hhh`, which end in a blank line;
 * at `-hh` the options end the help and one blank line is added.
 */
function workflowHelp(): string {
  if (!isExpandedHelpRequested()) return '';
  return isFullHelpRequested()
    ? SECURITY_WORKFLOW_HELP
    : `\n${SECURITY_WORKFLOW_HELP}`;
}

export default function setup() {
  const program = new FrodoCommand('frodo security scan');
  program.multiOp();
  program
    .summary(
      'Scan security posture. Without a realm, every realm is scanned; with a realm, only that one.'
    )
    .description(
      securityDescription(
        'Scan security posture. Without a realm, every realm is scanned; with a realm, only that one.\n\n' +
          'A scan in which no realm could be scanned exits with code 2, also with --allow-failures: a run that looked at nothing says nothing about security. A realm that failed while another was scanned is forgiven by --allow-failures.\n\n' +
          'What belongs to no realm, the checks of Identity Management and of the Cloud Environment, is scanned once: after the realms, or with the realm that is named. --realm-only leaves it out.\n\n' +
          'A profile says which checks run, their risk and the dates on which it rises. --as-of previews a later day, from which no baseline is written.',
        'scan'
      )
    )
    .usesRealm()
    .addOption(
      new Option(
        '--json',
        'Output in JSON format: an array with the report of each realm that was scanned, or the report itself when a realm is named. A run that scanned no realm holds [], whatever stopped it.'
      )
    )
    .addOption(new Option('-b, --baseline <file>', BASELINE_HELP))
    .addOption(profileOption())
    .addOption(asOfOption())
    .addOption(realmOnlyOption())
    .addOption(
      new Option(
        '--fail-on <risk>',
        'Fail on new or reopened findings at this risk.'
      )
        .choices(risks)
        .default('high')
    )
    .addOption(
      new Option(
        '--risk <risk>',
        'Display findings at or above this risk without changing counts.'
      ).choices(risks)
    )
    .addOption(new Option('--checks <id...>', 'Run only the named checks.'))
    .addOption(
      new Option(
        '--families <name...>',
        'Run only the named check families, by the codes that security check list -l shows, such as JRN for journeys, OA2 for OAuth 2.0 or FED for federation (SAML).'
      )
    )
    .addOption(
      new Option('--references', 'Show finding guide references.').default(
        false
      )
    )
    .addOption(policyOption())
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addOption(
      new Option(
        '--strict-catalogue',
        'Exit 2 when any definition is not loaded.'
      ).default(false)
    )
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
        `  Scan every realm using a connection profile:\n` +
        c.command(`  $ frodo security scan ${s.connId}\n`) +
        `  Scan only the selected realm:\n` +
        c.command(`  $ frodo security scan ${s.connId} ${s.realm}\n`) +
        `  Emit JSON and compare a baseline:\n` +
        c.command(
          `  $ frodo security scan --json -b ${s.securityBaselineFile} ${s.connId}\n`
        ) +
        `  Scan with the strict post-quantum profile, as it will be on a later day:\n` +
        c.command(
          `  $ frodo security scan --profile ${s.securityProfileId} --as-of ${s.securityAsOf} ${s.connId}\n`
        ) +
        `  Run only the checks of keys, certificates and federation:\n` +
        c.command(`  $ frodo security scan ${s.connId} --families KEY FED\n`) +
        `  Scan with your own limits, from a policy file:\n` +
        c.command(
          `  $ frodo security scan --policy ${s.securityPolicyFile} ${s.connId}\n`
        )
    )
    .addHelpText('after', workflowHelp)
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
      const code = await scanSecurity({
        ...options,
        // the realm that the picker may have written, read now: the parameter is the one from before the login
        realm: realmOfRun(command, realm),
        allowFailures: options.allowFailures,
      });
      if (code !== 0) {
        process.exitCode = code;
        return;
      }
    });
  return program;
}
