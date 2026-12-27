import { deploymentMapReset } from '../ConfigDeleteReset';
import { inspectRow, ownItems, ownMembers } from '../ConfigDeleteResetCore';

/**
 * The baseline of platform defaults that `frodo config delete` reads: for each
 * deployment type, the keys (ids or names, never content) of the objects that a
 * fresh tenant ships, step by step. An object whose key is in the baseline is a
 * platform default and is never deleted; an object that is not in it is the
 * customer's and is deleted. It also holds the rows of the settings types: the
 * default that a reset returns a settings object to.
 *
 * There is no baseline of keys yet. A deployment type that has no entry here has
 * no baseline, and the run says so loudly: the list of what is protected is then
 * incomplete. A harvest adds one entry per deployment type, with the data files
 * next to this one. The rows of the settings types of Identity Cloud are shipped
 * already, in `cloud.ts`: they are not an entry here until the keys exist, so
 * that no run says that it spares objects it cannot tell from yours.
 */

/** The deployment types a baseline can be harvested for. */
export type BaselineDeployment = 'cloud' | 'forgeops' | 'classic';

/** The keys of one step: the objects of a realm and the global ones. */
export type BaselineStepKeys = {
  realm?: string[];
  global?: string[];
};

/** What the harvest records about itself. */
export type BaselineManifest = {
  /** The day of the harvest, as `YYYY-MM-DD`. */
  harvestedOn: string;
};

/**
 * The default of one settings type, in the form that `tools/baseline/baseline-redact.mjs` writes (`{ type, scope,
 * default, keep }`, and `realm` in a per-realm row). `default` is what the platform ships with every value that
 * belongs to the customer taken out, and `keep` lists the key paths of those values (the tools' syntax: dot
 * separated, `\.` for a dot in a key, decimal list indexes), so a reset puts back what the tenant holds there. A
 * shared row of a realm-scoped type holds `{realm}` where the realm goes. A row is checked by `validateBaseline`.
 */
export type SettingsRow = {
  /** The name of the settings type (a table type of `ConfigDeleteReset.ts` whose source is `row`). */
  type: string;
  scope: 'global' | 'realm';
  /** Only in a per-realm row. */
  realm?: string;
  default: Record<string, unknown>;
  keep: string[];
};

/** The baseline of one deployment type. */
export type Baseline = {
  manifest: BaselineManifest;
  /** The keys by step name (the names of `deploymentMapAll`). */
  lists: Record<string, BaselineStepKeys>;
  /** The rows of the settings types. A baseline without rows resets nothing. */
  settings?: SettingsRow[];
};

/** The baselines of the objects that exist, by deployment type. Empty until a harvest adds their keys. */
export const BASELINES: Partial<Record<BaselineDeployment, Baseline>> = {};

/** The most rows a baseline may hold: the 13 settings types, in a shared row or a row per realm. */
const MAX_ROWS = 64;
/** The most problems that `validateBaseline` lists. */
const MAX_PROBLEMS = 50;

const BASELINE_PROBLEMS = {
  unreadable:
    'the baseline is not plain data (an accessor, a Proxy, a gap in a list)',
  noManifest: 'the baseline has no manifest, or the manifest is not an object',
  badDate: 'the date of the harvest is not a calendar date written YYYY-MM-DD',
  futureDate: 'the date of the harvest is in the future',
  noLists: 'the baseline has no lists, or the lists are not an object',
  badSettings: 'settings is not a list of rows',
  tooManyRows: 'the baseline has more than 64 rows',
  unknownType:
    'a row is not for a settings type that is reset from a row of the baseline',
  wrongScope: 'the scope of a row is not the scope of its settings type',
  twoRows: 'two rows are for the same settings type and realm',
  sharedAndRealm:
    'a settings type has a shared row and a row of one realm, which the shared row already covers',
} as const;

/** `YYYY-MM-DD` of a day, if it is a real day of the calendar. */
function isCalendarDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [match[1], match[2], match[3]].map(Number);
  // `Date.UTC(year, ...)` and `new Date(year, ...)` read the years 0 to 99 as 1900 to 1999: set the year, month and day
  // of one date together instead
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * The settings types that a row can be for, by name, with their scope. Built from the table, once. A Map, so a
 * name such as `__proto__` or `constructor` finds nothing.
 */
