import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { scanSecurity } from '../../ops/SecurityOps';
import c from '../../utils/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;
const risks = ['critical', 'high', 'medium', 'low', 'review', 'info'];

export default function setup() {
  const program = new FrodoCommand('frodo security scan');
  program.multiOp();
  program
    .description(
      'Scan security posture across all realms or one selected realm (EXPERIMENTAL).'
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addOption(new Option('-b, --baseline <file>', 'Baseline file to compare.'))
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
      new Option('--families <name...>', 'Run only the named check families.')
    )
    .addOption(
      new Option('--references', 'Show finding guide references.').default(
        false
      )
    )
    .addOption(new Option('--policy <file>', 'Policy override JSON file.'))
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
      const code = await scanSecurity({
        ...options,
        realm:
          realm && realm !== DEFAULT_REALM_KEY
            ? realm
            : (process.env.FRODO_REALM ?? undefined),
        allowFailures: options.allowFailures,
      });
      if (code !== 0) {
        process.exitCode = code;
        return;
      }
    });
  return program;
}
