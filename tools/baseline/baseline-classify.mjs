#!/usr/bin/env node
// Sorts the objects of a fresh tenant into "platform default" and "the
// customer's" by comparing the lists that baseline-extract read from two takes
// of the fresh tenant and one take of a development tenant (README.md in this
// folder, "Default or customer's").
//
//   node tools/baseline/baseline-classify.mjs --take1 <dir> --take2 <dir> --dev <dir> --out <dir>
//        [--setup <file>] [--realms alpha,bravo]
//
// <dir> is the --out folder of baseline-extract for that take. Writes below
// --out (which must not exist or be empty):
//   classification.json   PRIVATE: every object with its key, ids, names and classes, and the baseline keys per type
//   counts.md             counts per type and class: no name, no id (safe to quote)
//
// Classes of an object (one of the first group is always set for an object
// that is in both takes of the fresh tenant):
//   FRESH-STABLE   in both takes of the fresh tenant (a baseline key unless SETUP-CREATED)
//   FRESH-AND-DEV  FRESH-STABLE and also on the development tenant
//   FRESH-ONLY     FRESH-STABLE and not on the development tenant
//   SETUP-CREATED  FRESH-STABLE and named by --setup (made by creating the account that reads the tenant)
//   DEV-ONLY       on the development tenant, not on the fresh one
//   FRESH-UNSTABLE in one take of the fresh tenant only (not a baseline key; look at it)
//
// Two objects are the same when their ids are equal, or their names are equal
// although their ids differ (a theme gets a new id on each tenant): a type
// where that happens is keyed by NAME, any other by id.
//
// Exit status: 0 done, 2 bad command line or unreadable input, 5 a take lists
// no object at all (a folder that is no output of baseline-extract).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  consoleIo,
  EXIT,
  parseCli,
  prepareOut,
  readTreeJson,
  realDir,
  runTool,
  stableJson,
  ToolError,
  writeOut,
} from './baseline-leakscan.mjs';

export const CLASSES = [
  'FRESH-STABLE',
  'FRESH-AND-DEV',
  'FRESH-ONLY',
  'SETUP-CREATED',
  'DEV-ONLY',
  'FRESH-UNSTABLE',
];

const REALM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;
/**
 * The type folders that a read of a tenant writes (the names of the folders
 * below `global/` and `realm/<realm>/` of `config export -A`). counts.md prints
 * a type by name only when it is one of these: a folder that a hand-made tree
 * names after something else is printed as type-<n>.
 */
export const KNOWN_TYPES = new Set([
  'agent',
  'agentGroup',
  'application',
  'applicationTypes',
  'authentication',
  'authenticationChains',
  'authenticationModules',
  'authenticationTreesConfiguration',
  'certificationTemplate',
  'conditionTypes',
  'cot',
  'decisionCombiners',
  'emailTemplate',
  'event',
  'glossarySchema',
  'idm',
  'idp',
  'internalRole',
  'journey',
  'mapping',
  'nodeTypes',
  'oauth2.app',
  'policy',
  'policyset',
  'realm',
  'requestForm',
  'requestType',
  'resourcetype',
  'saml',
  'script',
  'scripttype',
  'secret',
  'secrets',
  'secretstore',
  'server',
  'serverInformation',
  'serverVersion',
  'service',
  'site',
  'subjectAttributes',
  'subjectTypes',
  'sync',
  'telemetry',
  'theme',
  'trustedJwtIssuer',
  'variable',
  'webhookService',
  'workflow',
  'wsEntity',
]);
const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Groups the entries of the three lists of one type and scope into objects.
 * @param {{id: string, name?: string}[][]} lists take 1, take 2, development
 * @returns {{trees: Set<number>, ids: Set<string>, names: Set<string>}[]} one group per object
 */
export function groupEntries(lists) {
  const nodes = [];
  lists.forEach((list, tree) => {
    for (const entry of list) {
      nodes.push({ tree, id: entry.id, name: entry.name });
    }
  });
  const parent = nodes.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a, b) => {
    parent[find(a)] = find(b);
  };
  const joinBy = (keyOf) => {
    const buckets = new Map();
    nodes.forEach((node, i) => {
      const key = keyOf(node);
      if (key === undefined) return;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(i);
    });
    for (const members of buckets.values()) {
      const trees = new Set(members.map((i) => nodes[i].tree));
      if (trees.size > 1) members.slice(1).forEach((i) => union(members[0], i));
    }
  };
  joinBy((node) => node.id);
  joinBy((node) => node.name);
  const groups = new Map();
  nodes.forEach((node, i) => {
    const root = find(i);
    if (!groups.has(root)) {
      groups.set(root, { trees: new Set(), ids: new Set(), names: new Set() });
    }
    const group = groups.get(root);
    group.trees.add(node.tree);
    group.ids.add(node.id);
    if (node.name !== undefined) group.names.add(node.name);
  });
  return [...groups.values()];
}

