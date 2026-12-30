import type { OperationRun } from '../utils/OperationRun';
import { shownName } from '../utils/PlainName';
import { debugMessage, printMessage } from '../utils/terminal/Console';
import {
  validateBaseline,
  type Baseline,
  type SettingsRow,
} from './configDeleteBaseline';
import { SHIPPED_ROWS } from './configDeleteBaseline/cloud';
import { deploymentMapReset, type ResetStep } from './ConfigDeleteReset';
import {
  inspectRow,
  ownItems,
  ownMembers,
  type MissingPath,
} from './ConfigDeleteResetCore';
import type { ResetRun } from './ConfigDeleteResetRuns';
import type { DeleteScope } from './ConfigDeleteScope';
import type { Deployment } from './ConfigDeleteSteps';

/**
 * The reset phase of `frodo config delete --all --reset`: which settings types a run reaches, what it does with each
 * (the table is `ConfigDeleteReset.ts`, the rows are the baseline, the writers are `ConfigDeleteResetRuns.ts`), and the
 * line that a person reads for each. A settings type is never removed and never recreated: the phase returns an object
 * that the tenant holds to its default, or leaves it, and says which. A writer prints nothing: the lines are printed
 * here from its answer, so that this is the one place that decides what a person sees of a settings object, and that is
 * key paths and nothing else (never a value).
 *
 * A type whose default is the filter of the CORS step (source `step`) is not reset here: its step resets it, with its
 * own lines, when `--reset` is on (see {@link typeResetByStep}).
 */

/** The rows that ship with this version, by deployment type: verified defaults of Identity Cloud only. */
export const SHIPPED_BASELINES: Readonly<
  Partial<Record<Deployment, Baseline>>
> = Object.freeze({ cloud: SHIPPED_ROWS });

/**
 * The baseline that the rows of a reset come from. A sound baseline of the objects that holds no rows of its own takes
 * the rows that ship. One that holds rows, and one that cannot be trusted, stays: the check of its rows refuses it, and
 * no other rows take its place.
 * @param {string} deployment the deployment type
 * @param {Baseline | undefined} baseline the baseline of the objects, if there is one
 * @param {string} today the day that counts as today, `YYYY-MM-DD`
 * @param {Partial<Record<Deployment, Baseline>>} [shipped] the rows that ship. Default: the ones of this version
 * @returns {Baseline | undefined} the baseline with the rows, or undefined if there is none
 */
export function rowsBaselineOf(
  deployment: string,
  baseline: Baseline | undefined,
  today: string,
  shipped: Readonly<Partial<Record<Deployment, Baseline>>> = SHIPPED_BASELINES
): Baseline | undefined {
  if (
    baseline !== undefined &&
    // the check first: it refuses what `Object.hasOwn` could not read (a revoked Proxy)
    !(
      validateBaseline(baseline, today).length === 0 &&
      !Object.hasOwn(baseline, 'settings')
    )
  ) {
    return baseline;
  }
  return Object.hasOwn(shipped, deployment)
    ? shipped[deployment as Deployment]
    : undefined;
}

/** What decides which settings types a run reaches. */
export type ResetFacts = {
  deployment: Deployment;
  scope: DeleteScope;
  /** The realms the run visits, for the realm types. */
  realms: readonly string[];
  /** The names that were included with `--include`. */
  include: ReadonlySet<string>;
  /** The types that a preset leaves alone. */
  exclude?: ReadonlySet<string>;
  /** The key paths, as parts, whose values a preset keeps, for a type (and realm). */
  keepValues?: (type: string, realm?: string) => string[][];
};

/**
 * What the run does with one settings type: `call` runs its writer, `spared` is a guarded type whose name was not
 * included, `kept` is a type that has no verified default (no row, or a table entry without a source of a default),
 * `excluded` is a type that a preset leaves alone.
 */
export type ResetAction = 'call' | 'spared' | 'kept' | 'excluded';

