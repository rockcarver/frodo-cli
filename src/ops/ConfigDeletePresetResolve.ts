import { shownName } from '../utils/PlainName';
import { printError } from '../utils/terminal/Console';
import {
  isBareStar,
  matchesPattern,
  objectPatterns,
  offeredTypes,
  PRESET_OBJECT_TYPES,
  PRESET_SETTINGS_TYPES,
  type ConfigDeletePreset,
  type PresetPattern,
} from './ConfigDeletePreset';
import { normalizedName, type MissingPath } from './ConfigDeleteResetCore';
import {
  answerOf,
  placeOf,
  type ResetItem,
  type ResetPhaseDeps,
} from './ConfigDeleteResetRun';
import { isRootRealm, type DeleteScope } from './ConfigDeleteScope';
import {
  DELETE_STEPS,
  stepsFor,
  type DeleteStep,
  type Deployment,
} from './ConfigDeleteSteps';

/**
 * What a preset asks of the tenant, checked before a run writes anything. A preset may be written for more than one
 * tenant, so what it names and this tenant does not have (an object, a realm, a value to keep, a type of another
 * deployment) is listed as not found here, with a hint for a near miss, and the run goes on. What it names under
 * `require` must be there: else the run is refused. A check that cannot read what it needs refuses the run too. The
 * answer says what the plan shows as kept and as not found.
 */

/** One object as a step lists it (see `ConfigDeletePresetObjects.ts`). */
export type PresetObject = {
  /** What a pattern may match. */
  names: string[];
  /** What the lines call it. */
  shown: string;
  /** The ids that the delete of the step removes it by, when they are not the names. */
  keys?: string[];
  /** The singular and plural, when the type has several sorts of objects. */
  noun?: [string, string];
  /** The object as the tenant listed it. */
  raw?: unknown;
};

/** An object that is kept because a kept object holds it or needs it. */
export type PresetDerived = {
  type: string;
  /** The realm of an object of a realm type. */
  realm?: string;
  /** What names it, as the delete step asks for it. */
  id: string;
  /** What the lines call one of its type, and the object. */
  one: string;
  shown: string;
  /** Why it is kept, as a line says it: `part of application 'x', which the preset keeps`. */
  reason: string;
};

/** How the objects of one type are listed for a preset, and what they are called. */
export type PresetLister = {
  one: string;
  many: string;
  list: (realm?: string) => Promise<PresetObject[]>;
  /** The objects that are kept with a kept one; `all` is every object of the type, as listed, and `how` says why the one stays. */
  derive?: (
    kept: PresetObject,
    all: PresetObject[],
    how?: string
  ) => Omit<PresetDerived, 'realm'>[];
};

/** The listers by type: the types whose objects a preset can keep by name. */
export type PresetListers = Readonly<Record<string, PresetLister>>;

/** The objects of one type, in one realm, that the preset keeps. */
export type PresetKeptGroup = {
  type: string;
  realm?: string;
  one: string;
  many: string;
  names: string[];
  /** Every id and name of the kept objects. */
  ids: string[];
  /** The patterns with a `*` that matched one of them. */
  patterns: string[];
};

/** What the checks found. */
export type PresetResolution = {
  kept: PresetKeptGroup[];
  /** What is kept because a kept object holds or needs it. */
  derived?: PresetDerived[];
  /** What the preset names and this tenant does not have, one line each. */
  notFound: string[];
  /** Lines about entries that this run does not use. */
  notes: string[];
  /** What kept objects need that the run deletes. */
  warnings?: string[];
};

/**
 * The steps that act on what a kept object of a type is, holds or needs, beside the step of its own type. The keeps of
 * the type are looked up when one of them runs, also when the own step is outside the scope of the run: a kept object
 * protects what it names whatever the run covers. A journey stays with the object that names it; the OAuth2 client, the
 * providers, the mappings and the connector of an application stay with it, and the step of applications deletes them.
 */
const REACHED_BY: Readonly<Record<string, readonly string[]>> = {
  apps: [
    'journeys',
    'oauth-clients',
    'saml',
    'connectors',
    'connector-mappings',
  ],
  'oauth-clients': ['journeys', 'apps'],
  saml: ['journeys', 'apps'],
  agents: ['journeys'],
  'authz-policies': ['journeys'],
  'oauth-cimd-profiles': ['journeys'],
  connectors: ['apps'],
  'connector-mappings': ['apps'],
};

/** How many entries a refusal or a note names before it says how many more there are. */
const MOST_NAMED = 10;
/** How many near misses a hint names. */
const MOST_NEAR = 3;

