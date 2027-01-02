/**
 * `frodo security mitigate` and `frodo security revert`: the command line over the library's `security.mitigate`
 * (plan, apply, revert). The library decides what may be written, reads the tenant again before every write, binds an
 * approval to the digest of the plan that a person was shown, and makes the journal as data. What is here is the
 * terminal side: which findings, what is shown, what is asked, where the journal file is, and the exit code.
 *
 * Nothing here writes to a tenant but `mitigate.apply` and `mitigate.revert`, each with a journal hook. To ask the
 * library what it would do, without doing it, both are called with a hook that refuses ({@link rehearsalHook}): the
 * library makes no write when the hook throws, so a call that reached the hook is one that would have written. A dry
 * run is that, and nothing else.
 */

import {
  frodo,
  FrodoError,
  state,
  type SecurityCheck,
  type SecurityComparedFinding,
  type SecurityJournal,
  type SecurityJournalEntry,
  type SecurityMitigationEntry,
  type SecurityMitigationLevel,
  type SecurityMitigationPlan,
  type SecurityScanReport,
  type SecurityWritePlan,
  type SecurityWriteResult,
} from '@rockcarver/frodo-lib';
import { isThere } from '../utils/configtree/TreeLinks';
import { removeUserInfo } from '../utils/connection/HostUserInfo';
import {
  localOptions,
  runtimeVersions,
  type LocalOptions,
} from '../utils/domain/SecurityCatalogue';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  printDocument,
  printError,
  printMessage,
} from '../utils/terminal/Console';
import type { DocumentPart } from '../utils/terminal/PropertyLayout';
import { SecurityJournalFile } from './SecurityJournalFile';
import {
  belongsToThisEnvironment,
  connectionAlias,
  connectionToType,
  findInRealm,
  journalFileName,
  labelledLine,
  levelName,
  mitigateCommand,
  namedRealm,
  overRealms,
  printRunNotes,
  readBaselineIfAny,
  routeRows,
  scanArguments,
  stepText,
  typedConnection,
  type LoadedBaseline,
  type SecurityOptions,
} from './SecurityOps';

/** The level that a run is for: a number, or the word of the hard stop. */
export type MitigationLevelChoice = number | 'hard-stop';

/**
 * The checks of a journey whose level 1, taken on a journey that has no callers, leaves it unstartable by name until
 * the change is reverted: `selectAll` leaves each of these to `-i`, under `makesUncalledJourneyUnstartable`, rather
 * than writing it for every such journey this deployment has with `-a --level 1`.
 *
 * Only `journey.session-not-gated-no-subject`'s level 1 script writes unconditionally: its own applicability already
 * requires zero callers, so every finding of that check is one this guard must catch. `journey.session-not-gated`'s
 * and `journey.gate-outcome-reaches-success`'s level 1 scripts gate the write on `callers > 0` themselves (and, seen
 * against the installed library, that gate already keeps level 1 out of such a finding's `mitigation` in the first
 * place), so this guard is defense in depth for them, not their only protection.
 *
 * `journey.gate-outcome-reaches-success`'s evidence carries no `callers` (only `path`, `denyReachesSuccess` and
 * `verdict`), so `makesUncalledJourneyUnstartable` cannot tell a zero-caller journey of that check apart from one
 * with callers and never leaves it to `-i`; its own write-time gate still keeps that safe. Frodo-lib widening that
 * check's evidence to include `callers`, as `journey.session-not-gated` already does, would close this blind spot.
 */
const UNCALLED_JOURNEY_UNSTARTABLE_CHECKS = new Set([
  'journey.session-not-gated',
  'journey.session-not-gated-no-subject',
  'journey.gate-outcome-reaches-success',
]);

/** Whether level 1 of this finding would leave an uncalled journey unstartable by name: `-a` leaves it to `-i`. */
function makesUncalledJourneyUnstartable(
  finding: SecurityComparedFinding,
  level: MitigationLevelChoice
): boolean {
  return (
    level === 1 &&
    UNCALLED_JOURNEY_UNSTARTABLE_CHECKS.has(finding.check) &&
    finding.evidence?.callers === 0
  );
}

/** How a person is asked whether to go ahead: the command file brings the question, since an operation does not prompt. */
export type ConfirmChange = (question: {
  /** What is done, as a verb phrase. */
  what: string;
  /** What is said after a no. */
  declined: string;
}) => Promise<boolean>;

export interface MitigateOptions extends Omit<SecurityOptions, 'findingId'> {
  /** The findings of `-i`. */
  findingIds?: string[];
  /** `-a`: every finding that the command can change. */
  all?: boolean;
  /**
   * The level that was asked for. When none was: a finding with one level has that one, a finding with several is
   * asked about (`pickLevel`) or refused, and `-a` changes no journey and no finding with several levels.
   */
  level?: MitigationLevelChoice;
  /** The host as the command line gave it, for the commands that are printed. */
  connection?: string;
  /** The connection was picked from the list of saved profiles, not typed. */
  connectionPicked?: boolean;
  /** `-D`: the working directory, which a printed command that reads the journal has to name too. */
  directory?: string;
  /** Whether a person can be asked; when it is false, nothing is asked. */
  interactive?: boolean;
  /** Asks for one of the levels of a finding; undefined when the person chose none. */
  pickLevel?: PickLevel;
  /** Says why a change that nobody can be asked about is refused. */
  refuseUnconfirmed?: () => void;
  /** The `--param` texts, each `<check>.<name>=<value>`. */
  param?: string[];
  /** The journal file. */
  file?: string;
  dryRun?: boolean;
  /** `-y`: no question is asked. */
  yes?: boolean;
  confirm: ConfirmChange;
}

/** How a person is asked for a level: the command file brings the picker. */
export type PickLevel = (
  message: string,
  levels: { value: MitigationLevelChoice; name: string; summary: string }[]
) => Promise<MitigationLevelChoice | undefined>;