/** One settings type in one place: the type, the realm of a realm type, the row and what is done. */
export type ResetItem = {
  entry: ResetStep;
  /** Only for a realm type. */
  realm?: string;
  /** Only for the action `call`. */
  row?: SettingsRow;
  /** Only for the action `call`: the key paths that a preset keeps. */
  keep?: string[][];
  action: ResetAction;
};

/** The rows of the baseline of a deployment type, found by type and realm. */
export type ResetRows = {
  find: (type: string, realm?: string) => SettingsRow | undefined;
  /** Why the rows cannot be trusted, as fixed texts: empty when they can. */
  problems: string[];
};

/** Freezes a checked copy of a row, with everything in it, so that a writer cannot change what the next call is handed. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) frozen(member);
    Object.freeze(value);
  }
  return value;
}

/** A key for a Map: the pair as text, so that no name is read as part of another. */
const keyOf = (type: string, realm: string | undefined): string =>
  JSON.stringify([type, realm ?? null]);

/**
 * The rows of a baseline, checked. A baseline that does not pass `validateBaseline` has no usable row (the problems are
 * returned and the run refuses before it writes); a baseline without `settings` has none. A shared row of a realm
 * type answers for every realm, a row of one realm for that realm. Lookups go through a Map.
 * @param {Baseline | undefined} baseline the baseline of the deployment type
 * @param {string} today the day that counts as today, `YYYY-MM-DD`
 * @returns {ResetRows} the rows
 */
export function rowsOf(
  baseline: Baseline | undefined,
  today: string
): ResetRows {
  const none: ResetRows = { find: () => undefined, problems: [] };
  if (baseline === undefined) return none;
  const problems = validateBaseline(baseline, today);
  if (problems.length > 0) return { find: () => undefined, problems };
  try {
    const settings = ownMembers(baseline).get('settings');
    if (settings === undefined) return none;
    const shared = new Map<string, SettingsRow>();
    const perRealm = new Map<string, SettingsRow>();
    for (const raw of ownItems(settings)) {
      const { row } = inspectRow(raw);
      if (row === undefined) continue;
      frozen(row);
      if (row.realm === undefined) shared.set(keyOf(row.type, undefined), row);
      else perRealm.set(keyOf(row.type, row.realm), row);
    }
    return {
      find: (type, realm) =>
        perRealm.get(keyOf(type, realm)) ?? shared.get(keyOf(type, undefined)),
      problems: [],
    };
  } catch {
    return {
      find: () => undefined,
      problems: ['the rows of the baseline cannot be read'],
    };
  }
}

/** Whether the table of the deployment type has any settings type: the reset is offered there. */
export function resetOffered(deployment: string): boolean {
  return (
    Object.hasOwn(deploymentMapReset, deployment) &&
    deploymentMapReset[deployment as Deployment].length > 0
  );
}

/**
 * The entries of the table that a run reaches at one place: the phase (the realms, or the tenant), and before
 * (`first`) or after (`last`) the delete steps of that phase. The safe types come before the guarded ones. The settings
 * types are static configuration, so a scope that leaves out the static configuration reaches none. An entry that its
 * own step resets (source `step`) is not one of them.
 * @param {Deployment} deployment the deployment type
 * @param {DeleteScope} scope what the scope words select
 * @param {'realm' | 'global'} phase whether the types belong to a realm or to the tenant
 * @param {'first' | 'last'} when before or after the delete steps of the phase
 * @returns {ResetStep[]} the entries, in the order they run
 */
export function resetEntriesAt(
  deployment: Deployment,
  scope: DeleteScope,
  phase: 'realm' | 'global',
  when: 'first' | 'last'
): ResetStep[] {
  if (!Object.hasOwn(deploymentMapReset, deployment)) return [];
  if (!scope.includeStatic) return [];
  if (!(phase === 'realm' ? scope.includeRealms : scope.includeGlobal)) {
    return [];
  }
  const reached = deploymentMapReset[deployment].filter(
    (entry) =>
      entry.source !== 'step' &&
      entry.scope === phase &&
      (entry.runs === 'first') === (when === 'first')
  );
  return [
    ...reached.filter((entry) => !entry.guarded),
    ...reached.filter((entry) => entry.guarded),
  ];
}

