/**
 * The words that teach the workflow of `frodo security` in the help of its
 * commands: what each command does to the tenant and to the baseline and
 * journal files, where it fits among its neighbours, and the five steps that
 * the group and the scan show.
 *
 * The text lives here once, so that the command files only name which
 * command they are. It is plain text with no imports: the command files print
 * it, and `test/unit/SecurityWorkflowHelp.test.js` checks that every command
 * and option it names exists. The longer guide is docs/SECURITY_WORKFLOW.md.
 */

/** The guide that the help points to; the page is docs/SECURITY_WORKFLOW.md. */
export const SECURITY_WORKFLOW_DOCS =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/SECURITY_WORKFLOW.md';

/** The words that open the paragraph that names the neighbours of a command. */
export const SECURITY_FITS_LABEL = 'Where this fits:';

/** What the commands that write the baseline file say, and no other command says. */
export const SECURITY_WRITES_BASELINE = 'Writes the baseline file';

/**
 * The five steps, as the help of `frodo security` shows them at every level
 * and the help of `frodo security scan` shows them from `-hh` on. Lines are
 * wrapped for 80 columns, and none of them starts with `$ frodo`: the usage
 * examples of a command are read from such lines.
 */
export const SECURITY_WORKFLOW_HELP = [
  'Workflow:',
  '',
  'scan reads the tenant and compares it with the baseline. The baseline is the',
  'saved list of what you already know and decided; only baseline create,',
  'baseline update and baseline accept write it. A scan stores no result:',
  'create and update scan the tenant themselves.',
  '',
  '  1. Scan, to see what there is: frodo security scan <connection> [realm].',
  '     Without a realm, every realm is scanned. Without a baseline, every',
  '     finding is new. Exit code 1 reports a new or reopened finding at or',
  '     above --fail-on (default high), exit code 2 reports incomplete',
  '     coverage; the guide lists every case. A profile (--profile, default',
  '     nist) gives the risks, which rise on the dates that it holds.',
  '  2. Decide, per finding: frodo security describe -i <finding-id> <connection>',
  '     shows it in full. Fix the finding in the tenant, or accept the risk.',
  '     frodo security mitigate -i <finding-id> <connection> fixes a finding',
  '     that frodo can fix (on a Cloud tenant, today the sign-in cookie that',
  '     is not HttpOnly, account lockout, PKCE, HS256 access token signing',
  '     with a secret of your own, and journeys, made inner tree only or',
  '     disabled), and frodo security revert puts it back.',
  '     frodo security journal list -l <connection> shows what was changed.',
  '  3. Record what you know: frodo security baseline create scans the tenant',
  '     itself and makes every finding of that scan known, without asking. It',
  '     needs no scan before it, but read one first. It never replaces a file,',
  '     so run it once per file: the file belongs to the connection, and update',
  '     adds a realm later. Then, for each finding that you accept, run',
  '     frodo security baseline accept -i <finding-id> -b <file> --reason <text>',
  '     --owner <who>. It works only on a finding that the baseline holds. The',
  '     acceptance ends after 90 days unless --expires gives a date.',
  '  4. Routine, for example in CI: scan again. Of the findings, only a new or',
  '     reopened one at or above --fail-on makes it exit 1.',
  '  5. After a review: frodo security baseline diff scans again, compares with',
  '     the baseline and writes no result and no file in your project.',
  '     frodo security baseline update scans the tenant itself and writes the',
  '     baseline: a new finding becomes known, a reopened one becomes known and',
  '     loses its acceptance, an acceptance that has not ended stays, and',
  '     --prune drops the resolved and superseded records and keeps the',
  '     withdrawn ones. A scan alone never changes the baseline, so a new',
  '     finding stays new until update adds it. Run update first, then accept',
  '     what you decided to accept. Do not run update blindly in CI.',
  '',
  'Full guide:',
  `  ${SECURITY_WORKFLOW_DOCS}`,
].join('\n');

/** The commands that carry a note: the group, its verbs and groups, and the verbs of each group. */
export type SecurityCommandKey =
  | 'security'
  | 'scan'
  | 'describe'
  | 'mitigate'
  | 'revert'
  | 'journal'
  | 'journal list'
  | 'baseline'
  | 'baseline create'
  | 'baseline update'
  | 'baseline diff'
  | 'baseline accept'
  | 'check'
  | 'check list'
  | 'check describe'
  | 'check validate'
  | 'check status'
  | 'profile'
  | 'profile list'
  | 'profile describe';

