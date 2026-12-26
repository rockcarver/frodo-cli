import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from '@jest/globals';
import { redactRecordedSecrets } from '../utils/recordingSecrets.mjs';

/**
 * Fails when a committed recording holds a secret
 * (test/utils/recordingSecrets.mjs says what those are) that is not listed in
 * test/recording-secrets-known.json. The list holds the old entries that were
 * recorded before record mode hid these values: their file, their id, their
 * order, the time they were recorded at and the kinds, never a value. Do not
 * add to it: record again with a version of the library whose record mode hides
 * these values. A new recording of a listed entry has another time, so an old
 * line never covers it.
 */

const TEST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORDINGS = path.join(TEST, 'e2e', 'mocks');
const KNOWN = path.join(TEST, 'recording-secrets-known.json');

/** One line for every value of the entries of a file that is not listed. */
function unlisted(file, entries, known) {
  return entries.flatMap((entry) => {
    const key = `${entry._id}_${entry._order} ${entry.startedDateTime}`;
    const listed = known[file]?.[key] ?? [];
    return [...new Set(redactRecordedSecrets(entry))]
      .filter((kind) => !listed.includes(kind))
      .map((kind) => `${file} [${key}] ${kind}`);
  });
}

function recordings(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const found = path.join(folder, item.name);
    if (item.isDirectory()) return recordings(found);
    return found.endsWith('.har') ? [found] : [];
  });
}

/** An entry of a recording with made-up values. */
const entry = (headers, text = '') => ({
  _id: 'made-up',
  _order: 0,
  startedDateTime: '2000-01-01T00:00:00.000Z',
  request: { url: 'https://openam-frodo-dev.forgeblocks.com/am/x', headers },
  response: { headers: [], content: { mimeType: 'application/json', text } },
});

describe('committed recordings', () => {
  const key = 'made-up_0 2000-01-01T00:00:00.000Z';

  it('finds a new value and passes one that is listed for its entry', () => {
    const made = () =>
      entry([{ name: 'authorization', value: 'Bearer made-up-value' }]);
    const listed = { 'a.har': { [key]: ['request header authorization'] } };
    expect(unlisted('a.har', [made()], {})).toEqual([
      `a.har [${key}] request header authorization`,
    ]);
    expect(unlisted('a.har', [made()], listed)).toEqual([]);
    // a new recording of the same entry has another time
    const again = { ...made(), startedDateTime: '2001-01-01T00:00:00.000Z' };
    expect(unlisted('a.har', [again], listed)).toHaveLength(1);
  });

  it('finds every kind of secret', () => {
    const body = JSON.stringify({
      access_token: 'made-up',
      refresh_token: 'made-up',
      password: 'made-up',
      callbacks: [{ type: 'PasswordCallback', input: [{ value: 'made-up' }] }],
      other: 'made-up-first.*AAJTSQmadeUp..*',
      clientSecret: 'made-up',
      apiKey: 'made-up',
      valueBase64: 'bWFkZS11cA==',
      jwk: { kty: 'EC', d: 'made-up' },
    });
    const found = redactRecordedSecrets(
      entry(
        [
          { name: 'x-openam-password', value: 'made-up' },
          { name: 'authorization', value: 'Basic made-up-login' },
          { name: 'x-team-token', value: 'made-up' },
        ],
        body
      )
    );
    expect(found.sort()).toEqual([
      'request header authorization',
      'request header x-openam-password',
      'request header x-team-token',
      'response body: answer to a password callback',
      'response body: member access_token',
      'response body: member apiKey',
      'response body: member clientSecret',
      'response body: member password',
      'response body: member refresh_token',
      'response body: member valueBase64',
      'response body: private member of a JSON web key',
      'response body: session value',
    ]);
  });

  it('holds no secret that is not listed', () => {
    const known = JSON.parse(fs.readFileSync(KNOWN, 'utf8'));
    const files = recordings(RECORDINGS);
    expect(files.length).toBeGreaterThan(2000);
    const found = files.flatMap((file) =>
      unlisted(
        path.relative(RECORDINGS, file).split(path.sep).join('/'),
        JSON.parse(fs.readFileSync(file, 'utf8')).log.entries,
        known
      )
    );
    expect(found).toEqual([]);
  }, 600000);
});
