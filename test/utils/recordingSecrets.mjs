/**
 * What no recording may hold: tokens (bearer, access, id, refresh and the like),
 * session values and passwords. This is a copy of the rules of frodo-lib
 * (`src/utils/RecordingSecrets.ts`), by which its record mode replaces these
 * values: a change there is made here too. The check of the committed
 * recordings (test/unit/RecordingSecrets.test.js) uses it.
 */
import { Buffer } from 'buffer';
import zlib from 'zlib';

const REDACTED = '<redacted>';

// as `normalizeName` of the library's SensitiveDataUtils.ts
const normalizeName = (name) =>
  String(name)
    .toLowerCase()
    .replace(/[-_.\s]/g, '');

// as `redactUrlPasswords` of the library's SensitiveDataUtils.ts
const URL_PASSWORD =
  /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/?#:@'"<>]{0,256}:)([^\s/?#@'"<>]{1,256})@/gi;
const redactUrlPasswords = (text) =>
  text.replace(URL_PASSWORD, (match, start, password) =>
    /^[&$]?\{[^{}]*\}$/.test(password) ? match : `${start}${REDACTED}@`
  );

// An AM session value, as it is or percent-encoded: a first part, then `.*`,
// then a part that starts with `AAJTSQ`, up to the closing `*`. The lookbehind
// lets a match start only at the start of a run of characters: without it every
// position of a long run is tried again, which takes minutes on a large body.
const SESSION_VALUE =
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.(?:\*|%2A)AAJTSQ(?:[A-Za-z0-9+/=_.-]|%(?!2A)[0-9A-F]{2})*(?:\*|%2A)?/gi;

// the characters of a JSON web token, its dots included
const TOKEN_RUN = /[A-Za-z0-9_.-]+/g;

// a bearer value written into a text, for one into a script
const BEARER_IN_TEXT = /\b(bearer)[ \t]+[A-Za-z0-9._~+/=-]{16,}/gi;