/**
 * What the run does with the entries of one place, for one realm (a realm type) or for the tenant (a global type).
 * @param {ResetFacts} facts what decides which types are reached
 * @param {ResetRows} rows the rows of the baseline
 * @param {'realm' | 'global'} phase whether the types belong to a realm or to the tenant
 * @param {'first' | 'last'} when before or after the delete steps of the phase
 * @param {string} [realm] the realm of a realm phase
 * @returns {ResetItem[]} the items, in the order they run
 */
export function resetItemsAt(
  facts: ResetFacts,
  rows: ResetRows,
  phase: 'realm' | 'global',
  when: 'first' | 'last',
  realm?: string
): ResetItem[] {
  return resetEntriesAt(facts.deployment, facts.scope, phase, when).map(
    (entry): ResetItem => {
      const place = phase === 'realm' ? { realm } : {};
      if (facts.exclude?.has(entry.type)) {
        return { entry, ...place, action: 'excluded' };
      }
      // a type that has no row, or no source of a default, has no verified default: it is kept as it is
      const row =
        entry.source === 'row' ? rows.find(entry.type, realm) : undefined;
      if (row === undefined) return { entry, ...place, action: 'kept' };
      if (entry.guarded && !facts.include.has(entry.type)) {
        return { entry, ...place, action: 'spared' };
      }
      const keep = facts.keepValues?.(entry.type, place.realm) ?? [];
      return {
        entry,
        ...place,
        row,
        keep: keep.length > 0 ? keep : undefined,
        action: 'call',
      };
    }
  );
}

/**
 * Every item of a run, in the order the run reaches them: for each realm the types that run first and the types that
 * run last, then those of the tenant.
 * @param {ResetFacts} facts what decides which types are reached
 * @param {ResetRows} rows the rows of the baseline
 * @returns {ResetItem[]} the items
 */
export function allResetItems(facts: ResetFacts, rows: ResetRows): ResetItem[] {
  return [
    ...facts.realms.flatMap((realm) => [
      ...resetItemsAt(facts, rows, 'realm', 'first', realm),
      ...resetItemsAt(facts, rows, 'realm', 'last', realm),
    ]),
    ...resetItemsAt(facts, rows, 'global', 'first'),
    ...resetItemsAt(facts, rows, 'global', 'last'),
  ];
}

/**
 * The settings type that the step of this name resets when `--reset` is on, if it is one (the step `cors` resets the
 * IDM CORS filter, with `deep`): the table has an entry whose source is that step, and the entry is safe or its name was
 * included.
 * @param {Deployment} deployment the deployment type
 * @param {string} step the name of the step
 * @param {ReadonlySet<string>} include the names that were included
 * @returns {string | undefined} the type, or undefined for a step that resets nothing
 */
export function typeResetByStep(
  deployment: Deployment,
  step: string,
  include: ReadonlySet<string>
): string | undefined {
  if (!Object.hasOwn(deploymentMapReset, deployment)) return undefined;
  return deploymentMapReset[deployment].find(
    (entry) =>
      entry.source === 'step' &&
      entry.step === step &&
      (!entry.guarded || include.has(entry.type))
  )?.type;
}

/** How many paths of one object a line shows before it says how many more there are. */
const MOST_PATHS_SHOWN = 20;

/** How many characters of a text of a writer a line shows. */
const MOST_TEXT_SHOWN = 200;

/** How many characters of a refusal a line shows: it names up to two objects. */
const MOST_REFUSAL_SHOWN = 600;

