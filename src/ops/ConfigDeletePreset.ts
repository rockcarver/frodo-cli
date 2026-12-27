import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { holdsControlCharacter, shownName } from '../utils/PlainName';
import sandbox from './configDeletePresets/sandbox.json' with { type: 'json' };
import standard from './configDeletePresets/standard.json' with { type: 'json' };
import { deploymentMapReset, type ResetStep } from './ConfigDeleteReset';
import {
  fmtPath,
  ownItems,
  ownMembers,
  parsePath,
} from './ConfigDeleteResetCore';
import { DELETE_STEPS, type Deployment } from './ConfigDeleteSteps';

/**
 * A preset of `frodo config delete --preset <built-in|file>`: what a run leaves alone (types, objects by name, values of
 * settings on a reset), what it includes (as `--include` does) and what a tenant must have (`require`). This module reads
 * a preset, checks it, puts it on top of the built-in that it extends and matches names against it. It sends nothing and
 * reads nothing from a tenant; what the tenant holds is checked in `ConfigDeletePresetResolve.ts`.
 *
 * A preset file is hostile data until it has been read once: at most 1 MiB, at most 1000 entries, own data members
 * only, no member that a preset does not have, no type name that is none, no empty name and no control character: a
 * mistake in the file refuses the run. A file is never a fallback: an argument that is neither the exact name of a built-in nor a readable preset
 * file refuses the run. A refusal is text of this code with names of the file written out and cut; it holds no value of
 * the file and nothing of what a JSON parser says about it.
 */

/** The presets that ship with the CLI, by their names. A file of the same name is written `./<name>`. */
export const BUILT_IN_PRESETS = ['standard', 'sandbox'] as const;

export type BuiltInPreset = (typeof BUILT_IN_PRESETS)[number];

const BUILT_IN_DOCUMENTS: Readonly<Record<BuiltInPreset, unknown>> =
  Object.freeze({ standard, sandbox });

/** The `kind` of a preset file. */
export const PRESET_KIND = 'preset';
/** The `schema` that this version reads. A new member of a file raises it. */
export const PRESET_SCHEMA = 1;

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_ENTRIES = 1000;
/** The longest key path, in parts, as for a row of a baseline. */
const MAX_PATH_PARTS = 256;
/** How many characters of a name of a file a refusal shows. */
const MOST_NAME_SHOWN = 80;
const LIST_INDEX = /^(0|[1-9][0-9]*)$/;

/** The settings types of the table of the reset, once by type. */
const SETTINGS: readonly ResetStep[] = [
  ...new Map(
    Object.values(deploymentMapReset)
      .flat()
      .map((entry) => [entry.type, entry] as const)
  ).values(),
];

/** The types whose objects a preset can name, by where they live. The names are those of the delete steps. */
export const PRESET_OBJECT_TYPES = Object.freeze({
  realm: Object.freeze(
    DELETE_STEPS.filter((step) => step.phase === 'realm').map(
      (step) => step.name
    )
  ),
  tenant: Object.freeze(
    DELETE_STEPS.filter((step) => step.phase === 'global').map(
      (step) => step.name
    )
  ),
});

/** The settings types, by where they live. */
export const PRESET_SETTINGS_TYPES = Object.freeze({
  realm: Object.freeze(
    SETTINGS.filter((entry) => entry.scope === 'realm').map(
      (entry) => entry.type
    )
  ),
  tenant: Object.freeze(
    SETTINGS.filter((entry) => entry.scope === 'global').map(
      (entry) => entry.type
    )
  ),
});

/** The settings types whose values a reset can keep: the ones that a reset writes. */
export const PRESET_VALUE_TYPES: readonly string[] = Object.freeze(
  SETTINGS.filter((entry) => entry.source !== 'none').map((entry) => entry.type)
);

/** Every type name that `include` and `exclude` take, in the order of the delete and then of the reset. */
export const PRESET_TYPE_NAMES: readonly string[] = Object.freeze([
  ...new Set([
    ...PRESET_OBJECT_TYPES.realm,
    ...PRESET_OBJECT_TYPES.tenant,
    ...PRESET_SETTINGS_TYPES.realm,
    ...PRESET_SETTINGS_TYPES.tenant,
  ]),
]);