const LOCAL = 'Local: no tenant, writes no file in your project.';

/**
 * Per command: what it does to the tenant and to files (one sentence, or two),
 * and the paragraph that says where it fits. Every `frodo security` path named
 * here must be a command of the tree.
 */
const NOTES: Record<SecurityCommandKey, { effect: string; fits: string }> = {
  security: {
    effect:
      'Scan, describe and baseline diff read the tenant and write no result and no file in your project; the check, profile and journal commands are local. Only mitigate and revert change the tenant, and they keep a journal file of their changes. Only baseline create, update and accept write the other file there, the baseline.',
    fits: 'this is the start. Run frodo security scan first, to see what there is, then follow the workflow below. What a scan looks for is shown by frodo security check list, and the profiles that give the risks by frodo security profile list.',
  },
  scan: {
    effect:
      'Reads the tenant, and the baseline file if there is one; writes no result and no file in your project.',
    fits: 'this is where you start, and what you repeat. A scan is a look at the tenant: it stores no result, and no other command uses it. Without a baseline, every finding is new. Decide about a finding with frodo security describe, and keep your decisions in a baseline: frodo security baseline create the first time (frodo security baseline update later), then frodo security baseline accept. Add -hh to see the whole workflow.',
  },
  describe: {
    effect:
      'Reads the tenant, and the baseline file if there is one: it looks the finding up again by its id and reads only what that finding needs; writes no result and no file in your project.',
    fits: 'run it after frodo security scan, for one finding at a time, to decide whether to fix the finding in the tenant or to accept the risk with frodo security baseline accept, once the baseline holds the finding (frodo security baseline create the first time, frodo security baseline update later). frodo security mitigate makes the change for the findings that it can fix. Do not confuse it with frodo security check describe, which describes a check.',
  },
  mitigate: {
    effect:
      'Reads the tenant, and the baseline file if there is one. Changes the tenant, only after you approve each change (or with -y), and writes the journal file of its changes. A dry run (-d) changes nothing and writes no file.',
    fits: 'run it after frodo security scan, for the findings that you decided to fix; frodo security describe shows one of them in full. Run it with -d first. Afterwards frodo security scan no longer reports what was fixed, frodo security journal list shows what was changed, and frodo security revert puts it back from the journal. It does not write the baseline: frodo security baseline update does.',
  },
  revert: {
    effect:
      'Reads the tenant and the journal file. Changes the tenant back, only after you approve each change (or with -y), and records it in the journal file. A dry run (-d) changes nothing and writes no file.',
    fits: 'it undoes what frodo security mitigate did, from the journal of those changes, for one run (--run-id) or for single findings (-i), which frodo security journal list shows. The findings come back: frodo security scan reports them again.',
  },
  journal: {
    effect:
      'Reads the journal file only: no connection to the tenant, writes no file in your project.',
    fits: 'the journal is the record that frodo security mitigate and frodo security revert keep of their changes. Read it with frodo security journal list.',
  },
  'journal list': {
    effect:
      'Reads the journal file only: it logs in nowhere, asks the tenant nothing and writes no file in your project.',
    fits: 'run it after frodo security mitigate or frodo security revert, to see what was changed and where each change stands. frodo security revert puts a change back, for a finding (-i) or a run (--run-id) that this list shows.',
  },
  baseline: {
    effect:
      'Only create, update and accept write the baseline file; diff reads the tenant and the file, and writes no result and no file in your project.',
    fits: 'the baseline is the saved list of what you already know and decided about the findings. Start with frodo security baseline create, which scans the tenant itself; read a first frodo security scan before it. Keep it up to date with frodo security baseline update, after frodo security baseline diff, and record a decision about a finding that it holds with frodo security baseline accept. The default file belongs to the connection, not to a realm: a realm that is not in it yet is added by frodo security baseline update.',
  },
  'baseline create': {
    effect: `Reads the tenant; it makes its own scan. ${SECURITY_WRITES_BASELINE}, a new one: an existing file is never replaced, also when the realm is another one.`,
    fits: 'run it once. It scans the tenant itself, so it needs no scan before it, but read a frodo security scan first, so that you know what it records: every finding of its own scan becomes known, without asking. It records the tenant as it is when it runs, which can differ from what an earlier scan showed. It refuses a file that exists, and the default file belongs to the connection, not to a realm: a finding that appears later, and a realm that is not in the file yet, are added by frodo security baseline update, with that realm. From then on frodo security scan compares with the file (give it the same -b or -D if you gave them to create), and frodo security baseline accept records a decision about one finding.',
  },
  'baseline update': {
    effect: `Reads the tenant and the baseline file; it makes its own scan. ${SECURITY_WRITES_BASELINE}.`,
    fits: 'run it only after frodo security baseline diff and a review, not blindly in CI. It scans the tenant itself and does not use a scan that you ran before; a scan alone never changes the baseline, so a new finding stays new until update adds it. A new finding becomes known; a reopened one becomes known and loses its acceptance; an acceptance that has not ended stays. Named with a realm, it works on that realm only: it adds the realm to the file if it is not in it yet, and leaves the records of the other realms as they are. --prune also drops the resolved and superseded records of the scanned realm, and keeps the withdrawn ones. It needs a baseline: frodo security baseline create comes first. To accept a finding that is new or reopened, run update first, then frodo security baseline accept.',
  },
  'baseline diff': {
    effect:
      'Reads the tenant and the baseline file; writes no result and no file in your project. Its exit code is that of frodo security scan with --fail-on fixed at high.',
    fits: 'run it before frodo security baseline update. It scans the tenant again and prints the same report as frodo security scan, so look at the new, reopened, resolved, withdrawn and superseded counts; it also lists the records that are gone: withdrawn when nothing that the check read changed and a newer catalogue or a changed policy reports the finding no more, superseded when another check reports the journey now, and resolved otherwise. It needs a baseline: frodo security baseline create makes one.',
  },
  'baseline accept': {
    effect: `${SECURITY_WRITES_BASELINE}. Needs no connection: it works on the file alone.`,
    fits: 'run it for a finding that you decided to accept, after frodo security describe. The finding must already be in the baseline: frodo security baseline create makes the baseline the first time, and frodo security baseline update adds a finding that appeared later. For a reopened finding, run update first: an accept given before it has no effect when something about the finding changed, and the update drops it. An accepted finding is shown as acknowledged, and reopened the day after its expiry (--expires, default 90 days), when its risk rises, or, for a journey, when a new way to Success that no gate stops appears; where the baseline records no ways, when its evidence changes.',
  },
  check: {
    effect: LOCAL,
    fits: 'the checks are what frodo security scan looks for. These commands need no connection: they list the checks, describe one, show the catalogue versions, and validate your own layer files. Use them before a scan, or to understand a finding.',
  },
  'check list': {
    effect: LOCAL,
    fits: 'shows what frodo security scan looks for. Take a check id from it to read about one check with frodo security check describe, or see frodo security check status for the versions.',
  },
  'check describe': {
    effect: LOCAL,
    fits: 'explains one check from frodo security check list. It describes a check; frodo security describe describes a finding that a scan reported.',
  },
  'check validate': {
    effect: LOCAL,
    fits: 'run it on your own layer files before frodo security scan loads them with --catalogue; frodo security check list shows what is loaded.',
  },
  'check status': {
    effect: LOCAL,
    fits: 'shows the catalogue version, the tool versions, and what is loaded and covered: the state that frodo security scan runs with. For each check, see frodo security check list -l.',
  },
  profile: {
    effect: LOCAL,
    fits: 'a profile says which checks run, their risk and the dates on which it rises; one is always in force, nist unless you say otherwise. List them with frodo security profile list, and give one to frodo security scan with --profile.',
  },
  'profile list': {
    effect: LOCAL,
    fits: 'shows the profiles that --profile takes: the bundled ones and those of .frodo/security-scan/profiles. Read one with frodo security profile describe.',
  },
  'profile describe': {
    effect: LOCAL,
    fits: 'explains one profile of frodo security profile list: its dates and what it changes. The risk that it gives each check today is shown by frodo security check list -l with --profile.',
  },
};

/**
 * The description of a security command: what it was described as before
 * (which a list of commands still shows as its summary), what it does to the
 * tenant and to files, and where it fits.
 * @param description the description of the command without the notes
 * @param key which command it is
 * @returns the description with the two notes as paragraphs of their own
 */
export function securityDescription(
  description: string,
  key: SecurityCommandKey
): string {
  const { effect, fits } = NOTES[key];
  return `${description}\n\n${effect}\n\n${SECURITY_FITS_LABEL} ${fits}`;
}

/** The keys of the commands that carry a note, in the order of the tree. */
export const SECURITY_COMMAND_KEYS = Object.keys(NOTES) as SecurityCommandKey[];
