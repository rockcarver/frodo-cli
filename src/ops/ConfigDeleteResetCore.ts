import { types } from 'node:util';
import { isPlainName } from '../utils/PlainName';
import type { SettingsRow } from './configDeleteBaseline';

/**
 * The pure core of a reset: what a settings object is returned to (`resetTargetOf`), which key paths differ
 * (`differingPaths`), the syntax of a key path, and the reading of a row that a baseline holds. No file system, no
 * state, no console and no library: everything here is a function of its arguments, and a test can run it without a tenant.
 *
 * Every input is hostile data until it has been read once. A row comes from a file that a person may have edited, a
 * `current` value from a tenant, and a realm name from a listing of the tenant. So each function takes ONE copy of what
 * it is given (own data properties only: an accessor, a Proxy, a gap in a list, a prototype that is not plain, a value
 * that JSON cannot hold, too much nesting or too much text refuses the whole value), and validates and uses that copy. A
 * member is read only after it has been found to be an own member of the copy (a property descriptor too: its own
 * `value`, never one that `Object.prototype` could give), and is written with `Object.defineProperty` and a descriptor
 * without a prototype, never by plain assignment. So a key such as `__proto__`, `constructor` or `toString` is a key
 * and nothing else, and no property that a caller planted on `Object.prototype` (`value`, `get`, `set`, `toJSON`, `realm`
 * and any other) changes what is accepted, what is refused or what comes out. A refusal is a fixed text: it never holds
 * a word of what was given, and no value of a settings object is ever in one.
 *
 * A top-level `_rev` is the revision that the tenant stamps on a settings object, not a setting: `differingPaths` never
 * reports it (only at the top, a nested `_rev` is a key like any other), a row may not hold one and a target never has one.
 */

/** The longest nesting of a row, in levels of objects and lists. The tools of the baseline refuse the same. */
const MAX_DEPTH = 256;
/** The most entries that `keep` of a row may list. */
const MAX_KEEP_ENTRIES = 1000;
/** The largest a row may be, as JSON text. */
const MAX_ROW_TEXT = 1024 * 1024;
/** What the copy of a row may spend before it stops (a bound for the work: a unit is a character or a value). */
const ROW_BUDGET = 4 * 1024 * 1024;
/** The same for the copy of a value that a tenant gave. */
const VALUE_BUDGET = 64 * 1024 * 1024;
/** The most items that a list read by `ownItems` may have: a longer one is refused before it is walked. */
const MAX_LIST_ITEMS = 4 * 1024 * 1024;
/** The longest realm name a row is expanded for. */
const MAX_REALM_LENGTH = 255;
/** What a shared row of a realm-scoped type holds where the realm goes. */
const REALM_TOKEN = '{realm}';
const ARRAY_INDEX = /^(0|[1-9][0-9]*)$/;
/** The revision that a tenant stamps on a settings object at the top: it is not a setting. */
const TOP_LEVEL_REV = '_rev';

// ------------------------------------------------------------ the syntax of a key path

/**
 * A key path as `tools/baseline` writes it: the keys, dot separated, a dot or a backslash inside a key escaped with a
 * backslash. The tools are `.mjs` scripts outside the bundle, so the syntax is written again here, and a test compares
 * both on a list of paths.
 * @param {string[]} segments the keys, and the indexes of lists in decimal
 * @returns {string} the path
 */
export function fmtPath(segments: string[]): string {
  return segments
    .map((segment) =>
      String(segment).replaceAll('\\', '\\\\').replaceAll('.', '\\.')
    )
    .join('.');
}

/**
 * The inverse of {@link fmtPath}.
 * @param {string} text the path
 * @returns {string[]} the keys
 */
export function parsePath(text: string): string[] {
  const segments: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) {
      current += text[++i];
    } else if (c === '.') {
      segments.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  segments.push(current);
  return segments;
}

// ------------------------------------------------------------ reading plain data

/** Why a value could not be read as plain data. Carries no text of the value. */
class NotPlainData extends Error {
  constructor(readonly reason: 'plain' | 'deep' | 'large') {
    super(reason);
  }
}

type Budget = { left: number };

function spend(budget: Budget, units: number): void {
  budget.left -= units;
  if (budget.left < 0) throw new NotPlainData('large');
}

