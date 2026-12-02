#!/usr/bin/env node
// Turns the settings objects that baseline-extract read from two takes of one
// tenant (and, optionally, from a second tenant) into rows of PLATFORM
// defaults: rules R1 to R7 of README.md in this folder, then the fail-closed
// scan R8. A value that is not a platform default is not committed: a
// tenant-specific leaf is removed from `default` and its path is listed in
// `keep`, it is never replaced by a token.
//
//   node tools/baseline/baseline-redact.mjs --take1 <dir> --take2 <dir> [--other <dir>]
//        --deny <file> --out <dir> [--report <name>] [--realms alpha,bravo]
//        [--volatile <file>] [--keep <file>] [--allow <file>] [--platform-ids <file>]
//
// <dir> is the --out folder of baseline-extract for that take. Writes below
// --out (which must not exist or be empty):
//   settings/<type>.json          one row { type, scope, default, keep } (realm rows: settings/<type>.<realm>.json)
//   <report>                      what was dropped, kept, volatile, unstable, found: paths and rule ids only
// A run that ends with exit 3 or 4 writes the report and no row.
//
// Exit status: 0 done, 2 bad command line or unreadable input, 3 a rule that
// stops the run (a secret-like key that holds a value, a JWT, a private key,
// a denylist string), 4 take 1 differs from take 2 outside the named volatile
// fields, 5 a take holds no settings object (a folder that is no output of
// baseline-extract). A line that starts with NOTE names an entry of --keep or
// --volatile that matched nothing.
//
// A message of this tool never contains a value: only a rule id, a type and a
// path (a path segment that trips a rule is printed as <masked>).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETTINGS } from './baseline-extract.mjs';
import {
  consoleIo,
  EXIT,
  findAllow,
  fmtPath,
  isSafeSegment,
  listTree,
  loadAllow,
  loadDeny,
  loadPlatformIds,
  makeContext,
  maskSegment,
  parseCli,
  parsePath,
  prepareOut,
  R2_RULES,
  readTreeJson,
  realDir,
  runTool,
  scanContent,
  scanString,
  stableJson,
  ToolError,
  writeOut,
} from './baseline-leakscan.mjs';

/** R1: structural keys, dropped at any depth. Only `_rev` occurs in settings bodies today. */
export const DROP_KEYS = [
  '_rev',
  '_eTag',
  'etag',
  'lastChangeDate',
  'lastModifiedDate',
  'lastModifiedBy',
  'creationDate',
  'createdBy',
  'modifiedBy',
  'exportDate',
  'exportedBy',
];

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isScalar = (value) => value === null || typeof value !== 'object';
const REMOVE = Symbol('remove');

/** Sets an own property without ever touching a prototype. */
function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

// ------------------------------------------------------------ R1, R5, R4

/** R1: a copy without the DROP_KEYS at any depth; `counts` gets how often each was dropped. */
export function dropKeys(value, counts = {}) {
  if (Array.isArray(value)) return value.map((item) => dropKeys(item, counts));
  if (isObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (DROP_KEYS.includes(key)) {
        counts[key] = (counts[key] || 0) + 1;
      } else {
        setOwn(out, key, dropKeys(value[key], counts));
      }
    }
    return out;
  }
  return value;
}

/**
 * The paths at which two values differ: a key present on one side only, a
 * scalar that differs, an array of another length. Arrays are compared by
 * index, and an array of scalars that differs is one path (the array).
 * @returns {string[][]} paths as lists of segments
 */
export function diffLeaves(a, b, base = []) {
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.flatMap((key) =>
      Object.hasOwn(a, key) && Object.hasOwn(b, key)
        ? diffLeaves(a[key], b[key], [...base, key])
        : [[...base, key]]
    );
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [base];
    const found = [];
    for (let i = 0; i < a.length; i++) {
      if (isScalar(a[i]) && isScalar(b[i])) {
        if (a[i] !== b[i]) return [base];
      } else {
        found.push(...diffLeaves(a[i], b[i], [...base, String(i)]));
      }
    }
    return found;
  }
  return a === b ? [] : [base];
}

/** A copy without the value at `segments`; a path through an array removes the whole array. */
export function removeAt(node, segments) {
  const result = removeAtInner(node, segments);
  return result === REMOVE ? {} : result;
}

function removeAtInner(node, segments) {
  if (segments.length === 0) return REMOVE;
  if (Array.isArray(node)) return REMOVE;
  if (!isObject(node) || !Object.hasOwn(node, segments[0])) return node;
  const [head, ...rest] = segments;
  const child = removeAtInner(node[head], rest);
  const out = {};
  for (const key of Object.keys(node)) {
    if (key !== head) setOwn(out, key, node[key]);
    else if (child !== REMOVE) setOwn(out, key, child);
  }
  return out;
}

