/**
 * The words that teach the workflow of `frodo security` in the help of its
 * commands: what each command does to the tenant and to the baseline file,
 * where it fits among its neighbours, and the five steps that the group and
 * the scan show.
 *
 * The text lives here once, so that the thirteen command files only name which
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
  'baseline update and baseline accept write it.',
  '',
  '  1. Scan: frodo security scan <connection> [realm]. Without a realm, every',
  '     realm is scanned. Without a baseline, every finding is new. Exit code 1',
  '     reports a new or reopened finding at or above --fail-on (default high),',
  '     exit code 2 reports incomplete coverage; the guide lists every case.',
  '  2. Decide, per finding: frodo security describe -i <finding-id> <connection>',
  '     shows it in full. Fix the finding in the tenant, or accept the risk.',
  '  3. Record what you know: frodo security baseline create makes every finding',
  '     of the scan known. For each finding that you accept, run',
  '     frodo security baseline accept -i <finding-id> -b <file> --reason <text>',
  '     --owner <who>. The acceptance ends after 90 days unless --expires gives',
  '     a date.',
  '  4. Routine, for example in CI: scan again. Of the findings, only a new or',
  '     reopened one at or above --fail-on makes it exit 1.',
  '  5. After a review: frodo security baseline diff shows what changed and',
  '     writes nothing; frodo security baseline update writes the baseline (new',
  '     findings become known; --prune drops the resolved ones). Do not run',
  '     update blindly in CI.',
  '',
  'Full guide:',
  `  ${SECURITY_WORKFLOW_DOCS}`,
].join('\n');

/** The commands that carry a note: the group, its three verbs and groups, and the verbs of each. */
export type SecurityCommandKey =
  | 'security'
  | 'scan'
  | 'describe'
  | 'baseline'
  | 'baseline create'
  | 'baseline update'
  | 'baseline diff'
  | 'baseline accept'
  | 'checks'
  | 'checks list'
  | 'checks describe'
  | 'checks validate'
  | 'checks status';

const LOCAL = 'Local: no tenant, writes nothing.';

/**
 * Per command: what it does to the tenant and to files (one sentence, or two),
 * and the paragraph that says where it fits. Every `frodo security` path named
 * here must be a command of the tree.
 */
const NOTES: Record<SecurityCommandKey, { effect: string; fits: string }> = {
  security: {
    effect:
      'Scan, describe and baseline diff read the tenant and write nothing; the checks commands are local. Only baseline create, update and accept write a file, the baseline.',
    fits: 'this is the start. Run frodo security scan first, then follow the workflow below. What a scan looks for is shown by frodo security checks list.',
  },
  scan: {
    effect:
      'Reads the tenant, and the baseline file if there is one; writes nothing.',
    fits: 'this is where you start, and what you repeat. Without a baseline, every finding is new. Decide about a finding with frodo security describe, and keep your decisions in a baseline: frodo security baseline create first, then frodo security baseline accept. Add -hh to see the whole workflow.',
  },
  describe: {
    effect: 'Reads the tenant, because it scans again; writes nothing.',
    fits: 'run it after frodo security scan, for one finding at a time, to decide whether to fix the finding in the tenant or to accept the risk with frodo security baseline accept. Do not confuse it with frodo security checks describe, which describes a check.',
  },
  baseline: {
    effect:
      'Only create, update and accept write the baseline file; diff reads the tenant and the file, and writes nothing.',
    fits: 'the baseline is the saved list of what you already know and decided about the findings. Start with frodo security baseline create, after a first frodo security scan, and keep it up to date with frodo security baseline update, after frodo security baseline diff.',
  },
  'baseline create': {
    effect: `Reads the tenant. ${SECURITY_WRITES_BASELINE}, a new one: an existing file is never replaced.`,
    fits: 'run it once, after frodo security scan and a first look at what it found: every finding of that scan becomes known. From then on frodo security scan compares with the file, and frodo security baseline accept records a decision about one finding.',
  },
  'baseline update': {
    effect: `Reads the tenant and the baseline file. ${SECURITY_WRITES_BASELINE}.`,
    fits: 'run it only after frodo security baseline diff and a review, not blindly in CI. Every finding of the scan becomes known, also a reopened one, and an acceptance that has expired is dropped. --prune also drops the resolved findings of the scanned realm. It needs a baseline: frodo security baseline create comes first.',
  },
  'baseline diff': {
    effect:
      'Reads the tenant and the baseline file; writes nothing. Its exit code is that of frodo security scan with --fail-on fixed at high.',
    fits: 'run it before frodo security baseline update, to see what changed since the baseline was written. It needs a baseline: frodo security baseline create makes one.',
  },
  'baseline accept': {
    effect: `${SECURITY_WRITES_BASELINE}. Needs no connection: it works on the file alone.`,
    fits: 'run it for a finding that you decided to accept, after frodo security describe. The finding must already be in the baseline: frodo security baseline create comes first. An accepted finding is shown as acknowledged, and reopened the day after its expiry (--expires, default 90 days) or when its evidence changes.',
  },
  checks: {
    effect: LOCAL,
    fits: 'the checks are what frodo security scan looks for. These commands need no connection: they list the checks, describe one, show the catalogue versions, and validate your own layer files. Use them before a scan, or to understand a finding.',
  },
  'checks list': {
    effect: LOCAL,
    fits: 'shows what frodo security scan looks for. Take a check id from it to read about one check with frodo security checks describe, or see frodo security checks status for the versions.',
  },
  'checks describe': {
    effect: LOCAL,
    fits: 'explains one check from frodo security checks list. It describes a check; frodo security describe describes a finding that a scan reported.',
  },
  'checks validate': {
    effect: LOCAL,
    fits: 'run it on your own layer files before frodo security scan loads them with --catalogue; frodo security checks list shows what is loaded.',
  },
  'checks status': {
    effect: LOCAL,
    fits: 'shows the catalogue version, the tool versions, and what is loaded and covered: the state that frodo security scan runs with. For each check, see frodo security checks list.',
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
