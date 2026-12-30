#!/usr/bin/env node
// Picks the settings objects and the list keys out of one tree that the
// read of a tenant found (a folder written by `config export -A -D` and
// `config pull all -D`, or a folder that holds both as sub folders). Offline:
// it reads the tree and nothing else. See README.md in this folder.
//
//   node tools/baseline/baseline-extract.mjs --tree <dir> --out <dir> [--realms alpha,bravo]
//
// Writes below --out (which must not exist or be empty):
//   settings/global/<type>.json         one settings object, as read
//   settings/realm/<realm>/<type>.json  the same for a realm-scoped type
//   lists.json                          { schema, types: { <type>: { global: [{id,name}], realm: { <realm>: [...] } } } }
//   extract-report.json                 what was found and what is absent (types and sources, no values)
// The output is as private as the tree: it holds the values of the tenant.
//
// Exit status: 0 done (an absent object is reported, not an error), 2 bad
// command line or an input that cannot be read, 5 the tree holds neither a
// settings object nor a list entry (a folder of another layout).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  consoleIo,
  EXIT,
  listTree,
  parseCli,
  prepareOut,
  readTreeJson,
  realDir,
  runTool,
  stableJson,
  ToolError,
  writeOut,
} from './baseline-leakscan.mjs';

/**
 * The settings objects that are kept (13 types). Each source is one place
 * in a tree: `layout` is the command that writes it (`export` = `config export
 * -A -D`, `pull` = `config pull ... -D`), `file` the path below the folder of
 * that command (`{realm}` is the realm of a realm-scoped type), `select` the
 * keys to descend after reading the file (the export wraps an entity in
 * `idm.<id>`). The first source that is present wins.
 */
export const SETTINGS = [
  {
    type: 'access-config',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/access.idm.json',
        select: ['idm', 'access'],
      },
      { layout: 'pull', file: 'access-config/access.json', select: [] },
    ],
  },
  {
    type: 'audit',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/audit.idm.json',
        select: ['idm', 'audit'],
      },
      { layout: 'pull', file: 'audit/audit.json', select: [] },
    ],
  },
  {
    type: 'authn',
    scope: 'realm',
    sources: [
      {
        layout: 'export',
        file: 'realm/root-{realm}/authentication/root-{realm}.authentication.settings.json',
        select: ['authentication'],
      },
      {
        layout: 'pull',
        file: 'realms/{realm}/realm-config/authentication.json',
        select: [],
      },
    ],
  },
  {
    type: 'config-metadata',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/custom-config.metadata.idm.json',
        select: ['idm', 'custom-config.metadata'],
      },
    ],
  },
  {
    type: 'cookie-domains',
    scope: 'global',
    sources: [
      {
        layout: 'pull',
        file: 'cookie-domains/cookie-domains.json',
        select: [],
      },
    ],
  },
  {
    type: 'cors',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/servletfilter/cors.idm.json',
        select: ['idm', 'servletfilter/cors'],
      },
      {
        layout: 'pull',
        file: 'cors/cors-config.json',
        select: ['idmCorsConfig'],
      },
    ],
  },
  {
    type: 'csp',
    scope: 'global',
    sources: [{ layout: 'pull', file: 'csp/csp.json', select: [] }],
  },
  {
    type: 'email-provider',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/external.email.idm.json',
        select: ['idm', 'external.email'],
      },
      {
        layout: 'pull',
        file: 'email-provider/external.email.json',
        select: [],
      },
    ],
  },
  {
    type: 'idm-authentication',
    scope: 'global',
    // no export source: `config export` moves the script of the object into a file of its own and leaves the name of
    // that file in its place, so its form is not the object that the tenant holds
    sources: [
      {
        layout: 'pull',
        file: 'idm-authentication-config/authentication.json',
        select: [],
      },
    ],
  },
  {
    type: 'kba',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/selfservice.kba.idm.json',
        select: ['idm', 'selfservice.kba'],
      },
      { layout: 'pull', file: 'kba/selfservice.kba.json', select: [] },
    ],
  },
  {
    type: 'org-privileges',
    scope: 'realm',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/{realm}OrgPrivileges.idm.json',
        select: ['idm', '{realm}OrgPrivileges'],
      },
      {
        layout: 'pull',
        file: 'org-privileges/{realm}OrgPrivileges.json',
        select: [],
      },
    ],
  },
  {
    type: 'password-policy',
    scope: 'realm',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/fieldPolicy/{realm}_user.idm.json',
        select: ['idm', 'fieldPolicy/{realm}_user'],
      },
      {
        layout: 'pull',
        file: 'realms/{realm}/password-policy/{realm}_user-password-policy.json',
        select: [],
      },
    ],
  },
  {
    type: 'ui-config',
    scope: 'global',
    sources: [
      {
        layout: 'export',
        file: 'global/idm/ui/configuration.idm.json',
        select: ['idm', 'ui/configuration'],
      },
      { layout: 'pull', file: 'ui/ui-configuration.json', select: [] },
    ],
  },
];

