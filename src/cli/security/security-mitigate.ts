import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { mitigateSecurityFindings } from '../../ops/SecurityMitigateOps';
import { checkProceed, confirmProceed } from '../../utils/BulkDeleteGuard';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { pickLevel } from '../../utils/interactive/LevelPicker';
import {
  isListedConnection,
  realmOfRun,
} from '../../utils/interactive/PositionalArgs';
import { canPrompt } from '../../utils/interactive/PromptGateState';
import { DRY_RUN_CHANGE_HELP } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { printMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import {
  findingIdsOption,
  levelOfOption,
  levelOption,
  policyOption,
  profileOption,
} from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Change the tenant so that findings go away. Each change is shown and asked about before it is made, is written only when the tenant still holds what was shown, and is recorded in a journal. The changes are made after the last question is answered.';

const WHAT_CAN_CHANGE =
  'Frodo can make these changes today, each on a Cloud tenant that accepts direct changes. It makes the sign-in cookie of a realm HttpOnly (check authn.tree-cookie-not-httponly), turns account lockout on (check authn.lockout-disabled), requires PKCE (check oauth2.pkce-not-enforced) and signs access tokens with HS256 instead of an algorithm that a quantum computer can break (check oauth2.access-token-signing-quantum-vulnerable). HS256 is applied only when the realm has an ESV secret of its own, with the encoding base64hmac and not used in placeholders, mapped to the secret label am.services.oauth2.stateless.signing.HMAC; without one mitigate says so and shows the commands that create and map it, with no plan and no question; -a leaves such a finding as it is, which is no failure. For a finding of a journey check (journey.*), level 1 makes the journey inner tree only, so that it can no longer be started by its name (a journey that no journey calls can then not be started at all), and level hard-stop, a hard stop, disables it. Level 2 of the journey checks makes the journey create no session when it ends in success (a journey that evaluates it still gives one); it needs frodo-lib 5.0.1 or newer and is manual before that. Every other change is manual: mitigate says that frodo cannot make it, asks nothing about it, and security describe -i <finding-id> shows how you make it by hand. Without --level, a finding with one level has that one; a finding with several is asked about on a terminal, with no level preselected, and refused without a terminal or with -y, with the command for each level. With -a a journey, and any finding with several levels, is changed only when --level is given: without it those findings are listed and left as they are. Even with --level 1, -a leaves a journey.session-not-gated-no-subject finding of a journey that no journey calls as it is, since taking it would leave that journey unstartable by name until the change is reverted, with no caller left to start it at all; -i <finding-id> --level 1 still takes it, after the usual question.';

const EXIT_CODES =
  'Exit code 0: every selected change was made, or there was none to make. Exit code 1: something was not made, was refused or was not approved. With --allow-failures the failures that the run lists do not set the exit code. A dry run cannot foresee a write that the platform refuses.';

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
          'Mitigate every finding of the checks that frodo can change, asking about each. A journey is changed only when --level is given. A finding that the baseline holds as accepted is left as it is. Cannot be used with -i.'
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
    .addOption(policyOption())
    .addOption(
      new Option('--catalogue <file...>', 'Customer check or layer JSON files.')
    )
    .addOption(
      new Option(
        '--no-custom-layer-warning',
        'Silence only run-level custom-layer warnings.'
      )
    )
    .addHelpText('after', DRY_RUN_CHANGE_HELP)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show what would be changed for every finding that frodo can change, and change nothing:\n` +
        c.command(`  $ frodo security mitigate -a -d ${s.connId}\n`) +
        `  Show what would be changed for one finding, and change nothing:\n` +
        c.command(
          `  $ frodo security mitigate -i ${s.securityFindingId} -d ${s.connId}\n`
        ) +
        `  Mitigate every finding that frodo can change in one realm without asking, which is required without a terminal:\n` +
        c.command(
          `  $ frodo security mitigate -a -y ${s.connId} ${s.realm}\n`
        ) +
        `  Show what would be changed, the journeys that frodo can make inner tree only included:\n` +
        c.command(`  $ frodo security mitigate -a --level 1 -d ${s.connId}\n`) +
        `  Show level hard-stop of a journey finding:\n` +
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
      // a hard stop disables: it is applied to a finding that a person named, never to whatever a run finds
      if (options.all && options.level === 'hard-stop') {
        printMessage(
          'Level hard-stop is not applied with -a: it is a hard stop, so name each finding with -i.',
          'error'
        );
        process.exitCode = 1;
        return;
      }
      const proceed = () =>
        checkProceed({
          what: 'mitigate security findings',
          yes: options.yes,
          dryRun: options.dryRun,
        });
      // -i without --level: what is refused, and the commands to type, is only known after the findings are read
      if (
        ((options.all || options.level !== undefined) && !proceed()) ||
        !(await getTokens()) ||
        !(await mitigateSecurityFindings({
          ...options,
          findingIds: [options.findingId ?? []].flat(),
          level:
            options.level === undefined
              ? undefined
              : levelOfOption(options.level),
          connection: host,
          connectionPicked: isListedConnection(command, host),
          interactive: canPrompt(),
          pickLevel,
          refuseUnconfirmed: proceed,
          realm: realmOfRun(command, realm),
          allowFailures: options.allowFailures,
          confirm: (question) => confirmProceed(question),
        }))
      )
        process.exitCode = 1;
    });
  return program;
}