/**
 * The types that a deployment type offers: the delete steps and the settings types of it.
 * @param {Deployment} deployment the deployment type
 * @returns {Set<string>} the type names
 */
export function offeredTypes(deployment: Deployment): Set<string> {
  return new Set([
    ...DELETE_STEPS.filter((step) => step.deployments.includes(deployment)).map(
      (step) => step.name
    ),
    ...SETTINGS.filter((entry) => entry.deployments.includes(deployment)).map(
      (entry) => entry.type
    ),
  ]);
}

/** A name or pattern that a preset keeps. `own` is true for one of the file that the run was given. */
export type PresetPattern = { pattern: string; own: boolean };

/** A key path of a settings object whose value a reset keeps. */
export type PresetPath = { path: string; segments: string[]; own: boolean };

/** What a preset keeps, at the top or for one realm. */
export type PresetKeeps = {
  objects: Map<string, PresetPattern[]>;
  values: Map<string, PresetPath[]>;
  /** `require`: kept as `objects` are, and each entry must match an object, else the run is refused. */
  require: Map<string, PresetPattern[]>;
};

/** A keeps with nothing in it. */
const noKeeps = (): PresetKeeps => ({
  objects: new Map(),
  values: new Map(),
  require: new Map(),
});

/** A preset as a run uses it: the file or built-in on top of what it extends. */
export type ConfigDeletePreset = {
  /** What was typed: the name of a built-in or the path of a file. */
  argument: string;
  builtIn: boolean;
  /** The built-in that it extends; none for `standard`. */
  extends?: BuiltInPreset;
  title?: string;
  /** The first 8 characters of the SHA-256 of a file, so that a changed committed file is visible. */
  digest?: string;
  include: ReadonlySet<string>;
  exclude: ReadonlySet<string>;
  /** The types that the file itself names, anywhere (empty for a built-in). */
  ownTypes: ReadonlySet<string>;
  /** `keep.objects`, `keep.values` and `require`: realm types apply in every realm, tenant types to the tenant. */
  keep: PresetKeeps;
  /** `keep.realms.<realm>` and `require.realms.<realm>`: added to the above for that realm only. */
  realms: ReadonlyMap<string, PresetKeeps>;
};

/** What one preset document says, before it is put on top of what it extends. */
type PresetDocument = {
  title?: string;
  extends?: BuiltInPreset;
  include: string[];
  exclude: string[];
  keep: PresetKeeps;
  realms: Map<string, PresetKeeps>;
};

/** Why a preset cannot be used, as the rest of a sentence. */
class PresetProblem extends Error {}

function refuse(problem: string): never {
  throw new PresetProblem(problem);
}

const quoted = (name: string): string =>
  `'${shownName(name, MOST_NAME_SHOWN)}'`;

const isBuiltIn = (name: unknown): name is BuiltInPreset =>
  typeof name === 'string' &&
  (BUILT_IN_PRESETS as readonly string[]).includes(name);

/** The members of an object of a preset; a member that it does not have is refused when `allowed` is given. */
function membersOf(
  value: unknown,
  where: string,
  allowed?: readonly string[]
): Map<string, unknown> {
  let members: Map<string, unknown>;
  try {
    members = ownMembers(value);
  } catch {
    return refuse(`${where} is not a JSON object`);
  }
  if (allowed) {
    for (const key of members.keys()) {
      if (!allowed.includes(key)) {
        refuse(
          `${where} has a member that a preset does not have: ${quoted(key)} (it takes ${allowed.join(', ')})`
        );
      }
    }
  }
  return members;
}

/** Counts the entries of one document, and refuses one that has too many. */
function entryCounter(): (count: number) => void {
  let total = 0;
  return (count) => {
    total += count;
    if (total > MAX_ENTRIES) {
      refuse(`it has more than ${MAX_ENTRIES} entries`);
    }
  };
}

