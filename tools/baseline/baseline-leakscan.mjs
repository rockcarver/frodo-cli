#!/usr/bin/env node
// Fail-closed leak scan of a folder of data files, and the shared base of the
// other three tools in this folder (patterns, platform-field allow-list, safe
// file access, stable JSON). See README.md in this folder.
//
//   node tools/baseline/baseline-leakscan.mjs --in <dir> --deny <file>
//        [--allow <file>] [--platform-ids <file>] [--patterns-only] [--lists-only]
//
// It reads every file below --in and nothing else (plus the files named by
// --deny, --allow and --platform-ids), and writes nothing. One finding is
// enough to fail.
//
// Exit status: 0 clean, 2 bad command line or unreadable input, 3 a finding,
// 5 nothing to check: a folder without a file, or without a row of defaults
// (a JSON file below a folder named settings, where the rule for a key that
// looks like a secret applies) unless --lists-only says that the folder holds
// lists and no rows. Whenever that rule had no row to read, a line that starts
// with NOTE says so; where there is a row, it is applied whatever the options.
//
// A message of this tool never contains a value from the data it reads: only
// the rule that fired and where (a file path, a JSON path or a line number).
// A path segment that itself trips a rule is printed as <masked>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/**
 * 0 done; 2 usage or unusable input; 3 a rule stopped the run; 4 the takes differ;
 * 5 the input holds nothing the tool knows (no file, no object): a wrong folder.
 */
export const EXIT = { OK: 0, USAGE: 2, LEAK: 3, UNSTABLE: 4, EMPTY: 5 };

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

/** A key that must hold nothing but a reference (R3). */
export const SECRET_KEY =
  /password|passwd|secret|passphrase|privatekey|jwk|token|credential|apikey|sharedkey|signingkey|encryptionkey|pwd|pem/i;

/**
 * The names that end in `key` and are no secret: a public key, the name of a
 * key, a flag. Exactly these names, as they stand in the repository's own
 * public fixtures (lower case, without `_`, `-` and `.`), and nothing that
 * merely contains one of the words: `publicAccessKey` is a secret. (A name
 * with `key` in the middle, such as keyAlias, is no match to begin with.)
 */
const KEY_NOT_SECRET = new Set([
  'primarykey',
  'publickey',
  'clientjwtpublickey',
  'authenticationidkey',
  'sessiondatakey',
  'sharedstatekey',
  'requiresresidentkey',
]);

/**
 * Names that are a secret when they are the whole key (as a part of a longer
 * name they are common words: `pin` is in `pinned`). Lower case, without `_`,
 * `-` and `.`.
 */
const SECRET_KEY_EXACT = new Set([
  'authorization',
  'connectionstring',
  'dsn',
  'psk',
  'sas',
  'pass',
  'pin',
  'salt',
  'otp',
  'bearer',
  'sessionid',
  'sid',
]);

/**
 * True for a key that looks like a secret: api_key, api.key, API-KEY and apiKey
 * all count, so does a name that ends in `key` (accessKey, masterKey, and a key
 * that is just `key`) unless it is one of the known non-secret ones, and so does
 * a name from the short list of whole names (authorization, connectionString).
 */
export const isSecretKey = (key) => {
  const folded = key.replace(/[-_.\s]/g, '').toLowerCase();
  return (
    SECRET_KEY.test(folded) ||
    SECRET_KEY_EXACT.has(folded) ||
    (folded.endsWith('key') && !KEY_NOT_SECRET.has(folded))
  );
};

/** A whole string that is a placeholder, with or without a default: &{esv.name|text} or ${NAME}. */
export const PLACEHOLDER = /^[&$]\{[^{}\r\n]*\}$/;

/**
 * A whole string that is a reference and nothing else: &{esv.name} or ${NAME}.
 * A reference with a default (&{esv.name|text}) is not one, because the default
 * is in the clear.
 */
export const REFERENCE = /^[&$]\{[A-Za-z0-9._-]+\}$/;

/** Rules a platform-field entry may exempt. The others (JWT, PEM, CERT, DENY) never. */
export const EXEMPTABLE = [
  'HOST',
  'EMAIL',
  'UUID',
  'IPV4',
  'BLOB',
  'SECRET-KEY',
];

