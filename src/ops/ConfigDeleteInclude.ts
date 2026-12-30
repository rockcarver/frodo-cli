import { deploymentMapReset } from './ConfigDeleteReset';
import { STEPS_THAT_NEED_THEIR_NAME } from './ConfigDeleteSteps';

/**
 * What `--include <type>` of `frodo config delete` may name, and the check of
 * the values that were typed. The names are data: the steps that a run leaves
 * out unless they are named (`secrets`, the values of the ESV secrets, and
 * `telemetry`, the log exporters), and the guarded settings types of the table of
 * the reset (`ConfigDeleteReset.ts`), which a reset returns to their default
 * only when they are named and `--reset` is given. Both are read from their
 * tables and are not listed a second time here. The check is pure (no library call, no output, no state) and
 * holds up against whatever the command line parser hands it, so a test pins
 * every sort of hostile value.
 */

/** Every entry of the table of the reset, once by type, on every deployment type. */
const TABLE = [
  ...new Map(
    Object.values(deploymentMapReset)
      .flat()
      .map((entry) => [entry.type, entry] as const)
  ).values(),
];

/** The types that a reset returns to their default and that need their name: guarded, with a default. */
const GUARDED_TYPES: readonly string[] = TABLE.filter(
  (entry) => entry.guarded && entry.source !== 'none'
).map((entry) => entry.type);

/** The types that `--reset` alone returns: safe, with a default. They are no name for `--include`. */
const SAFE_TYPES: ReadonlySet<string> = new Set(
  TABLE.filter((entry) => !entry.guarded && entry.source !== 'none').map(
    (entry) => entry.type
  )
);

/** The types that no default is verified for: nothing returns them, so they are no name either. */
const TYPES_WITHOUT_DEFAULT: ReadonlySet<string> = new Set(
  TABLE.filter((entry) => entry.source === 'none').map((entry) => entry.type)
);

/**
 * The names that `--include` takes, as data: the steps that need their name (`secrets` first), then the guarded
 * settings types in the order of the table. A name that is not in this list is refused before the login.
 */
export const INCLUDE_NAMES: readonly string[] = Object.freeze([
  ...STEPS_THAT_NEED_THEIR_NAME,
  ...GUARDED_TYPES,
]);

/** More values than this are refused without being read: no person types this many. */
const MOST_VALUES = 1000;

/**
 * The names that `--include` of `frodo config reset` takes: the guarded settings types. It deletes nothing, so it takes
 * no name of a step that deletes (`secrets`, `telemetry`).
 */
export const RESET_INCLUDE_NAMES: readonly string[] = GUARDED_TYPES;

/** The words that every refusal ends with: the names that `--include` takes, in the one place they are listed. */
const takes = (names: readonly string[] = INCLUDE_NAMES): string =>
  `The names it takes: ${names.join(', ')}.`;

/**
 * The values of `--include`, read once, entry by entry, as own data properties (a hole of a sparse array, an entry that
 * is a getter, and a value that an inherited property would supply are no names), so that a polluted `Object.prototype`,
 * a getter that answers differently the second time and a Proxy that throws change nothing.
 * @param {unknown} values what the option holds: undefined when it was not given, else the list of the values in the order they were typed
 * @returns {unknown[] | undefined} the values, or undefined for something that is not a list of at most 1000 entries of data
 */
function typedValues(values: unknown): unknown[] | undefined {
  try {
    if (values === undefined) return [];
    if (!Array.isArray(values)) return undefined;
    const length: unknown = values.length;
    if (
      typeof length !== 'number' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > MOST_VALUES
    ) {
      return undefined;
    }
    // one copy, and every later step reads THAT copy
    const copy: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const entry = Object.getOwnPropertyDescriptor(values, String(index));
      if (entry === undefined || !('value' in entry)) return undefined;
      copy.push(entry.value);
    }
    return copy;
  } catch {
    return undefined;
  }
}

/** The refusal of values that are not a list of names. */
const unreadableNames = (names: readonly string[]): { refusal: string } => ({
  refusal: `--include was given something that is not a list of names. ${takes(names)}`,
});