/** Sets an own data property without ever touching a prototype or calling a setter. */
function defineOwn(target: object, key: string, value: unknown): void {
  // a descriptor without a prototype: `defineProperty` reads `get` and `set` from it as well, and a descriptor
  // that is an ordinary object would find those on a polluted `Object.prototype`
  const descriptor: PropertyDescriptor = Object.create(null);
  descriptor.value = value;
  descriptor.enumerable = true;
  descriptor.writable = true;
  descriptor.configurable = true;
  Object.defineProperty(target, key, descriptor);
}

/** Whether a prototype is one that a plain object has: none, or the one of `Object` (whose own prototype is none). */
function hasPlainPrototype(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function isContainer(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

/**
 * The length of the JSON text of plain data, counted by walking the data: nothing is serialised, so no `toJSON` that a
 * prototype could give is asked, and a polluted `Object.prototype` cannot change the count. The walk stops as soon as
 * the count passes the limit. The data is a copy that {@link copyPlain} made: text, finite numbers, booleans, null,
 * lists and objects.
 */
function jsonLength(value: unknown, limit: number): number {
  let total = 0;
  const walk = (node: unknown): void => {
    if (total > limit) return;
    if (node === null) total += 4;
    else if (typeof node === 'boolean') total += node ? 4 : 5;
    else if (typeof node === 'number') total += String(node).length;
    else if (typeof node === 'string') total += JSON.stringify(node).length;
    else if (Array.isArray(node)) {
      total += 2 + Math.max(0, node.length - 1);
      for (let i = 0; i < node.length; i++) walk(node[i]);
    } else if (isContainer(node)) {
      const keys = Object.keys(node);
      total += 2 + Math.max(0, keys.length - 1);
      for (const key of keys) {
        total += JSON.stringify(key).length + 1;
        walk((node as Record<string, unknown>)[key]);
      }
    }
  };
  walk(value);
  return total;
}

/**
 * The own data properties of a plain object, read once: a map from key to value (not copied further). An accessor, a
 * Proxy, a list and an object with another prototype are refused.
 * @param {unknown} value the object
 * @returns {Map<string, unknown>} the members
 * @throws {Error} if the value is not a plain object whose members are all data
 */
export function ownMembers(value: unknown): Map<string, unknown> {
  if (
    !isContainer(value) ||
    types.isProxy(value) ||
    Array.isArray(value) ||
    !hasPlainPrototype(value)
  ) {
    throw new NotPlainData('plain');
  }
  const members = new Map<string, unknown>();
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    // the own `value` of the descriptor: `in` would find one on a polluted `Object.prototype` for an accessor
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new NotPlainData('plain');
    }
    members.set(key, descriptor.value);
  }
  return members;
}

/**
 * The items of a list, read once: a new list of what the list holds (not copied further). A Proxy, a gap, an item that
 * is an accessor and a list of more than 4 Mi items are refused.
 * @param {unknown} value the list
 * @returns {unknown[]} the items
 * @throws {Error} if the value is not a list of data without gaps
 */
export function ownItems(value: unknown): unknown[] {
  if (types.isProxy(value) || !Array.isArray(value)) {
    throw new NotPlainData('plain');
  }
  const length = value.length;
  // a list of 2^32 - 1 gaps costs nothing to make and a long walk to refuse
  if (length > MAX_LIST_ITEMS) throw new NotPlainData('large');
  const items: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    // a gap (a sparse list) has no descriptor, and an accessor has no own value
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new NotPlainData('plain');
    }
    defineOwn(items, String(i), descriptor.value);
  }
  return items;
}

/**
 * A deep copy of plain data: objects, lists, text, finite numbers, booleans and null, nested at most 256 levels, with
 * own data properties only.
 */
function copyPlain(value: unknown, depth: number, budget: Budget): unknown {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
      spend(budget, value.length + 1);
      return value;
    case 'boolean':
      spend(budget, 1);
      return value;
    case 'number':
      if (!Number.isFinite(value)) throw new NotPlainData('plain');
      spend(budget, 1);
      return value;
    case 'object':
      break;
    default:
      throw new NotPlainData('plain');
  }
  // before anything else asks what the value is: `Array.isArray` throws for a revoked Proxy
  if (types.isProxy(value)) throw new NotPlainData('plain');
  if (depth > MAX_DEPTH) throw new NotPlainData('deep');
  if (Array.isArray(value)) {
    const items = ownItems(value);
    spend(budget, items.length + 1);
    const copy: unknown[] = [];
    for (let i = 0; i < items.length; i++) {
      defineOwn(copy, String(i), copyPlain(items[i], depth + 1, budget));
    }
    return copy;
  }
  const members = ownMembers(value);
  spend(budget, members.size + 1);
  const copy = {};
  for (const [key, member] of members) {
    spend(budget, key.length + 1);
    defineOwn(copy, key, copyPlain(member, depth + 1, budget));
  }
  return copy;
}