/** Rules R2 removes from a default (a tenant-specific leaf). */
export const R2_RULES = ['HOST', 'EMAIL', 'UUID', 'IPV4', 'CERT', 'BLOB'];

/** Rules that stop a run at once: the value is not removable data. */
export const HARD_RULES = ['JWT', 'PEM', 'DENY', 'URL-PASSWORD'];

const RULE_ORDER = [
  'JWT',
  'PEM',
  'CERT',
  'DENY',
  'URL-PASSWORD',
  'HOST',
  'EMAIL',
  'UUID',
  'IPV4',
  'BLOB',
];
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}/;
const PEM_RE = /-----BEGIN ([A-Z0-9 ]+)-----/g;
const HOST_RES = [
  /forgeblocks\.com/i,
  /\.id\.forgerock\.io/i,
  /\bpingone\.[a-z]{2,}/i,
];
const UUID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const IPV4_RE = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?!\d)/g;
// a name and a port: directory.internal:389 (the last label starts with a letter)
const HOST_PORT_RE =
  /(?<![A-Za-z0-9._-])[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z][A-Za-z0-9-]{0,62}:\d{2,5}(?![\dA-Za-z.-])/g;
const HEX_BLOB_RE = /^[0-9a-fA-F]{32,}$/;
const HEX_BYTES_BLOB_RE = /^[0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){15,}$/;
const BASE64_BLOB_RE = /^[A-Za-z0-9+/_-]{40,}={0,2}$/;
const BLOB_MIN_ENTROPY = 4.4;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;

/** The schemes of a URL whose host is a tenant's unless it is a platform constant. */
/** Addresses that name no tenant. */
const IPV4_PLATFORM = new Set(['0.0.0.0', '127.0.0.1']);

const URL_HOST_SCHEMES = new Set([
  'http',
  'https',
  'ldap',
  'ldaps',
  'ws',
  'wss',
]);

/**
 * Hosts that the platform itself uses in the values of the public fixtures
 * (the internal names of its own services): the host of an absolute URL or of
 * a host and port is no tenant when it is one of these, exactly.
 */
export const PLATFORM_HOSTS = new Set(['localhost']);

/** Zero-width characters and the soft hyphen: a text that hides a name in them is read without them. */
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;

/**
 * The form in which a text is matched: compatibility-normalised (full-width
 * letters become plain ones, an accent has one spelling) and without the
 * characters that cannot be seen.
 */
export const normalise = (text) =>
  text.normalize('NFKC').replace(INVISIBLE, '');

const isLetter = (code) =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isAlnum = (code) => isLetter(code) || (code >= 48 && code <= 57);
const isSpace = (code) =>
  code === 32 ||
  (code >= 9 && code <= 13) ||
  code === 0xa0 ||
  code === 0x2028 ||
  code === 0x2029;

/**
 * True when the text holds an e-mail address: a name of 1 to 64 usual
 * characters, an at sign and a domain of at least two labels that ends in a
 * label of two or more letters. A linear scan: each at sign is looked at once,
 * with at most 64 characters before it and 255 after it.
 */
function hasEmail(text) {
  let at = text.indexOf('@');
  while (at !== -1) {
    const before = text.charCodeAt(at - 1);
    const local =
      at > 0 &&
      (isAlnum(before) ||
        before === 46 ||
        before === 95 ||
        before === 37 ||
        before === 43 ||
        before === 45);
    if (local) {
      let end = at + 1;
      while (end < text.length && end - at <= 255) {
        const code = text.charCodeAt(end);
        if (!(isAlnum(code) || code === 46 || code === 45)) break;
        end++;
      }
      const labels = text.slice(at + 1, end).split('.');
      const plain = (label) => label.length > 0;
      if (labels.length >= 2 && plain(labels[0])) {
        for (let i = 1; i < labels.length; i++) {
          if (!plain(labels[i])) break;
          if (
            labels[i].length >= 2 &&
            isLetter(labels[i].charCodeAt(0)) &&
            isLetter(labels[i].charCodeAt(1))
          ) {
            return true;
          }
        }
      }
    }
    at = text.indexOf('@', at + 1);
  }
  return false;
}

/**
 * Every place of a text where `://` stands behind a scheme: the scheme
 * (lower case, at most 32 characters of the usual ones) and the index of the
 * character after `://`.
 */