/**
 * The names that were typed with `--include`, checked.
 *
 * What is validated is what is used: the list is read once, entry by entry, as
 * own data properties (a hole of a sparse array, an entry that is a getter, and
 * a value that an inherited property would supply are no names), so that a
 * polluted `Object.prototype`, a getter that answers differently the second time
 * and a Proxy that throws change nothing. A refusal is a fixed text that never
 * repeats what was typed.
 * @param {unknown} values what the option holds: undefined when it was not given, else the list of the values in the order they were typed
 * @param {boolean} [reset] whether `--reset` was given: a settings type is a name only with it (`secrets` and `telemetry` need nothing). Any value but `true` is no
 * @returns {{ include: ReadonlySet<string> } | { refusal: string }} the names that are included (a name typed twice counts once, and a set that is empty when nothing was given), or the sentence that says why the values are refused
 */
export function parseInclude(
  values: unknown,
  reset: unknown = false
): { include: ReadonlySet<string> } | { refusal: string } {
  const copy = typedValues(values);
  if (copy === undefined) return unreadableNames(INCLUDE_NAMES);
  const typed = new Set<string>();
  for (const value of copy) {
    if (typeof value !== 'string') return unreadableNames(INCLUDE_NAMES);
    if (value === '') {
      return {
        refusal: `--include needs a name, and an empty value names nothing. ${takes()}`,
      };
    }
    if (!INCLUDE_NAMES.includes(value)) {
      // a refusal names a type of the table (a text of this code, equal to what was typed), never other text of the caller
      if (SAFE_TYPES.has(value)) {
        return {
          refusal: `--include does not take ${value}: --reset alone resets it. ${takes()}`,
        };
      }
      if (TYPES_WITHOUT_DEFAULT.has(value)) {
        return {
          refusal: `--include does not take ${value}: no default is verified for it, so nothing resets it. ${takes()}`,
        };
      }
      return {
        refusal: `--include does not take that name. ${takes()}`,
      };
    }
    if (!STEPS_THAT_NEED_THEIR_NAME.has(value) && reset !== true) {
      return {
        refusal: `--include ${value} needs --reset: only --reset returns a settings type to its default, and without it nothing is reset.`,
      };
    }
    typed.add(value);
  }
  // in the order of the list, so that the same names give the same answer
  return {
    include: new Set(INCLUDE_NAMES.filter((name) => typed.has(name))),
  };
}

/**
 * The names that were typed with `--include` of `frodo config reset`: only guarded settings types. A refusal is a fixed
 * text that never repeats what was typed, apart from a name of a type of the table.
 * @param {unknown} values what the option holds: undefined when it was not given, else the list of the values in the order they were typed
 * @returns {{ include: ReadonlySet<string> } | { refusal: string }} the names that are included, or why the values are refused
 */
export function parseResetInclude(
  values: unknown
): { include: ReadonlySet<string> } | { refusal: string } {
  const copy = typedValues(values);
  if (copy === undefined) return unreadableNames(RESET_INCLUDE_NAMES);
  const typed = new Set<string>();
  const all = takes(RESET_INCLUDE_NAMES);
  for (const value of copy) {
    if (typeof value !== 'string') return unreadableNames(RESET_INCLUDE_NAMES);
    if (value === '') {
      return {
        refusal: `--include needs a name, and an empty value names nothing. ${all}`,
      };
    }
    if (!RESET_INCLUDE_NAMES.includes(value)) {
      if (SAFE_TYPES.has(value)) {
        return {
          refusal: `--include does not take ${value}: config reset --all resets it without it. ${all}`,
        };
      }
      if (TYPES_WITHOUT_DEFAULT.has(value)) {
        return {
          refusal: `--include does not take ${value}: no default is verified for it, so nothing resets it. ${all}`,
        };
      }
      if (STEPS_THAT_NEED_THEIR_NAME.has(value)) {
        return {
          refusal: `--include does not take ${value}: config reset deletes nothing, and ${value} names what config delete deletes. ${all}`,
        };
      }
      return { refusal: `--include does not take that name. ${all}` };
    }
    typed.add(value);
  }
  return {
    include: new Set(RESET_INCLUDE_NAMES.filter((name) => typed.has(name))),
  };
}
