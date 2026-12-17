/**
 * What `--include <type>` of `frodo config delete` may name, and the check of
 * the values that were typed. The names are ONE data list: today only
 * `secrets`, the values of the ESV secrets, which a run leaves alone unless
 * they are named. The check is pure (no library call, no output, no state) and
 * holds up against whatever the command line parser hands it, so a test pins
 * every sort of hostile value.
 */

/**
 * The names that `--include` takes, as data. A name that is not in this list is
 * refused before the login.
 */
export const INCLUDE_NAMES: readonly string[] = Object.freeze(['secrets']);

/** More values than this are refused without being read: no person types this many. */
const MOST_VALUES = 1000;

/** The words that every refusal ends with: the names that `--include` takes, in the one place they are listed. */
const takes = (): string => `The names it takes: ${INCLUDE_NAMES.join(', ')}.`;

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
 * @returns {{ include: ReadonlySet<string> } | { refusal: string }} the names that are included (a name typed twice counts once, and a set that is empty when nothing was given), or the sentence that says why the values are refused
 */
export function parseInclude(
  values: unknown
): { include: ReadonlySet<string> } | { refusal: string } {
  const unreadable = {
    refusal: `--include was given something that is not a list of names. ${takes()}`,
  };
  try {
    if (values === undefined) return { include: new Set<string>() };
    if (!Array.isArray(values)) return unreadable;
    const length: unknown = values.length;
    if (
      typeof length !== 'number' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > MOST_VALUES
    ) {
      return unreadable;
    }
    // one copy, and every later step reads THAT copy
    const copy: unknown[] = [];
    for (let index = 0; index < length; index += 1) {
      const entry = Object.getOwnPropertyDescriptor(values, String(index));
      if (entry === undefined || !('value' in entry)) return unreadable;
      copy.push(entry.value);
    }
    const typed = new Set<string>();
    for (const value of copy) {
      if (typeof value !== 'string') return unreadable;
      if (value === '') {
        return {
          refusal: `--include needs a name, and an empty value names nothing. ${takes()}`,
        };
      }
      if (!INCLUDE_NAMES.includes(value)) {
        return {
          refusal: `--include does not take that name. ${takes()}`,
        };
      }
      typed.add(value);
    }
    // in the order of the list, so that the same names give the same answer
    return {
      include: new Set(INCLUDE_NAMES.filter((name) => typed.has(name))),
    };
  } catch {
    return unreadable;
  }
}
