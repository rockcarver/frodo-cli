/**
 * Which environment variables and secrets (ESVs) something that a `frodo config delete` run leaves in place uses, so
 * that the run keeps them: a setting that names an ESV that is gone can stop AM from starting. Pure: the places are
 * handed in as they were read (`ConfigDeleteEsvScan.ts` reads them), and nothing here reads, writes or prints.
 *
 * A place uses an ESV when one of its texts (a value or a member name, at any depth, also base64) holds the id of the
 * ESV (`esv-a-b`, as a secret store mapping and a header do) or its placeholder name (`esv.a.b`, as `&{esv.a.b}` and
 * `systemEnv.getProperty('esv.a.b')` do). A name that a script builds at run time from a literal start
 * (`'esv.a.' + suffix`, a literal `'esv.a.'` that is joined later, `'esv.%s.key'`) counts for every ESV that starts so.
 * A name that is built without such a start cannot be seen.
 */

/** What deletes an object: a step of the delete, for a realm step in a realm. */
export type EsvRemover = {
  step: string;
  realm?: string;
  /** What the step selects the object by: a step that keeps one of them keeps the object. Without any, the step takes it. */
  ids?: string[];
};

/** One object in which an ESV can be used, as it was read. */
export type EsvPlace = {
  /** What it is, as a reason names it: `script 'x' in realm 'alpha'`. */
  label: string;
  data: unknown;
  /** The steps that remove the object, if any does: none for what no step deletes. */
  removedBy?: EsvRemover[];
  /** The settings type whose reset replaces what the object holds. */
  setting?: { type: string; realm?: string };
  /** What a plan leaves of the data when a step removes only a part of it. */
  trimmed?: (standing: EsvStanding) => unknown;
};

/** A place that could not be read: what could be used there is not known. */
export type EsvUnread = {
  /** What could not be read: `the scripts of realm 'alpha'`. */
  label: string;
  /** Why, in one line. */
  why: string;
  /** Set where only a secret can be used (a secret store mapping). */
  secretsOnly?: boolean;
};

/** What a read of every place found. */
export type EsvRead = {
  places: EsvPlace[];
  unread: EsvUnread[];
  /** Lines that say what is not looked at. */
  notes: string[];
};

/**
 * What a plan believes the run leaves behind, so that it can say which ESVs are still used afterwards. The run itself
 * does not need it: it reads after its deletes, and what it reads is what is left.
 */
export type EsvStanding = {
  /** `<realm>/<step>` of each step that deletes everything that it does not keep. */
  emptied: ReadonlySet<string>;
  /** `<realm>/<step>:<id>` of each object that such a step keeps. */
  stays: ReadonlySet<string>;
  /** `<realm>/<type>` of each settings type that the run returns to its default. */
  reset: ReadonlySet<string>;
  /** For a `<realm>/<type>` of `reset`, the key paths, as parts, whose values a preset keeps. */
  kept?: ReadonlyMap<string, string[][]>;
};

/** A key of {@link EsvStanding}: the realm (empty for the tenant) and a name. */
export function standingKey(realm: string | undefined, name: string): string {
  return `${realm ?? ''}/${name}`;
}

/**
 * Whether the run removes the object that the remover names.
 * @param {EsvRemover} remover the step
 * @param {EsvStanding} standing what the run leaves
 * @returns {boolean} true if the object is gone after the run
 */
export function removedBy(remover: EsvRemover, standing: EsvStanding): boolean {
  const key = standingKey(remover.realm, remover.step);
  return (
    standing.emptied.has(key) &&
    !(remover.ids ?? []).some((id) => standing.stays.has(`${key}:${id}`))
  );
}

/** What an object holds at the key paths, as own members of objects. */
function valuesAt(data: unknown, paths: string[][]): unknown[] {
  return paths.map((segments) =>
    segments.reduce<unknown>(
      (node, segment) =>
        typeof node === 'object' &&
        node !== null &&
        Object.hasOwn(node, segment)
          ? (node as Record<string, unknown>)[segment]
          : undefined,
      data
    )
  );
}

/**
 * The places that are left after the run, each with what is left of it.
 * @param {EsvPlace[]} places what was read
 * @param {EsvStanding} standing what the run leaves
 * @returns {EsvPlace[]} the places of the run's end
 */
export function placesLeft(
  places: EsvPlace[],
  standing: EsvStanding
): EsvPlace[] {
  return places.flatMap((place) => {
    if (place.setting !== undefined) {
      const key = standingKey(place.setting.realm, place.setting.type);
      if (standing.reset.has(key)) {
        // of a settings object that the reset writes, what a preset keeps of it is left
        const paths = standing.kept?.get(key);
        return paths === undefined
          ? []
          : [{ ...place, data: valuesAt(place.data, paths) }];
      }
    }
    if (place.removedBy?.some((remover) => removedBy(remover, standing))) {
      return [];
    }
    return place.trimmed
      ? [{ ...place, data: place.trimmed(standing) }]
      : [place];
  });
}

/** A token that names an ESV: its id or its placeholder name. */
const TOKEN = /(?<![a-z0-9_])esv[.-][a-z0-9_.-]*/gi;

