import { frodo, state } from '@rockcarver/frodo-lib';
import { realmList } from '../utils/configtree/FrConfig';
import { shownName } from '../utils/PlainName';
import {
  createTable,
  printDocument,
  printError,
  printMessage,
} from '../utils/terminal/Console';
import type { DocumentPart } from '../utils/terminal/PropertyLayout';
import {
  preparePreset,
  type DeleteDeps,
  type DeleteRequest,
} from './ConfigDeleteOps';
import {
  BUILT_IN_PRESETS,
  loadPreset,
  matchesPattern,
  offeredTypes,
  PRESET_KIND,
  PRESET_OBJECT_TYPES,
  PRESET_SCHEMA,
  PRESET_SETTINGS_TYPES,
  PRESET_TYPE_NAMES,
  PRESET_VALUE_TYPES,
  type ConfigDeletePreset,
  type PresetKeeps,
} from './ConfigDeletePreset';
import { PRESET_MATCHED_BY } from './ConfigDeletePresetObjects';
import { presetName } from './ConfigDeletePresetResolve';
import { deploymentMapReset } from './ConfigDeleteReset';
import { fmtPath } from './ConfigDeleteResetCore';
import { SETTINGS_OBJECTS as GLOBAL_OBJECTS } from './ConfigDeleteResetGlobal';
import { SETTINGS_OBJECTS as REALM_OBJECTS } from './ConfigDeleteResetRealm';
import { isRootRealm, scopeOf } from './ConfigDeleteScope';
import { resolveSelf } from './ConfigDeleteSelf';
import { PRESET_CHECKS } from './ConfigDeleteStepRuns';
import {
  STEPS_THAT_NEED_THEIR_NAME,
  type Deployment,
} from './ConfigDeleteSteps';
import { configManagerReadCorsFilter } from './configManager/FrConfigCorsOps';

/**
 * The work of `frodo config preset`: what helps to write a preset of `frodo config delete`. The lists come from the
 * code that a delete and a reset match with (`ConfigDeletePresetObjects.ts`, the type tables, the settings writers'
 * readers), so that they cannot name what a run would not find.
 */

const loadedOrSay = (
  argument: string,
  option?: string
): ConfigDeletePreset | undefined => {
  const loaded = loadPreset(argument, {
    resolvePath: (path) => frodo.utils.getFilePath(path, false),
    option,
  });
  if (Object.hasOwn(loaded, 'refusal')) {
    printMessage((loaded as { refusal: string }).refusal, 'error');
    return undefined;
  }
  return (loaded as { preset: ConfigDeletePreset }).preset;
};

const json = (value: unknown): void =>
  printMessage(JSON.stringify(value, null, 2), 'data');

const shown = (text: string): string => shownName(text, 200);

/** `frodo config preset list`: the built-in presets. */
export function listPresets(asJson = false): boolean {
  const presets = BUILT_IN_PRESETS.map(
    (name) => loadedOrSay(name) as ConfigDeletePreset
  );
  if (asJson) {
    json(
      presets.map((preset) => ({
        name: preset.argument,
        title: preset.title,
        extends: preset.extends,
      }))
    );
    return true;
  }
  const table = createTable(['Name', 'Title', 'Extends']);
  for (const preset of presets) {
    table.push([preset.argument, preset.title ?? '-', preset.extends ?? '-']);
  }
  printMessage(table.toString(), 'data');
  return true;
}

const patternsOf = (keeps: PresetKeeps, part: 'objects' | 'require') =>
  Object.fromEntries(
    [...keeps[part]].map(([type, list]) => [
      type,
      list.map((entry) => entry.pattern),
    ])
  );

const pathsOf = (keeps: PresetKeeps) =>
  Object.fromEntries(
    [...keeps.values].map(([type, list]) => [
      type,
      list.map((entry) => entry.path),
    ])
  );

/** The members of an object that hold something. */
const filled = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).filter(
      ([, member]) =>
        member !== undefined &&
        !(
          typeof member === 'object' &&
          member !== null &&
          Object.keys(member).length === 0
        )
    )
  );

/**
 * A preset as one file: what it and the built-ins that it extends say. It extends `standard`, which says nothing.
 * @param {ConfigDeletePreset} preset the preset
 * @returns {object} the document
 */