const REALM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;
const TYPE_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,60}$/;

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Realms named by --realms (default alpha,bravo). */
export function parseRealms(text = 'alpha,bravo') {
  const realms = [...new Set(text.split(',').map((s) => s.trim()))];
  if (realms.length === 0 || !realms.every((r) => REALM_NAME.test(r))) {
    throw new ToolError('USAGE', ['--realms']);
  }
  return realms.sort();
}

const fill = (text, realm) => text.replaceAll('{realm}', realm);

/** Follows `select` below a parsed file; undefined when a key is missing. */
function selectFrom(value, select, realm) {
  let node = value;
  for (const key of select) {
    const name = fill(key, realm);
    if (!isObject(node) || !Object.hasOwn(node, name)) return undefined;
    node = node[name];
  }
  return isObject(node) ? node : undefined;
}

/**
 * The folders of a tree that a command wrote: the tree itself and each of its
 * direct sub folders (`private/trees/<take>/<label>`).
 */
function baseFolders(files) {
  const prefixes = new Set(['']);
  for (const file of files) {
    const parts = file.split('/');
    if (parts.length > 1) prefixes.add(`${parts[0]}/`);
  }
  return [...prefixes].sort();
}

// ------------------------------------------------------------------ lists

/** Providers and circles of trust share one wrapper in the export. */
const WRAPPER_PARTS = { saml: ['hosted', 'remote'], cot: ['cot'] };

function entryOf(id, object) {
  const name =
    typeof object.name === 'string'
      ? object.name
      : typeof object.entityId === 'string'
        ? object.entityId
        : undefined;
  return name === undefined ? { id } : { id, name };
}

/**
 * The objects that one export file holds. A file is `{ <wrapper>: { <id>:
 * {...} } }` (the wrapper name differs by type), or a singleton such as the
 * authentication settings of a realm (the wrapper holds the object itself).
 * @param {*} json the parsed file
 * @param {string} type folder name of the type
 * @returns {{id: string, name?: string}[]} the ids (and names) it holds
 */
export function entriesOf(json, type) {
  if (!isObject(json)) return [];
  const result = [];
  for (const [wrapperKey, wrapped] of Object.entries(json)) {
    if (wrapperKey === 'meta' || !isObject(wrapped)) continue;
    const parts = Object.hasOwn(WRAPPER_PARTS, type)
      ? WRAPPER_PARTS[type]
      : null;
    if (parts && wrapperKey === 'saml') {
      for (const part of parts) {
        if (!isObject(wrapped[part])) continue;
        for (const [id, object] of Object.entries(wrapped[part])) {
          if (isObject(object)) result.push(entryOf(id, object));
        }
      }
      continue;
    }
    const children = Object.entries(wrapped);
    if (
      typeof wrapped._id !== 'string' &&
      children.length > 0 &&
      children.every(([, child]) => isObject(child))
    ) {
      for (const [id, child] of children) result.push(entryOf(id, child));
    } else {
      result.push(
        entryOf(
          typeof wrapped._id === 'string' && wrapped._id !== ''
            ? wrapped._id
            : wrapperKey,
          wrapped
        )
      );
    }
  }
  return result;
}

