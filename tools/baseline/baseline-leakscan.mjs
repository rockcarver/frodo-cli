#!/usr/bin/env node
// Fail-closed leak scan of a folder of data files, and the shared base of the
// other three tools in this folder (patterns, platform-field allow-list, safe
// file access, stable JSON). See README.md in this folder.
//
//   node tools/baseline/baseline-leakscan.mjs --in <dir> --deny <file>
//        [--allow <file>] [--platform-ids <file>] [--patterns-only]
//
// It reads every file below --in and nothing else (plus the files named by
// --deny, --allow and --platform-ids), and writes nothing. One finding is
// enough to fail.
//
// Exit status: 0 clean, 2 bad command line or unreadable input, 3 a finding.
//
// A message of this tool never contains a value from the data it reads: only
// the rule that fired and where (a file path, a JSON path or a line number).
// A path segment that itself trips a rule is printed as <masked>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const EXIT = { OK: 0, USAGE: 2, LEAK: 3, UNSTABLE: 4 };

/** An error that can be printed: a rule id and where, never a value. */
export class ToolError extends Error {
  constructor(rule, where = [], exit = EXIT.USAGE) {
    super(rule);
    this.rule = rule;
    this.where = Array.isArray(where) ? where : [String(where)];
    this.exit = exit;
  }
}

export const consoleIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

/**
 * Runs `body(state)` and turns whatever it throws into one line and an exit
 * code. The message of an unexpected error is NEVER printed: a JSON parser
 * quotes the text it choked on.
 * @param {string} tool name shown before the message
 * @param {{out: Function, err: Function}} io where lines go
 * @param {(state: {ctx: object|null}) => number} body does the work, returns the exit code
 * @returns {number} the exit code
 */
export function runTool(tool, io, body) {
  const state = { ctx: null };
  try {
    return body(state);
  } catch (error) {
    if (error instanceof ToolError) {
      const where = error.where.length
        ? ` ${error.where.map((s) => maskSegment(s, state.ctx)).join('/')}`
        : '';
      io.err(`${tool}: ${error.rule}${where}`);
      return error.exit;
    }
    io.err(`${tool}: INTERNAL ${error && error.code ? error.code : 'error'}`);
    return EXIT.USAGE;
  }
}

/** Command line parsing; an error names no value of the command line. */
export function parseCli(argv, options) {
  try {
    const { values } = parseArgs({
      args: argv,
      options,
      allowPositionals: false,
      strict: true,
    });
    return values;
  } catch {
    throw new ToolError('USAGE', ['bad command line']);
  }
}

// ---------------------------------------------------------------- paths

/** `a.b.0` form of a list of segments; a dot or a backslash inside one is escaped. */
export function fmtPath(segments) {
  return segments
    .map((s) => String(s).replaceAll('\\', '\\\\').replaceAll('.', '\\.'))
    .join('.');
}

/** The inverse of fmtPath. */
export function parsePath(text) {
  const segments = [];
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

// -------------------------------------------------------------- patterns

/** A key that must hold nothing but a placeholder (R3). */
export const SECRET_KEY =
  /password|secret|passphrase|privatekey|jwk|token|credential|apikey/i;

/** True for a key that looks like a secret: api_key, API-KEY and apiKey all count. */
export const isSecretKey = (key) => SECRET_KEY.test(key.replace(/[-_\s]/g, ''));

/** A whole string that is a placeholder such as &{esv.name|default} or ${NAME}. */
export const PLACEHOLDER = /^[&$]\{[^{}\r\n]*\}$/;

/** Rules a platform-field entry may exempt. The others (JWT, PEM, CERT, DENY) never. */
export const EXEMPTABLE = ['HOST', 'EMAIL', 'UUID', 'IPV4', 'SECRET-KEY'];

/** Rules R2 removes from a default (a tenant-specific leaf). */
export const R2_RULES = ['HOST', 'EMAIL', 'UUID', 'IPV4', 'CERT'];

/** Rules that stop a run at once: the value is not removable data. */
export const HARD_RULES = ['JWT', 'PEM', 'DENY'];

const RULE_ORDER = [
  'JWT',
  'PEM',
  'CERT',
  'DENY',
  'HOST',
  'EMAIL',
  'UUID',
  'IPV4',
];
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}/;
const PEM_RE = /-----BEGIN ([A-Z0-9 ]+)-----/g;
const HOST_RES = [
  /forgeblocks\.com/i,
  /\.id\.forgerock\.io/i,
  /\bpingone\.[a-z]{2,}/i,
];
const EMAIL_RE =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const UUID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const IPV4_RE = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d)/g;
/** Addresses that name no tenant. */
const IPV4_PLATFORM = new Set(['0.0.0.0', '127.0.0.1']);