/** A name of a list of a preset, or of a realm: text that is not empty and holds no control character. */
function nameOf(value: unknown, where: string): string {
  if (typeof value !== 'string') {
    return refuse(`${where} holds a value that is not text`);
  }
  if (value === '') return refuse(`${where} holds an empty name`);
  if (holdsControlCharacter(value)) {
    return refuse(`${where} holds a name with a control character`);
  }
  return value;
}

/** The names of a list of a preset. */
function namesOf(
  value: unknown,
  where: string,
  count: (entries: number) => void
): string[] {
  let items: unknown[];
  try {
    items = ownItems(value);
  } catch {
    return refuse(`${where} is not a list`);
  }
  count(items.length);
  return items.map((item) => nameOf(item, where));
}

/** A type name of `include` or `exclude`. */
function typeOf(name: string, where: string): string {
  if (!PRESET_TYPE_NAMES.includes(name)) {
    return refuse(
      `${where} names ${quoted(name)}, which is no type. The type names: ${PRESET_TYPE_NAMES.join(', ')}`
    );
  }
  return name;
}

/** The type of a list under `objects`: a type of objects, of the realm when it is under a realm. */
function objectTypeOf(
  name: string,
  where: string,
  realm: string | undefined
): string {
  const all = [...PRESET_OBJECT_TYPES.realm, ...PRESET_OBJECT_TYPES.tenant];
  if (realm !== undefined && PRESET_OBJECT_TYPES.tenant.includes(name)) {
    return refuse(
      `${where} names ${quoted(name)}, a type of the tenant: it does not go under a realm`
    );
  }
  const allowed = realm !== undefined ? PRESET_OBJECT_TYPES.realm : all;
  if (!allowed.includes(name)) {
    return refuse(
      `${where} names ${quoted(name)}, which is no type whose objects can be kept. The types: ${allowed.join(', ')}`
    );
  }
  return name;
}

/** The type of a list under `values`: a settings type that a reset writes, of the realm when it is under a realm. */
function valueTypeOf(
  name: string,
  where: string,
  realm: string | undefined
): string {
  if (
    realm !== undefined &&
    PRESET_VALUE_TYPES.includes(name) &&
    PRESET_SETTINGS_TYPES.tenant.includes(name)
  ) {
    return refuse(
      `${where} names ${quoted(name)}, a type of the tenant: it goes under keep.values`
    );
  }
  const allowed =
    realm !== undefined
      ? PRESET_VALUE_TYPES.filter((type) =>
          PRESET_SETTINGS_TYPES.realm.includes(type)
        )
      : PRESET_VALUE_TYPES;
  if (!allowed.includes(name)) {
    return refuse(
      `${where} names ${quoted(name)}, which is no settings type whose values a reset can keep. The types: ${allowed.join(', ')}`
    );
  }
  return name;
}

/** A key path of `values`, in the syntax of the rows of a baseline (`\.` for a dot in a key). */
function pathOf(type: string, path: string, where: string): PresetPath {
  const segments = parsePath(path);
  const bad = (problem: string): never =>
    refuse(`${where} holds the path ${quoted(path)}, ${problem}`);
  if (segments.length > MAX_PATH_PARTS) bad('which is too deep');
  if (fmtPath(segments) !== path) {
    bad('which is no key path (dot separated, \\. for a dot in a key)');
  }
  if (segments.includes('')) bad('which has an empty part');
  if (segments.some((segment) => segment.includes('*'))) {
    bad('which holds a *: a key path has no pattern');
  }
  if (segments.some((segment) => LIST_INDEX.test(segment))) {
    bad('which names an item of a list: name the whole list');
  }
  if (segments[0] === '_rev') bad('which is no setting');
  if (segments.includes('__proto__')) bad('which no setting has');
  if (
    type === 'cors' &&
    !(
      path === 'urlPatterns' ||
      (segments.length === 2 && segments[0] === 'initParams')
    )
  ) {
    bad('but cors keeps only urlPatterns and initParams.<name>');
  }
  return { path, segments, own: false };
}