function urlStarts(text) {
  const found = [];
  let at = text.indexOf('://');
  while (at !== -1) {
    let from = at;
    while (from > 0 && at - from < 32) {
      const code = text.charCodeAt(from - 1);
      if (!(isAlnum(code) || code === 43 || code === 46 || code === 45)) break;
      from--;
    }
    const scheme = text.slice(from, at);
    if (/[A-Za-z]/.test(scheme)) {
      found.push({
        scheme: scheme.toLowerCase().replace(/^[^a-z]+/, ''),
        start: at + 3,
      });
    }
    at = text.indexOf('://', at + 3);
  }
  return found;
}

/** True when a URL has a user and a password in front of its host (a reference in the password place is none). */
function hasUrlPassword(text) {
  for (const { start } of urlStarts(text)) {
    let k = start;
    while (k < text.length) {
      const code = text.charCodeAt(k);
      if (isSpace(code) || code === 47 || code === 58 || code === 64) break;
      k++;
    }
    if (k === start || text[k] !== ':') continue;
    const password = k + 1;
    if (/^[&$]\{/.test(text.slice(password, password + 2))) continue;
    let m = password;
    while (m < text.length) {
      const code = text.charCodeAt(m);
      if (isSpace(code) || code === 47 || code === 64) break;
      m++;
    }
    if (m > password && text[m] === '@') return true;
  }
  return false;
}

/**
 * True when the text holds an absolute http, https, ldap, ldaps, ws or wss URL
 * whose host is not a platform constant (a host that starts with a reference
 * such as &{fqdn} is none), or a name with a port such as directory.internal:389.
 */
function hasTenantHost(text) {
  for (const { scheme, start } of urlStarts(text)) {
    if (!URL_HOST_SCHEMES.has(scheme)) continue;
    let end = start;
    while (end < text.length) {
      const code = text.charCodeAt(end);
      if (
        isSpace(code) ||
        code === 47 ||
        code === 63 ||
        code === 35 ||
        code === 34 ||
        code === 39 ||
        code === 60 ||
        code === 62
      )
        break;
      end++;
    }
    let authority = text.slice(start, end);
    authority = authority.slice(authority.lastIndexOf('@') + 1);
    if (authority.startsWith('[')) continue; // an IPv6 literal (named in the README)
    const host = authority.replace(/:\d*$/, '').toLowerCase();
    // a host that is only references (&{fqdn}, ${HOST}, &{a}.&{b}) names no tenant; a
    // literal part around a reference (&{prefix}.tenant.org) is the part that names one
    if (!/[a-z0-9]/.test(host.replace(/[&$]\{[^{}]*\}/g, ''))) continue;
    if (host !== '' && !PLATFORM_HOSTS.has(host) && !IPV4_PLATFORM.has(host)) {
      return true;
    }
  }
  for (const match of text.matchAll(HOST_PORT_RE)) {
    const host = match[0].replace(/:\d+$/, '').toLowerCase();
    if (!PLATFORM_HOSTS.has(host)) return true;
  }
  return false;
}

/** Shannon entropy of a string, in bits per character. */
export function entropy(text) {
  const counts = new Map();
  for (const character of text) {
    counts.set(character, (counts.get(character) || 0) + 1);
  }
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / text.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}

/**
 * A blob is a single token as it stands, with no space or tab in it (line
 * breaks are ignored), that is 32 or more hex digits, or 16 or more hex bytes
 * joined by `:` or `-`, or 40 or more base64 or base64url characters that do
 * not start with a `/`, hold a digit, a lower and an upper case letter and
 * have an entropy of at least 4.4 bits per character. A sentence, a path, a
 * dotted name and a word with hyphens are none of these.
 */
export function isBlob(text) {
  const token = text.replace(/[\r\n]+/g, '');
  if (HEX_BLOB_RE.test(token) || HEX_BYTES_BLOB_RE.test(token)) return true;
  return (
    BASE64_BLOB_RE.test(token) &&
    !token.startsWith('/') &&
    /\d/.test(token) &&
    /[a-z]/.test(token) &&
    /[A-Z]/.test(token) &&
    entropy(token) >= BLOB_MIN_ENTROPY
  );
}

/** True when the whole text is a blob, or one of its parts that are set apart by a space, a quote, a bracket or one of `| = : , ; & $` is. */
export function containsBlob(text) {
  // the digest of a file, as the report of redact writes it: `sha256:` and 64 hex digits
  if (DIGEST_RE.test(text)) return false;
  if (isBlob(text)) return true;
  if (text.length < 40) return false;
  return text
    .split(/[\s|=:,;"'{}()[\]<>&$]+/)
    .some((part) => part.length >= 32 && isBlob(part));
}

export const EMPTY_CONTEXT = Object.freeze({
  deny: [],
  platformIds: new Set(),
  allow: [],
});

/**
 * The rules that a string trips, in a fixed order.
 * @param {string} text a leaf value, a key or a path segment
 * @param {{deny: string[], platformIds: Set<string>}} ctx the denylist (lower case) and the platform UUIDs (lower case)
 * @returns {string[]} rule ids: JWT, PEM, CERT, DENY, URL-PASSWORD, HOST, EMAIL, UUID, IPV4, BLOB
 */
export function scanString(raw, ctx = EMPTY_CONTEXT) {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  const text = normalise(raw);
  const found = new Set();
  if (JWT_RE.test(text)) found.add('JWT');
  for (const match of text.matchAll(PEM_RE)) {
    found.add(/CERTIFICATE/.test(match[1]) ? 'CERT' : 'PEM');
  }
  if (HOST_RES.some((re) => re.test(text)) || hasTenantHost(text)) {
    found.add('HOST');
  }
  if (hasEmail(text)) found.add('EMAIL');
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
  if (hasUrlPassword(text)) found.add('URL-PASSWORD');
  // a long key or secret without a header
  if (containsBlob(text)) found.add('BLOB');
  if (ctx.deny.length > 0) {
    const lower = text.toLowerCase();
    if (ctx.deny.some((entry) => lower.includes(entry))) found.add('DENY');
  }
  return RULE_ORDER.filter((rule) => found.has(rule));
}

/** The longest name that a path prints: a longer one is a value that stands where a key should. */
const MAX_PRINTED_NAME = 64;

/** A path segment that trips no rule is printed as it is; one that does is hidden. */
export function maskSegment(segment, ctx) {
  const text = String(segment);
  // a name that is itself a secret shape is never printed: one that trips a rule, one that
  // holds `name=value` or `name:value`, one that is too long to be the name of a field
  if (
    scanString(text, ctx || EMPTY_CONTEXT).length > 0 ||
    /[:=]/.test(text) ||
    text.length > MAX_PRINTED_NAME
  ) {
    return '<masked>';
  }
  // and a name cannot move the cursor or start a line
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '?');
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
 * key), the rules it exempts, the value it must have (`exact`: a list of the
 * strings that the platform ships) or the shape it must have (`value`), and
 * why. Every `exact` string is a value that the repository's own public
 * export fixtures hold; none comes from a tenant.
 */
// the address that the platform ships in the placeholder of its SMTP user; it
// names no person, and is written in parts so that no address stands in the source
const PLATFORM_ADDRESS = ['donotuse', 'pingidentity.com'].join('@');

export const PLATFORM_FIELD_ALLOW = [
  {
    type: 'email-provider',
    path: ['auth', 'username'],
    rules: ['EMAIL'],
    exact: [`&{aic.customer.sasl.user|${PLATFORM_ADDRESS}}`],
    reason:
      'the placeholder that the platform ships for the SMTP user, with its stock default address that names no person',
  },
  {
    type: 'idm-authentication',
    path: ['rsFilter', 'tokenIntrospectUrl'],
    rules: ['SECRET-KEY', 'HOST'],
    exact: ['http://am/am/oauth2/introspect'],
    reason:
      'the address of the platform introspection endpoint on its internal host, not a credential',
  },
  {
    type: 'idm-authentication',
    path: ['rsFilter', 'clientSecret'],
    rules: ['SECRET-KEY'],
    exact: ['&{rs.client.secret|password}'],
    reason:
      'the stock reference that the platform ships for the resource server, with the default text it ships',
  },
  {
    type: 'password-policy',
    path: ['passwordAttribute'],
    rules: ['SECRET-KEY'],
    exact: ['password'],
    reason: 'the name of the user attribute, not a password',
  },
  {
    type: 'password-policy',
    path: ['defaultPasswordStorageScheme', '*', '_id'],
    rules: ['SECRET-KEY'],
    exact: ['PBKDF2-HMAC-SHA256'],
    reason:
      'the name of the storage scheme of a password policy, not a password',
  },
  {
    type: 'password-policy',
    path: ['validator', '*', 'minPasswordLength'],
    rules: ['SECRET-KEY'],
    value: 'number',
    reason: 'a length that a password must have, not a password',
  },
  {
    type: 'password-policy',
    path: ['validator', '*', 'maxPasswordLength'],
    rules: ['SECRET-KEY'],
    value: 'number',
    reason: 'a length that a password may have, not a password',
  },
  {
    type: 'audit',
    path: ['eventTopics', '*', 'passwordFields'],
    rules: ['SECRET-KEY'],
    exact: ['password'],
    reason: 'the name of the field that the audit log hides, not a password',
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
    const hasExact = entry.exact !== undefined;
    const hasShape = entry.value !== undefined;
    if (hasExact === hasShape) throw new ToolError('ALLOW-VALUE', where);
    if (
      hasExact &&
      !(
        Array.isArray(entry.exact) &&
        entry.exact.length > 0 &&
        entry.exact.every((v) => typeof v === 'string' && v !== '')
      )
    ) {
      throw new ToolError('ALLOW-VALUE', where);
    }
    if (hasShape && !Object.hasOwn(VALUE_SHAPES, entry.value)) {
      throw new ToolError('ALLOW-VALUE', where);
    }
    return {
      type: entry.type,
      path: parsePath(entry.path),
      rules: entry.rules,
      ...(hasExact ? { exact: entry.exact } : { value: entry.value }),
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
      (entry.exact
        ? entry.exact.includes(value)
        : VALUE_SHAPES[entry.value](value))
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
    deny.add(line.toLowerCase()); // normalised when the context is made
  });
  // a list without a string would switch the rule off without a word
  if (deny.size === 0) throw new ToolError('DENY-EMPTY', ['--deny']);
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
    deny: deny.map((s) => normalise(s).toLowerCase()),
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
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    // a file that cannot be read is an input that cannot be used, not text that is wrong
    throw new ToolError('READ', relative.split('/'));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ToolError('NOT-TEXT', relative.split('/'));
  }
}

const MAX_JSON_DEPTH = 256;

/**
 * What `JSON.parse` loses or cannot take, read from the text itself: the keys
 * that stand twice in one object (the parser keeps the last value, so the
 * first one would not be scanned), and a nesting deeper than 256 levels (a
 * value there is not scanned). Linear, iterative, and tolerant of text that is
 * not JSON (the parser says that).
 * @param {string} text the text of a JSON file
 * @returns {{duplicates: string[][], tooDeep: boolean}} the paths of the repeated keys
 */
export function inspectJson(text) {
  const duplicates = [];
  const stack = []; // { isObject, keys: Set, expectKey, segment }
  const length = text.length;
  let i = 0;
  // the path of the object on top: the keys (and indices) that lead into it
  const pathOf = () =>
    stack
      .slice(0, -1)
      .map((frame) => frame.segment)
      .filter((x) => x !== undefined);
  while (i < length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const frame = stack[stack.length - 1];
      if (frame && frame.isObject && frame.expectKey) {
        let key;
        try {
          key = JSON.parse(text.slice(i, j + 1));
        } catch {
          key = text.slice(i + 1, j);
        }
        if (frame.keys.has(key)) duplicates.push([...pathOf(), key]);
        frame.keys.add(key);
        frame.segment = key;
        frame.expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === '{' || c === '[') {
      const frame = stack[stack.length - 1];
      if (frame && !frame.isObject && frame.segment === undefined)
        frame.segment = 0;
      stack.push({
        isObject: c === '{',
        keys: new Set(),
        expectKey: c === '{',
        segment: undefined,
      });
      if (stack.length > MAX_JSON_DEPTH) return { duplicates, tooDeep: true };
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === ',') {
      const frame = stack[stack.length - 1];
      if (frame) {
        if (frame.isObject) frame.expectKey = true;
        else frame.segment = (frame.segment ?? 0) + 1;
      }
    } else if (c === ':') {
      // the value of the key that was just read
    }
    i++;
  }
  return { duplicates, tooDeep: false };
}

/** Reads and parses one JSON file inside an input tree; a failure names the file, never the text. */
export function readTreeJson(root, relative) {
  const text = readTreeText(root, relative);
  const where = relative.split('/');
  const { duplicates, tooDeep } = inspectJson(text);
  if (tooDeep) throw new ToolError('TOO-DEEP', where);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ToolError('JSON-PARSE', where);
  }
  // a repeated key means that one of its two values would never be read
  if (duplicates.length > 0) throw new ToolError('DUPLICATE-KEY', where);
  return value;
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
      // (an output folder that holds an input is not empty, and OUT-NOT-EMPTY refuses
      // it first; this is the second line of defence for a folder that is made now)
      input.startsWith(real + path.sep)
    ) {
      throw new ToolError('OUT-OVERLAPS-IN', ['--out']);
    }
  }
  if (!stat) fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  return fs.realpathSync(target);
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;

