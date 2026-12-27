import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { mitigateSecurityFindings } from '../../ops/SecurityMitigateOps';
import { checkProceed, confirmProceed } from '../../utils/BulkDeleteGuard';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import {
  findingIdsOption,
  levelOfOption,
  levelOption,
  profileOption,
} from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Change the tenant so that findings go away. Each change is shown and asked about before it is made, is written only when the tenant still holds what was shown, and is recorded in a journal. The changes are made after the last question is answered.';

const WHAT_CAN_CHANGE =
  'Frodo can make one change today: it makes the sign-in cookie of a realm HttpOnly (check authn.tree-cookie-not-httponly), on a Cloud tenant that accepts direct changes. The levels of the journey checks are shown and refused, and so is every other change, which you make by hand.';

const EXIT_CODES =
  'Exit code 0: every selected change was made, or there was none to make. Exit code 1: something was not made, was refused or was not approved. A dry run ends with the exit code of the run that it previews, except for a write that the platform would refuse. With --allow-failures the failures that the run lists do not set the exit code. When something that the plan needs cannot be read, a run that would ask asks nothing and changes nothing.';

export default function setup() {
  const program = new FrodoCommand('frodo security mitigate');
  program.multiOp();
  program
    .summary('Change the tenant so that security findings go away.')
    .description(
      securityDescription(
        `${DESCRIPTION}\n\n${WHAT_CAN_CHANGE}\n\nWithout a realm, the findings of every realm are looked at; with a realm, only those of that one.\n\n${EXIT_CODES}`,
        'mitigate'
      )
    )
    .usesRealm()
    .addOption(
      findingIdsOption(
        'Id of a finding to mitigate, as security scan prints it. Give it once for each finding. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      markNeverSaved(
        new Option(
          '-a, --all',
          'Mitigate every finding of the checks that frodo can change, asking about each. A finding that the baseline holds as accepted is left as it is. Cannot be used with -i.'
        ).conflicts(['findingId'])
      )
    )
    .requireOneOf({
      options: ['findingId', 'all'],
      purpose: 'which findings to mitigate',
    })
    .addOption(levelOption())
    .addOption(
      markNeverSaved(
        new Option(
          '--param <assignment>',
          'Set a parameter of a mitigation, as <check>.<name>=<value>, within the bounds of the check. Give it once for each parameter.'
        ).argParser((value: string, previous: string[] | undefined) => [
          ...(previous ?? []),
          value,
        ])
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be changed and whether frodo would change it, and change nothing. No journal is written.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Make the changes without asking. Required when there is no terminal, unless -d is given.'
      )
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Journal file that records the changes, which security revert reads. Default: .frodo/security-scan/<connection alias or host>.journal.json.'
      )
    )
    .addOption(
      new Option(
        '-b, --baseline <file>',
        'Baseline file: with -a, a finding that it holds as accepted is left as it is. Nothing is written to it. Default: .frodo/security-scan/<connection alias or host>.baseline.json.'
      )
    )
    .addOption(profileOption())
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
        '--no-custom-layer-warning',
        'Silence only run-level custom-layer warnings.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show what would be changed for every finding that frodo can change, and change nothing:\n` +
        c.command(`  $ frodo security mitigate -a -d ${s.connId}\n`) +
        `  Mitigate one finding, after being asked:\n` +
        c.command(
          `  $ frodo security mitigate -i ${s.securityFindingId} ${s.connId}\n`
        ) +
        `  Mitigate every finding that frodo can change in one realm without asking, which is required without a terminal:\n` +
        c.command(
          `  $ frodo security mitigate -a -y ${s.connId} ${s.realm}\n`
        ) +
        `  Show the hard stop of a journey finding:\n` +
        c.command(
          `  $ frodo security mitigate -i ${s.securityFindingId} --level hard-stop -d ${s.connId}\n`
        ) +
        `  Record the changes in a journal file of your own:\n` +
        c.command(
          `  $ frodo security mitigate -a -y -f ${s.securityJournalFile} ${s.connId}\n`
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
      if (
        !checkProceed({
          what: 'mitigate security findings',
          yes: options.yes,
          dryRun: options.dryRun,
        }) ||
        !(await getTokens()) ||
        !(await mitigateSecurityFindings({
          ...options,
          findingIds: [options.findingId ?? []].flat(),
          level: levelOfOption(options.level),
          realm: realmOfRun(command, realm),
          allowFailures: options.allowFailures,
          confirm: (question) => confirmProceed(question),
        }))
      )
        process.exitCode = 1;
    });
  return program;
}