/** What follows the start of a name that a script completes at run time: a closing quote and a join, or a `$`. */
const COMPLETED_AT_RUN_TIME = /^(?:["'`]\s{0,8}(?:\+|\.concat\()|\$)/;

/**
 * What follows a literal that ends in a separator and is completed somewhere else: its closing quote (it is held in a
 * variable and joined later), or the place of a format (`%s`, `{0}`).
 */
const COMPLETED_ELSEWHERE = /^["'`%{]/;

/** A text that can be base64, and is long enough to hold a name. */
const BASE64 = /^[A-Za-z0-9+/\r\n]+={0,2}$/;

/** What a text names: ESV ids, and the starts of ids that are completed at run time. */
export type EsvNames = { ids: Set<string>; prefixes: Set<string> };

function scanText(text: string, names: EsvNames, decode: boolean): void {
  for (const match of text.matchAll(TOKEN)) {
    const id = match[0].toLowerCase().replaceAll('.', '-');
    const end = (match.index as number) + match[0].length;
    const after = text.slice(end, end + 24);
    if (
      COMPLETED_AT_RUN_TIME.test(after) ||
      (id.endsWith('-') && COMPLETED_ELSEWHERE.test(after))
    ) {
      names.prefixes.add(id);
    }
    // a name at the end of a sentence has a `.` behind it that is not part of it
    let length = id.length;
    while (id[length - 1] === '-') length -= 1;
    names.ids.add(id.slice(0, length));
  }
  if (decode && text.length >= 8 && BASE64.test(text)) {
    const decoded = Buffer.from(text, 'base64').toString('utf8');
    if (/esv/i.test(decoded)) scanText(decoded, names, false);
  }
}

/**
 * Every ESV that the texts of some data name: values and member names, at any depth and in lists, and what a base64
 * text holds. Only own, enumerable members are read, an object that is reached twice is read once, and a walk uses a
 * list of work and not the stack, so that data of any depth is read.
 * @param {unknown} data the data, as it was parsed from JSON
 * @returns {EsvNames} the ids and the starts of ids
 */
export function esvNamesIn(data: unknown): EsvNames {
  const names: EsvNames = { ids: new Set(), prefixes: new Set() };
  const seen = new Set<object>();
  const work: unknown[] = [data];
  while (work.length > 0) {
    const node = work.pop();
    if (typeof node === 'string') {
      scanText(node, names, true);
    } else if (typeof node === 'object' && node !== null && !seen.has(node)) {
      seen.add(node);
      for (const key of Object.keys(node)) {
        scanText(key, names, false);
        work.push((node as Record<string, unknown>)[key]);
      }
    }
  }
  return names;
}

/** Why an ESV is kept. */
export type EsvKeep = {
  reason: string;
  /** True when it is kept on doubt: a place where it could be used could not be read. It fails the run. */
  doubt: boolean;
};

/** One ESV of the tenant, with its value if it is a variable and the value was read. */
export type EsvEntry = { id: string; value?: string };

/** `used by a`, `used by a and 2 more places`. */
function usedBy(labels: string[]): string {
  const more = labels.length - 1;
  return `used by ${labels[0]}${more > 0 ? ` and ${more} more ${more === 1 ? 'place' : 'places'}` : ''}`;
}

/**
 * The ESVs that a run keeps, and why. An ESV that a place uses is kept, and so is one that the value of a kept variable
 * names. Where a place could not be read, every ESV that could be used there is kept on doubt.
 * @param {object} what the facts
 * @param {EsvEntry[]} what.variables the variables of the tenant
 * @param {EsvEntry[]} what.secrets the secrets of the tenant
 * @param {EsvPlace[]} what.places the places that are left in place
 * @param {EsvUnread[]} what.unread the places that could not be read
 * @returns {Map<string, EsvKeep>} the kept ESVs by id; the others are deleted
 */
export function esvKeeps({
  variables,
  secrets,
  places,
  unread,
}: {
  variables: EsvEntry[];
  secrets: EsvEntry[];
  places: EsvPlace[];
  unread: EsvUnread[];
}): Map<string, EsvKeep> {
  const ids = [...variables, ...secrets].map(({ id }) => id);
  // what a text names is in lower case: an id is found however it is written
  const known = new Map(ids.map((id) => [id.toLowerCase(), id]));
  const uses = new Map<string, Set<string>>();
  const found: string[] = [];
  const use = (id: string, label: string) => {
    let labels = uses.get(id);
    if (labels === undefined) {
      uses.set(id, (labels = new Set()));
      found.push(id);
    }
    labels.add(label);
  };
  const useAll = (names: EsvNames, label: string, own?: string) => {
    for (const name of names.ids) {
      const id = known.get(name);
      if (id !== undefined && id !== own) use(id, label);
    }
    for (const prefix of names.prefixes) {
      for (const [name, id] of known) {
        if (name.startsWith(prefix) && id !== own) {
          use(id, `${label}, which builds ESV names at run time`);
        }
      }
    }
  };
  for (const place of places) useAll(esvNamesIn(place.data), place.label);
  // a kept variable can name another ESV: each is looked at once, and the list grows while it is walked
  const values = new Map(variables.map(({ id, value }) => [id, value]));
  for (let index = 0; index < found.length; index += 1) {
    const value = values.get(found[index]);
    if (value === undefined) continue;
    useAll(
      esvNamesIn(value),
      `the value of environment variable '${found[index]}'`,
      found[index]
    );
  }
  const keeps = new Map<string, EsvKeep>();
  for (const [id, labels] of uses) {
    keeps.set(id, { reason: usedBy([...labels]), doubt: false });
  }
  const doubt = (entries: EsvEntry[], reason: string) => {
    for (const { id } of entries) {
      if (!keeps.has(id)) keeps.set(id, { reason, doubt: true });
    }
  };
  const everywhere = unread.filter((place) => !place.secretsOnly);
  const mappings = unread.filter((place) => place.secretsOnly);
  const because = (places: EsvUnread[]) =>
    `it may be used by ${places[0].label}${places.length > 1 ? ` or by ${places.length - 1} more of what` : ', which'} could not be read`;
  if (everywhere.length > 0) {
    doubt(variables, because(everywhere));
    doubt(secrets, because(everywhere));
  }
  if (mappings.length > 0) doubt(secrets, because(mappings));
  return keeps;
}