/** True when `entry` (segments, `*` matches one segment) is the path or one of its ancestors. */
export function covers(entry, segments) {
  return (
    entry.length <= segments.length &&
    entry.every((s, i) => s === '*' || s === segments[i])
  );
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const realmPattern = (realm) =>
  new RegExp(`(?<![A-Za-z0-9])${escapeRegex(realm)}(?![a-z0-9])`, 'g');

/** R4: the realm name in every key and string value becomes {realm}. */
export function tokenizeRealm(node, realm) {
  const pattern = realmPattern(realm);
  const text = (s) => s.replace(pattern, '{realm}');
  if (Array.isArray(node))
    return node.map((item) => tokenizeRealm(item, realm));
  if (isObject(node)) {
    const out = {};
    for (const key of Object.keys(node)) {
      setOwn(out, text(key), tokenizeRealm(node[key], realm));
    }
    return out;
  }
  return typeof node === 'string' ? text(node) : node;
}

// -------------------------------------------------------------------- R2

/**
 * R2: removes every tenant-specific leaf (host, e-mail address, UUID that is
 * no platform constant, address, certificate). A scalar element of an array
 * takes the whole array with it, because removing it would shift the others.
 * A value that trips a rule that is not removable (JWT, private key, denylist)
 * stays: the final scan stops the run on it.
 * @param {*} node the settings object
 * @param {string} type settings type (for the allow-list)
 * @param {object} ctx scan context
 * @param {string[][]} kept collects the paths that were removed
 * @returns {*} a copy
 */
export function removeTenantLeaves(node, type, ctx, kept) {
  const visit = (value, segments) => {
    if (Array.isArray(value)) {
      const out = [];
      for (let i = 0; i < value.length; i++) {
        const next = [...segments, String(i)];
        const item = isScalar(value[i])
          ? scalarLeaf(value[i], next)
          : visit(value[i], next);
        if (item === REMOVE) return REMOVE;
        out.push(item);
      }
      return out;
    }
    if (isObject(value)) {
      const out = {};
      for (const key of Object.keys(value)) {
        const next = [...segments, key];
        if (scanString(key, ctx).some((rule) => R2_RULES.includes(rule))) {
          kept.push([...segments, '*']);
          continue;
        }
        const item = visit(value[key], next);
        if (item === REMOVE) kept.push(next);
        else setOwn(out, key, item);
      }
      return out;
    }
    return scalarLeaf(value, segments);
  };
  const scalarLeaf = (value, segments) => {
    if (typeof value !== 'string') return value;
    const rules = scanString(value, ctx).filter((rule) =>
      R2_RULES.includes(rule)
    );
    const unallowed = rules.filter(
      (rule) => !findAllow(ctx.allow, type, segments, rule, value)
    );
    return unallowed.length > 0 ? REMOVE : value;
  };
  const result = visit(node, []);
  return result === REMOVE ? {} : result;
}

// ----------------------------------------------------------- the pipeline

/** The units (one settings object of one scope) of an extract folder. */
export function readExtract(dir, realms) {
  const units = new Map();
  for (const relative of listTree(dir)) {
    const parts = relative.split('/');
    if (parts[0] !== 'settings') continue;
    let unit;
    const name = parts[parts.length - 1];
    if (parts.length === 3 && parts[1] === 'global') {
      unit = { scope: 'global', type: name.replace(/\.json$/, '') };
    } else if (parts.length === 4 && parts[1] === 'realm') {
      unit = {
        scope: 'realm',
        realm: parts[2],
        type: name.replace(/\.json$/, ''),
      };
    } else {
      throw new ToolError('EXTRACT-LAYOUT', parts);
    }
    if (!name.endsWith('.json') || !/^[a-z0-9][a-z0-9-]*$/.test(unit.type)) {
      throw new ToolError('EXTRACT-LAYOUT', parts);
    }
    if (unit.scope === 'realm' && !realms.includes(unit.realm)) continue;
    units.set(unitKey(unit), { ...unit, object: readTreeJson(dir, relative) });
  }
  return units;
}

const KNOWN_TYPES = new Set(SETTINGS.map((spec) => spec.type));
const unitKey = (u) => `${u.scope}:${u.realm ?? ''}:${u.type}`;
const unitLabel = (u) => (u.realm ? `${u.type}@${u.realm}` : u.type);

/**
 * R1 to R7 over the units of the takes. Pure: no file system, no console.
 * @param {object} input take1, take2, other (Maps from readExtract; other may be undefined), realms, ctx (scan context), volatile (entries {type, path: string[]}), keep (type -> string[][])
 * @returns {{rows: {file: string, row: object, text: string, sha256: string}[], report: object, exit: number}}
 */
export function redact({
  take1,
  take2,
  other,
  realms,
  ctx,
  volatile = [],
  keep = {},
}) {
  const report = {
    schema: 1,
    tool: 'baseline-redact',
    dropped: {},
    kept: [],
    volatile: [],
    unstable: [],
    unusedVolatile: [],
    unusedKeep: [],
    absent: [],
    crossTenant: [],
    findings: [],
    allowUsed: [],
    files: {},
    rows: [],
  };
  const rows = [];
  const cleaned = new Map(); // unit key -> { unit, base, kept, pre }
  const usedVolatile = new Set();
  const usedKeep = new Set();

  for (const spec of SETTINGS) {
    for (const realm of spec.scope === 'realm' ? realms : [undefined]) {
      const unit = { type: spec.type, scope: spec.scope, realm };
      const key = unitKey(unit);
      const u1 = take1.get(key);
      const u2 = take2.get(key);
      if (!u1 && !u2) {
        report.absent.push({ ...unit });
        continue;
      }
      if (!u1 || !u2) {
        report.unstable.push({
          ...unit,
          path: [],
          reason: 'present in one take only',
        });
        continue;
      }
      const a1 = dropKeys(u1.object, report.dropped);
      const a2 = dropKeys(u2.object);
      // R5: what differs between the takes
      let pre = a1;
      for (const diff of diffLeaves(a1, a2)) {
        const named = volatile.findIndex(
          (entry) => entry.type === spec.type && covers(entry.path, diff)
        );
        if (named >= 0) {
          usedVolatile.add(named);
          report.volatile.push({ ...unit, path: diff });
          pre = removeAt(pre, diff);
        } else {
          report.unstable.push({
            ...unit,
            path: diff,
            reason: 'differs between the takes',
          });
        }
      }
      // customer-owned parts named by the maintainer
      const kept = [];
      let base = pre;
      (keep[spec.type] ?? []).forEach((segments, index) => {
        if (removeAt(base, segments) !== base) {
          base = removeAt(base, segments);
          kept.push(segments);
          usedKeep.add(`${spec.type}\u0000${index}`);
        }
      });
      // R2
      base = removeTenantLeaves(base, spec.type, ctx, kept);
      cleaned.set(key, { unit, base, kept, pre });
    }
  }

  // R4 and the rows
  const rowFor = (type, scope, object, keptPaths, realm) => {
    const keepList = [...new Set(keptPaths.map(fmtPath))].sort();
    const row = { type, scope, default: object, keep: keepList };
    if (realm) row.realm = realm;
    const file = `settings/${type}${realm ? `.${realm}` : ''}.json`;
    const text = stableJson(row);
    rows.push({
      file,
      row,
      text,
      sha256: crypto.createHash('sha256').update(text).digest('hex'),
    });
    for (const p of keepList)
      report.kept.push({ type, scope, realm, path: parsePath(p) });
  };
  for (const spec of SETTINGS) {
    if (spec.scope === 'global') {
      const c = cleaned.get(unitKey({ type: spec.type, scope: 'global' }));
      if (c) rowFor(spec.type, 'global', c.base, c.kept);
      continue;
    }
    const perRealm = realms
      .map((realm) =>
        cleaned.get(unitKey({ type: spec.type, scope: 'realm', realm }))
      )
      .filter(Boolean);
    if (perRealm.length === 0) continue;
    const tokenized = perRealm.map((c) => ({
      c,
      base: tokenizeRealm(c.base, c.unit.realm),
      kept: c.kept.map((p) => p.map((s) => tokenizeRealm(s, c.unit.realm))),
    }));
    const equal =
      perRealm.length === realms.length &&
      realms.length >= 2 &&
      tokenized.every(
        (t) => stableJson(t.base) === stableJson(tokenized[0].base)
      );
    if (equal) {
      rowFor(
        spec.type,
        'realm',
        tokenized[0].base,
        tokenized.flatMap((t) => t.kept)
      );
    } else {
      for (const c of perRealm)
        rowFor(spec.type, 'realm', c.base, c.kept, c.unit.realm);
    }
  }

  // R6: leaves that differ from the second tenant, before the removals of R2
  if (other) {
    for (const [key, c] of cleaned) {
      const o = other.get(key);
      if (!o) continue;
      const realm = c.unit.realm;
      const mine = realm ? tokenizeRealm(c.pre, realm) : c.pre;
      const theirs = dropKeys(o.object);
      const paths = diffLeaves(
        mine,
        realm ? tokenizeRealm(theirs, realm) : theirs
      );
      for (const p of paths) report.crossTenant.push({ ...c.unit, path: p });
    }
  }

  // R8 on the rows, as the leak scan reads them
  const exitFor = () => {
    if (report.findings.length > 0) return EXIT.LEAK;
    if (report.unstable.length > 0) return EXIT.UNSTABLE;
    return EXIT.OK;
  };
  const used = new Map();
  for (const item of rows) {
    const scanned = scanContent(item.file, item.text, ctx);
    for (const hit of scanned.hits) {
      report.findings.push({
        rule: hit.rule,
        file: hit.file.join('/'),
        path: hit.path ?? [],
      });
    }
    for (const [entry, count] of scanned.used)
      used.set(entry, (used.get(entry) || 0) + count);
    // a prefix, so that a scan does not take a digest for a key
    report.files[item.file] = `sha256:${item.sha256}`;
  }
  report.allowUsed = [...used].map(([entry, count]) => ({
    type: entry.type,
    path: entry.path,
    rules: entry.rules,
    count,
    reason: entry.reason,
  }));
  report.exit = exitFor();
  // what the maintainer named and the takes did not need
  report.unusedVolatile = volatile
    .filter((_, index) => !usedVolatile.has(index))
    .map((entry) => ({ type: entry.type, path: entry.path }));
  report.unusedKeep = Object.entries(keep).flatMap(([type, list]) =>
    list
      .map((segments, index) => ({ type, path: segments, index }))
      .filter((item) => !usedKeep.has(`${type}\u0000${item.index}`))
      .map(({ type: t, path: p }) => ({ type: t, path: p }))
  );
  // no row is written when a rule stops the run: the report does not list any either
  report.rows = report.exit === EXIT.OK ? rows.map((r) => r.file) : [];
  if (report.exit !== EXIT.OK) report.files = {};
  return {
    rows: report.exit === EXIT.OK ? rows : [],
    report,
    exit: report.exit,
  };
}

// ------------------------------------------------------------- the command

function loadVolatile(file) {
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ToolError('VOLATILE-READ', ['--volatile']);
  }
  if (
    !Array.isArray(entries) ||
    !entries.every(
      (e) => e && typeof e.type === 'string' && typeof e.path === 'string'
    )
  ) {
    throw new ToolError('VOLATILE-SHAPE', ['--volatile']);
  }
  return entries.map((e) => ({ type: e.type, path: parsePath(e.path) }));
}