/** The member of an object or the item of a list at a key path segment; undefined if there is none. */
function childOf(
  node: unknown,
  segment: string
): { value: unknown } | undefined {
  if (Array.isArray(node)) {
    if (!ARRAY_INDEX.test(segment)) return undefined;
    const index = Number(segment);
    return index < node.length ? { value: node[index] } : undefined;
  }
  if (isContainer(node) && Object.hasOwn(node, segment)) {
    return { value: (node as Record<string, unknown>)[segment] };
  }
  return undefined;
}

/**
 * What a key path leads to in a value: the value is there (`found`), nothing is there (`absent`), or the way is
 * blocked by a value that holds no members (`blocked`: the path goes through text, a number, a boolean or null).
 */
function lookup(
  root: unknown,
  segments: string[]
): 'found' | 'absent' | 'blocked' {
  let node = root;
  for (let i = 0; i < segments.length; i++) {
    if (!isContainer(node)) return 'blocked';
    const next = childOf(node, segments[i]);
    if (!next) return 'absent';
    node = next.value;
  }
  return 'found';
}

/**
 * Whether a key path goes on through what looks like a list index after the default has stopped holding it: the tenant
 * would be asked for items of a list that the default does not have, and a partial list is no default. The first
 * member that the default lacks ends the walk; any part after it that is written like a list index (`0`, `7`, never
 * `01`) makes the path one that goes through a list of the tenant.
 */
function goesThroughMissingList(root: unknown, segments: string[]): boolean {
  let node = root;
  for (let i = 0; i < segments.length; i++) {
    const next = childOf(node, segments[i]);
    if (!next) return segments.slice(i + 1).some((s) => ARRAY_INDEX.test(s));
    node = next.value;
  }
  return false;
}

// ------------------------------------------------------------ rows

/** The members that a row has. */
const ROW_MEMBERS: ReadonlySet<string> = new Set([
  'type',
  'scope',
  'realm',
  'default',
  'keep',
]);

/** The problems of a row, as fixed texts (the validator of a baseline puts the number of the row in front). */
const ROW_PROBLEMS = {
  notPlain:
    'the row is not plain data (an accessor, a Proxy, a gap in a list, a value that JSON cannot hold)',
  tooDeep: 'the row is nested deeper than 256 levels',
  tooLarge: 'the row is larger than 1 MiB',
  extraMember: 'the row has a member that a row does not have',
  noType: 'the row has no type',
  badScope: 'the scope of the row is neither global nor realm',
  badRealm:
    'the realm of the row is not a plain name, or the row is not a per-realm row',
  badDefault: 'the default of the row is not a plain object',
  protoKey: 'the default of the row has a __proto__ key',
  badKeep: 'keep is not a list of text',
  tooManyKeep: 'keep has more than 1000 entries',
  keepSyntax:
    'a keep entry is not a key path in the syntax of the baseline tools',
  keepEmptyPart: 'a keep entry has an empty part',
  keepStar: 'a keep entry has a * part',
  keepProto: 'a keep entry has a __proto__ part',
  keepDeep: 'a keep entry is nested deeper than 256 levels',
  keepDuplicate: 'keep lists an entry twice',
  keepUnsorted: 'keep is not in ordinal order',
  keepInDefault: 'a keep entry names a value that the default holds',
  keepThroughList:
    'a keep entry goes through a list that the default does not hold',
  revKey: 'the default or keep of the row holds a top-level _rev',
  token:
    'the {realm} token is in a row that is not a shared row of a realm-scoped type',
} as const;

/** What `inspectRow` found. Both members are always the result's own: `row` is `undefined` for a row with a problem, never absent, so that no reader can find one on a polluted `Object.prototype`. */
export type InspectedRow = {
  /** The problems, as fixed texts. Empty if the row is fine. */
  problems: string[];
  /** A copy of the row, only when it has no problem. */
  row: SettingsRow | undefined;
};