/**
 * Walks the files of the export layout (`global/<type>/...` and
 * `realm/root-<realm>/<type>/...`, below the tree or one of its sub folders)
 * and collects the ids and names per type.
 */
function collectLists(root, files, realms) {
  const types = new Map(); // type -> { global: Map, realm: Map<realm, Map> }
  const realmsSeen = new Set();
  const otherRealms = new Set();
  let skippedTypes = 0;
  const add = (type, scope, realm, entries) => {
    if (!types.has(type))
      types.set(type, { global: new Map(), realm: new Map() });
    const bucket = types.get(type);
    let target = bucket.global;
    if (scope === 'realm') {
      if (!bucket.realm.has(realm)) bucket.realm.set(realm, new Map());
      target = bucket.realm.get(realm);
    }
    for (const entry of entries) {
      target.set(`${entry.id}\u0000${entry.name ?? ''}`, entry);
    }
  };
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const parts = file.split('/');
    const at = parts[0] === 'global' || parts[0] === 'realm' ? 0 : 1;
    if (parts.length < at + 3) continue;
    const kind = parts[at];
    let scope;
    let realm;
    let typeIndex;
    if (kind === 'global') {
      scope = 'global';
      typeIndex = at + 1;
    } else if (kind === 'realm' && parts.length >= at + 4) {
      scope = 'realm';
      const folder = parts[at + 1];
      realm = folder.startsWith('root-') ? folder.slice(5) : folder;
      typeIndex = at + 2;
    } else {
      continue;
    }
    if (scope === 'realm') {
      realmsSeen.add(realm);
      if (!realms.includes(realm)) {
        otherRealms.add(realm);
        continue;
      }
    }
    const type = parts[typeIndex];
    if (typeIndex >= parts.length - 1) continue; // a file directly in global/ or realm/<r>/
    if (!TYPE_NAME.test(type)) {
      skippedTypes++;
      continue;
    }
    const entries = entriesOf(readTreeJson(root, file), type);
    if (entries.length > 0) add(type, scope, realm, entries);
  }
  const byId = (a, b) =>
    a.id < b.id
      ? -1
      : a.id > b.id
        ? 1
        : (a.name ?? '') < (b.name ?? '')
          ? -1
          : 1;
  const out = {};
  for (const type of [...types.keys()].sort()) {
    const bucket = types.get(type);
    out[type] = {
      global: [...bucket.global.values()].sort(byId),
      realm: Object.fromEntries(
        [...bucket.realm.keys()]
          .sort()
          .map((r) => [r, [...bucket.realm.get(r).values()].sort(byId)])
      ),
    };
  }
  return {
    types: out,
    realmsSeen: [...realmsSeen].sort(),
    otherRealms: [...otherRealms].sort(),
    skippedTypes,
  };
}

// --------------------------------------------------------------- extraction

/**
 * Reads one tree.
 * @param {string} root real path of the tree
 * @param {string[]} realms the realms to read for realm-scoped types
 * @returns {{settings: object[], absent: object[], lists: object, report: object}} the objects found (with their values), the units not found, the lists and the report
 */