// a parameter of a URL, of its fragment or of a form
const PARAMETER = /(^|[?&#])([A-Za-z0-9_.%-]{1,64})=([^&#\s"'<>\\]+)/g;

/** Names, as {@link normalizeName} writes them, of members and parameters that hold a token. */
const TOKEN_NAMES = new Set([
  'accesstoken',
  'idtoken',
  'refreshtoken',
  'tokenid',
  'authid',
  'sessiontoken',
  'bearertoken',
  'ssotoken',
  'subjecttoken',
  'actortoken',
  'idtokenhint',
  'clientassertion',
  'assertion',
  'csrf',
  'csrftoken',
  'token',
]);

const PASSWORD_NAME = /(password|passwd|pwd|passphrase)$/;

/** Headers, as {@link normalizeName} writes their names, whose value is a token or a password. */
const CREDENTIAL_HEADERS = new Set([
  'authorization',
  'proxyauthorization',
  'xopenampassword',
  'xopenidmpassword',
  'xauthtoken',
  'iplanetdirectorypro',
]);

// what stands where a value was, or is filled in later: no value
const PLACEHOLDER = /^(|true|false|redacted|<[^<>]*>|[&$]\{[^{}]*\})$/i;

// the value of an Authorization header that the recorder has written
const AUTHORIZATION_PLACEHOLDER =
  /^(?:(?:bearer|basic|digest|dpop|token) )?<[^<>]*>$/i;
const AUTHORIZATION_SCHEME = /^(bearer|basic|digest|dpop|token)[ \t]+\S/i;
const PLACEHOLDER_LOGIN = Buffer.from('username:password').toString('base64');

function isSecretName(name) {
  const key = normalizeName(name);
  return TOKEN_NAMES.has(key) || PASSWORD_NAME.test(key);
}

// Some members say password and hold none: `headerPassword` names a property, a
// journey may be named like the member that names it, and a translated user
// interface has its English words as members (`"Password": "Mot de passe"`).
function isValue(value, name) {
  if (PLACEHOLDER.test(value) || name === 'headerPassword') return false;
  if (/^[A-Z]/.test(name) && value.includes(' ')) return false;
  return normalizeName(value) !== normalizeName(name);
}

function decoded(part) {
  const text = Buffer.from(part, 'base64url').toString('utf8');
  if (!text.trimEnd().endsWith('}')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Replaces the tokens of a run that are written as JSON web tokens: the
 * encrypted ones, and the signed ones that expire, as access, id and refresh
 * tokens and assertions do. A signed one without an expiry is left: the link of
 * a picture carries such a one.
 */
function redactWebTokens(run) {
  if (!run.includes('eyJ')) return run;
  const parts = run.split('.');
  let changed = false;
  for (let index = 0; index + 2 < parts.length; index++) {
    const at = parts[index].indexOf('eyJ');
    if (at === -1) continue;
    const header = decoded(parts[index].slice(at));
    if (!header) continue;
    if (!header.enc) {
      const claims = decoded(parts[index + 1]);
      if (claims && claims.exp === undefined) continue;
    }
    parts.splice(
      index,
      header.enc ? 5 : 3,
      `${parts[index].slice(0, at)}${REDACTED}`
    );
    changed = true;
  }
  return changed ? parts.join('.') : run;
}

// a signed JSON web token without an expiry
function isLinkToken(value) {
  const [header, claims] = value.split('.').map(decoded);
  return !!header && !header.enc && !!claims && claims.exp === undefined;
}

function redactShapes(text, where, found) {
  const step = (next, kind, previous) => {
    if (next !== previous) found.push(`${where}: ${kind}`);
    return next;
  };
  let result = step(
    text.replace(SESSION_VALUE, '<token id>'),
    'session value',
    text
  );
  result = step(
    result.replace(TOKEN_RUN, redactWebTokens),
    'JSON web token',
    result
  );
  result = step(
    result.replace(BEARER_IN_TEXT, '$1 <bearer token>'),
    'bearer value',
    result
  );
  result = step(redactUrlPasswords(result), 'password of a URL', result);
  return result.replace(PARAMETER, (match, separator, name, value) => {
    if (!isSecretName(name) || !isValue(value, name)) return match;
    // the signed link of a picture, which `redactWebTokens` leaves too
    if (value.startsWith('eyJ') && isLinkToken(value)) return match;
    found.push(`${where}: parameter ${name}`);
    return `${separator}${name}=${REDACTED}`;
  });
}

/** Replaces the secrets of a parsed JSON value in place. */
function redactMembers(node, where, found) {
  if (!node || typeof node !== 'object') return;
  if (
    typeof node.type === 'string' &&
    /passwordcallback$/i.test(node.type) &&
    Array.isArray(node.input)
  ) {
    for (const input of node.input) {
      if (
        typeof input?.value === 'string' &&
        isValue(input.value, 'password')
      ) {
        input.value = REDACTED;
        found.push(`${where}: answer to a password callback`);
      }
    }
  }
  for (const [name, value] of Object.entries(node)) {
    const secret = !Array.isArray(node) && isSecretName(name);
    if (typeof value === 'string') {
      if (secret && isValue(value, name)) {
        node[name] = REDACTED;
        found.push(`${where}: member ${name}`);
      } else {
        node[name] = redactString(value, where, found);
      }
    } else if (secret && typeof value === 'number') {
      node[name] = REDACTED;
      found.push(`${where}: member ${name}`);
    } else {
      redactMembers(value, where, found);
    }
  }
}

function redactString(text, where, found) {
  if (/^\s*[{[]/.test(text)) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return redactShapes(text, where, found);
    }
    const before = found.length;
    redactMembers(parsed, where, found);
    return found.length > before ? JSON.stringify(parsed) : text;
  }
  return redactShapes(text, where, found);
}

function redactHeader(header, where, found) {
  if (Array.isArray(header.value)) {
    header.value = header.value.map((value) => {
      const one = { name: header.name, value };
      redactHeader(one, where, found);
      return one.value;
    });
    return;
  }
  if (typeof header.value !== 'string') return;
  const name = normalizeName(header.name);
  const value = header.value;
  if (CREDENTIAL_HEADERS.has(name)) {
    const written =
      name.endsWith('authorization') &&
      (AUTHORIZATION_PLACEHOLDER.test(value) || value === PLACEHOLDER_LOGIN);
    if (!written && !PLACEHOLDER.test(value)) {
      const scheme = AUTHORIZATION_SCHEME.exec(value);
      header.value = scheme ? `${scheme[1]} ${REDACTED}` : REDACTED;
      found.push(`${where} ${header.name.toLowerCase()}`);
    }
    return;
  }
  let result = value;
  if (name === 'cookie' || name === 'setcookie') {
    result = result.replace(
      /(iPlanetDirectoryPro=)([^;<"]+)/gi,
      (_match, start) => `${start}<cookie>`
    );
    if (result !== value) found.push(`${where} ${header.name.toLowerCase()}`);
  }
  header.value = redactString(
    result,
    `${where} ${header.name.toLowerCase()}`,
    found
  );
}

/**
 * The text of a response body and the way to write a changed one back in the
 * same form: a recording keeps a compressed body as chunks in base64.
 */
export function openContent(content, headers = []) {
  const plain = {
    text: content.text,
    write: (text) => {
      content.text = text;
    },
  };
  if (content.encoding !== 'base64') return plain;
  let chunks = [content.text];
  let listed = false;
  try {
    const parsed = JSON.parse(content.text);
    if (Array.isArray(parsed)) {
      chunks = parsed;
      listed = true;
    }
  } catch {
    // one chunk that is not written as a list
  }
  const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c, 'base64')));
  const encoding = headers.find(
    (h) => h.name.toLowerCase() === 'content-encoding'
  )?.value;
  const codec = {
    br: [zlib.brotliDecompressSync, zlib.brotliCompressSync],
    gzip: [zlib.gunzipSync, zlib.gzipSync],
    deflate: [zlib.inflateSync, zlib.deflateSync],
  }[encoding];
  let text;
  try {
    text = (codec ? codec[0](bytes) : bytes).toString('utf8');
  } catch {
    return plain;
  }
  return {
    text,
    write: (next) => {
      const buffer = Buffer.from(next, 'utf8');
      const chunk = (codec ? codec[1](buffer) : buffer).toString('base64');
      content.text = listed ? JSON.stringify([chunk]) : chunk;
    },
  };
}

/**
 * Replaces, in place, every token, session value and password of one entry of
 * a recording: in the headers, the cookies, the URL, the query, the redirect
 * URL and the bodies of the request and of the response.
 * @param {object} entry an entry of a HAR document
 * @returns {string[]} where something was replaced, and what kind; never a value
 */
export function redactRecordedSecrets(entry) {
  const found = [];
  const request = entry?.request;
  const response = entry?.response;

  if (typeof request?.url === 'string') {
    request.url = redactShapes(request.url, 'request url', found);
  }
  for (const parameter of request?.queryString ?? []) {
    const name = String(parameter.name);
    const value = redactString(String(parameter.value), 'request query', found);
    if (isSecretName(name) && isValue(value, name)) {
      parameter.value = REDACTED;
      found.push(`request query: parameter ${name}`);
    } else {
      parameter.value = value;
    }
  }
  for (const [message, side] of [
    [request, 'request'],
    [response, 'response'],
  ]) {
    for (const header of message?.headers ?? []) {
      redactHeader(header, `${side} header`, found);
    }
    for (const cookie of message?.cookies ?? []) {
      if (typeof cookie.value !== 'string') continue;
      if (
        /^iPlanetDirectoryPro$/i.test(cookie.name) &&
        !PLACEHOLDER.test(cookie.value)
      ) {
        cookie.value = '<cookie>';
        found.push(`${side} cookie ${cookie.name}`);
      } else {
        cookie.value = redactShapes(cookie.value, `${side} cookie`, found);
      }
    }
  }
  if (typeof request?.postData?.text === 'string') {
    request.postData.text = redactString(
      request.postData.text,
      'request body',
      found
    );
  }
  for (const parameter of request?.postData?.params ?? []) {
    if (typeof parameter.value === 'string') {
      parameter.value = redactString(parameter.value, 'request body', found);
    }
  }
  if (typeof response?.redirectURL === 'string') {
    response.redirectURL = redactShapes(
      response.redirectURL,
      'response redirect URL',
      found
    );
  }
  if (typeof response?.content?.text === 'string') {
    const content = openContent(response.content, response.headers);
    const next = redactString(content.text, 'response body', found);
    if (next !== content.text) content.write(next);
  }
  return found;
}