/** The names by type of `keep.objects` or `require`, or of one realm of them. */
function namesByType(
  members: Map<string, unknown>,
  where: string,
  realm: string | undefined,
  count: (entries: number) => void
): Map<string, PresetPattern[]> {
  const byType = new Map<string, PresetPattern[]>();
  for (const [name, list] of members) {
    const type = objectTypeOf(name, where, realm);
    byType.set(
      type,
      namesOf(list, `${where}.${type}`, count).map((pattern) => ({
        pattern,
        own: false,
      }))
    );
  }
  return byType;
}

/** `keep.objects` and `keep.values`, or the ones of one realm. */
function keepsOf(
  members: Map<string, unknown>,
  where: string,
  realm: string | undefined,
  count: (entries: number) => void
): PresetKeeps {
  const keeps = noKeeps();
  if (members.has('objects')) {
    keeps.objects = namesByType(
      membersOf(members.get('objects'), `${where}.objects`),
      `${where}.objects`,
      realm,
      count
    );
  }
  if (members.has('values')) {
    for (const [name, list] of membersOf(
      members.get('values'),
      `${where}.values`
    )) {
      const type = valueTypeOf(name, `${where}.values`, realm);
      keeps.values.set(
        type,
        namesOf(list, `${where}.values.${type}`, count).map((path) =>
          pathOf(type, path, `${where}.values.${type}`)
        )
      );
    }
  }
  return keeps;
}

/**
 * Reads one preset document: every member checked, nothing put on top of anything yet.
 * @param {unknown} value the parsed JSON
 * @returns {PresetDocument} what the document says
 * @throws {PresetProblem} why it cannot be used
 */
function parseDocument(value: unknown): PresetDocument {
  const members = membersOf(value, 'it');
  if (members.get('kind') !== PRESET_KIND) {
    refuse(`its kind is not "${PRESET_KIND}", so it is no preset`);
  }
  // the schema before the members: a newer file may have members that this version does not know
  const schema = members.get('schema');
  if (
    typeof schema === 'number' &&
    Number.isInteger(schema) &&
    schema > PRESET_SCHEMA
  ) {
    refuse(
      `it needs a newer frodo: its schema is ${schema}, and this version reads schema ${PRESET_SCHEMA}`
    );
  }
  if (schema !== PRESET_SCHEMA) refuse(`its schema is not ${PRESET_SCHEMA}`);
  membersOf(value, 'it', [
    // for the editor that completes the file from its schema (`schemas/config-preset.schema.json`)
    '$schema',
    'kind',
    'schema',
    'title',
    'extends',
    'include',
    'exclude',
    'keep',
    'require',
  ]);
  const count = entryCounter();
  // every member is an own one, also when it is not set: a polluted `Object.prototype` supplies none
  const document: PresetDocument = {
    title: undefined,
    extends: undefined,
    include: [],
    exclude: [],
    keep: noKeeps(),
    realms: new Map(),
  };
  if (members.has('$schema') && typeof members.get('$schema') !== 'string') {
    refuse('its $schema is not text');
  }
  if (members.has('title')) {
    const title = members.get('title');
    if (typeof title !== 'string' || holdsControlCharacter(title)) {
      refuse('its title is not one line of text');
    }
    document.title = title as string;
  }
  if (members.has('extends')) {
    const base = members.get('extends');
    if (!isBuiltIn(base)) {
      refuse(
        `extends takes the name of a built-in preset: ${BUILT_IN_PRESETS.join(', ')}`
      );
    }
    document.extends = base as BuiltInPreset;
  }
  if (members.has('include')) {
    document.include = namesOf(members.get('include'), 'include', count).map(
      (name) => typeOf(name, 'include')
    );
    if (document.include.includes('secrets')) {
      refuse(
        'include names secrets: the values of the ESV secrets are deleted only when --include secrets is typed, never because a file says so'
      );
    }
  }
  if (members.has('exclude')) {
    document.exclude = namesOf(members.get('exclude'), 'exclude', count).map(
      (name) => typeOf(name, 'exclude')
    );
  }
  const both = document.include.find((name) => document.exclude.includes(name));
  if (both !== undefined) {
    refuse(`it names ${quoted(both)} in include and in exclude`);
  }
  if (members.has('keep')) {
    const keep = membersOf(members.get('keep'), 'keep', [
      'objects',
      'values',
      'realms',
    ]);
    document.keep = keepsOf(keep, 'keep', undefined, count);
    if (keep.has('realms')) {
      const realms = membersOf(keep.get('realms'), 'keep.realms');
      count(realms.size);
      for (const [key, entry] of realms) {
        const realm = nameOf(key, 'keep.realms');
        const where = `keep.realms.${shownName(realm, MOST_NAME_SHOWN)}`;
        document.realms.set(
          realm,
          keepsOf(
            membersOf(entry, where, ['objects', 'values']),
            where,
            realm,
            count
          )
        );
      }
    }
  }
  if (members.has('require'))
    requireOf(members.get('require'), document, count);
  return document;
}

