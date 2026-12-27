import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { revertSecurityFindings } from '../../ops/SecurityMitigateOps';
import { checkProceed, confirmProceed } from '../../utils/BulkDeleteGuard';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { findingIdsOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION =
  'Put back what security mitigate changed, from its journal. The findings come back with it. Each change is shown and asked about, and is put back only while the tenant still holds what the mitigation gave it.';

const WHICH_REALM =
  'Only entries of one realm are put back in a run: the realm that is named, else the default realm of the deployment. Without --run-id, the last entry of each finding that -i names is the one that is put back.';

const EXIT_CODES =
  'Exit code 0: every selected change was put back. Exit code 1: something was not put back, was refused (also a change that was put back before) or was not approved. A dry run ends with the exit code of the run that it previews, except for a write that the platform would refuse. With --allow-failures the failures that the run lists do not set the exit code.';

export default function setup() {
  const program = new FrodoCommand('frodo security revert');
  program.multiOp();
  program
    .summary('Put back what security mitigate changed, from its journal.')
    .description(
      securityDescription(
        `${DESCRIPTION}\n\n${WHICH_REALM}\n\n${EXIT_CODES}`,
        'revert'
      )
    )
    .addOption(
      findingIdsOption(
        'Id of a finding whose change is put back. Give it once for each finding.'
      )
    )
    .addOption(
      markNeverSaved(
        new Option(
          '--run-id <id>',
          'Put back the changes of one run of security mitigate, as that run names it. With -i, only those findings of the run.'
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
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show what a revert of one finding would put back, and change nothing:\n` +
        c.command(
          `  $ frodo security revert -i ${s.securityFindingId} -d ${s.connId}\n`
        ) +
        `  Put back the changes of one run, after being asked:\n` +
        c.command(
          `  $ frodo security revert --run-id ${s.securityRunId} ${s.connId}\n`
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
          realm: realmOfRun(command, realm),
          allowFailures: options.allowFailures,
          confirm: (question) => confirmProceed(question),
        }))
      )
        process.exitCode = 1;
    });
  return program;
}