const notPlainProblem = (error: unknown): string =>
  error instanceof NotPlainData && error.reason === 'deep'
    ? ROW_PROBLEMS.tooDeep
    : error instanceof NotPlainData && error.reason === 'large'
      ? ROW_PROBLEMS.tooLarge
      : ROW_PROBLEMS.notPlain;

/** Whether a copy of plain data has an own key `__proto__` anywhere, and whether the realm token is in a key or a text. */
function scanTexts(
  value: unknown,
  found: { proto: boolean; token: boolean }
): void {
  if (typeof value === 'string') {
    if (value.includes(REALM_TOKEN)) found.token = true;
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) scanTexts(value[i], found);
  } else if (isContainer(value)) {
    for (const key of Object.keys(value)) {
      if (key === '__proto__') found.proto = true;
      if (key.includes(REALM_TOKEN)) found.token = true;
      scanTexts((value as Record<string, unknown>)[key], found);
    }
  }
}

/**
 * Reads a row of a baseline once and says what is wrong with it, structurally: the rules that do not need the table
 * of the settings types (that is the validator of the baseline). Every problem is a fixed text; a row that is fine
 * comes back as a copy that shares nothing with what was given and has no prototype.
 *
 * The rules: only the members `type`, `scope`, `realm`, `default` and `keep`; `default` is a plain object (no list at
 * the top, no accessor, no `__proto__` key at any depth, nesting at most 256 levels); `keep` is a list of at most 1000
 * key paths that are written the way the tools write them (`fmtPath`), without an empty part, a `*` part or a
 * `__proto__` part, sorted in ordinal order without a repeat, and that the default holds nothing at; `realm` is there
 * only in a per-realm row, and a plain name; the token `{realm}` is only in a shared row (a row of scope realm without
 * a realm); a keep entry does not go on through a list index after the default has stopped (a path through a list
 * that the default lacks is not a path of a default); neither `default` nor `keep` holds a top-level `_rev`; the row is
 * at most 1 MiB as JSON.
 * @param {unknown} raw the row, as read from a file or built by a caller
 * @returns {InspectedRow} the problems, and a copy of the row if there is none
 */
export function inspectRow(raw: unknown): InspectedRow {
  const problems: string[] = [];
  const add = (text: string): void => {
    if (!problems.includes(text)) problems.push(text);
  };
  try {
    const members = ownMembers(raw);
    const budget: Budget = { left: ROW_BUDGET };
    for (const key of members.keys()) {
      if (!ROW_MEMBERS.has(key)) add(ROW_PROBLEMS.extraMember);
    }
    const type = members.get('type');
    if (typeof type !== 'string' || type === '') add(ROW_PROBLEMS.noType);
    const scope = members.get('scope');
    if (scope !== 'global' && scope !== 'realm') add(ROW_PROBLEMS.badScope);
    const realm = members.get('realm');
    if (members.has('realm')) {
      if (
        scope !== 'realm' ||
        typeof realm !== 'string' ||
        realm.length > MAX_REALM_LENGTH ||
        !isPlainName(realm)
      ) {
        add(ROW_PROBLEMS.badRealm);
      }
    }
    const rawDefault = members.get('default');
    let defaults: Record<string, unknown> | undefined;
    if (
      !isContainer(rawDefault) ||
      types.isProxy(rawDefault) ||
      Array.isArray(rawDefault)
    ) {
      add(ROW_PROBLEMS.badDefault);
    } else {
      defaults = copyPlain(rawDefault, 1, budget) as Record<string, unknown>;
    }
    const rawKeep = members.get('keep');
    let keep: string[] | undefined;
    if (types.isProxy(rawKeep) || !Array.isArray(rawKeep)) {
      add(ROW_PROBLEMS.badKeep);
    } else {
      const items = ownItems(rawKeep);
      if (items.some((item) => typeof item !== 'string')) {
        add(ROW_PROBLEMS.badKeep);
      } else {
        keep = items as string[];
        spend(
          budget,
          keep.reduce((sum, entry) => sum + entry.length + 1, 0)
        );
      }
    }

    const found = { proto: false, token: false };
    if (defaults) {
      scanTexts(defaults, found);
      if (found.proto) add(ROW_PROBLEMS.protoKey);
      if (Object.hasOwn(defaults, TOP_LEVEL_REV)) add(ROW_PROBLEMS.revKey);
    }
    if (keep) {
      if (keep.length > MAX_KEEP_ENTRIES) add(ROW_PROBLEMS.tooManyKeep);
      for (let i = 0; i < Math.min(keep.length, MAX_KEEP_ENTRIES); i++) {
        const entry = keep[i];
        if (entry.includes(REALM_TOKEN)) found.token = true;
        const segments = parsePath(entry);
        if (fmtPath(segments) !== entry) add(ROW_PROBLEMS.keepSyntax);
        if (segments.includes('')) add(ROW_PROBLEMS.keepEmptyPart);
        if (segments.includes('*')) add(ROW_PROBLEMS.keepStar);
        if (segments.includes('__proto__')) add(ROW_PROBLEMS.keepProto);
        if (segments.length > MAX_DEPTH) add(ROW_PROBLEMS.keepDeep);
        if (segments[0] === TOP_LEVEL_REV) add(ROW_PROBLEMS.revKey);
        if (i > 0) {
          if (entry === keep[i - 1]) add(ROW_PROBLEMS.keepDuplicate);
          else if (entry < keep[i - 1]) add(ROW_PROBLEMS.keepUnsorted);
        }
        if (defaults && lookup(defaults, segments) !== 'absent') {
          add(ROW_PROBLEMS.keepInDefault);
        } else if (defaults && goesThroughMissingList(defaults, segments)) {
          add(ROW_PROBLEMS.keepThroughList);
        }
      }
    }
    if (found.token && !(scope === 'realm' && !members.has('realm'))) {
      add(ROW_PROBLEMS.token);
    }

    if (problems.length === 0 && defaults && keep) {
      // no prototype, so that no member of the copy can be read from `Object.prototype`: `row.realm` is its own or nothing
      const row = Object.create(null) as SettingsRow;
      defineOwn(row, 'type', type as string);
      defineOwn(row, 'scope', scope as string);
      if (members.has('realm')) defineOwn(row, 'realm', realm as string);
      defineOwn(row, 'default', defaults);
      defineOwn(row, 'keep', keep);
      if (jsonLength(row, MAX_ROW_TEXT) > MAX_ROW_TEXT) {
        add(ROW_PROBLEMS.tooLarge);
      } else {
        return { problems, row };
      }
    }
  } catch (error) {
    add(notPlainProblem(error));
  }
  return { problems, row: undefined };
}