/** `require`: names by type as `keep.objects` has them, and `realms` for the ones of one realm only. */
function requireOf(
  value: unknown,
  document: PresetDocument,
  count: (entries: number) => void
): void {
  const members = membersOf(value, 'require');
  const realms = members.get('realms');
  const perRealm = members.has('realms');
  members.delete('realms');
  document.keep.require = namesByType(members, 'require', undefined, count);
  if (!perRealm) return;
  const byRealm = membersOf(realms, 'require.realms');
  count(byRealm.size);
  for (const [key, entry] of byRealm) {
    const realm = nameOf(key, 'require.realms');
    const where = `require.realms.${shownName(realm, MOST_NAME_SHOWN)}`;
    const keeps = document.realms.get(realm) ?? noKeeps();
    keeps.require = namesByType(membersOf(entry, where), where, realm, count);
    document.realms.set(realm, keeps);
  }
}

/** Adds the entries of `from` to `into`; an entry that both name counts as one of the file when either is. */
function addEntries<T extends { own: boolean }>(
  into: Map<string, T[]>,
  from: Map<string, T[]>,
  own: boolean,
  textOf: (entry: T) => string
): void {
  for (const [type, entries] of from) {
    const list = into.get(type) ?? [];
    for (const entry of entries) {
      const at = list.findIndex((other) => textOf(other) === textOf(entry));
      const added = { ...entry, own };
      if (at === -1) list.push(added);
      else if (own) list[at] = added;
    }
    into.set(type, list);
  }
}

/** A preset on top of another: include and exclude of the child win name by name, keeps add up. */
function onTop(
  parent: ConfigDeletePreset,
  child: PresetDocument,
  own: boolean
): ConfigDeletePreset {
  const include = new Set(parent.include);
  const exclude = new Set(parent.exclude);
  for (const name of child.include) {
    include.add(name);
    exclude.delete(name);
  }
  for (const name of child.exclude) {
    exclude.add(name);
    include.delete(name);
  }
  const copy = (keeps: PresetKeeps): PresetKeeps => ({
    objects: new Map(
      [...keeps.objects].map(([type, list]) => [type, [...list]])
    ),
    values: new Map([...keeps.values].map(([type, list]) => [type, [...list]])),
    require: new Map(
      [...keeps.require].map(([type, list]) => [type, [...list]])
    ),
  });
  const keep = copy(parent.keep);
  addEntries(keep.objects, child.keep.objects, own, (entry) => entry.pattern);
  addEntries(keep.values, child.keep.values, own, (entry) => entry.path);
  addEntries(keep.require, child.keep.require, own, (entry) => entry.pattern);
  const realms = new Map(
    [...parent.realms].map(([realm, keeps]) => [realm, copy(keeps)])
  );
  for (const [realm, keeps] of child.realms) {
    const into = realms.get(realm) ?? noKeeps();
    addEntries(into.objects, keeps.objects, own, (entry) => entry.pattern);
    addEntries(into.values, keeps.values, own, (entry) => entry.path);
    addEntries(into.require, keeps.require, own, (entry) => entry.pattern);
    realms.set(realm, into);
  }
  const ownTypes = new Set(parent.ownTypes);
  if (own) {
    for (const name of [...child.include, ...child.exclude]) ownTypes.add(name);
    for (const keeps of [child.keep, ...child.realms.values()]) {
      for (const name of keeps.objects.keys()) ownTypes.add(name);
      for (const name of keeps.values.keys()) ownTypes.add(name);
      for (const name of keeps.require.keys()) ownTypes.add(name);
    }
  }
  return { ...parent, include, exclude, ownTypes, keep, realms };
}