const sorted = (set) => [...set].sort();

/**
 * Classifies every object of every type.
 * @param {object} input take1, take2, dev (the `types` of lists.json of each take), setup (entries {type?, key}), realms
 * @returns {{keyKinds: object, entries: object[], baseline: object}} the classification
 */
export function classify({ take1, take2, dev, setup = [], realms }) {
  const types = [
    ...new Set([
      ...Object.keys(take1),
      ...Object.keys(take2),
      ...Object.keys(dev),
    ]),
  ].sort();
  const scopes = ['global', ...realms.map((r) => `realm:${r}`)];
  const listOf = (tree, type, scope) => {
    const bucket = tree[type];
    if (!bucket) return [];
    return scope === 'global'
      ? (bucket.global ?? [])
      : (bucket.realm?.[scope.slice(6)] ?? []);
  };
  const keyKinds = {};
  const entries = [];
  const baseline = {};
  for (const type of types) {
    const perScope = scopes.map((scope) => ({
      scope,
      groups: groupEntries([
        listOf(take1, type, scope),
        listOf(take2, type, scope),
        listOf(dev, type, scope),
      ]),
    }));
    // a type is keyed by name when any of its objects has other ids on the other tenant
    const byName = perScope.some(({ groups }) =>
      groups.some((g) => g.ids.size > 1)
    );
    keyKinds[type] = byName ? 'name' : 'id';
    const keysOf = new Map();
    for (const { scope, groups } of perScope) {
      const baselineKeys = [];
      for (const group of groups) {
        const ids = sorted(group.ids);
        const names = sorted(group.names);
        const key = byName && names.length > 0 ? names[0] : ids[0];
        const p1 = group.trees.has(0);
        const p2 = group.trees.has(1);
        const pd = group.trees.has(2);
        const made = setup.some(
          (s) =>
            (s.type === undefined || s.type === type) &&
            (group.ids.has(s.key) || group.names.has(s.key))
        );
        let classes;
        if (p1 && p2) {
          classes = [
            'FRESH-STABLE',
            made ? 'SETUP-CREATED' : pd ? 'FRESH-AND-DEV' : 'FRESH-ONLY',
          ];
        } else if (p1 || p2) {
          classes = ['FRESH-UNSTABLE'];
        } else {
          classes = ['DEV-ONLY'];
        }
        entries.push({ type, scope, key, ids, names, classes });
        if (classes.includes('FRESH-STABLE') && !made) baselineKeys.push(key);
      }
      keysOf.set(scope, new Set(baselineKeys));
    }
    const realmScopes = scopes.slice(1);
    const realmSets = realmScopes.map((s) => keysOf.get(s));
    const everyRealm = sorted(
      realmSets.length > 0
        ? realmSets.reduce((a, b) => new Set([...a].filter((k) => b.has(k))))
        : new Set()
    );
    const someRealm = new Set(realmSets.flatMap((s) => [...s]));
    baseline[type] = {
      key: keyKinds[type],
      global: sorted(keysOf.get('global')),
      realm: everyRealm,
      realmPartial: sorted(
        new Set([...someRealm].filter((k) => !everyRealm.includes(k)))
      ),
    };
  }
  entries.sort(
    (a, b) =>
      (a.type < b.type ? -1 : a.type > b.type ? 1 : 0) ||
      (a.scope < b.scope ? -1 : a.scope > b.scope ? 1 : 0) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
  return { keyKinds, entries, baseline };
}

/**
 * The counts as a markdown table: types, scopes and numbers only. A type name
 * that is not a plain name is printed as type-<n>.
 */
export function countsMarkdown(classification, sizes) {
  const rows = new Map();
  const typeNames = Object.keys(classification.keyKinds).sort();
  const label = (type) =>
    KNOWN_TYPES.has(type) ? type : `type-${typeNames.indexOf(type) + 1}`;
  for (const entry of classification.entries) {
    const scope = entry.scope === 'global' ? 'global' : 'realm';
    const id = `${entry.type}\u0000${scope}`;
    if (!rows.has(id)) {
      rows.set(id, {
        type: entry.type,
        scope,
        counts: Object.fromEntries(CLASSES.map((c) => [c, 0])),
      });
    }
    for (const c of entry.classes) rows.get(id).counts[c]++;
  }
  const lines = [
    '# Classification counts',
    '',
    `Entries read: take 1 ${sizes[0]}, take 2 ${sizes[1]}, development ${sizes[2]}. Counts only: names and ids are in classification.json (private).`,
    '',
    `| type | scope | key | ${CLASSES.join(' | ')} |`,
    `| --- | --- | --- | ${CLASSES.map(() => '---:').join(' | ')} |`,
  ];
  for (const row of [...rows.values()].sort((a, b) =>
    label(a.type) === label(b.type)
      ? a.scope.localeCompare(b.scope)
      : label(a.type).localeCompare(label(b.type))
  )) {
    lines.push(
      `| ${label(row.type)} | ${row.scope} | ${classification.keyKinds[row.type]} | ${CLASSES.map((c) => row.counts[c]).join(' | ')} |`
    );
  }
  return `${lines.join('\n')}\n`;
}

function loadSetup(file) {
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ToolError('SETUP-READ', ['--setup']);
  }
  if (!Array.isArray(entries)) throw new ToolError('SETUP-SHAPE', ['--setup']);
  return entries.map((entry, index) => {
    const item = typeof entry === 'string' ? { key: entry } : entry;
    if (
      !isObject(item) ||
      typeof item.key !== 'string' ||
      item.key === '' ||
      (item.type !== undefined && typeof item.type !== 'string')
    ) {
      throw new ToolError('SETUP-SHAPE', ['--setup', `entry ${index}`]);
    }
    return { type: item.type, key: item.key };
  });
}