const named = (names: string[]): string => {
  const first = names.slice(0, MOST_NAMED);
  const more = names.length - first.length;
  return `${first.join(', ')}${more > 0 ? ` (and ${more} more)` : ''}`;
};

const quoted = (name: string): string => `'${shownName(name, 80)}'`;

/** ` ; did you mean 'x'?` for the near misses of a name, and nothing without one. */
const hintOf = (near: readonly string[]): string =>
  near.length === 0
    ? ''
    : `; did you mean ${near.slice(0, MOST_NEAR).map(quoted).join(' or ')}?`;

/** The names that differ from the pattern only in case, dashes, underscores and blanks at the ends. */
const nearNames = (pattern: string, names: readonly string[]): string[] => {
  const wanted = normalizedName(pattern.trim());
  return names.filter((name) =>
    matchesPattern(wanted, normalizedName(name.trim()))
  );
};

/** The name of the preset as a sentence says it. */
export const presetName = (preset: ConfigDeletePreset): string =>
  preset.builtIn ? preset.argument : quoted(preset.argument);

/** Whether a type is one of a realm. */
const isRealmType = (type: string): boolean =>
  PRESET_OBJECT_TYPES.realm.includes(type) ||
  PRESET_SETTINGS_TYPES.realm.includes(type);

/** Where an entry of a preset is written. */
const whereOf = (type: string, required: boolean, realm?: string): string => {
  const place = realm === undefined ? '' : `realms.${shownName(realm, 80)}.`;
  return required ? `require.${place}${type}` : `keep.${place}objects.${type}`;
};

/** An entry of the preset that is looked for on the tenant. */
type Wanted = {
  type: string;
  /** The realm of an entry under a realm; undefined for one at the top. */
  realm?: string;
  pattern: string;
  /** Under `require`: it must be there. */
  required: boolean;
  matched: boolean;
  /** The names that are near misses of it. */
  near: Set<string>;
};

/** What the run covers, for the checks of a preset. */
export type PresetRunFacts = {
  deployment: Deployment;
  scope: DeleteScope;
  /** The realms that the run visits. */
  realms: readonly string[];
  /** Every realm of the tenant. */
  tenantRealms: readonly string[];
  /** The names that are included, by `--include` or by the preset. */
  include: ReadonlySet<string>;
  /** `--reset` was given. */
  reset: boolean;
  /** False for a run that deletes nothing (`config reset`): no object is kept, and only `require` is looked up. */
  deletes?: boolean;
};

/** The types of the preset that name objects, under `keep.objects` or `require`, anywhere. */
function typesWithObjects(preset: ConfigDeletePreset): string[] {
  return [
    ...new Set(
      [preset.keep, ...preset.realms.values()].flatMap((keeps) => [
        ...keeps.objects.keys(),
        ...keeps.require.keys(),
      ])
    ),
  ];
}

/**
 * The entries of one type that are looked for: every one under `require`, and under `keep.objects` the ones of the
 * file itself but for bare stars (a built-in may keep what a tenant does not have, and a star keeps whatever there is).
 */
function wantedOf(
  preset: ConfigDeletePreset,
  type: string,
  realms: readonly string[]
): Wanted[] {
  const entries = (
    list: PresetPattern[] = [],
    required: boolean,
    realm?: string
  ): Wanted[] =>
    list
      .filter((entry) => required || (entry.own && !isBareStar(entry.pattern)))
      .map((entry) => ({
        type,
        realm,
        pattern: entry.pattern,
        required,
        matched: false,
        near: new Set<string>(),
      }));
  return [
    ...entries(preset.keep.objects.get(type), false),
    ...entries(preset.keep.require.get(type), true),
    ...realms.flatMap((realm) => [
      ...entries(preset.realms.get(realm)?.objects.get(type), false, realm),
      ...entries(preset.realms.get(realm)?.require.get(type), true, realm),
    ]),
  ];
}

/** Whether `require` names the type, anywhere. */
const requiresType = (preset: ConfigDeletePreset, type: string): boolean =>
  [preset.keep, ...preset.realms.values()].some(
    (keeps) => (keeps.require.get(type)?.length ?? 0) > 0
  );