/** A preset that says nothing: what `standard` is put on. */
const nothing = (argument: string): ConfigDeletePreset => ({
  argument,
  builtIn: true,
  extends: undefined,
  title: undefined,
  digest: undefined,
  include: new Set(),
  exclude: new Set(),
  ownTypes: new Set(),
  keep: noKeeps(),
  realms: new Map(),
});

/** A built-in preset, on top of the one that it extends. */
function builtInPreset(name: BuiltInPreset): ConfigDeletePreset {
  const document = parseDocument(BUILT_IN_DOCUMENTS[name]);
  const base =
    document.extends !== undefined
      ? builtInPreset(document.extends)
      : nothing(name);
  return {
    ...onTop(base, document, false),
    argument: name,
    extends: document.extends,
    title: document.title,
  };
}

/**
 * The bytes of a preset file. Only a regular file of at most 1 MiB is read: the file is opened without waiting (a pipe
 * or a device would never end) and no more than the limit is taken from it.
 * @param {string} path the path of the file
 * @returns {Buffer} its bytes
 */
export function readPresetFile(path: string): Buffer {
  const descriptor = openSync(
    path,
    constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)
  );
  try {
    if (!fstatSync(descriptor).isFile()) refuse('it is not a file');
    const bytes = Buffer.alloc(MAX_FILE_BYTES + 1);
    let length = 0;
    for (;;) {
      const read = readSync(
        descriptor,
        bytes,
        length,
        bytes.length - length,
        null
      );
      if (read === 0) break;
      length += read;
      if (length > MAX_FILE_BYTES) refuse('it is larger than 1 MiB');
    }
    return bytes.subarray(0, length);
  } finally {
    closeSync(descriptor);
  }
}

/** The preset of a file, on top of the built-in that it extends (`standard` when it names none). */
function filePreset(argument: string, bytes: Buffer): ConfigDeletePreset {
  let text: string;
  try {
    // a byte order mark at the start is dropped
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refuse('it is not UTF-8 text');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // what the parser says holds parts of the file
    return refuse('it is not valid JSON');
  }
  const document = parseDocument(value);
  const base = document.extends ?? 'standard';
  return {
    ...onTop(builtInPreset(base), document, true),
    argument,
    builtIn: false,
    extends: base,
    title: document.title,
    digest: createHash('sha256').update(bytes).digest('hex').slice(0, 8),
  };
}

/** What `loadPreset` answers: the preset, or the sentence that says why the run is refused. */
export type LoadedPreset = { preset: ConfigDeletePreset } | { refusal: string };

/**
 * The preset that `--preset` names: a built-in by its exact name, else the file at that path. Nothing ever falls back
 * to another preset.
 * @param {unknown} argument what the option holds
 * @param {object} [options] how a file is found and read
 * @param {(path: string) => string} [options.resolvePath] the path of a typed file name (the working directory)
 * @param {(path: string) => Buffer} [options.read] reads a file. Default: {@link readPresetFile}
 * @param {string} [options.option] the option that the argument came from, named when it is refused
 * @returns {LoadedPreset} the preset or the refusal
 */
export function loadPreset(
  argument: unknown,
  {
    resolvePath = (path: string) => path,
    read = readPresetFile,
    option = '--preset',
  }: {
    resolvePath?: (path: string) => string;
    read?: (path: string) => Buffer;
    option?: string;
  } = {}
): LoadedPreset {
  const names = BUILT_IN_PRESETS.join(', ');
  if (typeof argument !== 'string' || argument === '') {
    return {
      refusal:
        option === '--preset'
          ? `--preset needs the name of a built-in preset (${names}) or the file of a preset.`
          : `${option} needs the file of a preset.`,
    };
  }
  if (holdsControlCharacter(argument)) {
    return { refusal: `${option} holds a control character.` };
  }
  if (isBuiltIn(argument)) return { preset: builtInPreset(argument) };
  try {
    return { preset: filePreset(argument, read(resolvePath(argument))) };
  } catch (error) {
    if (error instanceof PresetProblem) {
      return {
        refusal: `The preset file ${quoted(argument)} cannot be used: ${error.message}.`,
      };
    }
    const code = (error as { code?: unknown } | undefined)?.code;
    if (code === 'ENOENT') {
      return {
        refusal: `${quoted(argument)} is no built-in preset (${names}), and there is no file of that name.`,
      };
    }
    return {
      refusal: `The preset file ${quoted(argument)} cannot be read${typeof code === 'string' ? ` (${shownName(code, 20)})` : ''}.`,
    };
  }
}