export interface RevertOptions {
  findingIds?: string[];
  runId?: string;
  file?: string;
  realm?: string;
  dryRun?: boolean;
  yes?: boolean;
  allowFailures?: boolean;
  /** The host as the command line gave it, for the commands that are printed. */
  connection?: string;
  /** The connection was picked from the list of saved profiles, not typed. */
  connectionPicked?: boolean;
  confirm: ConfirmChange;
}

/**
 * Why the library makes no write for a check, or for the level that was asked for, whatever its plan says, before it asks
 * the tenant anything. `--all` uses them to leave out what it cannot change; a sentence that the library words differently is then shown as a failure of
 * that finding, never as a write. `test/unit/SecurityMitigate.test.js` pins them against the library.
 */
export const NEVER_WRITTEN_REASONS = [
  'The check is not on the list of checks that the library may write',
  'A check of a customer layer is never written by the library',
  'The change has not been shown to work on this type of deployment',
  'This level has not been shown to work yet',
];

/** The reason of the library when the environment information of a tenant could not be had. */
export const UNANSWERED_ENVIRONMENT_REASON =
  'The environment did not say whether it accepts direct changes';

/**
 * Whether a result says that something could not be read, so that the plan of a run is not complete: nothing is asked
 * then (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md).
 */
const isReadFailure = (result: SecurityWriteResult): boolean =>
  result.status === 'unreadable' ||
  result.reason === UNANSWERED_ENVIRONMENT_REASON;

/** The hook of a call that must not write: it refuses, and remembers that the library asked it to save. */
function rehearsalHook() {
  const hook = {
    reached: false,
    save: () => {
      hook.reached = true;
      throw new FrodoError('Nothing is written in a rehearsal');
    },
  };
  return hook;
}

const realmLabel = (realm: string | undefined): string =>
  realm ? `/${realm.replace(/^\/+/, '')}` : 'no realm';

const targetOf = (realm: string | undefined): string =>
  `${removeUserInfo(state.getHost())} (realm ${realmLabel(realm)})`;

/** The journal file of this run: the one that is named, else the one of the connection, next to its baseline. */
function journalFileOf(options: { file?: string }): string {
  return options.file ?? journalFileName(connectionAlias(), state.getHost());
}

function openJournal(file: string): Promise<SecurityJournalFile> {
  return SecurityJournalFile.open(file, {
    host: state.getHost(),
    deployment: state.getDeploymentType(),
  });
}

const isHardStop = (choice: MitigationLevelChoice): boolean =>
  choice === 'hard-stop';

/** Whether a mitigation, of a check or of a finding, is for the level that was asked for. */
const isOfLevel = (
  mitigation: { level: number; hardStop?: boolean },
  choice: MitigationLevelChoice
): boolean =>
  isHardStop(choice) ? !!mitigation.hardStop : mitigation.level === choice;

/** A level as `--level` takes it. */
const choiceOf = (mitigation: {
  level: number;
  hardStop?: boolean;
}): MitigationLevelChoice =>
  mitigation.hardStop ? 'hard-stop' : mitigation.level;

/** A level in a sentence: its name, and for `hard-stop` what it is. */
const levelPhrase = (choice: MitigationLevelChoice): string =>
  isHardStop(choice) ? 'level hard-stop (a hard stop)' : `level ${choice}`;

/** The values of `--param` as the library takes them, each checked against the checks that are loaded. */
function parameters(
  texts: string[] | undefined,
  checks: SecurityCheck[]
): Record<string, Record<string, unknown>> | undefined {
  if (!texts?.length) return undefined;
  const params: Record<string, Record<string, unknown>> = {};
  for (const text of texts) {
    const equals = text.indexOf('=');
    const key = equals < 0 ? '' : text.slice(0, equals);
    const dot = key.lastIndexOf('.');
    const id = key.slice(0, dot);
    const name = key.slice(dot + 1);
    const check = dot > 0 ? checks.find((item) => item.id === id) : undefined;
    if (
      !check?.mitigation.some(
        (mitigation) =>
          mitigation.params && Object.hasOwn(mitigation.params, name)
      )
    )
      throw new FrodoError(
        `--param ${printable(key || text)} names no parameter of a mitigation: write <check>.<name>=<value>, with the names that security check describe shows`
      );
    const value = text.slice(equals + 1);
    let parsed: unknown = value;
    try {
      parsed = JSON.parse(value);
    } catch {
      // a value that is not JSON is a text
    }
    params[id] = { ...params[id], [name]: parsed };
  }
  return params;
}

/** What the library is told to plan and to apply, besides the findings: the same for both, so that they cannot differ. */
function writeSettings(
  options: MitigateOptions,
  local: LocalOptions,
  params: Record<string, Record<string, unknown>> | undefined,
  realm: string
) {
  return {
    level: options.level ?? 1,
    params,
    realm,
    policy: local.policy,
    profile: local.profile,
    layers: local.layers,
    versions: runtimeVersions(options),
  };
}

/**
 * The checks whose findings the library can change on this deployment: each is asked for with a finding of its own and
 * no approval, which the library refuses before it makes any request.
 */
async function writableChecks(
  checks: SecurityCheck[],
  options: MitigateOptions,
  local: LocalOptions,
  params: Record<string, Record<string, unknown>> | undefined
): Promise<SecurityCheck[]> {
  const writable: SecurityCheck[] = [];
  for (const check of checks) {
    const [result] = await frodo.security.mitigate.apply(
      [
        {
          id: 'SEC-PROBE-00000000',
          check: check.id,
          realm: 'alpha',
          fingerprint: '',
        } as SecurityComparedFinding,
      ],
      {
        ...writeSettings(options, local, params, 'alpha'),
        approvals: [],
        saveJournal: rehearsalHook().save,
      }
    );
    if (!NEVER_WRITTEN_REASONS.includes(result.reason)) writable.push(check);
  }
  return writable;
}

/** What a run takes on, and what it could not see. */
interface Selection {
  findings: SecurityComparedFinding[];
  /** The findings of `--all` that are left as they are, and why. */
  left: { finding: SecurityComparedFinding; reason: string }[];
  /** What was asked for and could not be had: each is a failure of the run. */
  failures: { name: string; reason: string }[];
  /** A part of what was to be looked at could not be read. */
  incomplete: boolean;
}