export const EMPTY_CONTEXT = Object.freeze({
  deny: [],
  platformIds: new Set(),
  allow: [],
});

/**
 * The rules that a string trips, in a fixed order.
 * @param {string} text a leaf value, a key or a path segment
 * @param {{deny: string[], platformIds: Set<string>}} ctx the denylist (lower case) and the platform UUIDs (lower case)
 * @returns {string[]} rule ids: JWT, PEM, CERT, DENY, HOST, EMAIL, UUID, IPV4
 */
export function scanString(text, ctx = EMPTY_CONTEXT) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const found = new Set();
  if (JWT_RE.test(text)) found.add('JWT');
  for (const match of text.matchAll(PEM_RE)) {
    found.add(/CERTIFICATE/.test(match[1]) ? 'CERT' : 'PEM');
  }
  if (HOST_RES.some((re) => re.test(text))) {
    found.add('HOST');
  }
  if (EMAIL_RE.test(text)) found.add('EMAIL');
  for (const match of text.matchAll(UUID_RE)) {
    if (!ctx.platformIds.has(match[0].toLowerCase())) {
      found.add('UUID');
      break;
    }
  }
  for (const match of text.matchAll(IPV4_RE)) {
    const octets = match[0].split('.').map(Number);
    if (octets.every((n) => n <= 255) && !IPV4_PLATFORM.has(match[0])) {
      found.add('IPV4');
      break;
    }
  }
  if (ctx.deny.length > 0) {
    const lower = text.toLowerCase();
    if (ctx.deny.some((entry) => lower.includes(entry))) found.add('DENY');
  }
  return RULE_ORDER.filter((rule) => found.has(rule));
}

/** A path segment that trips no rule is printed as it is; one that does is hidden. */
export function maskSegment(segment, ctx) {
  const text = String(segment);
  return scanString(text, ctx || EMPTY_CONTEXT).length > 0 ? '<masked>' : text;
}

// ------------------------------------------------- platform-field allow-list

/**
 * The shape a value must have for an allow-list entry to apply. An entry never
 * exempts a field whatever it holds: it exempts it while the value looks like
 * the platform default and nothing else.
 */
export const VALUE_SHAPES = {
  placeholder: (v) => typeof v === 'string' && PLACEHOLDER.test(v),
  'cluster-url': (v) =>
    typeof v === 'string' &&
    /^https?:\/\/[a-z][a-z0-9-]*(?::\d{1,5})?(?:\/[A-Za-z0-9._~%/-]*)?$/.test(
      v
    ),
  'attribute-name': (v) =>
    typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(v),
  identifier: (v) =>
    typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(v),
  number: (v) => typeof v === 'number' && Number.isFinite(v),
};

/**
 * Platform fields whose key or value looks like a secret or like tenant data
 * although it is a platform default. Each entry: the settings type (the file
 * stem of a row), the key path below `default` (a `*` segment matches any one
 * key), the rules it exempts, the shape the value must have, and why. The
 * list holds key paths and shapes only, never a value of a tenant.
 */