/**
 * The preset of a command line with `--preset`, or why the run is refused: a preset that cannot be used, or a name of
 * `--include` that the preset leaves alone.
 * @param {unknown} argument what `--preset` got
 * @param {ReadonlySet<string>} include the names that `--include` got
 * @param {(path: string) => string} resolvePath the path of a typed file name (the working directory)
 * @returns {LoadedPreset} the preset or the refusal
 */
export function commandPreset(
  argument: unknown,
  include: ReadonlySet<string>,
  resolvePath: (path: string) => string
): LoadedPreset {
  const loaded = loadPreset(argument, { resolvePath });
  if (Object.hasOwn(loaded, 'refusal')) return loaded;
  const { preset } = loaded as { preset: ConfigDeletePreset };
  const left = [...include].filter((name) => preset.exclude.has(name));
  if (left.length === 0) return loaded;
  const name = preset.builtIn ? preset.argument : quoted(preset.argument);
  return {
    refusal: `--include ${left.join(', ')} and the preset ${name}, which leaves ${left.length === 1 ? 'it' : 'them'} alone, contradict each other.`,
  };
}

/**
 * Whether a name matches a pattern: `*` is any run of characters, everything else is itself. The match is of the whole
 * name and tells upper and lower case apart. No regular expression is built from the pattern.
 * @param {string} pattern the pattern of a preset
 * @param {string} name the id or name of an object
 * @returns {boolean} true if it matches
 */
export function matchesPattern(pattern: string, name: string): boolean {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === name;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (name.length < first.length + last.length) return false;
  if (!name.startsWith(first) || !name.endsWith(last)) return false;
  const end = name.length - last.length;
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    if (part === '') continue;
    const found = name.indexOf(part, at);
    if (found < 0 || found + part.length > end) return false;
    at = found + part.length;
  }
  return true;
}

/** A pattern of stars only: it keeps everything, and keeping nothing is then no mistake. */
export const isBareStar = (pattern: string): boolean => /^\*+$/.test(pattern);

/**
 * The patterns of a type whose objects are kept: the ones of `keep.objects` and of `require`, of the top and, for a
 * realm type, of the realm.
 * @param {ConfigDeletePreset} preset the preset
 * @param {string} type the type
 * @param {string} [realm] the realm of a realm type
 * @returns {PresetPattern[]} the patterns
 */
export function objectPatterns(
  preset: ConfigDeletePreset,
  type: string,
  realm?: string
): PresetPattern[] {
  const keeps = [
    preset.keep,
    ...(realm !== undefined && preset.realms.has(realm)
      ? [preset.realms.get(realm) as PresetKeeps]
      : []),
  ];
  return keeps.flatMap(({ objects, require }) => [
    ...(objects.get(type) ?? []),
    ...(require.get(type) ?? []),
  ]);
}

/**
 * The key paths of a settings type whose values a reset keeps: the ones of the top and, for a realm type, the ones of
 * the realm.
 * @param {ConfigDeletePreset} preset the preset
 * @param {string} type the settings type
 * @param {string} [realm] the realm of a realm type
 * @returns {PresetPath[]} the paths, each once
 */
export function valuePaths(
  preset: ConfigDeletePreset,
  type: string,
  realm?: string
): PresetPath[] {
  const paths = new Map<string, PresetPath>();
  for (const path of [
    ...(preset.keep.values.get(type) ?? []),
    ...(realm !== undefined
      ? (preset.realms.get(realm)?.values.get(type) ?? [])
      : []),
  ]) {
    paths.set(path.path, path);
  }
  return [...paths.values()];
}