/** True for a name that a tool may give to a file or a folder below its output folder. */
export const isSafeSegment = (segment) =>
  SAFE_SEGMENT.test(segment) && !segment.includes('..');

/** Writes one new file below the output folder; the path is built from names the tool chose. */
export function writeOut(outReal, segments, text) {
  if (!segments.every(isSafeSegment)) {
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
        // a tuple ['password', value] names the secret in its first element
        const tuple =
          node.length >= 2 && node.length <= 3 && isNamingSecret(node[0]);
        node.forEach((item, index) =>
          visit(
            item,
            [...segments, String(index)],
            inSecret || (tuple && index > 0)
          )
        );
        return;
      }
      // a pair { name: 'password', value: ... } names the secret in a value
      const labelled = Object.keys(node).some(
        (key) => PAIR_LABEL.test(key) && isNamingSecret(node[key])
      );
      for (const key of Object.keys(node)) {
        const next = [...segments, key];
        for (const rule of scanString(key, ctx)) add(rule, next);
        visit(
          node[key],
          next,
          inSecret || isSecretKey(key) || (labelled && PAIR_VALUE.test(key))
        );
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
    // a connection string or a setting in a text: password=...
    if (
      secretCheck &&
      typeof node === 'string' &&
      hasSecretAssignment(node) &&
      !exempt('SECRET-KEY', segments, node)
    ) {
      add('SECRET-KEY', segments);
    }
    if (secretCheck && inSecret) {
      const harmless =
        node === null ||
        typeof node === 'boolean' ||
        node === '' ||
        (typeof node === 'string' && REFERENCE.test(node));
      if (!harmless && !exempt('SECRET-KEY', segments, node)) {
        add('SECRET-KEY', segments);
      }
    }
  };
  visit(value, [], false);
}