/** The findings that the ids of `-i` name, found as `describe` finds them: in the named realm, or in each in turn. */
async function selectByIds(
  options: MitigateOptions,
  local: LocalOptions,
  baseline: LoadedBaseline | null
): Promise<Selection | undefined> {
  const wanted = [...new Set(options.findingIds)];
  const found = new Map<string, SecurityComparedFinding[]>();
  const run = await overRealms(options as SecurityOptions, local, {
    ask: async (path) => {
      const findings: SecurityComparedFinding[] = [];
      let complete = true;
      for (const findingId of wanted.filter((id) => !found.has(id))) {
        const answer = await findInRealm(
          { ...options, findingId },
          local,
          path,
          baseline?.data ?? null
        );
        complete &&= answer.complete;
        if (!answer.findings.length) continue;
        found.set(findingId, answer.findings as SecurityComparedFinding[]);
        findings.push(...(answer.findings as SecurityComparedFinding[]));
      }
      return { findings, exitCode: 0 as const, complete };
    },
    stopWhen: () => wanted.every((id) => found.has(id)),
    allowFailures: options.allowFailures,
  });
  if ('refused' in run) return undefined;
  if (run.reports.length) {
    // what a scan says besides its findings, the profile and the deployment type: a scan of no check reads nothing
    await printRunNotes(
      [
        await frodo.security.scan({
          ...scanArguments(
            local,
            options as SecurityOptions,
            namedRealm(options as SecurityOptions)
          ),
          checks: [],
        }),
      ],
      options as SecurityOptions,
      local
    );
  }
  const missing = wanted.filter((id) => !found.has(id));
  const incomplete =
    missing.length > 0 &&
    (run.failed || run.reports.some((report) => !report.complete));
  return {
    findings: wanted.flatMap((id) => found.get(id) ?? []),
    left: [],
    failures: missing.map((id) => ({
      name: id,
      reason: incomplete
        ? 'Finding not found in what could be read'
        : 'Finding not found',
    })),
    incomplete,
  };
}

/**
 * The findings of `--all`: those of the checks that the library can change, at the level that was asked for. Only those
 * checks are run, so that a source that no change needs cannot make the list incomplete.
 *
 * A journey is changed only when a level was asked for: the default level is not that choice, because inner tree only
 * stops whatever starts the journey by its name. Without one, the journey findings are listed as left as they are, with
 * how to include them, and a journey that cannot be read is said and is no failure: the plan does not need it.
 */
async function selectAll(
  options: MitigateOptions,
  local: LocalOptions,
  baseline: LoadedBaseline | null,
  checks: SecurityCheck[],
  params: Record<string, Record<string, unknown>> | undefined
): Promise<Selection | undefined> {
  const level = options.level ?? 1;
  const automatic = (
    mitigation: SecurityMitigationEntry | SecurityMitigationPlan
  ) => isOfLevel(mitigation, level) && mitigation.strategy !== 'manual';
  const writable = await writableChecks(
    checks.filter((check) => check.mitigation.some(automatic)),
    options,
    local,
    params
  );
  const nothing: Selection = {
    findings: [],
    left: [],
    failures: [],
    incomplete: false,
  };
  if (!writable.length) {
    printMessage(
      `Frodo can make no change of ${levelPhrase(level)} on this deployment today. security describe -i <finding-id> shows how a finding is mitigated by hand.`,
      'info'
    );
    return nothing;
  }
  // the checks whose findings are only listed: those of journeys, when no level was asked for
  const listedOnly = new Set(
    options.level === undefined
      ? writable
          .filter((check) => check.subject.type === 'journey')
          .map((check) => check.id)
      : []
  );
  const needed = new Set<string>(
    writable
      .filter((check) => !listedOnly.has(check.id))
      .map((check) => check.read)
  );
  const ids = writable.map((check) => check.id);
  printMessage(
    `Looking for findings of the checks that frodo can change: ${ids.join(', ')}. security scan shows the findings of every check.`,
    'info'
  );
  const run = await overRealms<SecurityScanReport>(
    options as SecurityOptions,
    local,
    {
      ask: (path) =>
        frodo.security.scan({
          ...scanArguments(local, options as SecurityOptions, path),
          checks: ids,
          components: ['am'],
          baseline: baseline?.data ?? null,
        }),
      allowFailures: options.allowFailures,
    }
  );
  if ('refused' in run) return undefined;
  await printRunNotes(run.reports, options as SecurityOptions, local);
  const selection = nothing;
  for (const report of run.reports) {
    for (const source of report.coverage.sourcesUnreadable) {
      const realm = realmLabel(report.environment.realms[0]);
      const reason = printable(source.error).split('\n')[0];
      if (listedOnly.size && !needed.has(source.source)) {
        printMessage(
          `Could not read ${source.source} of realm ${realm}, so its findings are not listed: ${reason}`,
          'warn'
        );
        continue;
      }
      printMessage(
        `Could not read ${source.source} of realm ${realm}: ${reason}`,
        'error'
      );
      selection.failures.push({
        name: `${source.source} of realm ${realm}`,
        reason,
      });
      selection.incomplete = true;
    }
    for (const finding of report.findings) {
      if (finding.status === 'acknowledged')
        selection.left.push({ finding, reason: 'accepted in the baseline' });
      else {
        // without --level, a finding with several levels is not one that -a may choose for the person
        const several =
          options.level === undefined && finding.mitigation.length > 1;
        const applies = (plan: SecurityMitigationPlan) =>
          (several ? plan.strategy !== 'manual' : automatic(plan)) &&
          plan.steps.length > 0;
        const named = several
          ? `has several levels (${levelsText(finding.mitigation)})`
          : '';
        if (!finding.mitigation.some(applies))
          selection.left.push({ finding, reason: 'no automatic change' });
        else if (listedOnly.has(finding.check))
          selection.left.push({
            finding,
            reason: `${named ? `it ${named}, and ` : ''}-a changes the journey '${printable(finding.subject.id)}' only with --level: give --level, or -i ${finding.id}`,
          });
        else if (several)
          selection.left.push({
            finding,
            reason: `it ${named}: -a needs --level for it, or -i ${finding.id}`,
          });
        else if (makesUncalledJourneyUnstartable(finding, level))
          selection.left.push({
            finding,
            reason: `the journey '${printable(finding.subject.id)}' has no callers: level 1 would leave it unstartable by name until it is reverted, so -a leaves it to -i ${finding.id}`,
          });
        else selection.findings.push(finding);
      }
    }
  }
  if (run.failed) {
    selection.incomplete = true;
    selection.failures.push({
      name: 'realm scan',
      reason: 'A realm could not be scanned',
    });
  }
  if (!selection.findings.length && !selection.failures.length)
    printMessage('There is no finding to change.', 'info');
  return selection;
}