/** The lines about the entries that this run does not use; `checked` holds `<type> <realm>` of what was looked up. */
function notesOf(
  preset: ConfigDeletePreset,
  facts: PresetRunFacts,
  outside: string[],
  checked: ReadonlySet<string>
): string[] {
  const notes: string[] = [];
  const unvisited = [...preset.realms]
    .filter(
      ([realm, keeps]) =>
        facts.tenantRealms.includes(realm) &&
        !facts.realms.includes(realm) &&
        (keeps.values.size > 0 ||
          [...keeps.objects.keys(), ...keeps.require.keys()].some(
            (type) => !checked.has(`${type} ${realm}`)
          ))
    )
    .map(([realm]) => realm);
  if (unvisited.length > 0) {
    notes.push(
      `Preset: the entries for ${unvisited.length === 1 ? 'realm' : 'realms'} ${named(unvisited.map((realm) => shownName(realm, 80)))} are outside this run and are not checked.`
    );
  }
  if (outside.length > 0) {
    notes.push(
      `Preset: these entries are outside this run and are not checked: ${named(outside)}.`
    );
  }
  return notes;
}

/**
 * The value entries of the file whose type the run does not reach although `--reset` is on: the settings types are
 * static configuration of a realm or of the tenant.
 */
function valuesOutside(
  preset: ConfigDeletePreset,
  facts: PresetRunFacts
): string[] {
  if (!facts.reset) return [];
  const offered = offeredTypes(facts.deployment);
  const reached = (type: string): boolean =>
    facts.scope.includeStatic &&
    (isRealmType(type) && type !== 'cors'
      ? facts.scope.includeRealms
      : facts.scope.includeGlobal);
  return [...preset.ownTypes]
    .filter(
      (type) =>
        offered.has(type) &&
        !preset.exclude.has(type) &&
        [preset.keep, ...preset.realms.values()].some((keeps) =>
          keeps.values.has(type)
        ) &&
        !reached(type)
    )
    .map((type) => `values of ${type}`);
}

/**
 * The realms and the types of a preset that this tenant does not have: not found here, and a refusal for what
 * `require` names there.
 */
function absentRealmsAndTypes(
  preset: ConfigDeletePreset,
  facts: PresetRunFacts,
  notFound: string[],
  required: string[]
): void {
  for (const [realm, keeps] of preset.realms) {
    if (facts.tenantRealms.includes(realm)) continue;
    // a realm is written without slashes: `/alpha` is near `alpha`
    const hint = hintOf(
      nearNames(realm.replace(/^\/+|\/+$/g, ''), facts.tenantRealms)
    );
    if (keeps.require.size > 0) {
      required.push(
        `realm ${quoted(realm)} (require.realms.${shownName(realm, 80)})${hint}`
      );
    } else {
      notFound.push(
        `realm ${quoted(realm)} (keep.realms.${shownName(realm, 80)})${hint}`
      );
    }
  }
  const offered = offeredTypes(facts.deployment);
  for (const type of [...preset.ownTypes].sort()) {
    if (offered.has(type)) continue;
    const line = `type ${type}: a ${facts.deployment} deployment has none`;
    (requiresType(preset, type) ? required : notFound).push(line);
  }
}

/**
 * Checks the realms and the objects of a preset against the tenant and says which objects it keeps and which of its
 * entries are not found here.
 * @param {ConfigDeletePreset} preset the preset
 * @param {PresetRunFacts} facts what the run covers
 * @param {object} deps how to list, and how to make a realm the active one
 * @param {PresetListers} deps.listers the listers by type
 * @param {(realm: string) => void} deps.setRealm makes a realm the active one
 * @returns {Promise<{ resolution: PresetResolution } | { refusal: string }>} what is kept, or why the run is refused
 */
