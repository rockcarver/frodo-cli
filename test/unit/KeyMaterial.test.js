import { Buffer } from 'buffer';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from '@jest/globals';
import { openContent } from '../utils/recordingContent.mjs';

/**
 * No private key and no encryption password of an AM server in the recordings,
 * export fixtures, snapshots and test data (core 0013: none are committed,
 * fixtures included). The values that are test data are known by a fingerprint,
 * never by the value: a new or another one fails here. Replace it with
 * `<redacted>`, or with a key that was made for the tests and add its
 * fingerprint.
 */

const E2E = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../e2e'
);
const FOLDERS = ['mocks', 'exports', '__snapshots__', 'test-data', 'env'];

/** SHA-256, the first 16 hex digits, of the values that are test data. */
const TEST_VALUES = new Set([
  // test/e2e/test-data/esv/key-pair.pem, and the recordings made with it
  'a private key f0bb4c280bc89b20',
  // the signing key of the baseline CIBA application of the test tenant
  'a private member of a JWK 7770ddbcba86ed04',
  // the classic test server
  'an AM encryption password 5bc215679b9fe9da',
]);

const fingerprint = (text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

// what stands where a value was
const PLACEHOLDER = /^(|redacted|<[^<>]*>|[&$]\{[^{}]*\})$/i;
const PEM_BEGIN = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/g;
// a PEM file in base64, as an ESV secret holds one
const PEM_IN_BASE64 = /LS0tLS1CRUdJTi[A-Za-z0-9+/]{40,}={0,2}/g;
const JWK_MEMBER =
  /(?:\\*["']|\b)(?:d|p|q|dp|dq|qi)(?:\\*["'])?\s*:\s*\\*["'`]([A-Za-z0-9_-]{40,})/g;
const ENCRYPTION_PASSWORD =
  /am\.encryption\.pwd(?:\\*["']\s*:\s*\\*["']|=)([^"'\\&\s]*)/g;

/**
 * @param {string} text the text of a file or of a response body
 * @returns {string[]} what it holds, each with the fingerprint of the value
 */
function keyMaterialIn(text, inBase64 = false) {
  const found = [];
  if (text.includes('PRIVATE KEY-----')) {
    const lines = text.replace(/\\+[rn]/g, '\n');
    for (const match of lines.matchAll(PEM_BEGIN)) {
      const from = match.index + match[0].length;
      const end = lines.indexOf('-----END', from);
      const material = lines
        .slice(from, end === -1 ? from + 4000 : end)
        .replace(/[^A-Za-z0-9+/=]/g, '');
      // the shortest key, an Ed25519 one, has 64; a placeholder has none
      if (material.length >= 60) {
        found.push(`a private key ${fingerprint(material)}`);
      }
    }
  }
  if (!inBase64) {
    for (const [run] of text.matchAll(PEM_IN_BASE64)) {
      found.push(
        ...keyMaterialIn(Buffer.from(run, 'base64').toString('latin1'), true)
      );
    }
  }
  for (const [, value] of text.matchAll(JWK_MEMBER)) {
    found.push(`a private member of a JWK ${fingerprint(value)}`);
  }
  for (const [, value] of text.matchAll(ENCRYPTION_PASSWORD)) {
    if (!PLACEHOLDER.test(value)) {
      found.push(`an AM encryption password ${fingerprint(value)}`);
    }
  }
  return found;
}

/**
 * @param {string} file absolute path
 * @returns {string[]} the texts of the file: a recording also has compressed
 * response bodies, which are read opened
 */
function textsOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (!file.endsWith('.har')) return [text];
  const compressed = JSON.parse(text)
    .log.entries.map((entry) => entry.response)
    .filter((response) => response.content?.encoding === 'base64')
    .map(
      (response) => openContent(response.content, response.headers).text ?? ''
    );
  return [text, ...compressed];
}

function filesBelow(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const found = path.join(folder, item.name);
    return item.isDirectory() ? filesBelow(found) : [found];
  });
}

describe('key material in recordings and fixtures', () => {
  // made up here, so that no source holds the shape of a key
  const material = 'madeUp'.repeat(20);
  const pem = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
  const end = ['-----END ', 'PRIVATE KEY-----'].join('');

  it('finds a private key, also in base64 and in a JWK, and the password', () => {
    const key = `${pem}\\n${material}\\n${end}`;
    const password = JSON.stringify({ 'am.encryption.pwd': 'made-up-value' });
    expect(
      [
        key,
        Buffer.from(`${pem}\n${material}\n${end}`).toString('base64'),
        `{"kty":"EC","d":"${material}"}`,
        password,
        JSON.stringify({ text: password }),
      ].map((text) =>
        keyMaterialIn(text).map((line) => line.replace(/ [0-9a-f]{16}$/, ''))
      )
    ).toEqual([
      ['a private key'],
      ['a private key'],
      ['a private member of a JWK'],
      ['an AM encryption password'],
      ['an AM encryption password'],
    ]);
  });

  it('passes a placeholder', () => {
    expect(keyMaterialIn(`${pem}\\n...\\n${end}`)).toEqual([]);
    expect(keyMaterialIn('{"am.encryption.pwd":"<redacted>"}')).toEqual([]);
  });

  it('holds none that is not a known test value', () => {
    const files = FOLDERS.flatMap((folder) =>
      filesBelow(path.join(E2E, folder))
    );
    expect(files.length).toBeGreaterThan(5000);
    const found = files.flatMap((file) =>
      textsOf(file)
        .flatMap((text) => keyMaterialIn(text))
        .filter((line) => !TEST_VALUES.has(line))
        .map((line) => `${path.relative(E2E, file)}: ${line}`)
    );
    expect([...new Set(found)]).toEqual([]);
  }, 600000);
});