export function presetDocument(
  preset: ConfigDeletePreset
): Record<string, unknown> {
  const realms = Object.fromEntries(
    [...preset.realms].map(([realm, keeps]) => [
      realm,
      filled({ objects: patternsOf(keeps, 'objects'), values: pathsOf(keeps) }),
    ])
  );
  const requiredRealms = Object.fromEntries(
    [...preset.realms]
      .filter(([, keeps]) => keeps.require.size > 0)
      .map(([realm, keeps]) => [realm, patternsOf(keeps, 'require')])
  );
  return filled({
    kind: PRESET_KIND,
    schema: PRESET_SCHEMA,
    title: preset.title,
    include: preset.include.size > 0 ? [...preset.include] : undefined,
    exclude: preset.exclude.size > 0 ? [...preset.exclude] : undefined,
    keep: filled({
      objects: patternsOf(preset.keep, 'objects'),
      values: pathsOf(preset.keep),
      realms: filled(realms),
    }),
    require: filled({
      ...patternsOf(preset.keep, 'require'),
      realms:
        Object.keys(requiredRealms).length > 0 ? requiredRealms : undefined,
    }),
  });
}

/** `frodo config preset describe`: a preset with what it extends put under it. */
export function describePreset(
  argument: string,
  asJson = false,
  option?: string
): boolean {
  const preset = loadedOrSay(argument, option);
  if (preset === undefined) return false;
  const document = presetDocument(preset);
  if (asJson) {
    json(document);
    return true;
  }
  const rows: [string, unknown][] = [
    [
      'Preset',
      preset.builtIn ? `${preset.argument} (built in)` : shown(preset.argument),
    ],
    ['Title', preset.title === undefined ? '-' : shown(preset.title)],
    ['Extends', preset.extends ?? '-'],
  ];
  if (preset.digest) rows.push(['SHA-256', `${preset.digest}...`]);
  const parts: DocumentPart[] = [
    { heading: preset.builtIn ? preset.argument : shown(preset.argument) },
    { block: rows },
  ];
  if (preset.include.size > 0) {
    parts.push({ section: 'Included types', items: [...preset.include] });
  }
  if (preset.exclude.size > 0) {
    parts.push({ section: 'Types left alone', items: [...preset.exclude] });
  }
  const places: [string, PresetKeeps][] = [
    ['every realm and the tenant', preset.keep],
    ...[...preset.realms].map(
      ([realm, keeps]) =>
        [`realm ${shown(realm)}`, keeps] as [string, PresetKeeps]
    ),
  ];
  for (const [place, keeps] of places) {
    const lines = [
      ...[...keeps.objects].map(
        ([type, list]) =>
          `keep ${type}: ${list.map((entry) => shown(entry.pattern)).join(', ')}`
      ),
      ...[...keeps.require].map(
        ([type, list]) =>
          `require ${type}: ${list.map((entry) => shown(entry.pattern)).join(', ')}`
      ),
      ...[...keeps.values].map(
        ([type, list]) =>
          `keep on reset ${type}: ${list.map((entry) => shown(entry.path)).join(', ')}`
      ),
    ];
    if (lines.length > 0) {
      parts.push({ section: `Kept in ${place}`, items: lines });
    }
  }
  printDocument(parts);
  return true;
}

/** What a run does with a type that no preset says anything about. */
function defaultOf(type: string): string {
  const setting = Object.values(deploymentMapReset)
    .flat()
    .find((entry) => entry.type === type);
  const objects = [
    ...PRESET_OBJECT_TYPES.realm,
    ...PRESET_OBJECT_TYPES.tenant,
  ].includes(type);
  const deleted = STEPS_THAT_NEED_THEIR_NAME.has(type)
    ? 'deleted only with --include'
    : 'deleted';
  if (!setting) return deleted;
  const reset =
    setting.source === 'none'
      ? 'never reset'
      : setting.guarded
        ? 'reset with --reset and --include'
        : 'reset with --reset';
  return objects ? `${deleted}; filter ${reset}` : reset;
}