export const PLATFORM_FIELD_ALLOW = [
  {
    type: 'email-provider',
    path: ['auth', 'username'],
    rules: ['EMAIL'],
    value: 'placeholder',
    reason:
      'a placeholder whose default text is a platform address, not a person',
  },
  {
    type: 'idm-authentication',
    path: ['rsFilter', 'tokenIntrospectUrl'],
    rules: ['SECRET-KEY'],
    value: 'cluster-url',
    reason:
      'the address of the platform introspection endpoint on an internal one-label host, not a credential',
  },
  {
    type: 'password-policy',
    path: ['passwordAttribute'],
    rules: ['SECRET-KEY'],
    value: 'attribute-name',
    reason: 'the name of a user attribute, not a password',
  },
];

/** Reads extra allow-list entries from a JSON file (same shape as the built-in ones, `path` as a.b.c). */
export function loadAllow(file) {
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ToolError('ALLOW-READ', ['--allow']);
  }
  if (!Array.isArray(entries)) throw new ToolError('ALLOW-SHAPE', ['--allow']);
  return entries.map((entry, index) => {
    const where = ['--allow', `entry ${index}`];
    if (
      !entry ||
      typeof entry.type !== 'string' ||
      typeof entry.path !== 'string' ||
      !Array.isArray(entry.rules) ||
      entry.rules.length === 0 ||
      typeof entry.reason !== 'string' ||
      entry.reason.trim() === ''
    ) {
      throw new ToolError('ALLOW-SHAPE', where);
    }
    if (!entry.rules.every((rule) => EXEMPTABLE.includes(rule))) {
      throw new ToolError('ALLOW-RULE', where);
    }
    if (!Object.hasOwn(VALUE_SHAPES, entry.value)) {
      throw new ToolError('ALLOW-VALUE', where);
    }
    return {
      type: entry.type,
      path: parsePath(entry.path),
      rules: entry.rules,
      value: entry.value,
      reason: entry.reason,
    };
  });
}

function pathCovers(entryPath, segments) {
  return (
    entryPath.length <= segments.length &&
    entryPath.every((s, i) => s === '*' || s === segments[i])
  );
}

/**
 * The allow-list entry that exempts `rule` for this leaf, or undefined.
 * @param {object[]} allow entries (built-in plus --allow)
 * @param {string} type settings type of the file
 * @param {string[]} segments key path below `default`
 * @param {string} rule rule id
 * @param {*} value the leaf value
 */
export function findAllow(allow, type, segments, rule, value) {
  if (!EXEMPTABLE.includes(rule)) return undefined;
  return allow.find(
    (entry) =>
      (entry.type === type || entry.type === '*') &&
      entry.rules.includes(rule) &&
      pathCovers(entry.path, segments) &&
      VALUE_SHAPES[entry.value](value)
  );
}

// ---------------------------------------------------------- input files

/**
 * Reads the denylist: one string per line, blank lines and lines that start
 * with # ignored. A string of fewer than four characters is refused, because
 * it would match almost everything.
 */
export function loadDeny(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new ToolError('DENY-READ', ['--deny']);
  }
  const deny = new Set();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    if (line.length < 4) {
      throw new ToolError('DENY-SHORT', ['--deny', `line ${index + 1}`]);
    }
    deny.add(line.toLowerCase());
  });
  return [...deny].sort();
}

/** Reads a JSON array of platform UUIDs. */
export function loadPlatformIds(file) {
  let ids;
  try {
    ids = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ToolError('PLATFORM-IDS-READ', ['--platform-ids']);
  }
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    throw new ToolError('PLATFORM-IDS-SHAPE', ['--platform-ids']);
  }
  return new Set(ids.map((id) => id.toLowerCase()));
}

/** Builds the scan context from the loaded inputs. */
export function makeContext({ deny = [], platformIds = [], allow = [] } = {}) {
  return {
    deny: deny.map((s) => s.toLowerCase()),
    platformIds: new Set([...platformIds].map((s) => s.toLowerCase())),
    allow: [...PLATFORM_FIELD_ALLOW, ...allow],
  };
}

// ----------------------------------------------------------- file access