export async function resolvePreset(
  preset: ConfigDeletePreset,
  facts: PresetRunFacts,
  {
    listers,
    setRealm,
  }: { listers: PresetListers; setRealm: (realm: string) => void }
): Promise<{ resolution: PresetResolution } | { refusal: string }> {
  const name = presetName(preset);
  const notFound: string[] = [];
  const required: string[] = [];
  absentRealmsAndTypes(preset, facts, notFound, required);
  const planned: DeleteStep[] = stepsFor(
    facts.deployment,
    facts.scope,
    facts.include
  );
  const offered = offeredTypes(facts.deployment);
  const kept: PresetKeptGroup[] = [];
  const derived: PresetDerived[] = [];
  const wanted: Wanted[] = [];
  const outside: string[] = [];
  const checked = new Set<string>();
  const deletes = facts.deletes !== false;
  const runs = (name: string): boolean =>
    !preset.exclude.has(name) && planned.some((one) => one.name === name);
  const types = [
    ...new Set([
      ...typesWithObjects(preset),
      ...(deletes && preset.exclude.has('apps') ? ['apps'] : []),
    ]),
  ];
  for (const type of types) {
    // a type of another deployment has its own line; a type that is left alone, and every type of a run that deletes
    // nothing, keeps all its objects, so only what `require` asks of it is looked for
    const excluded = !deletes || preset.exclude.has(type);
    // applications own objects of other types, which stay also when the applications themselves are left alone
    const owner = deletes && excluded && type === 'apps';
    const reached =
      (!excluded || owner) &&
      Object.hasOwn(REACHED_BY, type) &&
      REACHED_BY[type].some(runs);
    const keepsEveryPart = owner && reached;
    if (
      !offered.has(type) ||
      (excluded && !keepsEveryPart && !requiresType(preset, type))
    ) {
      continue;
    }
    const step = DELETE_STEPS.find((one) => one.name === type) as DeleteStep;
    const patternsOf = (realm?: string): string[] =>
      (excluded
        ? [preset.keep, ...(realm ? [preset.realms.get(realm)] : [])].flatMap(
            (keeps) => keeps?.require.get(type) ?? []
          )
        : objectPatterns(preset, type, realm)
      ).map(({ pattern }) => pattern);
    // connectors and mappings belong to the tenant: the applications that own them are looked up in every realm
    const visited =
      (!excluded || owner) &&
      type === 'apps' &&
      ['connectors', 'connector-mappings'].some(runs)
        ? [
            ...new Set([
              ...facts.realms,
              ...facts.tenantRealms.filter((realm) => !isRootRealm(realm)),
            ]),
          ]
        : [...facts.realms];
    // a list that holds no pattern keeps nothing
    if (
      !keepsEveryPart &&
      patternsOf().length === 0 &&
      !visited.some((realm) => patternsOf(realm).length > 0)
    ) {
      continue;
    }
    const realms: (string | undefined)[] =
      step.phase === 'realm' ? visited : [undefined];
    const inRun = planned.some((one) => one.name === type);
    if ((!inRun && !reached) || realms.length === 0) {
      if (preset.ownTypes.has(type)) outside.push(type);
      continue;
    }
    const lister = Object.hasOwn(listers, type) ? listers[type] : undefined;
    if (!lister) {
      return {
        refusal: `The preset ${name} keeps ${step.label} by name, which this version cannot do yet.`,
      };
    }
    const entries = wantedOf(preset, type, visited).filter(
      (entry) => !excluded || entry.required
    );
    wanted.push(...entries);
    for (const realm of realms) {
      if (realm !== undefined) checked.add(`${type} ${realm}`);
      const patterns = patternsOf(realm);
      if (patterns.length === 0 && !keepsEveryPart) continue;
      let objects: PresetObject[];
      try {
        if (realm !== undefined) setRealm(realm);
        objects = await lister.list(realm);
      } catch (error) {
        printError(error, `Error reading the ${lister.many}`);
        return {
          refusal: `The ${lister.many}${realm === undefined ? '' : ` of realm ${quoted(realm)}`} cannot be read, so what the preset ${name} keeps cannot be checked.`,
        };
      }
      const groups = new Map<string, PresetKeptGroup>();
      /** What stays with an object that stays: `how` says why it does. */
      const keepPartsOf = (object: PresetObject, how?: string) => {
        for (const one of lister.derive?.(object, objects, how) ?? []) {
          // what belongs to the tenant has no realm
          const realmOfOne = PRESET_OBJECT_TYPES.realm.includes(one.type)
            ? realm
            : undefined;
          if (
            !preset.exclude.has(one.type) &&
            !derived.some(
              (other) =>
                other.type === one.type &&
                other.realm === realmOfOne &&
                other.id === one.id
            )
          ) {
            derived.push({ ...one, realm: realmOfOne });
          }
        }
      };
      for (const object of objects) {
        if (keepsEveryPart) {
          keepPartsOf(object, 'which the preset leaves alone');
        }
        const matching = patterns.filter((pattern) =>
          object.names.some((one) => matchesPattern(pattern, one))
        );
        if (matching.length === 0) continue;
        const [one, many] = object.noun ?? [lister.one, lister.many];
        const group = groups.get(one) ?? {
          type,
          realm,
          one,
          many,
          names: [],
          ids: [],
          patterns: [],
        };
        groups.set(one, group);
        group.names.push(object.shown);
        for (const id of [...(object.keys ?? []), ...object.names]) {
          if (!group.ids.includes(id)) group.ids.push(id);
        }
        for (const pattern of matching) {
          if (pattern.includes('*') && !group.patterns.includes(pattern)) {
            group.patterns.push(pattern);
          }
        }
        if (!keepsEveryPart) keepPartsOf(object);
      }
      const everyName = objects.flatMap((object) => object.names);
      for (const entry of entries) {
        if (entry.realm !== undefined && entry.realm !== realm) continue;
        if (everyName.some((one) => matchesPattern(entry.pattern, one))) {
          entry.matched = true;
        } else {
          for (const near of nearNames(entry.pattern, everyName)) {
            entry.near.add(near);
          }
        }
      }
      if (!excluded) kept.push(...groups.values());
    }
  }
  for (const entry of wanted.filter((one) => !one.matched)) {
    const line = `${quoted(entry.pattern)} (${whereOf(entry.type, entry.required, entry.realm)})${hintOf([...entry.near])}`;
    (entry.required ? required : notFound).push(line);
  }
  if (required.length > 0) {
    // a hint ends the line with its own question mark
    const lacking = named(required);
    return {
      refusal: `The preset ${name} requires what this tenant does not have: ${lacking}${lacking.endsWith('?') ? '' : '.'}`,
    };
  }
  outside.push(...valuesOutside(preset, facts));
  // what the preset keeps by name itself is not listed a second time
  const direct = new Set(
    kept.flatMap((group) =>
      group.ids.map((id) => JSON.stringify([group.type, group.realm, id]))
    )
  );
  const keepsObjects =
    !deletes &&
    [preset.keep, ...preset.realms.values()].some((keeps) =>
      [...keeps.objects.values()].some((list) => list.some(({ own }) => own))
    );
  return {
    resolution: {
      kept,
      // what a required object holds is of no concern to a run that deletes nothing
      derived: deletes
        ? derived.filter(
            (one) => !direct.has(JSON.stringify([one.type, one.realm, one.id]))
          )
        : [],
      notFound,
      notes: [
        ...(keepsObjects
          ? [
              'Preset: nothing is deleted, so what it says about keeping objects has no effect.',
            ]
          : []),
        ...notesOf(preset, facts, outside, checked),
      ],
    },
  };
}