/** `frodo config preset type list`: every type that a preset names. */
export function listPresetTypes(asJson = false): boolean {
  const deployments: Deployment[] = ['cloud', 'forgeops', 'classic'];
  const offered = deployments.map((deployment) => offeredTypes(deployment));
  const rows = [...PRESET_TYPE_NAMES].sort().map((type) => {
    const objects =
      PRESET_OBJECT_TYPES.realm.includes(type) ||
      PRESET_OBJECT_TYPES.tenant.includes(type);
    const settings =
      PRESET_SETTINGS_TYPES.realm.includes(type) ||
      PRESET_SETTINGS_TYPES.tenant.includes(type);
    return {
      type,
      place:
        PRESET_OBJECT_TYPES.realm.includes(type) ||
        PRESET_SETTINGS_TYPES.realm.includes(type)
          ? 'realm'
          : 'tenant',
      kind:
        objects && settings
          ? 'objects and settings'
          : objects
            ? 'objects'
            : 'settings',
      delete: defaultOf(type),
      matchedBy: PRESET_MATCHED_BY[type],
      values: PRESET_VALUE_TYPES.includes(type),
      deployments: deployments.filter((_, index) => offered[index].has(type)),
    };
  });
  if (asJson) {
    json(rows);
    return true;
  }
  const table = createTable([
    'Type',
    'Where',
    'Kind',
    'A delete',
    'Matched by',
    'Deployments',
  ]);
  for (const row of rows) {
    table.push([
      row.type,
      row.place,
      row.kind,
      row.delete,
      row.matchedBy ?? '-',
      row.deployments.join(', '),
    ]);
  }
  printMessage(table.toString(), 'data');
  return true;
}

/** The realms that a list of a realm type reads: the one that is named, else every realm that a delete visits. */
async function realmsFor(named: string | undefined): Promise<string[]> {
  const available = await realmList();
  if (named !== undefined) {
    if (!available.includes(named)) {
      throw new Error(
        `Realm '${named}' was not found. The realms of the tenant: ${available.join(', ')}.`
      );
    }
    return [named];
  }
  return available.filter((realm) => !isRootRealm(realm));
}

/** The `keep` block of a list, ready to paste into a preset. */
function keepBlock(
  part: 'objects' | 'values',
  type: string,
  byRealm: Map<string | undefined, string[]>
): Record<string, unknown> {
  const realms = [...byRealm].filter(([realm]) => realm !== undefined);
  if (realms.length === 0) {
    return { keep: { [part]: { [type]: byRealm.get(undefined) ?? [] } } };
  }
  return {
    keep: {
      realms: Object.fromEntries(
        realms.map(([realm, names]) => [realm, { [part]: { [type]: names } }])
      ),
    },
  };
}

/** `frodo config preset object list`: what `keep.objects` and `require` of one type can name. */
export async function listPresetObjects(
  type: string,
  { realm, asJson = false }: { realm?: string; asJson?: boolean } = {}
): Promise<boolean> {
  const lister = PRESET_CHECKS.listers[type];
  try {
    const realms: (string | undefined)[] = PRESET_OBJECT_TYPES.realm.includes(
      type
    )
      ? await realmsFor(realm)
      : [undefined];
    const active = state.getRealm();
    const byRealm = new Map<string | undefined, string[]>();
    const rows: [string, string, string][] = [];
    for (const one of realms) {
      if (one !== undefined) state.setRealm(one);
      const objects = await lister.list(one);
      objects.sort((a, b) => a.shown.localeCompare(b.shown));
      byRealm.set(one, [...new Set(objects.map((object) => object.shown))]);
      for (const object of objects) {
        rows.push([
          one ?? '-',
          shown(object.shown),
          object.names
            .filter((name) => name !== object.shown)
            .map(shown)
            .join(', '),
        ]);
      }
    }
    state.setRealm(active);
    if (asJson) {
      json(keepBlock('objects', type, byRealm));
      return true;
    }
    const table = createTable(['Realm', 'Name', 'Also matched as']);
    for (const row of rows) table.push(row);
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error, `Error listing the ${lister.many}`);
    return false;
  }
}

/** The key paths of a settings object that a preset can keep, each with what the object holds there. */
function pathsWithValues(value: unknown): [string, unknown][] {
  const paths: [string, unknown][] = [];
  const walk = (node: unknown, segments: string[]): void => {
    const isObject =
      typeof node === 'object' && node !== null && !Array.isArray(node);
    const members = isObject
      ? Object.keys(node as object).filter(
          // what a key path cannot name: a list index, a star and the revision at the top
          (key) =>
            !/^(0|[1-9][0-9]*)$/.test(key) &&
            !key.includes('*') &&
            key !== '__proto__' &&
            !(segments.length === 0 && (key === '_rev' || key === '_id'))
        )
      : [];
    if (segments.length > 0 && (!isObject || members.length === 0)) {
      paths.push([fmtPath(segments), node]);
      return;
    }
    for (const key of members) {
      walk((node as Record<string, unknown>)[key], [...segments, key]);
    }
  };
  walk(value, []);
  return paths;
}