/** How far the change of one finding can go. */
interface Planned {
  finding: SecurityComparedFinding;
  plan?: SecurityWritePlan;
  /**
   * `ready`: the library would write it now; `gone`: nothing is left to do; `cannot`: frodo makes no such change, so
   * no plan of it is shown and nothing is asked; `no-level`: several levels and nobody to ask for one; `declined`: the
   * person chose none; `unasked`: nothing is asked in this run; anything else: it is not done.
   */
  outcome:
    | 'ready'
    | 'gone'
    | 'cannot'
    | 'no-level'
    | 'declined'
    | 'unasked'
    | 'not-done'
    | 'unreadable';
  reason?: string;
  /** The level that this finding is planned and applied at. */
  level?: MitigationLevelChoice;
  /** The level was picked from the list. */
  picked?: boolean;
}

/** What is said of a change that frodo cannot make, and where the steps to make it by hand are. */
function cannotChange(
  finding: SecurityComparedFinding,
  mitigation: { level: number; hardStop?: boolean }
): Planned {
  const which =
    finding.mitigation.length === 1
      ? 'this change'
      : `the change of ${levelPhrase(choiceOf(mitigation))}`;
  return {
    finding,
    outcome: 'cannot',
    reason: `frodo cannot make ${which} (${finding.check}, realm ${realmLabel(finding.realm)}). security describe -i ${finding.id} shows how to make it by hand.`,
  };
}

const HMAC_LABEL = 'am.services.oauth2.stateless.signing.HMAC';
const HMAC_SECRET = 'esv-oauth2-token-signing';

/** The connection as a word of a printed command, with the space before it; nothing when the run was given none. */
const connectionWord = (connection: string | undefined): string =>
  connection ? ` ${typedConnection(connection)}` : '';

/**
 * The commands that give a realm the secret of its own that the change to HS256 needs, when the refusal of the library
 * says that it has none: the library names no command. A refusal because it could not be read gets none.
 */
function ownSecretHint(
  reason: string | undefined,
  realm: string | undefined,
  connection: string | undefined
): string | undefined {
  if (
    !reason?.includes(HMAC_LABEL) ||
    !reason.startsWith('Nothing was changed: the ')
  )
    return undefined;
  const mapping = `-i ESV -s ${HMAC_LABEL} -a ${HMAC_SECRET}`;
  const host = connectionWord(connection);
  // a realm follows a connection: when none was typed, the shell gives the host of FRODO_HOST in its place
  const target = `${host || ' "$FRODO_HOST"'} ${realmLabel(realm)}`;
  return [
    `To give realm ${realmLabel(realm)} a secret of its own, make a file with a long random key in base64, then create the ESV secret from it and map it:`,
    `  openssl rand -base64 64 | tr -d '\\n' > <key-file>`,
    `  frodo esv secret create -i ${HMAC_SECRET} --encoding base64hmac --no-use-in-placeholders -f <key-file>${host}`,
    `  frodo secretstore mapping create ${mapping}${target}`,
    'If the label is mapped already, run this instead of the last command:',
    `  frodo secretstore mapping alias create ${mapping} --activate${target}`,
    'Delete the key file afterwards.',
  ].join('\n');
}

/**
 * What names the journey of a plan that is not made, as the library lists it among the conditions of the plan: one line
 * for each type of holder, with their number and ids. The other conditions ask for an approval, so they are not shown.
 */
function holderLines({ finding, plan }: Planned): string[] {
  if (finding.subject.type !== 'journey') return [];
  return (plan?.report?.preconditions ?? [])
    .map((precondition) => printable(precondition.message))
    .filter((message) => / \(\d+\): /.test(message));
}

/** Says why a change of a finding is not made, and what a person can do about it where frodo knows it. */
function printRefusal(
  message: string,
  reason: string,
  realm: string | undefined,
  connection: string | undefined
): void {
  printMessage(message, 'error');
  const hint = ownSecretHint(reason, realm, connection);
  if (hint) printMessage(hint, 'info');
}

/** Plans one finding, and asks the library whether it would write that plan, without writing it. */
async function planFinding(
  finding: SecurityComparedFinding,
  options: MitigateOptions,
  local: LocalOptions,
  params: Record<string, Record<string, unknown>> | undefined,
  journal: SecurityJournal
): Promise<Planned> {
  if (!finding.realm)
    return {
      finding,
      outcome: 'not-done',
      reason: 'The finding belongs to no realm: frodo makes no change of it',
    };
  // the library says `manual` for a change that it cannot make: nothing is planned, shown or asked
  const asked = finding.mitigation.find((item) =>
    isOfLevel(item, options.level ?? 1)
  );
  if (asked?.strategy === 'manual') return cannotChange(finding, asked);
  const settings = writeSettings(options, local, params, finding.realm);
  const [plan] = await frodo.security.mitigate.plan([finding], settings);
  if (plan.status === 'gone')
    return { finding, plan, outcome: 'gone', reason: plan.reason };
  if (plan.status === 'unreadable')
    return { finding, plan, outcome: 'unreadable', reason: plan.reason };
  if (plan.status !== 'ready')
    return { finding, plan, outcome: 'not-done', reason: plan.reason };
  const rehearsal = rehearsalHook();
  const [result] = await frodo.security.mitigate.apply([finding], {
    ...settings,
    approvals: [{ findingId: finding.id, writesDigest: plan.writesDigest }],
    journal,
    saveJournal: rehearsal.save,
  });
  if (rehearsal.reached) return { finding, plan, outcome: 'ready' };
  return {
    finding,
    plan,
    outcome: isReadFailure(result) ? 'unreadable' : 'not-done',
    reason: result.reason,
  };
}

