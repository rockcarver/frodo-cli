import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { listSecurityJournal } from '../../ops/SecurityJournalOps';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { realmOfRun } from '../../utils/interactive/PositionalArgs';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';
import { findingIdsOption } from './SecurityCommandOptions.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const SUMMARY = 'List the changes that a journal of security changes records.';

const DESCRIPTION =
  'List the changes that security mitigate and security revert recorded in a journal file.';

const WHAT_IT_SHOWS =
  'It prints the finding ids, one to a line. With -l it prints a table of the changes, oldest first: when each was made, the finding, the check, the realm, the status and the run id, which security revert --run-id takes. The values that were changed are never shown. Without a realm the entries of every realm are listed; -i and --run-id list only those of a finding or of a run.';

const WHICH_FILE =
  'The journal is the file that -f names, else the one of the connection: .frodo/security-scan/<connection alias or host>.journal.json. A journal that was made for another host is listed too, with the host that it was made for. No connection is asked for: name one, set FRODO_HOST, or give -f.';

export default function setup() {
  // the connection only names the file, so the command logs in nowhere and has no use for a user
  const program = new FrodoCommand(
    'frodo security journal list',
    ['username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );
  program
    .summary(SUMMARY)
    .description(
      securityDescription(
        `${DESCRIPTION}\n\n${WHAT_IT_SHOWS}\n\n${WHICH_FILE}`,
        'journal list'
      )
    )
    .usesRealm()
    .runsUnconnected()
    .addOption(
      new Option(
        '-f, --file <file>',
        'Journal file of security mitigate. Default: .frodo/security-scan/<connection alias or host>.journal.json.'
      )
    )
    .addOption(
      findingIdsOption(
        'List only the changes of this finding. Give it once for each finding.'
      )
    )
    .addOption(
      markNeverSaved(
        new Option('--run-id <id>', 'List only the changes of this run.')
      )
    )
    .addOption(
      new Option('-l, --long', 'Long with all fields.').default(false, 'false')
    )
    .addOption(
      new Option(
        '--json',
        'Output in JSON format, with the subject and the credential of each change.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List the ids of the findings that the journal of a connection holds:\n` +
        c.command(`  $ frodo security journal list ${s.connId}\n`) +
        `  Show each change of one realm with its status and run id:\n` +
        c.command(
          `  $ frodo security journal list -l ${s.connId} ${s.realm}\n`
        ) +
        `  Show the changes of one finding, from a journal file of your own:\n` +
        c.command(
          `  $ frodo security journal list -l -i ${s.securityFindingId} -f ${s.securityJournalFile}\n`
        ) +
        `  Print the changes of one run as JSON:\n` +
        c.command(
          `  $ frodo security journal list --run-id ${s.securityRunId} --json ${s.connId}\n`
        )
    )
    .action(async (host, realm, options, command) => {
      command.handleDefaultArgsAndOpts(host, realm, options, command);
      const listed = await listSecurityJournal({
        ...options,
        findingIds: [options.findingId ?? []].flat(),
        realm: realmOfRun(command, realm),
      });
      if (!listed) process.exitCode = 1;
    });
  return program;
}