/** The object of a settings type as the tenant holds it, or nothing where there is none. */
async function readSettings(
  type: string,
  realm: string | undefined
): Promise<unknown> {
  if (type === 'cors') {
    const filter = await configManagerReadCorsFilter();
    if (!filter) return undefined;
    // the reset writes these two members only
    return {
      initParams: filter['initParams'],
      urlPatterns: filter['urlPatterns'],
    };
  }
  const objectOf = Object.hasOwn(GLOBAL_OBJECTS, type)
    ? GLOBAL_OBJECTS[type]
    : REALM_OBJECTS[type];
  return objectOf(realm).read();
}

/** A value as a list shows it: secrets masked by the rules of the library, one line, cut. */
const shownValue = (value: unknown): string =>
  shownName(JSON.stringify(value) ?? '-', 80);

/** `frodo config preset value list`: the key paths that `keep.values` of one settings type can name. */
export async function listPresetValues(
  type: string,
  { realm, asJson = false }: { realm?: string; asJson?: boolean } = {}
): Promise<boolean> {
  try {
    const realms: (string | undefined)[] = PRESET_SETTINGS_TYPES.realm.includes(
      type
    )
      ? await realmsFor(realm)
      : [undefined];
    const byRealm = new Map<string | undefined, string[]>();
    const rows: [string, string, string][] = [];
    for (const one of realms) {
      const current = await readSettings(type, one);
      // the values are masked on a copy: no secret of the tenant is printed
      const masked =
        current === undefined || current === null
          ? {}
          : frodo.utils.secrets.maskSecrets(current);
      const paths = pathsWithValues(masked);
      byRealm.set(
        one,
        paths.map(([path]) => path)
      );
      for (const [path, value] of paths) {
        rows.push([one ?? '-', shown(path), shownValue(value)]);
      }
    }
    if (asJson) {
      json(keepBlock('values', type, byRealm));
      return true;
    }
    const table = createTable(['Realm', 'Key path', 'Value of the tenant']);
    for (const row of rows) table.push(row);
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error, `Error reading the settings ${type}`);
    return false;
  }
}

/** One entry of `keep.objects` or `require` of a preset, and where it applies. */
type Entry = {
  member: 'keep' | 'require';
  type: string;
  realm?: string;
  pattern: string;
};

/** Every entry of a preset that names objects. */
function entriesOf(preset: ConfigDeletePreset): Entry[] {
  const places: [string | undefined, PresetKeeps][] = [
    [undefined, preset.keep],
    ...[...preset.realms],
  ];
  return places.flatMap(([realm, keeps]) =>
    (['objects', 'require'] as const).flatMap((part) =>
      [...keeps[part]].flatMap(([type, list]) =>
        list.map((entry) => ({
          member: part === 'objects' ? ('keep' as const) : ('require' as const),
          type,
          realm,
          pattern: entry.pattern,
        }))
      )
    )
  );
}

/**
 * What a preset file says, without a tenant.
 * @param {ConfigDeletePreset} preset the preset
 */
function sayFile(preset: ConfigDeletePreset): void {
  const entries = entriesOf(preset).length;
  printMessage(
    `The preset file ${presetName(preset)} is well formed: it extends ${preset.extends}, includes ${preset.include.size} and leaves ${preset.exclude.size} types alone, and names ${entries} ${entries === 1 ? 'object entry' : 'object entries'}.`
  );
}

/** The path of a preset file as `loadPreset` takes it: a file of the name of a built-in is `./<name>`. */
export const fileArgument = (file: string): string =>
  (BUILT_IN_PRESETS as readonly string[]).includes(file) ? `./${file}` : file;

/**
 * `frodo config preset check`: a preset file, without a tenant for mistakes in it; with one, what each entry matches
 * and what is not found, as a delete of everything with `--reset` would say it. Nothing is changed.
 * @param {string} file the preset file
 * @param {object} options what to check against
 * @param {boolean} options.online true when a tenant was given and the login succeeded
 * @param {boolean} options.asJson print JSON
 * @returns {Promise<boolean>} false for a mistake in the file, a `require` that is not met or a check that cannot be done
 */