// ------------------------------------------------------------ the target of a reset

/** What a refusal of `resetTargetOf` or `differingPaths` says. Fixed texts: none holds a word of the input. */
const REFUSALS = {
  row: 'the row is not a valid row of a baseline',
  data: 'a value is not a plain object of plain data, or it is too deep or too large',
  realm:
    'the realm is missing, not a plain name, too long, or not the one of the row',
  collision:
    'two keys of the default are the same once the realm is put in, or one of them becomes the top-level _rev',
  restore: 'a kept value cannot be put back into the default',
} as const;

/** The refusal of `resetTargetOf` and `differingPaths`: the reason is a fixed name, and so is the message. */
export class ResetTargetError extends Error {
  constructor(readonly reason: keyof typeof REFUSALS) {
    super(REFUSALS[reason]);
    this.name = 'ResetTargetError';
  }
}

/** The default of a shared row for a realm: the token replaced in every key and every text, by split and join. */
function expandRealm(value: unknown, realm: string): unknown {
  if (typeof value === 'string') return value.split(REALM_TOKEN).join(realm);
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      defineOwn(out, String(i), expandRealm(value[i], realm));
    }
    return out;
  }
  if (isContainer(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      const expanded = key.split(REALM_TOKEN).join(realm);
      // two keys that become one would lose a member without a word
      if (Object.hasOwn(out, expanded)) throw new ResetTargetError('collision');
      defineOwn(
        out,
        expanded,
        expandRealm((value as Record<string, unknown>)[key], realm)
      );
    }
    return out;
  }
  return value;
}