function loadKeep(file) {
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ToolError('KEEP-READ', ['--keep']);
  }
  if (
    !isObject(entries) ||
    !Object.values(entries).every(
      (list) => Array.isArray(list) && list.every((p) => typeof p === 'string')
    )
  ) {
    throw new ToolError('KEEP-SHAPE', ['--keep']);
  }
  return Object.fromEntries(
    Object.entries(entries).map(([type, list]) => [type, list.map(parsePath)])
  );
}

const OPTIONS = {
  take1: { type: 'string' },
  take2: { type: 'string' },
  other: { type: 'string' },
  deny: { type: 'string' },
  out: { type: 'string' },
  report: { type: 'string' },
  realms: { type: 'string' },
  volatile: { type: 'string' },
  keep: { type: 'string' },
  allow: { type: 'string' },
  'platform-ids': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-redact.mjs --take1 <dir> --take2 <dir> [--other <dir>] --deny <file> --out <dir>
         [--report <name>] [--realms alpha,bravo] [--volatile <file>] [--keep <file>] [--allow <file>] [--platform-ids <file>]
exit: 0 done, 2 usage or unreadable input, 3 a rule stopped the run, 4 take 1 differs from take 2, 5 a take holds no settings object`;

const REALM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;

/**
 * The command line of the redact tool.
 * @param {string[]} argv the arguments after the script name
 * @param {{out: Function, err: Function}} io where lines go
 * @returns {number} the exit code
 */
export function main(argv, io = consoleIo) {
  return runTool('baseline-redact', io, (state) => {
    const args = parseCli(argv, OPTIONS);
    if (args.help) {
      io.out(USAGE);
      return EXIT.OK;
    }
    for (const name of ['take1', 'take2', 'deny', 'out']) {
      if (!args[name]) throw new ToolError('USAGE', [`--${name} is required`]);
    }
    const realms = [
      ...new Set(
        (args.realms ?? 'alpha,bravo').split(',').map((s) => s.trim())
      ),
    ].sort();
    if (!realms.every((r) => REALM_NAME.test(r)))
      throw new ToolError('USAGE', ['--realms']);
    const dir1 = realDir(args.take1, '--take1');
    const dir2 = realDir(args.take2, '--take2');
    const dirOther = args.other ? realDir(args.other, '--other') : undefined;
    const ctx = makeContext({
      deny: loadDeny(args.deny),
      platformIds: args['platform-ids']
        ? [...loadPlatformIds(args['platform-ids'])]
        : [],
      allow: args.allow ? loadAllow(args.allow) : [],
    });
    state.ctx = ctx;
    const volatile = args.volatile ? loadVolatile(args.volatile) : [];
    const keep = args.keep ? loadKeep(args.keep) : {};
    const take1 = readExtract(dir1, realms);
    const take2 = readExtract(dir2, realms);
    const other = dirOther ? readExtract(dirOther, realms) : undefined;
    // a folder that holds no settings object of a known type is not a take
    for (const [take, option] of [
      [take1, '--take1'],
      [take2, '--take2'],
      [other, '--other'],
    ]) {
      if (take && ![...take.values()].some((u) => KNOWN_TYPES.has(u.type))) {
        throw new ToolError('EMPTY-TAKE', [option], EXIT.EMPTY);
      }
    }
    // the name of the report is judged before anything is created: it stays inside
    // --out, it is a plain name, and it is not a place of the rows (the report is private)
    const outAbs = path.resolve(args.out);
    const reportAbs = path.resolve(outAbs, args.report ?? 'redact-report.json');
    if (!reportAbs.startsWith(outAbs + path.sep)) {
      throw new ToolError('REPORT-OUTSIDE-OUT', ['--report']);
    }
    const reportSegments = path.relative(outAbs, reportAbs).split(path.sep);
    if (
      !reportSegments.every(isSafeSegment) ||
      reportSegments[0] === 'settings'
    ) {
      throw new ToolError('REPORT-NAME', ['--report']);
    }
    const outReal = prepareOut(args.out, [
      dir1,
      dir2,
      ...(dirOther ? [dirOther] : []),
    ]);
    const result = redact({
      take1,
      take2,
      other,
      realms,
      ctx,
      volatile,
      keep,
    });
    const { report } = result;
    const maskPath = (segments) =>
      fmtPath(segments.map((s) => maskSegment(s, ctx)));
    const printable = (list) =>
      list.map((item) => ({ ...item, path: maskPath(item.path ?? []) }));
    const fileReport = {
      ...report,
      kept: printable(report.kept),
      volatile: printable(report.volatile),
      unstable: printable(report.unstable),
      crossTenant: printable(report.crossTenant),
      unusedVolatile: printable(report.unusedVolatile),
      unusedKeep: printable(report.unusedKeep),
      findings: report.findings.map((f) => ({
        ...f,
        file: f.file
          .split('/')
          .map((s) => maskSegment(s, ctx))
          .join('/'),
        path: maskPath(f.path),
      })),
      allowUsed: report.allowUsed.map((a) => ({ ...a, path: fmtPath(a.path) })),
    };
    if (result.exit === EXIT.OK) {
      for (const item of result.rows)
        writeOut(outReal, item.file.split('/'), item.text);
    }
    writeOut(outReal, reportSegments, stableJson(fileReport));

    for (const f of fileReport.findings)
      io.out(`FINDING ${f.rule} ${f.file} ${f.path}`.trimEnd());
    for (const u of fileReport.unstable) {
      io.out(`UNSTABLE ${unitLabel(u)} ${u.path || u.reason}`.trimEnd());
    }
    for (const u of fileReport.unusedKeep) {
      io.out(`NOTE --keep entry matched nothing: ${u.type} ${u.path}`);
    }
    for (const u of fileReport.unusedVolatile) {
      io.out(`NOTE --volatile entry matched nothing: ${u.type} ${u.path}`);
    }
    const outcome =
      result.exit === EXIT.OK
        ? `${report.rows.length} rows written`
        : `stopped, 0 rows written`;
    io.out(
      `redact: ${outcome}, ${report.kept.length} kept, ${report.volatile.length} volatile, ` +
        `${report.unstable.length} unstable, ${report.findings.length} findings, ` +
        `${report.crossTenant.length} differ from the other tenant, ${report.absent.length} units absent; exit ${result.exit}`
    );
    return result.exit;
  });
}

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