// the keys of a pair that names a secret in one value and holds it in another
const PAIR_LABEL = /^(?:name|key|id|_id|field|property|attribute)$/i;
const PAIR_VALUE = /^(?:value|values|val|data)$/i;

/** True for a short plain name (no path, no sentence) that looks like the name of a secret. */
function isNamingSecret(value) {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_.-]{1,40}$/.test(value) &&
    isSecretKey(value)
  );
}

/** True when a text holds `<secret-like name>=<something that is no reference>`. */
function hasSecretAssignment(text) {
  for (const match of text.matchAll(
    /(?:^|[;&?,\s])([A-Za-z0-9_.-]{2,40})=([^;&\s]+)/g
  )) {
    if (isSecretKey(match[1]) && !REFERENCE.test(match[2])) return true;
  }
  return false;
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
 * @returns {{hits: object[], used: Map<object, number>, row: boolean}} `row` is true when the file was read as a row of defaults (R3 applied)
 */
export function scanContent(relative, text, ctx, options = {}) {
  const settingsDir = options.settingsDir ?? 'settings';
  const file = relative.split('/');
  const hits = [];
  const used = new Map();
  const underSettings = file.slice(0, -1).includes(settingsDir);
  const isRow = relative.endsWith('.json') && underSettings;
  // anything else below the rows folder is no row: the secret-key rule cannot read it
  const notRow = underSettings && !relative.endsWith('.json');
  for (const segment of file) {
    for (const rule of scanString(segment, ctx)) {
      hits.push({ rule, file, path: undefined, name: true });
    }
  }
  if (relative.endsWith('.json')) {
    const { duplicates, tooDeep } = inspectJson(text);
    if (tooDeep) {
      hits.push({ rule: 'TOO-DEEP', file });
      return { hits, used, row: isRow, notRow };
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      hits.push({ rule: 'UNPARSEABLE', file });
      return { hits, used, row: isRow, notRow };
    }
    // the parser keeps the last of two equal keys: the first value would never be scanned
    for (const path of duplicates) {
      hits.push({ rule: 'DUPLICATE-KEY', file, path });
    }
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
    // and the text itself, for what no exemption can cover (a value that the parse lost, an escape)
    const already = new Set(hits.map((hit) => hit.rule));
    text.split(/\r?\n/).forEach((line, index) => {
      for (const rule of scanString(line, ctx)) {
        if (RAW_RULES.includes(rule) && !already.has(rule)) {
          hits.push({ rule, file, line: index + 1 });
          already.add(rule);
        }
      }
    });
    return { hits: dedupe(hits), used, row: isRow, notRow };
  }
  text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of scanString(line, ctx)) {
      hits.push({ rule, file, line: index + 1 });
    }
  });
  return { hits: dedupe(hits), used, row: false, notRow };
}