const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** The real path of an input folder named by an option; it must be a folder. */
export function realDir(dir, option) {
  try {
    const real = fs.realpathSync(path.resolve(dir));
    if (fs.statSync(real).isDirectory()) return real;
  } catch {
    // fall through: the message names the option, never the path given
  }
  throw new ToolError('NOT-A-FOLDER', [option]);
}

/**
 * Every regular file below `root`, as relative paths with `/`, sorted. A
 * symbolic link or anything that is not a file or a folder is refused: the
 * tools never follow a link out of the folder they were given.
 */
export function listTree(root) {
  const files = [];
  const visit = (relative) => {
    const entries = fs
      .readdirSync(path.join(root, ...relative), { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const next = [...relative, entry.name];
      if (entry.isSymbolicLink()) throw new ToolError('SYMLINK', next);
      if (entry.isDirectory()) visit(next);
      else if (entry.isFile()) files.push(next.join('/'));
      else throw new ToolError('NOT-A-FILE', next);
    }
  };
  visit([]);
  return files;
}

/** The bytes of one file of a listed tree, as text; a file that is not UTF-8 text is refused. */
export function readTreeText(root, relative) {
  const file = path.join(root, ...relative.split('/'));
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new ToolError('NOT-A-FILE', relative.split('/'));
  if (stat.size > MAX_FILE_BYTES) {
    throw new ToolError('TOO-BIG', relative.split('/'));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      fs.readFileSync(file)
    );
  } catch {
    throw new ToolError('NOT-TEXT', relative.split('/'));
  }
}

/** Reads and parses one JSON file inside an input tree; a failure names the file, never the text. */
export function readTreeJson(root, relative) {
  const text = readTreeText(root, relative);
  try {
    return JSON.parse(text);
  } catch {
    throw new ToolError('JSON-PARSE', relative.split('/'));
  }
}

/** The real path a folder will have, also when it does not exist yet. */
function futureRealPath(target) {
  const rest = [];
  let current = target;
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) throw new ToolError('OUT-PATH', ['--out']);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Makes the output folder: it must not exist or be empty, and must not lie
 * inside an input folder or contain one. Nothing is created before the
 * checks pass.
 * @returns {string} the real path of the output folder
 */
export function prepareOut(outArg, inputs) {
  const target = path.resolve(outArg);
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch {
    stat = undefined;
  }
  if (stat) {
    if (!stat.isDirectory()) throw new ToolError('OUT-NOT-A-FOLDER', ['--out']);
    if (fs.readdirSync(target).length > 0) {
      throw new ToolError('OUT-NOT-EMPTY', ['--out']);
    }
  }
  const real = futureRealPath(target);
  for (const input of inputs) {
    if (
      real === input ||
      real.startsWith(input + path.sep) ||
      input.startsWith(real + path.sep)
    ) {
      throw new ToolError('OUT-OVERLAPS-IN', ['--out']);
    }
  }
  if (!stat) fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  return fs.realpathSync(target);
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;

/** Writes one new file below the output folder; the path is built from names the tool chose. */
export function writeOut(outReal, segments, text) {
  if (!segments.every((s) => SAFE_SEGMENT.test(s) && !s.includes('..'))) {
    throw new ToolError('OUT-NAME', ['--out']);
  }
  const file = path.join(outReal, ...segments);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
}

// ------------------------------------------------------------ stable JSON

/** Copies a value with the keys of every object in sorted order. */
export function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])])
    );
  }
  return value;
}