const levelsText = (
  levels: Pick<SecurityMitigationLevel, 'level' | 'hardStop'>[]
): string => levels.map(levelName).join(', ');

/** The level of a finding that a run is for, or why it has none. */
async function chooseLevel(
  finding: SecurityComparedFinding,
  options: MitigateOptions,
  unasked: boolean
): Promise<Planned | { level: MitigationLevelChoice; picked: boolean }> {
  if (options.level !== undefined || options.all)
    return { level: options.level ?? 1, picked: false };
  const plans = finding.mitigation;
  const canAsk =
    !options.yes && options.interactive !== false && !!options.pickLevel;
  // a single level needs no picker; a hard stop is still never taken without a question or its name
  if (plans.length < 2 && (!plans[0]?.hardStop || canAsk))
    return { level: plans[0] ? choiceOf(plans[0]) : 1, picked: false };
  if (!canAsk)
    return {
      finding,
      outcome: 'no-level',
      reason: `The finding has the levels ${levelsText(plans)}: give --level, or run on a terminal and pick one`,
    };
  if (unasked) return { finding, outcome: 'unasked' };
  const level = await options.pickLevel(
    `Which level for finding ${finding.id} (${printable(finding.check)}, realm ${realmLabel(finding.realm)})?`,
    plans.map((plan) => ({
      value: choiceOf(plan),
      name: `${levelName(plan)}  (${plan.strategy}${plan.hardStop ? ', a hard stop' : ''})`,
      summary: `${levelName(plan)}: ${printable(plan.summary)}`,
    }))
  );
  return level === undefined
    ? { finding, outcome: 'declined' }
    : { level, picked: true };
}

/** The command for each level that frodo can apply, and where the other levels are shown. */
function levelCommands(
  finding: SecurityComparedFinding,
  connection: string | undefined
): string {
  const lines = finding.mitigation
    .filter((plan) => plan.strategy !== 'manual')
    .map((plan) => `  ${mitigateCommand(finding.id, plan, connection)}`);
  const manual = finding.mitigation.filter(
    (plan) => plan.strategy === 'manual'
  );
  if (manual.length)
    lines.push(
      `  Done by hand (level ${levelsText(manual)}): security describe -i ${finding.id} shows how.`
    );
  if (manual.length < finding.mitigation.length)
    lines.push('Without a terminal, add -y, or -d to only look.');
  return [`Levels of ${finding.id}:`, ...lines].join('\n');
}

/** What a person who picked a manual level is shown: what it changes and how to do it by hand. */
function printManualLevel(
  finding: SecurityComparedFinding,
  level: MitigationLevelChoice
): void {
  const plan = finding.mitigation.find((item) => isOfLevel(item, level));
  if (plan?.strategy !== 'manual') return;
  const rows: [string, unknown][] = [['Summary', plan.summary]];
  if (plan.steps.length)
    rows.push([
      'Steps',
      plan.steps.map((step) => labelledLine(step.op, stepText(step))),
    ]);
  rows.push(...routeRows(plan.manual, finding));
  printDocument(
    [
      { heading: `${finding.id} ${printable(finding.title)}` },
      { section: `By hand: ${levelPhrase(level)}`, rows },
    ],
    { maxDepth: 0 }
  );
}

/** What a person is shown of one plan before they are asked about it: the report of the library, never its raw writes. */
function planParts({ finding, plan }: Planned): DocumentPart[] {
  const report: SecurityMitigationPlan | undefined =
    plan?.report ??
    finding.mitigation.find((item) => item.level === plan?.level);
  const rows: [string, unknown][] = [
    ['Check', finding.check],
    ['Realm', realmLabel(finding.realm)],
    ['Risk', finding.risk],
  ];
  if (report) rows.push(['Level', levelName(report)]);
  if (plan?.levels && (plan.levels.length > 1 || !report))
    rows.push(['Levels of this finding', levelsText(plan.levels)]);
  if (report) rows.push(['Summary', report.summary]);
  const parts: DocumentPart[] = [
    { heading: `${finding.id} ${printable(finding.title)}` },
    { block: rows },
  ];
  if (!report) return parts;
  if (report.steps.length)
    parts.push({
      section: 'Change',
      rows: report.steps.map(
        (step) => [step.op, stepText(step)] as [string, unknown]
      ),
    });
  if (report.preconditions?.length)
    parts.push({
      section: 'Before you approve',
      items: report.preconditions.map((precondition) =>
        labelledLine(precondition.kind, precondition.message)
      ),
    });
  const manual = routeRows(report.manual, finding);
  if (manual.length) parts.push({ section: 'By hand', rows: manual });
  return parts;
}

function printPlan(planned: Planned): void {
  printDocument(planParts(planned), { maxDepth: 0 });
}