const ROW_TYPES: ReadonlyMap<string, 'global' | 'realm'> = new Map(
  Object.values(deploymentMapReset)
    .flat()
    .filter((entry) => entry.source === 'row')
    .map((entry) => [entry.type, entry.scope] as const)
);

/**
 * Checks a baseline and says what is wrong with it. Pure and fail closed: every problem is a fixed text (a row is
 * named by its number, never by a word of the baseline), an empty list means the baseline is fine, and anything that
 * cannot be read as plain data (an accessor, a Proxy, a gap in a list, too much nesting) is a problem, never an
 * exception. Every baseline that is shipped or injected passes it, or the run does not trust the rows.
 *
 * The manifest has a real calendar date `YYYY-MM-DD` that is not in the future. At most 64 rows. Each row passes the
 * rules of `inspectRow` (members, `default`, `keep`, `realm`, the `{realm}` token, at most 1 MiB), is for a settings
 * type of the table whose source is `row`, and has the scope of that type. A settings type has one row, or one row per
 * realm for a realm-scoped type; a shared row and a row of one realm for the same type is a problem, because the
 * shared row covers every realm.
 * @param {unknown} baseline the baseline
 * @param {string} [today] the day that counts as today, `YYYY-MM-DD`. Default: today in UTC
 * @returns {string[]} the problems (the first 50), empty if the baseline is fine
 */
export function validateBaseline(
  baseline: unknown,
  today: string = new Date().toISOString().slice(0, 10)
): string[] {
  const problems: string[] = [];
  const add = (text: string): void => {
    if (problems.length < MAX_PROBLEMS && !problems.includes(text)) {
      problems.push(text);
    }
  };
  try {
    const members = ownMembers(baseline);

    const manifest = members.has('manifest')
      ? ownMembers(members.get('manifest'))
      : undefined;
    const harvestedOn = manifest?.get('harvestedOn');
    if (!manifest) add(BASELINE_PROBLEMS.noManifest);
    else if (typeof harvestedOn !== 'string' || !isCalendarDate(harvestedOn)) {
      add(BASELINE_PROBLEMS.badDate);
    } else if (harvestedOn > today) add(BASELINE_PROBLEMS.futureDate);

    // the lists are read by other code; here they must at least be an object whose members are data
    if (!members.has('lists')) add(BASELINE_PROBLEMS.noLists);
    else ownMembers(members.get('lists'));

    if (members.has('settings')) {
      const rows = ownItems(members.get('settings'));
      if (rows.length > MAX_ROWS) add(BASELINE_PROBLEMS.tooManyRows);
      const seen = new Map<string, { shared: boolean; realms: Set<string> }>();
      rows.slice(0, MAX_ROWS).forEach((raw, index) => {
        const inspected = inspectRow(raw);
        for (const problem of inspected.problems) {
          add(`row ${index + 1}: ${problem}`);
        }
        const row = inspected.row;
        if (!row) return;
        const scope = ROW_TYPES.get(row.type);
        if (scope === undefined) {
          add(`row ${index + 1}: ${BASELINE_PROBLEMS.unknownType}`);
          return;
        }
        if (row.scope !== scope) {
          add(`row ${index + 1}: ${BASELINE_PROBLEMS.wrongScope}`);
          return;
        }
        const entry = seen.get(row.type) ?? {
          shared: false,
          realms: new Set(),
        };
        seen.set(row.type, entry);
        if (row.realm === undefined) {
          if (entry.shared) {
            add(`row ${index + 1}: ${BASELINE_PROBLEMS.twoRows}`);
          }
          entry.shared = true;
        } else if (entry.realms.has(row.realm)) {
          add(`row ${index + 1}: ${BASELINE_PROBLEMS.twoRows}`);
        } else {
          entry.realms.add(row.realm);
        }
        if (entry.shared && entry.realms.size > 0) {
          add(`row ${index + 1}: ${BASELINE_PROBLEMS.sharedAndRealm}`);
        }
      });
    }
  } catch {
    add(BASELINE_PROBLEMS.unreadable);
  }
  return problems;
}