function readLists(dir) {
  const lists = readTreeJson(dir, 'lists.json');
  if (!isObject(lists) || !isObject(lists.types)) {
    throw new ToolError('LISTS-SHAPE', ['lists.json']);
  }
  // a type that is named like a property of every object is no type of a tenant
  if (
    ['__proto__', 'constructor', 'prototype'].some((name) =>
      Object.hasOwn(lists.types, name)
    )
  ) {
    throw new ToolError('LISTS-SHAPE', ['lists.json']);
  }
  return lists.types;
}

const countEntries = (types) =>
  Object.values(types).reduce(
    (n, t) =>
      n +
      (t.global?.length ?? 0) +
      Object.values(t.realm ?? {}).reduce((m, list) => m + list.length, 0),
    0
  );

const OPTIONS = {
  take1: { type: 'string' },
  take2: { type: 'string' },
  dev: { type: 'string' },
  out: { type: 'string' },
  setup: { type: 'string' },
  realms: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-classify.mjs --take1 <dir> --take2 <dir> --dev <dir> --out <dir> [--setup <file>] [--realms alpha,bravo]
exit: 0 done, 2 usage or unreadable input, 5 a take lists no object`;

/**
 * The command line of the classify tool.
 * @param {string[]} argv the arguments after the script name
 * @param {{out: Function, err: Function}} io where lines go
 * @returns {number} the exit code
 */
export function main(argv, io = consoleIo) {
  return runTool('baseline-classify', io, () => {
    const args = parseCli(argv, OPTIONS);
    if (args.help) {
      io.out(USAGE);
      return EXIT.OK;
    }
    for (const name of ['take1', 'take2', 'dev', 'out']) {
      if (!args[name]) throw new ToolError('USAGE', [`--${name} is required`]);
    }
    const realms = [
      ...new Set(
        (args.realms ?? 'alpha,bravo').split(',').map((s) => s.trim())
      ),
    ].sort();
    if (!realms.every((r) => REALM_NAME.test(r)))
      throw new ToolError('USAGE', ['--realms']);
    const dirs = [
      realDir(args.take1, '--take1'),
      realDir(args.take2, '--take2'),
      realDir(args.dev, '--dev'),
    ];
    const setup = args.setup ? loadSetup(args.setup) : [];
    const [take1, take2, dev] = dirs.map(readLists);
    // a list without an object is a folder of another layout, not a tenant without objects
    [take1, take2, dev].forEach((types, index) => {
      if (countEntries(types) === 0) {
        throw new ToolError(
          'EMPTY-LISTS',
          [['--take1', '--take2', '--dev'][index]],
          EXIT.EMPTY
        );
      }
    });
    const outReal = prepareOut(args.out, dirs);
    const classification = classify({ take1, take2, dev, setup, realms });
    const sizes = [take1, take2, dev].map(countEntries);
    writeOut(
      outReal,
      ['classification.json'],
      stableJson({ schema: 1, realms, ...classification })
    );
    writeOut(outReal, ['counts.md'], countsMarkdown(classification, sizes));
    const tally = Object.fromEntries(CLASSES.map((c) => [c, 0]));
    for (const entry of classification.entries)
      for (const c of entry.classes) tally[c]++;
    io.out(
      `classify: ${classification.entries.length} objects in ${Object.keys(classification.keyKinds).length} types; ` +
        CLASSES.map((c) => `${c} ${tally[c]}`).join(', ')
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