/**
 * Text that a writer or a realm gave, as a line shows it: written out and cut (see `shownName`), and a lone surrogate,
 * which `shownName` leaves as it is, written out as well.
 * @param {string} text the text
 * @param {number} [length] how many characters to show
 * @returns {string} the text without a raw control character, text direction control or lone surrogate
 */
function shown(text: string, length?: number): string {
  return shownName(text, length).replace(
    /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

/** The key paths of one object as a line shows them: the first twenty, then how many more there are. */
function shownPaths(paths: string[]): string {
  const first = paths.slice(0, MOST_PATHS_SHOWN).map((path) => shown(path));
  const more = paths.length - first.length;
  return more > 0 ? `${first.join(', ')} (and ${more} more)` : first.join(', ');
}

/** What a writer answered, read as data: one of the five outcomes, or none. */
type Answer =
  | {
      outcome: 'reset';
      paths: string[];
      kept?: string[];
      missing?: MissingPath[];
    }
  | { outcome: 'already'; kept?: string[]; missing?: MissingPath[] }
  | { outcome: 'not-applicable'; reason: string }
  | { outcome: 'not-found' }
  | { outcome: 'failed'; message: string }
  | { outcome: 'refused'; message: string; unread: boolean }
  | { outcome: 'unreadable' };

const UNREADABLE: Answer = { outcome: 'unreadable' };

/** A list of key paths of an answer: texts, at least one; undefined for anything else. */
function pathsOf(value: unknown): string[] | undefined {
  const paths = ownItems(value);
  return paths.length > 0 &&
    paths.every((path): path is string => typeof path === 'string')
    ? (paths as string[])
    : undefined;
}

/** The kept paths that are not there, as an answer says them; undefined for anything else. */
function missingOf(value: unknown): MissingPath[] | undefined {
  const items = ownItems(value);
  const missing: MissingPath[] = [];
  for (const item of items) {
    const members = ownMembers(item);
    const path = members.get('path');
    const near = members.get('near');
    if (typeof path !== 'string') return undefined;
    if (near !== undefined && typeof near !== 'string') return undefined;
    missing.push({ path, near: near as string | undefined });
  }
  return missing.length > 0 ? missing : undefined;
}

/**
 * The answer of a writer, read once and as own data only (an accessor, a Proxy, a gap in a list, a member that an
 * inherited property would supply, text that is not text, an outcome that is none of the six: all are `unreadable`).
 * @param {unknown} raw what the writer answered
 * @returns {Answer} the answer
 */
function readAnswer(raw: unknown): Answer {
  try {
    const members = ownMembers(raw);
    const outcome = members.get('outcome');
    if (outcome === 'not-found') return { outcome };
    if (outcome === 'already' || outcome === 'reset') {
      let kept: string[] | undefined;
      if (members.has('kept')) {
        kept = pathsOf(members.get('kept'));
        if (kept === undefined) return UNREADABLE;
      }
      let missing: MissingPath[] | undefined;
      if (members.has('missing')) {
        missing = missingOf(members.get('missing'));
        if (missing === undefined) return UNREADABLE;
      }
      const keptToo = { kept, missing };
      if (outcome === 'already') return { outcome, ...keptToo };
      const paths = pathsOf(members.get('paths'));
      return paths === undefined ? UNREADABLE : { outcome, paths, ...keptToo };
    }
    if (outcome === 'not-applicable') {
      const reason = members.get('reason');
      return typeof reason === 'string' ? { outcome, reason } : UNREADABLE;
    }
    if (outcome === 'failed') {
      const message = members.get('message');
      return typeof message === 'string' ? { outcome, message } : UNREADABLE;
    }
    if (outcome === 'refused') {
      const message = members.get('message');
      const unread = members.get('unread');
      return typeof message === 'string' && typeof unread === 'boolean'
        ? { outcome, message, unread }
        : UNREADABLE;
    }
  } catch {
    // not plain data: the same answer as any other that is no answer
  }
  return UNREADABLE;
}

/** The writer of a type: an own member of the registry that is a function, never one that a prototype supplies. */
function writerOf(
  writers: Readonly<Record<string, ResetRun>>,
  type: string
): ResetRun | undefined {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(writers, type);
    // `value` is the member of an own data property: the descriptor of an accessor has none, and a polluted
    // `Object.prototype.value` must not stand in for it
    return descriptor !== undefined &&
      Object.hasOwn(descriptor, 'value') &&
      typeof descriptor.value === 'function'
      ? (descriptor.value as ResetRun)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The class of a thrown value, as a short escaped text, and never what it says. */
function classOf(error: unknown): string {
  try {
    if (typeof error !== 'object' || error === null) return typeof error;
    const name: unknown = Object.getPrototypeOf(error)?.constructor?.name;
    return typeof name === 'string' && name !== '' ? shown(name, 60) : 'object';
  } catch {
    return 'something unreadable';
  }
}

/** What the phase needs from the run. */
export type ResetPhaseDeps = {
  dryRun: boolean;
  /** Forgives a writer that answered `failed`, and nothing else. */
  allowFailures: boolean;
  /** The writers by type. */
  writers: Readonly<Record<string, ResetRun>>;
  /** The operations of the run: every item is one. */
  run: OperationRun;
  /** Makes a realm the active one for the calls of a writer of a realm type. */
  setRealm: (realm: string) => void;
  /** Told when an answer says that something could not be read, so that a plan is not complete. */
  onUnread?: () => void;
};

/** Whether an answer says that something could not be read: in a dry run, that the plan is not complete. */
export function isUnread(answer: ResetAnswer): boolean {
  switch (answer.outcome) {
    case 'reset':
    case 'already':
    case 'not-applicable':
    case 'not-found':
      return false;
    case 'refused':
      return answer.unread;
    default:
      return true;
  }
}

/** The words before a line of one type, and the realm for a realm type. */
export function placeOf(item: Pick<ResetItem, 'entry' | 'realm'>): string {
  return `Settings ${item.entry.type}${item.realm !== undefined ? ` (realm ${shown(item.realm)})` : ''}`;
}

/** What one settings object came to: the answer of its writer, or why there is none. */
export type ResetAnswer =
  Answer | { outcome: 'no-writer' } | { outcome: 'stopped' };

/**
 * Calls the writer of one item and reads its answer. Nothing is thrown: a type without a writer and a writer that
 * throws are answers of their own.
 * @param {ResetItem} item an item of the action `call`
 * @param {object} deps the writers, whether it is a plan, and how to make a realm the active one
 * @returns {Promise<ResetAnswer>} the answer
 */
export async function answerOf(
  item: ResetItem,
  deps: Pick<ResetPhaseDeps, 'writers' | 'dryRun' | 'setRealm'>
): Promise<ResetAnswer> {
  const writer = writerOf(deps.writers, item.entry.type);
  if (writer === undefined) return { outcome: 'no-writer' };
  try {
    if (item.realm !== undefined) deps.setRealm(item.realm);
    return readAnswer(
      await writer({
        step: item.entry,
        ...(item.realm !== undefined ? { realm: item.realm } : {}),
        row: item.row as SettingsRow,
        dryRun: deps.dryRun,
        // always an own member: the writer reads it
        keep: item.keep,
      })
    );
  } catch (error) {
    // what the error says is not shown (it may hold what the tenant answered); its class is, under --debug, so that a bug
    // of a writer has a place to start from
    debugMessage(`${placeOf(item)}: the writer stopped with ${classOf(error)}`);
    return { outcome: 'stopped' };
  }
}

/** The line that a person reads for one answer, and, for a failure, what the summary names it with. */
export type ResetLine = {
  text: string;
  /** Said as an error. */
  error: boolean;
  /** Set for a failed item. */
  failure?: string;
};

/**
 * The line of an answer. Key paths only, never a value.
 * @param {string} where the words before the line (`placeOf`)
 * @param {ResetAnswer} answer the answer
 * @param {boolean} dryRun true for a plan
 * @param {boolean} forgiven true if a failed answer of a writer is forgiven (`--allow-failures`)
 * @returns {ResetLine} the line
 */
export function lineOf(
  where: string,
  answer: ResetAnswer,
  dryRun: boolean,
  forgiven: boolean
): ResetLine {
  const failure = (text: string, reason: string): ResetLine => ({
    text: `${where}: ${text}`,
    error: true,
    failure: reason,
  });
  const line = (text: string): ResetLine => ({
    text: `${where}: ${text}`,
    error: false,
  });
  const keptToo = (kept: string[] | undefined) =>
    kept === undefined ? '' : ` (kept: ${shownPaths(kept)})`;
  switch (answer.outcome) {
    case 'reset':
      return line(
        `${dryRun ? 'would reset' : 'reset'}: ${shownPaths(answer.paths)}${keptToo(answer.kept)}`
      );
    case 'already':
      return line(
        answer.kept === undefined
          ? 'already at the default'
          : `already at the default, apart from what is kept${keptToo(answer.kept)}`
      );
    case 'not-applicable':
      return line(`not applicable: ${shown(answer.reason, MOST_TEXT_SHOWN)}`);
    case 'not-found':
      return line('not found, nothing to reset');
    case 'failed': {
      const text = `failed${forgiven ? ' (forgiven by --allow-failures)' : ''}: ${shown(answer.message, MOST_TEXT_SHOWN)}`;
      return forgiven
        ? { text: `${where}: ${text}`, error: true }
        : failure(text, 'see the line above');
    }
    // never forgiven: the default would point the tenant at an object that is not there
    case 'refused':
      return failure(
        `refused, nothing ${dryRun ? 'would be' : 'was'} written: ${shown(answer.message, MOST_REFUSAL_SHOWN)}`,
        'see the line above'
      );
    case 'no-writer':
      return failure(
        'failed: no writer for this type, so it was not reset',
        'no writer'
      );
    case 'stopped':
      return failure(
        'failed: the writer stopped with an error',
        'the writer stopped with an error'
      );
    default:
      return failure(
        'failed: the writer answered something that is no result',
        'the writer gave no result'
      );
  }
}

/**
 * Runs the items of one place, one after the other: a failed item never stops the next one (the operations of a
 * run all run, and one summary names what failed). Per item: a type without a verified default is kept, a guarded type
 * whose name was not included is spared, and any other is handed to its writer, whose answer is printed. A type with a
 * row and no writer is a failed item, never a silent one. A failed answer of a writer is forgiven by `allowFailures`;
 * a missing writer, a writer that throws and an answer that is none are not.
 * @param {ResetItem[]} items the items of one place
 * @param {ResetPhaseDeps} deps the run and the writers
 */
export async function runResetItems(
  items: ResetItem[],
  deps: ResetPhaseDeps
): Promise<void> {
  for (const item of items) {
    const where = placeOf(item);
    const name = where.replace(/^Settings /, 'settings ');
    if (item.action === 'excluded') {
      printMessage(`${where}: left alone by the preset`);
      deps.run.recordSuccess();
      continue;
    }
    if (item.action === 'kept') {
      printMessage(`${where}: no verified default: kept`);
      deps.run.recordSuccess();
      continue;
    }
    if (item.action === 'spared') {
      printMessage(
        `${where}: spared: guarded, add --include ${item.entry.type}`
      );
      deps.run.recordSuccess();
      continue;
    }
    const answer = await answerOf(item, deps);
    if (isUnread(answer)) deps.onUnread?.();
    const line = lineOf(where, answer, deps.dryRun, deps.allowFailures);
    if (line.error) printMessage(line.text, 'error');
    else printMessage(line.text);
    if (line.failure === undefined) deps.run.recordSuccess();
    else deps.run.recordFailure(name, line.failure);
  }
}