/** The order in which kept paths are put back: part by part, list indexes by their number (`2` before `10`), the rest in ordinal order. */
function compareSegments(a: string[], b: string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (ARRAY_INDEX.test(a[i]) && ARRAY_INDEX.test(b[i])) {
      // canonical decimal text: the longer one is the larger number
      if (a[i].length !== b[i].length) return a[i].length - b[i].length;
    }
    return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

/** Puts a value at a member of an object or at an item of a list (a new item only right after the last one). */
function putChild(node: object, segment: string, value: unknown): void {
  if (Array.isArray(node)) {
    if (!ARRAY_INDEX.test(segment) || Number(segment) > node.length) {
      throw new ResetTargetError('restore');
    }
  }
  defineOwn(node, segment, value);
}

/** Puts the value that `current` holds at a key path into the target, if `current` holds one. */
function restoreAt(
  target: Record<string, unknown>,
  current: Record<string, unknown>,
  segments: string[]
): void {
  const chain: unknown[] = [current];
  for (let i = 0; i < segments.length; i++) {
    const next = childOf(chain[i], segments[i]);
    // a path that `current` lacks stays absent
    if (!next) return;
    chain.push(next.value);
  }
  let node: object = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const existing = childOf(node, segments[i]);
    if (!existing) {
      const fresh = Array.isArray(chain[i + 1]) ? [] : {};
      putChild(node, segments[i], fresh);
      node = fresh;
    } else if (
      !isContainer(existing.value) ||
      Array.isArray(existing.value) !== Array.isArray(chain[i + 1])
    ) {
      throw new ResetTargetError('restore');
    } else {
      node = existing.value;
    }
  }
  // `current` is already the private copy that `resetTargetOf` made, so its value can be put in as it is
  putChild(node, segments[segments.length - 1], chain[segments.length]);
}

/**
 * What a settings object is returned to: the default of the row, with the values that `current` holds at the `keep`
 * paths of the row put back. Everything else that `current` holds is replaced, so a key that the default does not
 * name is gone from the target (the whole object is replaced, not overlaid). A kept path that `current` lacks stays
 * absent.
 *
 * In a shared row (scope realm, no realm of its own) the token `{realm}` is expanded in every key, every text and every
 * part of a keep path by split and join, never by a pattern, so a realm named `$&`, `$1`, `{realm}` or `__proto__` is
 * put in as it is. The function returns a NEW object that shares nothing with its inputs, changes none of them, and
 * gives the same value for its own result (idempotent).
 *
 * The `row` is checked here again ({@link inspectRow}): a row that was not validated is refused, not trusted.
 * @param {object} input the inputs
 * @param {unknown} input.current what the tenant holds now: a plain object of plain data
 * @param {SettingsRow} input.row the row of the baseline for the type (the shared row, or the per-realm row of this realm)
 * @param {string} [input.realm] the realm, for a realm-scoped row: a plain name, and the realm of a per-realm row. Not for a global row
 * @returns {Record<string, unknown>} the target
 * @throws {ResetTargetError} if the row is not valid, `current` is not plain data, the realm does not fit the row, two keys become one, or a kept value has no place in the default. The message is fixed text
 */
export function resetTargetOf(input: {
  current: unknown;
  row: SettingsRow;
  realm?: string;
}): Record<string, unknown> {
  try {
    // the inputs are read from their own properties only: a polluted `Object.prototype` has no `realm` to give
    const given = ownMembers(input);
    const current = given.get('current');
    const row = given.get('row');
    const realm = given.get('realm') as string | undefined;
    const inspected = inspectRow(row);
    // `row` is an own member of the result, `undefined` for a refused row: it is never found on a prototype
    if (!inspected.row) throw new ResetTargetError('row');
    const read = inspected.row;
    const shared = read.scope === 'realm' && read.realm === undefined;
    if (read.scope === 'global') {
      if (realm !== undefined) throw new ResetTargetError('realm');
    } else if (shared) {
      if (
        typeof realm !== 'string' ||
        realm.length > MAX_REALM_LENGTH ||
        !isPlainName(realm)
      ) {
        throw new ResetTargetError('realm');
      }
    } else if (realm !== read.realm) {
      throw new ResetTargetError('realm');
    }
    const copy = copyPlain(current, 1, { left: VALUE_BUDGET });
    if (!isContainer(copy) || Array.isArray(copy)) {
      throw new ResetTargetError('data');
    }
    const now = copy as Record<string, unknown>;

    const target = (
      shared ? expandRealm(read.default, realm as string) : read.default
    ) as Record<string, unknown>;
    const paths = read.keep.map((entry) => {
      const segments = parsePath(entry);
      return shared
        ? segments.map((segment) =>
            segment.split(REALM_TOKEN).join(realm as string)
          )
        : segments;
    });
    // the expansion may make a key, or the first part of a keep path, the `_rev` that is not a setting
    if (
      Object.hasOwn(target, TOP_LEVEL_REV) ||
      paths.some((segments) => segments[0] === TOP_LEVEL_REV)
    ) {
      throw new ResetTargetError('collision');
    }
    // the expansion may make a keep path meet the default, or go through a list index that the default does not hold
    // (a realm named `0` for `l.{realm}.u`), which the row itself does not
    for (const segments of paths) {
      if (
        lookup(target, segments) !== 'absent' ||
        goesThroughMissingList(target, segments)
      ) {
        throw new ResetTargetError('restore');
      }
    }
    // items of a list go back in the order of their numbers, whatever the order of the entries of `keep`
    for (const segments of [...paths].sort(compareSegments)) {
      restoreAt(target, now, segments);
    }
    return target;
  } catch (error) {
    if (error instanceof ResetTargetError) throw error;
    throw new ResetTargetError(error instanceof NotPlainData ? 'data' : 'row');
  }
}