/** The line of a value to keep that is nowhere. */
const valueLine = ({ path, near }: MissingPath, where: string): string =>
  `value ${shownName(path, 200)} of ${where}${near === undefined ? '' : `; did you mean ${shownName(near, 200)}?`}`;

/**
 * The values to keep of the settings types that the run writes, checked by the writers in a dry run, before anything is
 * written: a value that neither the tenant object nor the default holds is not found here, and an object that cannot
 * be read refuses the run.
 * @param {ConfigDeletePreset} preset the preset
 * @param {ResetItem[]} items the reset items of the run
 * @param {object} deps the writers, how to make a realm the active one and the check of the CORS filter
 * @returns {Promise<{ notFound: string[] } | { refusal: string }>} the lines of what is not found, or why the run is refused
 */
export async function checkKeptValues(
  preset: ConfigDeletePreset,
  items: ResetItem[],
  {
    writers,
    setRealm,
    filterKeeps = [],
    unknownFilterKeeps,
  }: Pick<ResetPhaseDeps, 'writers' | 'setRealm'> & {
    /** The value paths of the CORS filter, when the run resets it. */
    filterKeeps?: string[][];
    /** Which of them neither the filter nor its default holds. */
    unknownFilterKeeps?: (keep: string[][]) => Promise<MissingPath[]>;
  }
): Promise<{ notFound: string[] } | { refusal: string }> {
  const name = presetName(preset);
  const notFound: string[] = [];
  for (const item of items) {
    if (item.action !== 'call' || item.keep === undefined) continue;
    const answer = await answerOf(item, {
      writers,
      setRealm,
      dryRun: true,
    });
    const where = placeOf(item).replace(/^Settings /, '');
    if (answer.outcome === 'reset' || answer.outcome === 'already') {
      for (const missing of answer.missing ?? []) {
        notFound.push(valueLine(missing, where));
      }
    } else if (
      // a default that names a stock object which cannot be used is the reset's to say: it writes nothing for that
      // type, says why, and goes on with the others
      answer.outcome !== 'refused' &&
      answer.outcome !== 'not-found' &&
      answer.outcome !== 'not-applicable'
    ) {
      return {
        refusal: `The settings ${where} cannot be read, so the values that the preset ${name} keeps cannot be checked${answer.outcome === 'failed' ? `: ${shownName(answer.message, 200)}` : ''}.`,
      };
    }
  }
  if (filterKeeps.length > 0) {
    try {
      if (!unknownFilterKeeps) throw new Error('no check for the CORS filter');
      for (const missing of await unknownFilterKeeps(filterKeeps)) {
        notFound.push(valueLine(missing, 'cors'));
      }
    } catch (error) {
      printError(error, 'Error reading the IDM CORS filter');
      return {
        refusal: `The IDM CORS filter cannot be read, so the values that the preset ${name} keeps cannot be checked.`,
      };
    }
  }
  return { notFound };
}