/** R7: sorted keys, two spaces, a final newline. */
export function stableJson(value) {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

// ------------------------------------------------------------- scanning

const hitKey = (hit) =>
  `${hit.rule}|${hit.file.join('/')}|${(hit.path || []).join('\u0000')}|${hit.line ?? ''}`;

/**
 * Scans one parsed JSON value.
 * @param {*} value the parsed value
 * @param {object} options ctx; type (settings type for the allow-list); secretCheck (R3); allowRoot: where the allow-list paths start, [] when the value is the settings object itself, ['default'] when it is a row, false for no exemption at all
 * @param {string[]} file path of the file (for the hits)
 * @param {object[]} hits collects findings
 * @param {Map<object, number>} used collects the allow-list entries that exempted something
 */
export function scanJsonValue(value, options, file, hits, used) {
  const { ctx, type, secretCheck, allowRoot } = options;
  const add = (rule, segments) =>
    hits.push({ rule, file, path: segments.slice() });
  const relative = (segments) =>
    allowRoot &&
    allowRoot.length <= segments.length &&
    allowRoot.every((s, i) => s === segments[i])
      ? segments.slice(allowRoot.length)
      : null;
  const exempt = (rule, segments, leaf) => {
    const rel = relative(segments);
    if (!rel) return false;
    const entry = findAllow(ctx.allow, type, rel, rule, leaf);
    if (!entry) return false;
    used.set(entry, (used.get(entry) || 0) + 1);
    return true;
  };
  const visit = (node, segments, inSecret) => {
    if (node !== null && typeof node === 'object') {
      if (Array.isArray(node)) {
        node.forEach((item, index) =>
          visit(item, [...segments, String(index)], inSecret)
        );
        return;
      }
      for (const key of Object.keys(node)) {
        const next = [...segments, key];
        for (const rule of scanString(key, ctx)) add(rule, next);
        visit(node[key], next, inSecret || isSecretKey(key));
      }
      return;
    }
    const text =
      typeof node === 'string'
        ? node
        : typeof node === 'number'
          ? String(node)
          : null;
    if (text !== null) {
      for (const rule of scanString(text, ctx)) {
        if (!exempt(rule, segments, node)) add(rule, segments);
      }
    }
    if (secretCheck && inSecret) {
      const harmless =
        node === null ||
        typeof node === 'boolean' ||
        node === '' ||
        (typeof node === 'string' && PLACEHOLDER.test(node));
      if (!harmless && !exempt('SECRET-KEY', segments, node)) {
        add('SECRET-KEY', segments);
      }
    }
  };
  visit(value, [], false);
}

/** The settings type of a data file: the part of its name before the first dot. */
export function settingsTypeOf(relative) {
  const name = relative.split('/').pop();
  return name.split('.')[0];
}

/**
 * Scans the text of one file of a data folder.
 * @param {string} relative path below the folder, with `/`
 * @param {string} text the file's text
 * @param {object} ctx scan context (makeContext)
 * @param {{settingsDir?: string}} options folder name whose JSON files are rows of defaults (R3 applies there)
 * @returns {{hits: object[], used: Map<object, number>}}
 */
export function scanContent(relative, text, ctx, options = {}) {
  const settingsDir = options.settingsDir ?? 'settings';
  const file = relative.split('/');
  const hits = [];
  const used = new Map();
  for (const segment of file) {
    for (const rule of scanString(segment, ctx)) {
      hits.push({ rule, file, path: undefined, name: true });
    }
  }
  if (relative.endsWith('.json')) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      hits.push({ rule: 'UNPARSEABLE', file });
      return { hits, used };
    }
    const isRow = file.slice(0, -1).includes(settingsDir);
    scanJsonValue(
      parsed,
      {
        ctx,
        type: isRow ? settingsTypeOf(relative) : '',
        secretCheck: isRow,
        allowRoot: isRow ? ['default'] : false,
      },
      file,
      hits,
      used
    );
    return { hits: dedupe(hits), used };
  }
  text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of scanString(line, ctx)) {
      hits.push({ rule, file, line: index + 1 });
    }
  });
  return { hits: dedupe(hits), used };
}