// ------------------------------------------------------------ the values that a preset keeps

/** What a key path holds in an object: a value, or nothing (a list on the way holds no member). */
function memberAt(
  root: unknown,
  segments: string[]
): { value: unknown } | undefined {
  let node = root;
  for (let i = 0; i < segments.length; i++) {
    if (!isObject(node) || !Object.hasOwn(node, segments[i])) return undefined;
    node = node[segments[i]];
  }
  return { value: node };
}

/** Whether what two objects hold at a path is different: one of them holds nothing, or the values differ. */
const differs = (
  a: { value: unknown } | undefined,
  b: { value: unknown } | undefined
): boolean =>
  a === undefined || b === undefined
    ? a !== b
    : diffLeaves({ v: a.value }, { v: b.value }, []).length > 0;

/**
 * A name as a near miss is compared: without the difference of upper and lower case, dashes and underscores.
 * @param {string} name the name
 * @returns {string} what two near misses have in common
 */
export const normalizedName = (name: string): string =>
  name.toLowerCase().replace(/[-_]/g, '');

/** A kept path that neither the tenant object nor the target holds, with a path that is one that looks like it. */
export type MissingPath = { path: string; near?: string };

/** What `keptValuesOf` answers. */
export type KeptValues = {
  /** The target of the reset with the values of the tenant at the kept paths. */
  target: Record<string, unknown>;
  /** The kept paths that made a difference, sorted: what would have been written without them. */
  kept: string[];
  /** The paths that neither the tenant object nor the target holds: there is nothing to keep at them. */
  missing: MissingPath[];
};

/** The path of the object that differs from `segments` only in case, dashes and underscores, if there is one. */
function nearPathOf(
  roots: Record<string, unknown>[],
  segments: string[]
): string | undefined {
  for (const root of roots) {
    let node: unknown = root;
    const found: string[] = [];
    for (const segment of segments) {
      if (!isObject(node)) break;
      const key = Object.hasOwn(node, segment)
        ? segment
        : Object.keys(node).find(
            (name) => normalizedName(name) === normalizedName(segment)
          );
      if (key === undefined) break;
      found.push(key);
      node = node[key];
    }
    if (found.length === segments.length) return fmtPath(found);
  }
  return undefined;
}

/**
 * The values that a preset keeps on a reset, put into the target of the reset: a second step after
 * {@link resetTargetOf}, so that the rules of the rows of a baseline do not change. At each path the target gets what
 * the tenant holds, also where the default holds another value; where the tenant holds nothing the path is absent. A
 * path that neither holds is in `missing` and changes nothing: the tenant has nothing there to keep. A path goes
 * through objects only, never through the items of a list.
 * @param {object} input the inputs
 * @param {unknown} input.current what the tenant holds now
 * @param {Record<string, unknown>} input.target the target of the reset
 * @param {string[][]} input.keep the key paths, as parts
 * @returns {KeptValues} the new target, and what was kept and what was not found
 * @throws {ResetTargetError} if a value is not plain data, or a kept value has no place in the target. The message is fixed text
 */
