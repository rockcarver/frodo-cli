import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { revertSecurityFindings } from '../../ops/SecurityMitigateOps';
import { checkProceed, confirmProceed } from '../../utils/BulkDeleteGuard';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import {
  isListedConnection,
  realmOfRun,
} from '../../utils/interactive/PositionalArgs';
import { DRY_RUN_CHANGE_HELP } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { findingIdsOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Put back what security mitigate changed, from its journal. The findings come back with it. Each change is shown and asked about, and is put back only while the tenant still holds what the mitigation gave it. A journey that a hard stop disabled is turned on again, like any other change.';

const WHICH_ENTRIES =
  'An entry is put back only when a mitigation could have written it: the settings and values that a mitigation writes, and the finding id of what the entry names, in its realm. Another entry is refused. A journal is a file that anyone who can write it can change, so read each change before you approve it, and with -y use only a journal that you trust.';

const WHICH_REALM =
  'Without a realm the entries of every realm are put back, each in its own realm; with a realm only those of that one. Without --run-id, the last entry of each finding that -i names is the one that is put back.';

const ALL_OR_NOTHING =
  'Every entry is looked at before the first question. When something that one of them needs cannot be read, nothing is put back, also with -y.';

const EXIT_CODES =
  'Exit code 0: every selected change was put back. Exit code 1: something was not put back, was refused (also a change that was put back before) or was not approved. With --allow-failures the failures that the run lists do not set the exit code, except a part that could not be read. A dry run cannot foresee a write that the platform refuses.';

export default function setup() {
  const program = new FrodoCommand('frodo security revert');
  program.multiOp();
  program
    .summary('Put back what security mitigate changed, from its journal.')
    .description(
      securityDescription(
        `${DESCRIPTION}\n\n${WHICH_ENTRIES}\n\n${WHICH_REALM}\n\n${ALL_OR_NOTHING}\n\n${EXIT_CODES}`,
        'revert'
      )
    )
    .usesRealm()
    .addOption(
      findingIdsOption(
        'Id of a finding whose change is put back. Give it once for each finding.'
      )
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--run-id <id>',
          'Put back the changes of one run of security mitigate, by the run id that security journal list -l shows. With -i, only those findings of the run.'
        )
      )
    )
    .requireOneOf({
      options: ['findingId', 'runId'],
      purpose: 'which changes to put back',
    })
    .addOption(
      new Option(
        '-f, --file <file>',
        'Journal file of security mitigate. Default: .frodo/security-scan/<connection alias or host>.journal.json.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be put back and whether frodo would put it back, and change nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Put the changes back without asking. Required when there is no terminal, unless -d is given.'
      )
    )
    .addHelpText('after', DRY_RUN_CHANGE_HELP)
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show what a revert of one finding would put back, and change nothing:\n` +
        c.command(
          `  $ frodo security revert -i ${s.securityFindingId} -d ${s.connId}\n`
        ) +
        `  Put back the changes of one run without asking, which is required without a terminal:\n` +
        c.command(
          `  $ frodo security revert --run-id ${s.securityRunId} -y ${s.connId}\n`
        ) +
        `  Put back one finding of a realm without asking, from a journal file of your own:\n` +
        c.command(
          `  $ frodo security revert -i ${s.securityFindingId} -f ${s.securityJournalFile} -y ${s.connId} ${s.realm}\n`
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
          what: 'revert security mitigations',
          yes: options.yes,
          dryRun: options.dryRun,
        }) ||
        !(await getTokens()) ||
        !(await revertSecurityFindings({
          ...options,
          findingIds: [options.findingId ?? []].flat(),
          connection: host,
          connectionPicked: isListedConnection(command, host),
          realm: realmOfRun(command, realm),
          allowFailures: options.allowFailures,
          confirm: (question) => confirmProceed(question),
        }))
      )
        process.exitCode = 1;
    });
  return program;
}