/** A file as it is typed on a command line. */
const asTyped = (file: string): string =>
  /^[\w./-]+$/.test(file) ? file : `'${file.replace(/'/g, `'\\''`)}'`;

/**
 * What a run that wrote says about undoing it, in commands that run as they are printed. The library puts back an entry
 * that was applied and whose change can be reverted, and no other: one command names the findings of those, and what
 * became of another entry is said. Neither command needs a run id, since a finding is put back from its last entry.
 *
 * A realm that the run had is named, although the id of a finding is that of one realm: without it, a command would
 * take up the realm of FRODO_REALM, which can be another one than a typed realm. The realm follows the connection, so a
 * connection that was not typed is then named as FRODO_HOST. The journal is listed by its file, since the name that a
 * run gave it depends on how it logged in, which a connection does not tell.
 */
function printUndo(
  entries: SecurityJournalEntry[],
  journal: SecurityJournalFile,
  options: { file?: string; directory?: string },
  connection: string | undefined,
  realm: string | undefined
): void {
  if (!entries.length) return;
  printMessage(`Journal: ${journal.file}`, 'info');
  for (const entry of entries)
    if (entry.status === 'unexpected' || entry.status === 'pending')
      printMessage(
        `security revert does not put back ${entry.findingId}: what the write did is not as expected or not known. Look at it in the tenant.`,
        'warn'
      );
    else if (entry.status === 'applied' && !entry.reversible)
      printMessage(
        `security revert does not put back ${entry.findingId}: its change cannot be reverted.`,
        'warn'
      );
  const undone = new Set(
    entries
      .filter((entry) => entry.status === 'applied' && entry.reversible)
      .map((entry) => entry.findingId)
  );
  const directory = options.directory
    ? ` -D ${asTyped(options.directory)}`
    : '';
  const target = realm
    ? `${connectionWord(connection) || ' "$FRODO_HOST"'} ${asTyped(realmLabel(realm))}`
    : '';
  if (undone.size)
    printMessage(
      `To undo: frodo security revert ${[...undone].map((id) => `-i ${id}`).join(' ')}${options.file ? ` -f ${asTyped(options.file)}` : ''}${directory}${target || connectionWord(connection)}`,
      'info'
    );
  printMessage(
    `To see all changes: frodo security journal list -l -f ${asTyped(journal.file)}${directory}${target}`,
    'info'
  );
}

/** What one result of a write says, and whether it was done. */
function printResult(
  result: SecurityWriteResult,
  done: 'applied' | 'reverted',
  realm: string | undefined,
  connection: string | undefined
): boolean {
  const ok = result.status === done;
  const word = done === 'applied' ? 'Applied' : 'Reverted';
  // a revert takes the id from the journal file, which a person can edit
  const id = printable(result.findingId);
  if (ok)
    printMessage(
      `${word}: ${id}, realm ${realmLabel(realm)}.${result.reason ? ` ${result.reason}` : ''}`,
      'data'
    );
  else if (result.status === 'gone')
    printMessage(
      `${id}: ${result.reason ?? 'The finding is not there any more'}. Nothing to do.`,
      'info'
    );
  else
    printRefusal(
      `${id}: ${result.status}${result.reason ? `: ${result.reason}` : ''}`,
      result.reason,
      realm,
      connection
    );
  if (result.differences?.length)
    printMessage(
      `These paths are not as expected: ${result.differences.map((path) => printable(path)).join(', ')}. Frodo does not put them back: look at them in the tenant.`,
      'error'
    );
  return ok;
}

/** Whether the tenant may be changed in a way that the library could not check: nothing more is written then. */
const stopsTheRun = (result: SecurityWriteResult): boolean =>
  result.status === 'unexpected' || result.entry?.status === 'pending';

/**
 * Mitigates findings. Each is planned on what the tenant holds now, shown, and asked about; what was approved is applied
 * by the library, which plans it again and writes it only when the plan is the one that was approved.
 * @returns false when anything that was asked for was not done
 */
export async function mitigateSecurityFindings(
  options: MitigateOptions
): Promise<boolean> {
  try {
    const connection = connectionToType(
      options.connection,
      options.connectionPicked
    );
    const local = localOptions(options);
    const baseline = readBaselineIfAny(options as SecurityOptions);
    if (
      baseline &&
      !belongsToThisEnvironment(baseline, options as SecurityOptions)
    )
      return false;
    const { checks } = frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      profile: local.profile,
      versions: runtimeVersions(options),
    });
    const params = parameters(options.param, checks);
    const journal = await openJournal(journalFileOf(options));
    const selection = options.all
      ? await selectAll(options, local, baseline, checks, params)
      : await selectByIds(options, local, baseline);
    if (!selection) return false;
    for (const { finding, reason } of selection.left)
      printMessage(
        `Left as it is: ${finding.id} (${finding.check}), realm ${realmLabel(finding.realm)}: ${reason}.`,
        'info'
      );
    // a question about a list that is known to be incomplete is not asked, the one for a level included
    const asks = !options.dryRun && !options.yes;
    const noPick = asks && selection.incomplete;
    const planned: Planned[] = [];
    for (const finding of selection.findings) {
      const chosen = await chooseLevel(finding, options, noPick);
      if ('outcome' in chosen) {
        planned.push(chosen);
        continue;
      }
      planned.push({
        ...(await planFinding(
          finding,
          { ...options, level: chosen.level },
          local,
          params,
          structuredClone(journal.journal)
        )),
        level: chosen.level,
        picked: chosen.picked,
      });
    }
    // nobody can be asked about what would be written: refused, as the command refuses it before a login otherwise
    if (
      asks &&
      options.interactive === false &&
      planned.some((item) => item.outcome === 'ready')
    ) {
      options.refuseUnconfirmed?.();
      return false;
    }
    const incomplete =
      selection.incomplete ||
      planned.some((item) => item.outcome === 'unreadable');
    // a question about a list that is known to be incomplete is not asked
    // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md)
    const run = new OperationRun({
      unit: 'finding',
      allowFailures: options.allowFailures,
    });
    for (const failure of selection.failures) {
      printMessage(`${failure.name}: ${failure.reason}`, 'error');
      run.recordFailure(failure.name, failure.reason);
    }
    const approved: Planned[] = [];
    let declined = false;
    for (const item of planned) {
      if (item.outcome === 'unasked') continue;
      if (item.outcome === 'declined') {
        printMessage(
          `Not approved: ${item.finding.id} is left as it is.`,
          'warn'
        );
        declined = true;
        continue;
      }
      if (item.outcome === 'no-level') {
        printMessage(`${item.finding.id}: ${item.reason}.`, 'error');
        printMessage(levelCommands(item.finding, connection), 'info');
        run.recordFailure(item.finding.id, item.reason);
        continue;
      }
      if (item.picked) printManualLevel(item.finding, item.level);
      if (item.outcome === 'cannot') {
        printMessage(`${item.finding.id}: ${item.reason}`, 'error');
        run.recordFailure(item.finding.id, item.reason);
        continue;
      }
      // a change that would be refused: with `-a` it is left to the person, as every other change that frodo cannot make
      if (
        options.all &&
        item.outcome === 'not-done' &&
        ownSecretHint(item.reason, item.finding.realm, connection)
      ) {
        printMessage(
          `Left as it is: ${item.finding.id} (${item.finding.check}), realm ${realmLabel(item.finding.realm)}: ${item.reason}`,
          'info'
        );
        printMessage(
          ownSecretHint(item.reason, item.finding.realm, connection),
          'info'
        );
        continue;
      }
      // only a change that would be made is shown: of any other, only why it is not made and what to do
      if (item.outcome === 'ready') printPlan(item);
      if (!options.all && item.finding.status === 'acknowledged')
        printMessage(
          `Note: the baseline holds ${item.finding.id} as accepted. -i names it, so it is treated like any other finding.`,
          'warn'
        );
      if (item.outcome === 'gone') {
        printMessage(
          `${item.finding.id}: ${item.reason ?? 'The finding is not there any more'}. Nothing to do.`,
          'info'
        );
        run.recordSuccess();
        continue;
      }
      if (item.outcome !== 'ready') {
        printRefusal(
          `${item.finding.id}: ${item.reason}`,
          item.reason,
          item.finding.realm,
          connection
        );
        const holders = holderLines(item);
        if (holders.length)
          printMessage(
            ['What names the journey:', ...holders.map((l) => `  ${l}`)].join(
              '\n'
            ),
            'info'
          );
        // a level that the finding does not have: which ones it has is what a person can do about it
        const levels = item.plan?.levels;
        if (
          levels?.length &&
          !levels.some((level) => isOfLevel(level, item.level ?? 1))
        )
          printMessage(
            `Levels of this finding: ${levelsText(levels)}.`,
            'info'
          );
        run.recordFailure(item.finding.id, item.reason);
        continue;
      }
      if (asks && incomplete) continue;
      if (options.dryRun) {
        printMessage(
          `Dry run: frodo would make this change of ${item.finding.id}.`,
          'data'
        );
        run.recordSuccess();
        continue;
      }
      const hardStop = !!item.plan.report?.hardStop;
      if (
        options.yes ||
        (await options.confirm({
          what: `apply ${hardStop ? levelPhrase('hard-stop') : 'this change'} for finding ${item.finding.id} to ${targetOf(item.finding.realm)}`,
          declined: `Not approved: ${item.finding.id} is left as it is.`,
        }))
      )
        approved.push(item);
      else declined = true;
    }
    if (asks && incomplete) {
      printMessage(
        'Nothing was asked and nothing was changed: not everything that the plan needs could be read.',
        'error'
      );
      run.finish({ forgive: false });
      return false;
    }
    const written: SecurityJournalEntry[] = [];
    let stopped = false;
    // one call for each realm and level, as the library takes them: a run id for each, which is what revert is given
    const groupOf = (item: Planned) =>
      JSON.stringify([item.finding.realm, item.level]);
    for (const key of new Set(approved.map(groupOf))) {
      const group = approved.filter((item) => groupOf(item) === key);
      const { realm } = group[0].finding;
      if (stopped) {
        for (const item of group) {
          printMessage(`${item.finding.id}: not tried`, 'error');
          run.recordFailure(item.finding.id, 'Not tried');
        }
        continue;
      }
      const results = await frodo.security.mitigate.apply(
        group.map((item) => item.finding),
        {
          ...writeSettings(
            { ...options, level: group[0].level },
            local,
            params,
            realm
          ),
          approvals: group.map((item) => ({
            findingId: item.finding.id,
            writesDigest: item.plan.writesDigest,
          })),
          journal: journal.journal,
          saveJournal: journal.save,
        }
      );
      for (const result of results) {
        if (result.entry) written.push(result.entry);
        if (printResult(result, 'applied', realm, connection))
          run.recordSuccess();
        else if (result.status === 'gone') run.recordSuccess();
        else run.recordFailure(result.findingId, result.reason);
        stopped ||= stopsTheRun(result);
      }
      // a journal that could not be saved cannot say what the next write did either
      stopped ||= journal.saveFailed;
    }
    printUndo(
      written,
      journal,
      options,
      connection,
      namedRealm(options as SecurityOptions)
    );
    if (journal.saveFailed)
      printMessage(
        `The journal ${journal.file} could not be saved: it may not say what was done.`,
        'error'
      );
    const succeeded = run.finish({ forgive: !declined });
    return succeeded && !declined && !journal.saveFailed;
  } catch (error) {
    printError(error, 'Error mitigating security findings');
    return false;
  }
}

/**
 * The texts of a journal that are shown, by the property that holds them: fixed words, none of them a secret. A journal
 * holds raw values and can be edited, so any other text, at these properties too, is not shown.
 */
const SHOWN_TEXTS = new Map<string, ReadonlySet<unknown>>([
  ['advancedOAuth2Config.codeVerifierEnforced', new Set(['true', 'false'])],
  [
    'advancedOAuth2Config.tokenSigningAlgorithm',
    new Set([
      ...['HS', 'RS', 'PS', 'ES'].flatMap((family) =>
        ['256', '384', '512'].map((size) => `${family}${size}`)
      ),
      'EdDSA',
      'EDDSA',
    ]),
  ],
]);

/** A value of a journal as it is shown: only what cannot hold a secret. */
const shownValue = (path: string, value: unknown): string =>
  typeof value === 'boolean' ||
  typeof value === 'number' ||
  value === null ||
  SHOWN_TEXTS.get(path)?.has(value)
    ? String(value)
    : '[not shown]';

function entryParts(entry: SecurityJournalEntry): DocumentPart[] {
  return [
    { heading: `${entry.findingId} ${printable(entry.check)}` },
    {
      block: [
        ['Realm', realmLabel(entry.realm)],
        [
          'Subject',
          `${printable(entry.subject.type)} ${printable(entry.subject.id)}`,
        ],
        ['Changed', `${entry.timestamp} by ${printable(entry.credential)}`],
        ['Run', entry.run],
      ],
    },
    {
      section: 'Put back',
      rows: entry.changes.map(
        (change) =>
          [
            printable(change.path),
            `${shownValue(change.path, change.to)} -> ${shownValue(change.path, change.from)}`,
          ] as [string, unknown]
      ),
    },
  ];
}

/**
 * The entries of the journal that a revert is asked for: those of the run, of the findings, or both. Without a run, only
 * the last entry of a finding, which says how its setting stands: what was done and undone before it is history.
 */
function selectedEntries(
  journal: SecurityJournal,
  { findingIds, runId }: RevertOptions
): SecurityJournalEntry[] {
  const matching = journal.entries.filter(
    (entry) =>
      (!runId || entry.run === runId) &&
      (!findingIds?.length || findingIds.includes(entry.findingId))
  );
  if (runId) return matching;
  const last = new Map(
    matching.map((entry) => [`${entry.realm}\n${entry.findingId}`, entry])
  );
  const latest = new Set(last.values());
  return matching.filter((entry) => latest.has(entry));
}

/**
 * Puts back what mitigations changed, from the journal: the entries of every realm, or those of the realm that is
 * named. The library decides what may be put back; a person is asked about each entry, since the finding comes back
 * with it.
 * @returns false when anything that was asked for was not done
 */
export async function revertSecurityFindings(
  options: RevertOptions
): Promise<boolean> {
  try {
    const connection = connectionToType(
      options.connection,
      options.connectionPicked
    );
    const file = journalFileOf(options);
    if (!isThere(frodo.utils.getFilePath(file, false))) {
      printMessage(
        `No journal at ${file}: there is nothing to revert. Name the journal with -f.`,
        'error'
      );
      return false;
    }
    const journal = await openJournal(file);
    const entries = selectedEntries(journal.journal, options);
    const run = new OperationRun({
      unit: 'finding',
      allowFailures: options.allowFailures,
    });
    for (const findingId of new Set(options.findingIds)) {
      if (entries.some((entry) => entry.findingId === findingId)) continue;
      printMessage(`${findingId}: no entry of the journal matches it`, 'error');
      run.recordFailure(findingId, 'No entry of the journal matches it');
    }
    if (!entries.length) {
      if (!options.findingIds?.length)
        printMessage('No entry of the journal matches', 'error');
      return false;
    }
    const named = namedRealm(options as SecurityOptions);
    // the library puts back the entries of the realm of a call and no other: without a named realm each call is made
    // for the realm of its entry, which the question names
    const realmOf = (entry: SecurityJournalEntry) => named ?? entry.realm;
    // every entry is looked at before the first question: a question about a list that is known to be incomplete is
    // not asked, and nothing of such a list is put back
    const looked: { entry: SecurityJournalEntry; refusal?: string }[] = [];
    let incomplete = false;
    for (const entry of entries) {
      const rehearsal = rehearsalHook();
      const results = await frodo.security.mitigate.revert({
        journal: structuredClone(journal.journal),
        run: entry.run,
        findingIds: [entry.findingId],
        realm: realmOf(entry),
        saveJournal: rehearsal.save,
      });
      // the library selects by run and finding, so two entries of one finding in one run would be put back together,
      // under one answer: no run of frodo writes such a journal
      const two = results.length !== 1;
      if (!two && rehearsal.reached) {
        looked.push({ entry });
        continue;
      }
      incomplete ||= !rehearsal.reached && results.some(isReadFailure);
      looked.push({
        entry,
        refusal: two
          ? 'The journal holds two entries of one run for this finding: it was edited'
          : results[0].reason,
      });
    }
    const approved: SecurityJournalEntry[] = [];
    let declined = false;
    for (const { entry, refusal } of looked) {
      const id = printable(entry.findingId);
      printDocument(entryParts(entry), { maxDepth: 0 });
      if (refusal !== undefined) {
        printMessage(`${id}: ${refusal}`, 'error');
        if (named && realmLabel(entry.realm) !== realmLabel(named))
          printMessage(
            `The entry is of realm ${realmLabel(entry.realm)}: name that realm after the connection, or none, to revert it.`,
            'info'
          );
        run.recordFailure(id, refusal);
        continue;
      }
      if (incomplete) continue;
      if (options.dryRun) {
        printMessage(`Dry run: frodo would put this back for ${id}.`, 'data');
        run.recordSuccess();
        continue;
      }
      if (
        options.yes ||
        (await options.confirm({
          what: `put back the change for finding ${id} on ${targetOf(entry.realm)}, which brings the finding back`,
          declined: `Not approved: ${id} is left as it is.`,
        }))
      )
        approved.push(entry);
      else declined = true;
    }
    if (incomplete) {
      printMessage(
        'Nothing was asked and nothing was changed: not everything that the plan needs could be read.',
        'error'
      );
      run.finish({ forgive: false });
      return false;
    }
    let stopped = false;
    // one call for each run and realm, as the library takes them
    const callOf = (entry: SecurityJournalEntry) =>
      `${entry.run}\n${entry.realm}`;
    for (const call of new Set(approved.map(callOf))) {
      const group = approved.filter((entry) => callOf(entry) === call);
      if (stopped) {
        for (const entry of group) {
          printMessage(`${printable(entry.findingId)}: not tried`, 'error');
          run.recordFailure(printable(entry.findingId), 'Not tried');
        }
        continue;
      }
      const results = await frodo.security.mitigate.revert({
        journal: journal.journal,
        run: group[0].run,
        findingIds: group.map((entry) => entry.findingId),
        realm: realmOf(group[0]),
        saveJournal: journal.save,
      });
      for (const result of results) {
        if (printResult(result, 'reverted', result.entry?.realm, connection))
          run.recordSuccess();
        else run.recordFailure(printable(result.findingId), result.reason);
        stopped ||= stopsTheRun(result);
      }
      stopped ||= journal.saveFailed;
    }
    if (journal.saveFailed)
      printMessage(
        `The journal ${journal.file} could not be saved: it may not say what was done.`,
        'error'
      );
    const succeeded = run.finish({ forgive: !declined });
    return succeeded && !declined && !journal.saveFailed;
  } catch (error) {
    printError(error, 'Error reverting security mitigations');
    return false;
  }
}