export function keptValuesOf({
  current,
  target,
  keep,
}: {
  current: unknown;
  target: Record<string, unknown>;
  keep: string[][];
}): KeptValues {
  try {
    const now = copyPlain(current, 1, { left: VALUE_BUDGET });
    const before = copyPlain(target, 1, { left: VALUE_BUDGET });
    const out = copyPlain(target, 1, { left: VALUE_BUDGET });
    if (!isObject(now) || !isObject(before) || !isObject(out)) {
      throw new ResetTargetError('data');
    }
    const kept: string[] = [];
    const missing: MissingPath[] = [];
    // a path before the paths under it, so that a kept object is in place before a part of it is
    for (const segments of [...keep].sort((a, b) => a.length - b.length)) {
      const held = memberAt(now, segments);
      const wanted = memberAt(before, segments);
      if (held === undefined && wanted === undefined) {
        const near = nearPathOf([now, before], segments);
        missing.push({ path: fmtPath(segments), near });
        continue;
      }
      if (differs(held, wanted)) kept.push(fmtPath(segments));
      let node: Record<string, unknown> = out;
      let reached = true;
      for (let i = 0; i < segments.length - 1; i++) {
        if (!Object.hasOwn(node, segments[i])) {
          if (held === undefined) {
            reached = false;
            break;
          }
          defineOwn(node, segments[i], {});
        }
        const next = node[segments[i]];
        if (!isObject(next)) throw new ResetTargetError('restore');
        node = next;
      }
      const last = segments[segments.length - 1];
      if (held === undefined) {
        if (reached) delete node[last];
      } else {
        defineOwn(node, last, copyPlain(held.value, 1, { left: VALUE_BUDGET }));
      }
    }
    return {
      target: out,
      kept: kept.sort(),
      missing: missing.sort((a, b) => (a.path < b.path ? -1 : 1)),
    };
  } catch (error) {
    if (error instanceof ResetTargetError) throw error;
    throw new ResetTargetError('data');
  }
}

// ------------------------------------------------------------ the paths that differ

const isScalar = (value: unknown): boolean => !isContainer(value);
const isObject = (value: unknown): value is Record<string, unknown> =>
  isContainer(value) && !Array.isArray(value);

/**
 * The paths at which two values differ, as lists of keys: a key on one side only, a scalar that differs, a value of
 * another sort. Lists are compared by index, a list of another length is one path (the list) and so is a list of
 * scalars that differs, as the tools of the baseline do it (`diffLeaves`).
 */
function diffLeaves(a: unknown, b: unknown, base: string[]): string[][] {
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const found: string[][] = [];
    for (const key of keys) {
      // the revision of the tenant, at the top only: a `_rev` further down is a key like any other
      if (base.length === 0 && key === TOP_LEVEL_REV) continue;
      if (Object.hasOwn(a, key) && Object.hasOwn(b, key)) {
        // not `push(...paths)`: a spread of a long list as arguments throws a RangeError
        for (const path of diffLeaves(a[key], b[key], [...base, key])) {
          found.push(path);
        }
      } else {
        found.push([...base, key]);
      }
    }
    return found;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [base];
    const found: string[][] = [];
    for (let i = 0; i < a.length; i++) {
      if (isScalar(a[i]) && isScalar(b[i])) {
        if (a[i] !== b[i]) return [base];
      } else {
        for (const path of diffLeaves(a[i], b[i], [...base, String(i)])) {
          found.push(path);
        }
      }
    }
    return found;
  }
  return a === b ? [] : [base];
}

/**
 * The key paths at which a settings object that a tenant holds and its target differ: never a value. A key on one side
 * only is a path; a list is compared by index, and a list of scalars that differs is ONE path (the list), as
 * `diffLeaves` of the baseline tools does it; equal values give an empty list; the order of the keys never makes two
 * objects differ. A `_rev` at the top of either object is never reported (the tenant stamps it on its objects, a row
 * does not hold it, and a reset would otherwise find a difference on every run); a `_rev` further down is a key like any other. The paths are in the syntax of the tools ({@link fmtPath}) and sorted in ordinal order (by UTF-16
 * code unit, never by a locale). A path is as hostile as the key it names: a caller that shows one writes out control
 * characters first.
 * @param {unknown} current what the tenant holds
 * @param {unknown} target what a reset would write ({@link resetTargetOf})
 * @returns {string[]} the paths, sorted
 * @throws {ResetTargetError} if a value is not a plain object of plain data, or is too deep or too large. The message is fixed text
 */
export function differingPaths(current: unknown, target: unknown): string[] {
  try {
    const a = copyPlain(current, 1, { left: VALUE_BUDGET });
    const b = copyPlain(target, 1, { left: VALUE_BUDGET });
    if (!isObject(a) || !isObject(b)) throw new ResetTargetError('data');
    return diffLeaves(a, b, []).map(fmtPath).sort();
  } catch (error) {
    if (error instanceof ResetTargetError) throw error;
    throw new ResetTargetError('data');
  }
}