export async function checkPreset(
  file: string,
  {
    online = false,
    asJson = false,
  }: { online?: boolean; asJson?: boolean } = {}
): Promise<boolean> {
  const preset = loadedOrSay(fileArgument(file), '--file');
  if (preset === undefined) return false;
  if (!online) {
    if (asJson) json({ preset: presetDocument(preset) });
    else sayFile(preset);
    return true;
  }
  try {
    const deployment = state.getDeploymentType() as Deployment;
    const available = await realmList();
    const realms = available.filter((realm) => !isRootRealm(realm));
    // every guarded type is included, so that every value of the preset is checked
    const include = new Set(
      Object.values(deploymentMapReset)
        .flat()
        .filter((entry) => entry.guarded)
        .map((entry) => entry.type)
    );
    for (const name of STEPS_THAT_NEED_THEIR_NAME) {
      if (name !== 'secrets') include.add(name);
    }
    const request: DeleteRequest = {
      deployment,
      host: state.getHost(),
      scope: scopeOf({}),
      realms,
      skippedRealms: [],
      self: resolveSelf(),
      dryRun: true,
      allowFailures: false,
      force: false,
      include,
      reset:
        Object.hasOwn(deploymentMapReset, deployment) &&
        deploymentMapReset[deployment].length > 0,
    };
    const deps: DeleteDeps = {
      runs: {},
      setRealm: (realm) => state.setRealm(realm),
      getRealm: () => state.getRealm(),
      ...PRESET_CHECKS,
    };
    const active = state.getRealm();
    const prepared = await preparePreset(request, preset, available, deps);
    if (Object.hasOwn(prepared, 'refusal')) {
      printMessage((prepared as { refusal: string }).refusal, 'error');
      return false;
    }
    const { resolution } = prepared as Extract<
      typeof prepared,
      { resolution: unknown }
    >;
    const entries: Record<string, unknown>[] = [];
    for (const entry of entriesOf(preset)) {
      if (!offeredTypes(deployment).has(entry.type)) continue;
      const lister = PRESET_CHECKS.listers[entry.type];
      const places = PRESET_OBJECT_TYPES.realm.includes(entry.type)
        ? entry.realm !== undefined
          ? realms.filter((realm) => realm === entry.realm)
          : realms
        : [undefined];
      const matches: string[] = [];
      for (const realm of places) {
        if (realm !== undefined) state.setRealm(realm);
        for (const object of await lister.list(realm)) {
          if (
            object.names.some((name) => matchesPattern(entry.pattern, name))
          ) {
            matches.push(
              realm === undefined ? object.shown : `${object.shown} (${realm})`
            );
          }
        }
      }
      entries.push({ ...entry, matches });
    }
    state.setRealm(active);
    if (asJson) {
      json({
        preset: presetDocument(preset),
        entries,
        notFound: resolution.notFound,
        keptWithThem: resolution.derived,
        warnings: resolution.warnings,
      });
      return true;
    }
    sayFile(preset);
    const table = createTable(['Entry', 'Type', 'Realm', 'Matches']);
    for (const entry of entries) {
      const matches = entry['matches'] as string[];
      table.push([
        `${entry['member']} ${shown(String(entry['pattern']))}`,
        String(entry['type']),
        entry['realm'] === undefined ? '-' : shown(String(entry['realm'])),
        matches.length > 0 ? matches.map(shown).join(', ') : 'nothing',
      ]);
    }
    if (entries.length > 0) printMessage(table.toString(), 'data');
    if (resolution.notFound.length > 0) {
      printMessage(
        [
          'Not found here:',
          ...resolution.notFound.map((line) => `  ${line}`),
        ].join('\n'),
        'warn'
      );
    }
    for (const one of resolution.derived ?? []) {
      printMessage(
        `Kept with them: ${one.one} '${shown(one.shown)}' (${shown(one.reason)})`
      );
    }
    for (const line of resolution.notes) printMessage(line);
    for (const line of resolution.warnings ?? []) printMessage(line, 'warn');
    return true;
  } catch (error) {
    printError(error, 'Error checking the preset');
    return false;
  }
}