export function extractTree(root, realms) {
  const files = listTree(root);
  const present = new Set(files);
  const bases = baseFolders(files);
  const found = [];
  const absent = [];
  for (const spec of SETTINGS) {
    for (const realm of spec.scope === 'realm' ? realms : [undefined]) {
      const sources = [];
      for (const source of spec.sources) {
        for (const base of bases) {
          const relative = `${base}${fill(source.file, realm ?? '')}`;
          if (!present.has(relative)) continue;
          const object = selectFrom(
            readTreeJson(root, relative),
            source.select,
            realm ?? ''
          );
          if (object) sources.push({ relative, object });
        }
      }
      const unit = { type: spec.type, scope: spec.scope, realm };
      if (sources.length === 0) {
        absent.push(unit);
      } else {
        found.push({
          ...unit,
          object: sources[0].object,
          source: sources[0].relative,
          alsoIn: sources.slice(1).map((s) => s.relative),
        });
      }
    }
  }
  const lists = collectLists(root, files, realms);
  return { found, absent, lists, bases };
}

const OPTIONS = {
  tree: { type: 'string' },
  out: { type: 'string' },
  realms: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-extract.mjs --tree <dir> --out <dir> [--realms alpha,bravo]
exit: 0 done (absent objects are reported), 2 usage or unreadable input, 5 nothing found in the tree`;

/**
 * The command line of the extract tool.
 * @param {string[]} argv the arguments after the script name
 * @param {{out: Function, err: Function}} io where lines go
 * @returns {number} the exit code
 */
export function main(argv, io = consoleIo) {
  return runTool('baseline-extract', io, () => {
    const args = parseCli(argv, OPTIONS);
    if (args.help) {
      io.out(USAGE);
      return EXIT.OK;
    }
    if (!args.tree || !args.out) {
      throw new ToolError('USAGE', ['--tree and --out are required']);
    }
    const realms = parseRealms(args.realms);
    const root = realDir(args.tree, '--tree');
    const { found, absent, lists, bases } = extractTree(root, realms);
    const entryCount = Object.values(lists.types).reduce(
      (n, t) =>
        n +
        t.global.length +
        Object.values(t.realm).reduce((m, list) => m + list.length, 0),
      0
    );
    // nothing found at all is a tree of another layout, not a tenant without settings
    if (found.length === 0 && entryCount === 0) {
      throw new ToolError('NOTHING-FOUND', ['--tree'], EXIT.EMPTY);
    }
    const outReal = prepareOut(args.out, [root]);

    for (const item of found) {
      const segments =
        item.scope === 'realm'
          ? ['settings', 'realm', item.realm, `${item.type}.json`]
          : ['settings', 'global', `${item.type}.json`];
      writeOut(outReal, segments, stableJson(item.object));
    }
    writeOut(
      outReal,
      ['lists.json'],
      stableJson({ schema: 1, types: lists.types })
    );
    const unitOf = (u) => ({ type: u.type, scope: u.scope, realm: u.realm });
    const foundTypes = new Set(found.map((f) => f.type));
    const absentTypes = SETTINGS.map((s) => s.type).filter(
      (type) => !foundTypes.has(type)
    );
    writeOut(
      outReal,
      ['extract-report.json'],
      stableJson({
        schema: 1,
        tool: 'baseline-extract',
        realms,
        folders: bases.filter((b) => b !== '').map((b) => b.slice(0, -1)),
        settings: {
          types: SETTINGS.length,
          typesFound: foundTypes.size,
          found: found.map((f) => ({
            ...unitOf(f),
            source: f.source,
            alsoIn: f.alsoIn,
          })),
          absent: absent.map(unitOf),
        },
        lists: {
          types: Object.keys(lists.types).length,
          entries: entryCount,
          realmsSeen: lists.realmsSeen,
          otherRealms: lists.otherRealms,
          skippedTypes: lists.skippedTypes,
        },
      })
    );
    io.out(
      `extract: ${foundTypes.size} of ${SETTINGS.length} settings types found` +
        (absentTypes.length ? ` (absent: ${absentTypes.join(', ')})` : '') +
        `; ${absent.length} unit(s) absent; lists: ${Object.keys(lists.types).length} types, ${entryCount} entries`
    );
    return EXIT.OK;
  });
}

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