/** The rules that no allow-list entry can exempt: they are looked for in the text of a JSON file too. */
const RAW_RULES = ['JWT', 'PEM', 'CERT', 'DENY', 'URL-PASSWORD'];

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
 * @returns {{files: number, rows: number, notRows: string[], hits: object[], used: Map<object, number>}} `rows` counts the files that were read as rows of defaults, `notRows` names the files below the rows folder that are no rows
 */
export function scanTree(root, ctx, options = {}) {
  const files = listTree(root);
  const hits = [];
  const used = new Map();
  let rows = 0;
  const notRows = [];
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
    if (result.row) rows++;
    if (result.notRow) notRows.push(relative);
    hits.push(...result.hits);
    for (const [entry, count] of result.used) {
      used.set(entry, (used.get(entry) || 0) + count);
    }
  }
  return { files: files.length, rows, notRows, hits, used };
}

const MAX_PRINTED = 200;

const OPTIONS = {
  in: { type: 'string' },
  deny: { type: 'string' },
  allow: { type: 'string' },
  'platform-ids': { type: 'string' },
  'patterns-only': { type: 'boolean' },
  'settings-dir': { type: 'string' },
  'lists-only': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-leakscan.mjs --in <dir> --deny <file> [--allow <file>] [--platform-ids <file>] [--settings-dir <name>]
       baseline-leakscan.mjs --in <dir> --patterns-only      (no denylist: weaker, say so in your notes)
       baseline-leakscan.mjs --in <dir> --deny <file> --lists-only      (the folder holds lists and no rows: the rule for secret-like keys has nothing to read)
exit: 0 clean, 2 usage or unreadable input, 3 a finding, 5 the folder holds no file, or no row unless --lists-only`;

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
    if (args.deny && args['patterns-only']) {
      throw new ToolError('USAGE', [
        '--deny and --patterns-only exclude each other',
      ]);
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
    const settingsDir = args['settings-dir'] ?? 'settings';
    const { files, rows, notRows, hits, used } = scanTree(root, ctx, {
      settingsDir,
    });
    // a folder without a file is a wrong folder, not a clean one
    if (files === 0) throw new ToolError('NO-FILES', ['--in'], EXIT.EMPTY);
    // so is a folder without a row, unless the caller says that it holds lists only
    // (a finding still ends in 3: it is the more specific answer)
    if (rows === 0 && hits.length === 0 && !args['lists-only']) {
      throw new ToolError('NO-ROWS', ['--in'], EXIT.EMPTY);
    }
    if (args['patterns-only']) {
      io.out('NOTE denylist not used (--patterns-only)');
    }
    if (rows === 0) {
      io.out(
        `NOTE SECRET-KEY not applied: no JSON file below a folder named ${settingsDir}`
      );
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
    if (hits.length > 0) return EXIT.LEAK;
    // a file below the rows folder that is no JSON is read by no rule for a secret-like key
    if (notRows.length > 0) {
      for (const file of notRows.slice(0, MAX_PRINTED)) {
        io.out(
          `NOT-A-ROW ${file
            .split('/')
            .map((segment) => maskSegment(segment, ctx))
            .join('/')}`
        );
      }
      throw new ToolError('NOT-A-ROW', ['--in'], EXIT.EMPTY);
    }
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
