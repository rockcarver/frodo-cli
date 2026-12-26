import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';

/**
 * Fails when a committed recording holds a secret. What a secret is, the library
 * says: `frodo.utils.secrets.maskRecordingSecrets` is the rule that its record
 * mode applies. There is no list of exceptions: a recording that fails here is
 * recorded again, or cleared with that function.
 */

const TEST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORDINGS = path.join(TEST, 'e2e', 'mocks');

const secretsOf = (entry) => frodo.utils.secrets.maskRecordingSecrets(entry);

/** One line for every secret of the entries of a file: where and what kind, never a value. */
function foundIn(file, entries) {
  return entries.flatMap((entry) =>
    [...new Set(secretsOf(entry))].map(
      (kind) => `${file} [${entry._id}_${entry._order}] ${kind}`
    )
  );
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
    const found = secretsOf(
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

  it('hold no secret', () => {
    const files = recordings(RECORDINGS);
    expect(files.length).toBeGreaterThan(2000);
    const found = files.flatMap((file) =>
      foundIn(
        path.relative(RECORDINGS, file).split(path.sep).join('/'),
        JSON.parse(fs.readFileSync(file, 'utf8')).log.entries
      )
    );
    expect(found).toEqual([]);
  }, 600000);
});