function dedupe(hits) {
  const seen = new Set();
  return hits.filter((hit) => {
    const key = hitKey(hit);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One line of output for a finding: the rule and where, no value. */
export function describeHit(hit, ctx) {
  const mask = (segments) => segments.map((s) => maskSegment(s, ctx));
  const where = hit.line
    ? `${mask(hit.file).join('/')} line ${hit.line}`
    : hit.path
      ? `${mask(hit.file).join('/')} ${fmtPath(mask(hit.path))}`
      : mask(hit.file).join('/');
  return `LEAK ${hit.rule} ${where}`;
}

/**
 * Scans every file of a folder.
 * @param {string} root real path of the folder
 * @param {object} ctx scan context
 * @param {{settingsDir?: string}} options see scanContent
 * @returns {{files: number, hits: object[], used: Map<object, number>}}
 */
export function scanTree(root, ctx, options = {}) {
  const files = listTree(root);
  const hits = [];
  const used = new Map();
  for (const relative of files) {
    let text;
    try {
      text = readTreeText(root, relative);
    } catch (error) {
      if (error instanceof ToolError && error.rule === 'NOT-TEXT') {
        hits.push({ rule: 'NOT-TEXT', file: relative.split('/') });
        continue;
      }
      throw error;
    }
    const result = scanContent(relative, text, ctx, options);
    hits.push(...result.hits);
    for (const [entry, count] of result.used) {
      used.set(entry, (used.get(entry) || 0) + count);
    }
  }
  return { files: files.length, hits, used };
}

const MAX_PRINTED = 200;

const OPTIONS = {
  in: { type: 'string' },
  deny: { type: 'string' },
  allow: { type: 'string' },
  'platform-ids': { type: 'string' },
  'patterns-only': { type: 'boolean' },
  'settings-dir': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-leakscan.mjs --in <dir> --deny <file> [--allow <file>] [--platform-ids <file>] [--settings-dir <name>]
       baseline-leakscan.mjs --in <dir> --patterns-only      (no denylist: weaker, say so in your notes)
exit: 0 clean, 2 usage or unreadable input, 3 a finding`;

/**
 * The command line of the leak scan.
 * @param {string[]} argv the arguments after the script name
 * @param {{out: Function, err: Function}} io where lines go
 * @returns {number} the exit code
 */
export function main(argv, io = consoleIo) {
  return runTool('baseline-leakscan', io, (state) => {
    const args = parseCli(argv, OPTIONS);
    if (args.help) {
      io.out(USAGE);
      return EXIT.OK;
    }
    if (!args.in) throw new ToolError('USAGE', ['--in is required']);
    if (!args.deny && !args['patterns-only']) {
      throw new ToolError('USAGE', ['--deny is required']);
    }
    const root = realDir(args.in, '--in');
    const deny = args.deny ? loadDeny(args.deny) : [];
    const allow = args.allow ? loadAllow(args.allow) : [];
    const platformIds = new Set();
    if (args['platform-ids']) {
      for (const id of loadPlatformIds(args['platform-ids'])) {
        platformIds.add(id);
      }
    }
    // the data folder may name its own platform UUIDs
    if (fs.existsSync(path.join(root, 'manifest.json'))) {
      let manifest;
      try {
        manifest = readTreeJson(root, 'manifest.json');
      } catch {
        manifest = undefined; // reported as UNPARSEABLE by the scan
      }
      if (manifest && Array.isArray(manifest.platformIds)) {
        for (const id of manifest.platformIds) {
          if (typeof id === 'string') platformIds.add(id.toLowerCase());
        }
      }
    }
    const ctx = makeContext({ deny, platformIds: [...platformIds], allow });
    state.ctx = ctx;
    const { files, hits, used } = scanTree(root, ctx, {
      settingsDir: args['settings-dir'],
    });
    if (args['patterns-only']) {
      io.out('NOTE denylist not used (--patterns-only)');
    }
    hits.slice(0, MAX_PRINTED).forEach((hit) => io.out(describeHit(hit, ctx)));
    if (hits.length > MAX_PRINTED) {
      io.out(`... ${hits.length - MAX_PRINTED} more`);
    }
    for (const [entry, count] of used) {
      io.out(
        `NOTE allow-list: ${entry.type} ${fmtPath(entry.path)} x${count} (${entry.rules.join(',')}): ${entry.reason}`
      );
    }
    io.out(`leakscan: ${files} files, ${hits.length} findings`);
    return hits.length === 0 ? EXIT.OK : EXIT.LEAK;
  });
}

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
