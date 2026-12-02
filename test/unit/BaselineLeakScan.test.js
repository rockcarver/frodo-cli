import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
  entropy,
  fmtPath,
  main,
  parsePath,
  PLATFORM_FIELD_ALLOW,
  scanString,
  VALUE_SHAPES,
} from '../../tools/baseline/baseline-leakscan.mjs';

/**
 * The leak scan of tools/baseline/baseline-leakscan.mjs (rule R8 of its
 * README): every pattern, the private denylist, the rule that a key that looks
 * like a secret holds only a placeholder, the platform-field allow-list, the
 * exit codes and the promise that no message of the tool holds a value. All
 * trees are synthetic and made here; the planted values are built from parts
 * so that no test source holds a token, a key or an address.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TOOL = path.join(ROOT, 'tools/baseline/baseline-leakscan.mjs');

const PLANTED = {
  JWT: [
    'eyJhbGciOiJub25lIn0',
    'eyJzdWIiOiJwbGFudGVkLXVzZXIifQ',
    'c2lnbmF0dXJlcGxhbnRlZA',
  ].join('.'),
  PEM: [
    '-----BEGIN ',
    'RSA PRIVATE KEY',
    '-----\nMIIplantedplantedplanted\n-----END ',
    'RSA PRIVATE KEY',
    '-----',
  ].join(''),
  CERT: [
    '-----BEGIN ',
    'CERTIFICATE',
    '-----\nMIIplantedcert\n-----END ',
    'CERTIFICATE',
    '-----',
  ].join(''),
  EMAIL: ['planted.person', 'tenant-sample.example'].join('@'),
  HOST: `https://planted-tenant.${['forge', 'blocks.com'].join('')}/am`,
  UUID: 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb',
  IPV4: '10.20.30.40',
  DENY: 'PlantedTenantName and more',
};
// what the platform ships for the SMTP user, with its stock default address
const PLATFORM_USER = `&{aic.customer.sasl.user|${['donotuse', 'pingidentity.com'].join('@')}}`;
/** Distinct fragments of the planted values: none may appear in any output. */
const FRAGMENTS = [
  'eyJhbGci',
  'MIIplanted',
  'planted.person',
  'planted-tenant',
  'aaaaaaaa-1111',
  '10.20.30.40',
  'plantedtenantname',
  'hunter2planted',
];

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-leak-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

function put(root, relative, content) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}

function denyFile(dir, lines = ['# private names', 'PlantedTenantName']) {
  const file = path.join(dir, 'deny.txt');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

function run(args) {
  const out = [];
  const err = [];
  const code = main(args, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** A tree with one data file, scanned with the denylist. */
function scanOne(relative, content, extra = []) {
  const work = tmp();
  const root = path.join(work, 'tree');
  put(root, relative, content);
  const result = run(['--in', root, '--deny', denyFile(work), ...extra]);
  return { ...result, root, work };
}

function expectNoValue(result) {
  const text = `${result.out}\n${result.err}`;
  for (const fragment of FRAGMENTS) {
    expect(text.toLowerCase()).not.toContain(fragment.toLowerCase());
  }
}

describe('the patterns', () => {
  it('finds nothing in a clean tree and exits 0', () => {
    const result = scanOne(
      'data/lists.json',
      {
        names: ['Login', 'Registration'],
        note: 'localhost 127.0.0.1 0.0.0.0',
      },
      ['--lists-only']
    );
    expect(result.code).toBe(0);
    expect(result.out).toContain('0 findings');
  });

  it.each([
    ['JWT', PLANTED.JWT],
    ['PEM', PLANTED.PEM],
    ['CERT', PLANTED.CERT],
    ['EMAIL', PLANTED.EMAIL],
    ['HOST', PLANTED.HOST],
    ['UUID', PLANTED.UUID],
    ['IPV4', PLANTED.IPV4],
    ['DENY', PLANTED.DENY],
  ])(
    'a %s in a value exits 3, names the rule and the path, and prints no value',
    (rule, value) => {
      const result = scanOne('data/lists.json', { names: ['fine', value] });
      expect(result.code).toBe(3);
      expect(result.out).toContain(`LEAK ${rule} data/lists.json names.1`);
      expectNoValue(result);
    }
  );

  it('finds a value that stands inside a longer text', () => {
    const result = scanOne('data/lists.json', {
      url: `see ${PLANTED.EMAIL} for help`,
    });
    expect(result.code).toBe(3);
    expect(result.out).toContain('LEAK EMAIL data/lists.json url');
  });

  it('matches the denylist without regard to case, in a value, a key and a file name', () => {
    const inValue = scanOne('data/a.json', { x: 'the PLANTEDTENANTNAME here' });
    expect(inValue.code).toBe(3);
    expect(inValue.out).toContain('LEAK DENY data/a.json x');

    const inKey = scanOne('data/a.json', { plantedtenantname: 'ok' });
    expect(inKey.code).toBe(3);
    // the key is the finding, so it is not printed
    expect(inKey.out).toContain('LEAK DENY data/a.json <masked>');
    expectNoValue(inKey);

    const inName = scanOne('data/PlantedTenantName.json', { x: 'ok' });
    expect(inName.code).toBe(3);
    expect(inName.out).toContain('LEAK DENY data/<masked>');
    expectNoValue(inName);
  });

  it('scans a file that is not JSON line by line', () => {
    const result = scanOne(
      'notes.md',
      `first line\nthe address ${PLANTED.EMAIL}\n`
    );
    expect(result.code).toBe(3);
    expect(result.out).toContain('LEAK EMAIL notes.md line 2');
    expectNoValue(result);
  });

  it('fails a file that is not text, and a JSON file that does not parse', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    fs.mkdirSync(root);
    fs.writeFileSync(
      path.join(root, 'blob.bin'),
      Buffer.from([0xff, 0xfe, 0x00])
    );
    put(root, 'bad.json', `{"a": hunter2planted ${PLANTED.EMAIL}`);
    const result = run(['--in', root, '--deny', denyFile(work)]);
    expect(result.code).toBe(3);
    expect(result.out).toContain('LEAK NOT-TEXT blob.bin');
    expect(result.out).toContain('LEAK UNPARSEABLE bad.json');
    expectNoValue(result);
  });

  it('knows the addresses that name no tenant', () => {
    expect(scanString('127.0.0.1 and 0.0.0.0')).toEqual([]);
    expect(scanString('version 1.2.3 and 300.1.1.1')).toEqual([]);
    expect(scanString('server 10.0.0.7')).toEqual(['IPV4']);
  });

  it('finds a key or a secret that has no header: a long hex string or a long base64 string under an innocent key', () => {
    const hex = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const base64 = 'pvPS3/oIUjYMiA4khArd8HbHkYONqJweZVwEd+H2h5Cd';
    const base64url = 'HTy_jtOE19eg3o8ju0rkcvDIdQnrr_ewkSRjJg0aFGLc';
    const fingerprint =
      '13:1e:9c:46:98:b4:61:db:40:dc:8b:4a:28:f2:ab:88:e6:e0:7e:0b';
    for (const value of [
      hex,
      hex.slice(0, 32),
      base64,
      base64url,
      `${base64.slice(0, 20)}\n${base64.slice(20)}`,
      `${base64.slice(0, 20)}\r\n${base64.slice(20)}`,
      fingerprint,
      fingerprint.replaceAll(':', '-').toUpperCase(),
      'dGhlIHF1aWNrIEJyb3duIGZveDEyMzQ1Njc4OTBhYmNkZWY=',
    ]) {
      const result = scanOne('data/lists.json', { note: value });
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK BLOB data/lists.json note');
      for (const part of [hex, base64, base64url, fingerprint]) {
        expect(result.out).not.toContain(part.slice(0, 12));
      }
    }
  });

  it('draws the entropy line at 4.4 bits per character: a token a little under is no blob, a little over is', () => {
    const under = '2xhlOzKnBhTn7GaMR97xqBEOMWvOs1Rf2xhlOzKn';
    const over = 'hGuOzqWfEMlY39xzq3uxsjvR7nh21ajqhGuOzqWf';
    expect(entropy(under)).toBeGreaterThan(4.3);
    expect(entropy(under)).toBeLessThan(4.4);
    expect(entropy(over)).toBeGreaterThan(4.4);
    expect(entropy(over)).toBeLessThan(4.5);
    for (const token of [under, over]) {
      expect(token).toHaveLength(40);
      expect(token).toMatch(/\d/);
      expect(token).toMatch(/[a-z]/);
      expect(token).toMatch(/[A-Z]/);
    }
    expect(scanString(under)).toEqual([]);
    expect(scanString(over)).toEqual(['BLOB']);
  });

  it('wants 16 bytes of a fingerprint: 15 are no blob, 16 are', () => {
    const bytes = '13:1e:9c:46:98:b4:61:db:40:dc:8b:4a:28:f2:ab:88'.split(':');
    expect(bytes).toHaveLength(16);
    expect(scanString(bytes.slice(0, 15).join(':'))).toEqual([]);
    expect(scanString(bytes.join(':'))).toEqual(['BLOB']);
    expect(scanString(bytes.slice(0, 15).join('-'))).toEqual([]);
    expect(scanString(bytes.join('-'))).toEqual(['BLOB']);
  });

  it('does not take a platform default for a blob: a path, a sentence, a dotted name, a word with hyphens, a camel case name', () => {
    for (const value of [
      // strings of the repository's own public export fixtures
      '/access/http/request/queryParameters/IDToken1',
      'Welcome to Frodo 5 and thanks for using it every day',
      // shapes that are no key
      'access/http/request/queryParameters/IDToken1/segment2/more',
      'org.forgerock.openidm.sample.configuration.Service1',
      'this-is-a-very-long-platform-config-name-for-service-1A',
      'somethingVeryLongConfigurationPropertyNameForTheService1',
      '/am/json/realms/root/realms/alpha/realm-config/services',
      // short, or lacking a digit, an upper case letter or a lower case letter, or without variety
      'a1b2c3d4e5f60718293a4b5c6d7e8f9',
      'z'.repeat(60),
      'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ',
      'GhIjKl'.repeat(10),
      'z1'.repeat(30),
      'Z1'.repeat(30),
      '13:1e:9c:46:98:b4:61:db',
      // long and random, but without a digit, without an upper case letter, without a lower case letter
      'CAejJOwqHovShQfFMmVuaCCDyaIsMrPVzAKEiJUzMzld',
      'p9002oggxel8u2tm2ghrfgc9qe6eni5errhr93qntsw5',
      '31NWROQT0OA9YBRVP66Q8KK5JBAVIX0TENBG1MOKJFB0',
      // a path of random segments is a path
      '/HTy_jtOE19eg3o8ju0rkcvDIdQnrr_ewkSRjJg0aFGLc',
    ]) {
      expect(scanString(value)).toEqual([]);
    }
    // the same strings in a row of the public fixture are no finding
    const result = scanOne('settings/audit.json', {
      type: 'audit',
      scope: 'global',
      keep: [],
      default: {
        excludeIf: [
          '/access/http/request/queryParameters/IDToken1',
          'Welcome to Frodo 5 and thanks for using it every day',
        ],
      },
    });
    expect(result.code).toBe(0);
  });

  it('knows the entropy rule: a long token of letters and digits that spells words is no blob, a random one is', () => {
    const words = 'AccessTokenRefreshServiceConfiguration1ForTheDefaultRealm';
    expect(scanString(words)).toEqual([]);
    expect(scanString(`${words.slice(0, 20)}x9Q`.repeat(1))).toEqual([]);
    expect(scanString('Zr5T0kLm3XvB9wYc1HnD6sEj2UaP7oIfG4tRyWx0eM')).toEqual([
      'BLOB',
    ]);
  });

  it('finds a user and a password in front of the host of a URL, and not a reference there', () => {
    for (const value of [
      ['ldap://admin:hunter2planted', 'directory.internal:389'].join('@'),
      'https://svc:s3cret@internal/path',
    ]) {
      const result = scanOne('data/lists.json', { url: value });
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK URL-PASSWORD data/lists.json url');
      expectNoValue(result);
    }
    for (const value of [
      'ldap://&{ds.user}:&{ds.pass}@directory.internal',
      'https://internal/path:80@x',
      'https://user@internal/path',
      'a:b@c',
    ]) {
      expect(scanString(value)).not.toContain('URL-PASSWORD');
    }
  });

  it('finds a secret named in a value: a pair of name and value', () => {
    const result = scanOne('settings/sample.json', {
      type: 'sample',
      scope: 'global',
      keep: [],
      default: {
        items: [
          { name: 'password', value: 'hunter2planted' },
          { name: 'timeout', value: 'hunter2planted' },
        ],
      },
    });
    expect(result.code).toBe(3);
    expect(result.out).toContain(
      'LEAK SECRET-KEY settings/sample.json default.items.0.value'
    );
    expect(result.out).not.toContain('default.items.1.value');
    expectNoValue(result);
  });

  it('reads a platform UUID as no finding, from the manifest or from a file', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'lists.json', { ids: [PLANTED.UUID] });
    const deny = denyFile(work);
    expect(run(['--in', root, '--deny', deny]).code).toBe(3);

    put(root, 'manifest.json', { platformIds: [PLANTED.UUID.toUpperCase()] });
    expect(run(['--in', root, '--deny', deny, '--lists-only']).code).toBe(0);

    fs.rmSync(path.join(root, 'manifest.json'));
    const ids = path.join(work, 'ids.json');
    fs.writeFileSync(ids, JSON.stringify([PLANTED.UUID]));
    expect(
      run(['--in', root, '--deny', deny, '--platform-ids', ids, '--lists-only'])
        .code
    ).toBe(0);
  });
});

describe('a key that looks like a secret (R3)', () => {
  const row = (defaults) => ({
    type: 'sample',
    scope: 'global',
    default: defaults,
    keep: [],
  });

  it('may hold a reference without a default, a boolean, null or an empty string and nothing else', () => {
    for (const value of [
      '&{esv.sample.key}',
      '${SAMPLE}',
      '&{rs.sample-1.secret}',
      true,
      false,
      null,
      '',
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ clientSecret: value })
      );
      expect(result.code).toBe(0);
    }
    for (const value of [
      'hunter2planted',
      12345,
      'prefix-&{esv.x}',
      '&{}',
      ['a'],
      { $crypto: { value: 'x' } },
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ clientSecret: value })
      );
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        'LEAK SECRET-KEY settings/sample.json default.clientSecret'
      );
      expectNoValue(result);
    }
  });

  it('does not take a placeholder with a clear-text default for a reference', () => {
    for (const value of [
      '&{esv.x|hunter2planted}',
      '${SAMPLE|hunter2planted}',
      '&{esv.x|}',
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ clientSecret: value, nested: { password: value } })
      );
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        'LEAK SECRET-KEY settings/sample.json default.clientSecret'
      );
      expect(result.out).toContain('default.nested.password');
      expectNoValue(result);
    }
  });

  it('applies to everything below the key, whatever the nested key is called', () => {
    const result = scanOne(
      'settings/sample.json',
      row({ credentials: { data: 'hunter2planted', iv: '&{esv.iv}' } })
    );
    expect(result.code).toBe(3);
    expect(result.out).toContain('default.credentials.data');
    expect(result.out).not.toContain('default.credentials.iv');
  });

  it('matches the words in the middle of a key, in any case', () => {
    for (const key of [
      'passwordAttribute2',
      'x_API_KEY_y',
      'api.key',
      'myPrivateKey',
      'JWKS',
      'accessToken',
      'passphrase',
      'sharedKey',
      'signingKey',
      'encryption-key',
      'pwd',
      'trustedPem',
      'key',
      'Key',
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ [key]: 'hunter2planted' })
      );
      expect(result.code).toBe(3);
    }
  });

  it('matches a name that ends in key, except the names of the public fixtures that are no secret', () => {
    for (const key of [
      'accessKey',
      'masterKey',
      'hmacKey',
      'authKey',
      'privKey',
      'confirmationIdHmacKey',
      'statelessEncryptionAesKey',
      'passwd',
      'user_passwd',
      'key',
      'pass.word',
      'private.key',
      // only the exact public names are exempt, never a name that holds the word
      'publicAccessKey',
      'myPublicMasterKey',
      'public_key_password',
      'publicKeyPassword',
      'publicprimaryKey',
      'xprimaryKey',
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ [key]: 'hunter2planted' })
      );
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        `LEAK SECRET-KEY settings/sample.json default.${key.replaceAll('.', '\\.')}`
      );
    }
    // the key is in the middle (keyAlias), or the name is a public key or the name of a key, or a flag
    for (const key of [
      'keyAlias',
      'keyStoreType',
      'primaryKey',
      'publicKey',
      'clientJwtPublicKey',
      'authenticationIdKey',
      'sessionDataKey',
      'sharedStateKey',
      'requiresResidentKey',
      'monkeyName',
    ]) {
      const result = scanOne(
        'settings/sample.json',
        row({ [key]: 'a plain value' })
      );
      expect(result.code).toBe(0);
    }
  });

  it('finds a secret named in a value in any of the usual shapes of a pair, a tuple or a text', () => {
    const shapes = [
      { Name: 'password', Value: 'hunter2planted' },
      { key: 'password', value: 'hunter2planted' },
      { id: 'password', val: 'hunter2planted' },
      { field: 'api_key', values: ['hunter2planted'] },
      { attribute: 'sharedKey', data: 'hunter2planted' },
      { property: 'secret', value: 'hunter2planted' },
      ['password', 'hunter2planted'],
      ['accessKey', 'hunter2planted', 'x'],
      'jdbc:sample://internal/db?user=app&password=hunter2planted',
      'password=hunter2planted',
    ];
    shapes.forEach((shape, index) => {
      const result = scanOne('settings/sample.json', row({ items: [shape] }));
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        'LEAK SECRET-KEY settings/sample.json default.items.0'
      );
      expectNoValue(result);
      expect(index).toBeLessThan(shapes.length);
    });
    // a pair or a tuple that does not name a secret, a path that holds the word, or a reference, is no finding
    for (const shape of [
      { name: 'timeout', value: 'a plain value' },
      { name: '/access/http/request/queryParameters/IDToken1', value: 'x' },
      ['timeout', 'a plain value'],
      ['password'],
      ['password', 'a', 'b', 'c'],
      'a sentence about a password=&{esv.x} reference',
      'user=app&password=&{esv.sample.pass}',
      'order=desc',
    ]) {
      const result = scanOne('settings/sample.json', row({ items: [shape] }));
      expect(result.code).toBe(0);
    }
  });

  it('is only checked in the rows of defaults, not in lists or other data', () => {
    expect(
      scanOne('lists.json', { secrets: ['alpha-store'] }, ['--lists-only']).code
    ).toBe(0);
    expect(
      scanOne('settings/sample.json', row({ secrets: ['alpha-store'] })).code
    ).toBe(3);
    // the folder name is an option
    const other = scanOne(
      'rows/sample.json',
      row({ secrets: ['alpha-store'] }),
      ['--settings-dir', 'rows']
    );
    expect(other.code).toBe(3);
  });
});

describe('the platform-field allow-list', () => {
  const row = (type, defaults) => ({
    type,
    scope: 'global',
    default: defaults,
    keep: [],
  });

  it('holds key paths, exact platform values or shapes, and reasons, and no value of a tenant', () => {
    expect(PLATFORM_FIELD_ALLOW.length).toBeGreaterThan(0);
    for (const entry of PLATFORM_FIELD_ALLOW) {
      expect(
        Object.keys(entry)
          .filter((k) => !['exact', 'value'].includes(k))
          .sort()
      ).toEqual(['path', 'reason', 'rules', 'type']);
      // exactly one of: the strings the platform ships, or a shape
      expect(Object.hasOwn(entry, 'exact')).not.toBe(
        Object.hasOwn(entry, 'value')
      );
      expect(Array.isArray(entry.path)).toBe(true);
      expect(entry.reason.length).toBeGreaterThan(10);
      expect(
        entry.rules.every((r) =>
          ['HOST', 'EMAIL', 'UUID', 'IPV4', 'BLOB', 'SECRET-KEY'].includes(r)
        )
      ).toBe(true);
      if (entry.exact) {
        expect(entry.exact.length).toBeGreaterThan(0);
        for (const text of entry.exact) {
          // an exact value trips no rule that its entry does not exempt
          expect(
            scanString(text).filter((rule) => !entry.rules.includes(rule))
          ).toEqual([]);
        }
      } else {
        expect(Object.keys(VALUE_SHAPES)).toContain(entry.value);
      }
    }
  });

  it('lets each platform field pass while it holds the value the platform ships', () => {
    const cases = [
      [
        'password-policy',
        { passwordAttribute: 'password' },
        'password-policy passwordAttribute',
      ],
      [
        'idm-authentication',
        { rsFilter: { tokenIntrospectUrl: 'http://am/am/oauth2/introspect' } },
        'idm-authentication rsFilter.tokenIntrospectUrl',
      ],
      [
        'idm-authentication',
        { rsFilter: { clientSecret: '&{rs.client.secret|password}' } },
        'idm-authentication rsFilter.clientSecret',
      ],
      [
        'email-provider',
        { auth: { username: PLATFORM_USER } },
        'email-provider auth.username',
      ],
      [
        'password-policy',
        { defaultPasswordStorageScheme: [{ _id: 'PBKDF2-HMAC-SHA256' }] },
        'password-policy defaultPasswordStorageScheme.*._id',
      ],
      [
        'password-policy',
        { validator: [{ minPasswordLength: 10, maxPasswordLength: 0 }] },
        'password-policy validator.*.minPasswordLength',
      ],
      [
        'audit',
        { eventTopics: { activity: { passwordFields: ['password'] } } },
        'audit eventTopics.*.passwordFields',
      ],
    ];
    for (const [type, defaults, note] of cases) {
      const result = scanOne(`settings/${type}.json`, row(type, defaults));
      expect(result.out).toContain(`NOTE allow-list: ${note}`);
      expect(result.code).toBe(0);
    }
  });

  it('stops exempting when the value is not the one the platform ships', () => {
    const cases = [
      ['password-policy', { passwordAttribute: 'hunter2planted' }],
      ['password-policy', { passwordAttribute: 'hunter2planted value' }],
      [
        'idm-authentication',
        { rsFilter: { tokenIntrospectUrl: 'http://x/hunter2planted' } },
      ],
      [
        'idm-authentication',
        {
          rsFilter: { tokenIntrospectUrl: `https://${PLANTED.HOST.slice(8)}` },
        },
      ],
      [
        'idm-authentication',
        { rsFilter: { clientSecret: '&{rs.client.secret|hunter2planted}' } },
      ],
      [
        'password-policy',
        { defaultPasswordStorageScheme: [{ _id: 'hunter2planted' }] },
      ],
      [
        'password-policy',
        { validator: [{ minPasswordLength: 'hunter2planted' }] },
      ],
      // a number is a number: the string of one is not
      ['password-policy', { validator: [{ minPasswordLength: '10' }] }],
      ['password-policy', { validator: [{ maxPasswordLength: '0' }] }],
      [
        'audit',
        { eventTopics: { activity: { passwordFields: ['hunter2planted'] } } },
      ],
    ];
    for (const [type, defaults] of cases) {
      const result = scanOne(`settings/${type}.json`, row(type, defaults));
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK SECRET-KEY');
      expectNoValue(result);
    }
  });

  it('takes a placeholder for the SMTP user only with the exact default text of the platform', () => {
    for (const value of [
      PLANTED.EMAIL,
      `&{aic.customer.sasl.user|${PLANTED.EMAIL}}`,
      `&{esv.mine|${PLANTED.EMAIL}}`,
      '$' + `{anything|${PLANTED.EMAIL}}`,
      `${PLATFORM_USER}x`,
    ]) {
      const result = scanOne(
        'settings/email-provider.json',
        row('email-provider', { auth: { username: value } })
      );
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        'LEAK EMAIL settings/email-provider.json default.auth.username'
      );
      expectNoValue(result);
    }
  });

  it('exempts only the type and the path it names', () => {
    const wrongType = scanOne(
      'settings/audit.json',
      row('audit', { passwordAttribute: 'password' })
    );
    expect(wrongType.code).toBe(3);
    const wrongPath = scanOne(
      'settings/password-policy.json',
      row('password-policy', { other: { passwordAttribute: 'password' } })
    );
    expect(wrongPath.code).toBe(3);
    const notInDefault = scanOne('settings/password-policy.json', {
      passwordAttribute: 'password',
    });
    expect(notInDefault.code).toBe(3);
  });

  it('never exempts a JWT, a private key, a certificate or a denylist string', () => {
    const work = tmp();
    const allow = path.join(work, 'allow.json');
    fs.writeFileSync(
      allow,
      JSON.stringify([
        {
          type: 'password-policy',
          path: 'passwordAttribute',
          rules: ['SECRET-KEY', 'EMAIL', 'HOST', 'UUID', 'IPV4'],
          value: 'identifier',
          reason: 'a test entry',
        },
      ])
    );
    for (const value of [
      PLANTED.JWT,
      PLANTED.PEM,
      PLANTED.CERT,
      PLANTED.DENY,
    ]) {
      const result = scanOne(
        'settings/password-policy.json',
        row('password-policy', { passwordAttribute: value }),
        ['--allow', allow]
      );
      expect(result.code).toBe(3);
      expectNoValue(result);
    }
  });

  it('never exempts a password in a URL, and refuses an entry that tries to', () => {
    const work = tmp();
    const url = ['ldap://admin:hunter2planted', 'directory.internal:389'].join(
      '@'
    );
    const write = (rules) => {
      const file = path.join(work, 'allow.json');
      fs.writeFileSync(
        file,
        JSON.stringify([
          {
            type: 'password-policy',
            path: 'passwordAttribute',
            rules,
            value: 'identifier',
            reason: 'a test entry',
          },
        ])
      );
      return file;
    };
    // an entry for every rule that can be exempted leaves the URL a finding
    const result = scanOne(
      'settings/password-policy.json',
      row('password-policy', { passwordAttribute: url }),
      [
        '--allow',
        write(['SECRET-KEY', 'EMAIL', 'HOST', 'UUID', 'IPV4', 'BLOB']),
      ]
    );
    expect(result.code).toBe(3);
    expect(result.out).toContain(
      'LEAK URL-PASSWORD settings/password-policy.json default.passwordAttribute'
    );
    expectNoValue(result);
    // and an entry that names the rule is refused
    const refused = scanOne(
      'settings/password-policy.json',
      row('password-policy', { passwordAttribute: 'password' }),
      ['--allow', write(['URL-PASSWORD'])]
    );
    expect(refused.code).toBe(2);
    expect(refused.err).toMatch(/^baseline-leakscan: ALLOW-RULE --allow/);
  });

  it('takes extra entries from a file, and refuses one that is malformed or exempts a hard rule', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'settings/audit.json', row('audit', { tokenLifetime: 3600 }));
    const deny = denyFile(work);
    expect(run(['--in', root, '--deny', deny]).code).toBe(3);
    const write = (entries) => {
      const file = path.join(work, 'allow.json');
      fs.writeFileSync(file, JSON.stringify(entries));
      return file;
    };
    const entry = {
      type: 'audit',
      path: 'tokenLifetime',
      rules: ['SECRET-KEY'],
      value: 'number',
      reason: 'a lifetime in seconds',
    };
    expect(
      run(['--in', root, '--deny', deny, '--allow', write([entry])]).code
    ).toBe(0);
    // a value of the platform can be named exactly instead of by shape
    const exact = {
      type: 'audit',
      path: 'tokenLifetime',
      rules: ['SECRET-KEY'],
      exact: ['3600'],
      reason: 'a lifetime in seconds',
    };
    // ... and then it exempts that value and no other
    const exactRoot = path.join(work, 'exact');
    put(
      exactRoot,
      'settings/audit.json',
      row('audit', { tokenLifetime: '3600' })
    );
    expect(
      run(['--in', exactRoot, '--deny', deny, '--allow', write([exact])]).code
    ).toBe(0);
    put(
      exactRoot,
      'settings/audit.json',
      row('audit', { tokenLifetime: '3601' })
    );
    expect(
      run(['--in', exactRoot, '--deny', deny, '--allow', write([exact])]).code
    ).toBe(3);
    for (const bad of [
      [{ ...entry, reason: ' ' }],
      [{ ...entry, rules: ['JWT'] }],
      [{ ...entry, value: 'anything' }],
      [{ ...entry, rules: [] }],
      [{ ...entry, exact: ['3600'] }],
      [{ ...exact, exact: [] }],
      [{ ...exact, exact: [''] }],
      [{ ...exact, exact: [3600] }],
      [{ type: entry.type, path: entry.path, rules: entry.rules, reason: 'x' }],
      { not: 'a list' },
    ]) {
      const result = run(['--in', root, '--deny', deny, '--allow', write(bad)]);
      expect(result.code).toBe(2);
      expect(result.err).toMatch(/^baseline-leakscan: ALLOW-/);
    }
  });
});

describe('what the tool reads, and what it says', () => {
  it('exits 2 on a bad command line and says what is missing, never a value', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', {});
    const deny = denyFile(work);
    expect(run([]).code).toBe(2);
    expect(run(['--in', root]).code).toBe(2);
    expect(run(['--in', root, '--deny', deny, '--bogus', 'x']).code).toBe(2);
    expect(run(['--in', path.join(work, 'missing'), '--deny', deny]).code).toBe(
      2
    );
    expect(
      run(['--in', root, '--deny', path.join(work, 'missing.txt')]).code
    ).toBe(2);
    const weak = run(['--in', root, '--deny', denyFile(work, ['ok', 'abc'])]);
    expect(weak.code).toBe(2);
    expect(weak.err).toContain('DENY-SHORT --deny/line 1');
    const lists = ['--in', root, '--patterns-only', '--lists-only'];
    expect(run(lists).code).toBe(0);
    expect(run(lists).out).toContain('NOTE denylist not used');
    expect(run(['--help']).out).toContain('usage:');
  });

  it('refuses a denylist that holds no string, because the DENY rule would be off without a word', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', { x: PLANTED.DENY });
    for (const lines of [[], [''], ['# only a comment', '', '   ']]) {
      const result = run(['--in', root, '--deny', denyFile(work, lines)]);
      expect(result.code).toBe(2);
      expect(result.err).toBe('baseline-leakscan: DENY-EMPTY --deny');
      expect(result.out).toBe('');
    }
    // the explicit way to run without one says so, and the two do not go together
    const without = run(['--in', root, '--patterns-only', '--lists-only']);
    expect(without.out).toContain('NOTE denylist not used');
    expect(
      run(['--in', root, '--patterns-only', '--deny', denyFile(work)]).code
    ).toBe(2);
  });

  it('exits 5 for a folder that holds no file, and says which folder option', () => {
    const work = tmp();
    const empty = path.join(work, 'empty');
    fs.mkdirSync(path.join(empty, 'sub'), { recursive: true });
    const result = run(['--in', empty, '--deny', denyFile(work)]);
    expect(result.code).toBe(5);
    expect(result.err).toBe('baseline-leakscan: NO-FILES --in');
    expect(result.out).toBe('');
    expect(run(['--in', empty, '--patterns-only']).code).toBe(5);
  });

  it('does not end clean when the secret-key rule had no row to read, unless the caller says the folder holds lists only', () => {
    const work = tmp();
    const deny = denyFile(work);
    // the rows folder pointed at directly, or rows in a folder of another name
    const inside = path.join(work, 'settings');
    put(inside, 'x.json', { default: { password: 'hunter2planted' } });
    put(path.join(work, 'rows'), 'x.json', {
      default: { password: 'hunter2planted' },
    });
    for (const dir of [inside, path.join(work, 'rows')]) {
      const lost = run(['--in', dir, '--deny', deny]);
      expect(lost.code).toBe(5);
      expect(lost.err).toBe('baseline-leakscan: NO-ROWS --in');
      expect(lost.out).toBe('');
      expectNoValue(lost);
    }
    // the flag says that there are no rows: the note says what was not read, and the run ends clean
    const lists = run(['--in', inside, '--deny', deny, '--lists-only']);
    expect(lists.code).toBe(0);
    expect(lists.out).toContain(
      'NOTE SECRET-KEY not applied: no JSON file below a folder named settings'
    );
    // a finding of another rule outranks it, with the note
    const leaking = tmp();
    put(path.join(leaking, 'tree'), 'lists.json', { x: PLANTED.EMAIL });
    const other = run([
      '--in',
      path.join(leaking, 'tree'),
      '--deny',
      denyFile(leaking),
    ]);
    expect(other.code).toBe(3);
    expect(other.out).toContain('NOTE SECRET-KEY not applied');
    expect(other.out).toContain('LEAK EMAIL lists.json');
  });

  it('applies the secret-key rule where there is a row, whatever the flag', () => {
    const work = tmp();
    const deny = denyFile(work);
    put(path.join(work, 'settings'), 'x.json', {
      default: { password: 'hunter2planted' },
    });
    for (const extra of [[], ['--lists-only']]) {
      const found = run(['--in', work, '--deny', deny, ...extra]);
      expect(found.code).toBe(3);
      expect(found.out).toContain(
        'LEAK SECRET-KEY settings/x.json default.password'
      );
      expect(found.out).not.toContain('NOTE SECRET-KEY not applied');
      expectNoValue(found);
    }
    // another folder name is an option
    put(path.join(work, 'rows'), 'y.json', { default: { token: 'x1' } });
    const named = run(['--in', work, '--deny', deny, '--settings-dir', 'rows']);
    expect(named.code).toBe(3);
    expect(named.out).toContain('LEAK SECRET-KEY rows/y.json default.token');
    expect(named.out).not.toContain('settings/x.json');
  });

  it('prints only the code of an error it did not expect', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', {});
    const locked = path.join(root, `locked-${PLANTED.DENY.slice(0, 7)}`);
    fs.mkdirSync(locked);
    fs.chmodSync(locked, 0o000);
    try {
      const result = run(['--in', root, '--deny', denyFile(work)]);
      expect(result.code).toBe(2);
      expect(result.err).toBe('baseline-leakscan: INTERNAL EACCES');
      expect(result.out).toBe('');
    } finally {
      fs.chmodSync(locked, 0o700);
    }
  });

  it('refuses a link instead of following it out of the folder', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', {});
    const outside = path.join(work, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify({ leak: PLANTED.JWT }));
    fs.symlinkSync(outside, path.join(root, 'link.json'));
    const result = run(['--in', root, '--deny', denyFile(work)]);
    expect(result.code).toBe(2);
    expect(result.err).toBe('baseline-leakscan: SYMLINK link.json');
    expectNoValue(result);
  });

  it('writes nothing', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', { x: PLANTED.EMAIL });
    put(root, 'sub/b.json', { x: 1 });
    const listing = () =>
      fs.readdirSync(work, { recursive: true }).sort().join('\n');
    const before = listing();
    run(['--in', root, '--deny', denyFile(work)]);
    expect(listing()).toBe(`${before}\ndeny.txt`.split('\n').sort().join('\n'));
  });

  it('stays quiet about more than it needs to: a long list is cut and counted', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', {
      list: Array.from({ length: 250 }, () => PLANTED.EMAIL),
    });
    const result = run(['--in', root, '--deny', denyFile(work)]);
    expect(result.code).toBe(3);
    expect(result.out).toContain('... 50 more');
  });

  it('exits with its code when it runs as a process, and says no value on either stream', () => {
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'data/a.json', {
      token: PLANTED.JWT,
      mail: PLANTED.EMAIL,
      host: PLANTED.HOST,
    });
    const deny = denyFile(work);
    const leak = spawnSync(
      process.execPath,
      [TOOL, '--in', root, '--deny', deny],
      { encoding: 'utf8' }
    );
    expect(leak.status).toBe(3);
    expect(leak.stdout).toContain('LEAK JWT data/a.json token');
    for (const fragment of FRAGMENTS) {
      expect(`${leak.stdout}${leak.stderr}`).not.toContain(fragment);
    }
    const usage = spawnSync(process.execPath, [TOOL, '--in'], {
      encoding: 'utf8',
    });
    expect(usage.status).toBe(2);
    put(root, 'data/a.json', { ok: 1 });
    const clean = spawnSync(
      process.execPath,
      [TOOL, '--in', root, '--deny', deny, '--lists-only'],
      { encoding: 'utf8' }
    );
    expect(clean.status).toBe(0);
    const norows = spawnSync(
      process.execPath,
      [TOOL, '--in', root, '--deny', deny],
      {
        encoding: 'utf8',
      }
    );
    expect(norows.status).toBe(5);
  });
});

describe('what a JSON file can hide from the parser', () => {
  const row = (defaults) =>
    `{"type":"sample","scope":"global","keep":[],"default":${defaults}}`;

  it('finds a value in the first of two equal keys, which the parser drops', () => {
    for (const [defaults, rule] of [
      [`{"a":"${PLANTED.JWT}","a":"ok"}`, 'JWT'],
      [`{"a":"owner ${PLANTED.DENY}","a":"ok"}`, 'DENY'],
      [
        `{"${'pass' + 'word'}":"hunter2planted","${'pass' + 'word'}":"&{esv.x}"}`,
        'DUPLICATE-KEY',
      ],
      [`{"x":[{"k":1},{"a":"${PLANTED.EMAIL}","a":"ok"}]}`, 'DUPLICATE-KEY'],
    ]) {
      const result = scanOne('settings/sample.json', row(defaults));
      expect(result.code).toBe(3);
      expect(result.out).toContain(`LEAK ${rule} settings/sample.json`);
      expectNoValue(result);
    }
    // the repeated key is a finding of its own, with the path of the object
    const dup = scanOne(
      'settings/sample.json',
      row('{"x":[{"k":1},{"a":1,"a":2}],"b":1,"b":2}')
    );
    expect(dup.out).toContain(
      'LEAK DUPLICATE-KEY settings/sample.json default.x.1.a'
    );
    expect(dup.out).toContain(
      'LEAK DUPLICATE-KEY settings/sample.json default.b'
    );
    // a file that is not a row, and one with the key in different escapes, are read the same way
    const lists = scanOne('lists.json', '{"a":1,"a":2}', ['--lists-only']);
    expect(lists.code).toBe(3);
    expect(lists.out).toContain('LEAK DUPLICATE-KEY lists.json a');
    const escaped = scanOne('lists.json', '{"a":1,"\\u0061":2}', [
      '--lists-only',
    ]);
    expect(escaped.out).toContain('LEAK DUPLICATE-KEY lists.json a');
  });

  it('looks at the text of the file for what no allow-list entry can exempt, once per rule', () => {
    const result = scanOne(
      'settings/sample.json',
      row(`{"a":"${PLANTED.JWT}","b":"${PLANTED.JWT}"}`)
    );
    expect(result.code).toBe(3);
    expect(result.out.match(/LEAK JWT/g)).toHaveLength(2); // the two leaves, no more for the text
    expect(result.out).not.toMatch(/LEAK JWT settings\/sample\.json line/);
    // a clean file with an exempt value is not made a finding by the text
    const exempt = scanOne('settings/email-provider.json', {
      type: 'email-provider',
      scope: 'global',
      keep: [],
      default: { auth: { username: PLATFORM_USER } },
    });
    expect(exempt.code).toBe(0);
  });

  it('reads a document nested deeper than 256 levels as a finding, not as a crash', () => {
    const deep = `${'['.repeat(5000)}1${']'.repeat(5000)}`;
    const result = scanOne('lists.json', deep, ['--lists-only']);
    expect(result.code).toBe(3);
    expect(result.out).toContain('LEAK TOO-DEEP lists.json');
    expect(result.err).toBe('');
  });
});

describe('what the patterns do with hosts, names and text', () => {
  it('pins each built-in host pattern, with one value that it takes and one neighbour that it leaves', () => {
    const forgeblocks = ['forge', 'blocks.com'].join('');
    for (const [take, leave] of [
      [`planted-tenant.${forgeblocks}`, 'forgeblocks'],
      ['planted-tenant.id.forgerock.io', 'forgerock.io'],
      ['planted-tenant.id.forgerock.io', 'docs.forgerock.io'],
      ['auth.pingone.com', 'pingone'],
      ['auth.pingone.eu', 'a note about PingOne'],
      ['auth.pingone.asia', 'pingidentity.com'],
    ]) {
      expect(scanString(take)).toEqual(['HOST']);
      expect(scanString(leave)).toEqual([]);
    }
    // each one is found in a value, and removed by redact: the second test of the host patterns is in BaselineRedact
    for (const host of ['x.id.forgerock.io', 'x.pingone.com']) {
      const result = scanOne('data/lists.json', { url: `https://${host}/am` });
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK HOST data/lists.json url');
    }
  });

  it('takes an absolute URL or a name with a port for a tenant host, unless the host is a constant of the platform or a reference', () => {
    for (const value of [
      'https://login.example.org/am',
      'http://dir.internal',
      'ldap://directory.internal:389',
      'ldaps://directory.example.net/dc=x',
      'wss://push.example.org/ws',
      'directory.internal:389',
      'see https://login.example.org/am for the page',
    ]) {
      expect(scanString(value)).toEqual(['HOST']);
    }
    for (const value of [
      'http://localhost:8080/am',
      'http://127.0.0.1/am',
      'https://&{fqdn}/am',
      'https://${HOST}:8443/am',
      'localhost:8080',
      'app.example.com',
      'version 10.30:15',
      'a/b/c:80',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
      'ftp://nothing',
    ]) {
      expect(scanString(value)).toEqual([]);
    }
  });

  it('matches a name written in another form: normalised, with invisible characters left out', () => {
    // full-width, with a zero-width space, and an accent written in two ways
    const wide = 'ｐｌａｎｔｅｄ-ｔｅｎａｎｔ．ｆｏｒｇｅｂｌｏｃｋｓ．ｃｏｍ';
    expect(scanString(wide)).toEqual(['HOST']);
    expect(scanString(`planted-tenant.forge\u200Bblocks.com`)).toEqual([
      'HOST',
    ]);
    expect(scanString(`planted-tenant.forge\u00ADblocks.com`)).toEqual([
      'HOST',
    ]);
    const nfc = 'caf\u00e9-planted';
    const nfd = 'cafe\u0301-planted';
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'lists.json', { x: `a ${nfd} b` });
    for (const spelling of [nfc, nfd]) {
      const deny = denyFile(work, [spelling]);
      const result = run(['--in', root, '--deny', deny, '--lists-only']);
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK DENY lists.json x');
    }
  });

  it('finds a long token that stands inside a text, a placeholder default or an assignment', () => {
    const token = 'pvPS3/oIUjYMiA4khArd8HbHkYONqJweZVwEd+H2h5Cd';
    for (const value of [
      `${token} x`,
      `the key is ${token} here`,
      `&{esv.sample|${token}}`,
      `key=${token}`,
      `a:${token},b`,
      `"${token}"`,
    ]) {
      expect(scanString(value)).toContain('BLOB');
    }
    // sentences and paths that hold no token are left alone
    for (const value of [
      'Welcome to Frodo 5 and thanks for using it every day',
      'see /access/http/request/queryParameters/IDToken1 for details',
      'a=b, c=d; e:f',
    ]) {
      expect(scanString(value)).toEqual([]);
    }
  });

  it('does not take the digest of a file, as the report of redact writes it, for a key', () => {
    const digest =
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    expect(scanString(`sha256:${digest}`)).toEqual([]);
    // the same digits without the prefix, or with a digit missing, are a blob
    expect(scanString(digest)).toEqual(['BLOB']);
    expect(scanString(`sha256:${digest.slice(1)}`)).toEqual(['BLOB']);
    expect(scanString(`md5:${digest}`)).toEqual(['BLOB']);
  });

  it('takes an upper case UUID for a UUID', () => {
    expect(scanString(PLANTED.UUID.toUpperCase())).toEqual(['UUID']);
    expect(scanString(PLANTED.UUID)).toEqual(['UUID']);
  });

  it('is linear: a megabyte of one kind of token takes well under two seconds', () => {
    for (const value of [
      'a'.repeat(1e6),
      'a1B2'.repeat(250000),
      '1.2.3.'.repeat(170000),
      'a@'.repeat(500000),
      'a@a.'.repeat(250000),
      'a://'.repeat(250000),
      `x://${'a'.repeat(1e6)}`,
      `${'a'.repeat(1e6)}@x`,
      `${'a.'.repeat(5e5)}:80`,
      'password='.repeat(1e5),
    ]) {
      const started = Date.now();
      scanString(value);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });
});

describe('what a row folder may hold, and what the output shows of a name', () => {
  it('refuses a file below the rows folder that is no JSON, whatever its name', () => {
    for (const name of ['x.txt', 'x.yaml', 'x', 'x.JSON', 'x.json5']) {
      const work = tmp();
      const root = path.join(work, 'tree');
      put(root, 'settings/ok.json', {
        type: 'a',
        scope: 'global',
        keep: [],
        default: {},
      });
      put(root, `settings/${name}`, 'password=hunter2planted');
      const result = run(['--in', root, '--deny', denyFile(work)]);
      expect(result.code).toBe(5);
      expect(result.out).toContain(`NOT-A-ROW settings/${name}`);
      expect(result.err).toBe('baseline-leakscan: NOT-A-ROW --in');
      expectNoValue(result);
    }
    // a finding outranks it, and a file outside the rows folder is no concern of it
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'settings/ok.json', {
      type: 'a',
      scope: 'global',
      keep: [],
      default: { token: 'hunter2planted' },
    });
    put(root, 'settings/x.txt', 'plain');
    put(root, 'notes/x.txt', 'plain');
    expect(run(['--in', root, '--deny', denyFile(work)]).code).toBe(3);
    const fine = tmp();
    const rootB = path.join(fine, 'tree');
    put(rootB, 'settings/ok.json', {
      type: 'a',
      scope: 'global',
      keep: [],
      default: {},
    });
    put(rootB, 'notes/x.txt', 'plain');
    expect(run(['--in', rootB, '--deny', denyFile(fine)]).code).toBe(0);
  });

  it('never prints a name that holds a secret, and shows no control character of a file name', () => {
    const keyed = 'https://x.example.org/cb?password=QaPlantedPw77&a=1';
    const result = scanOne('settings/sample.json', {
      type: 'sample',
      scope: 'global',
      keep: [],
      default: { configuration: { [keyed]: 'hunter2planted' } },
    });
    expect(result.code).toBe(3);
    expect(result.out).toContain('default.configuration.<masked>');
    expect(result.out).not.toMatch(/QaPlantedPw77/);
    // a name with an escape and a line break is printed with question marks
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'lists.json', { x: 1 });
    fs.writeFileSync(path.join(root, 'bad\u001b[31m\nname.txt'), PLANTED.EMAIL);
    const named = run(['--in', root, '--deny', denyFile(work), '--lists-only']);
    expect(named.code).toBe(3);
    expect(named.out).toContain('bad?[31m?name.txt');
    expect(named.out).not.toContain('\u001b');
    expect(
      named.out.split('\n').filter((line) => line.startsWith('LEAK'))
    ).toHaveLength(1);
  });

  it('exits 2, not 3, for a file that cannot be read', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    const work = tmp();
    const root = path.join(work, 'tree');
    put(root, 'a.json', {});
    put(root, 'locked.json', {});
    fs.chmodSync(path.join(root, 'locked.json'), 0o000);
    try {
      const result = run([
        '--in',
        root,
        '--deny',
        denyFile(work),
        '--lists-only',
      ]);
      expect(result.code).toBe(2);
      expect(result.err).toBe('baseline-leakscan: READ locked.json');
    } finally {
      fs.chmodSync(path.join(root, 'locked.json'), 0o600);
    }
  });

  it('finds the whole names of the usual secrets in a configuration, and not a longer word that holds one', () => {
    for (const key of [
      'authorization',
      'connectionString',
      'dsn',
      'psk',
      'sas',
      'sessionId',
      'sid',
      'pass',
      'pin',
      'salt',
      'otp',
      'bearer',
    ]) {
      const result = scanOne('settings/sample.json', {
        type: 'sample',
        scope: 'global',
        keep: [],
        default: { [key]: 'a plain value' },
      });
      expect(result.code).toBe(3);
    }
    for (const key of [
      'authorizationEndpoint',
      'pinned',
      'saltLength',
      'sidebar',
      'passage',
      'dsnName',
    ]) {
      const result = scanOne('settings/sample.json', {
        type: 'sample',
        scope: 'global',
        keep: [],
        default: { [key]: 'a plain value' },
      });
      expect(result.code).toBe(0);
    }
  });
});

describe('the last edges of the URL rule and of the names that are printed', () => {
  it('reads the scheme of a URL in any case', () => {
    for (const value of [
      'HTTPS://ZZTENANT.EXAMPLE.ORG/x',
      'Https://zztenant.example.org/x',
      'LDAPS://dir.zztenant.example.org:636',
      'WSS://push.zztenant.example.org',
    ]) {
      expect(scanString(value)).toEqual(['HOST']);
    }
  });

  it('takes a literal part of a host around a reference for a tenant host, and a host of references only for none', () => {
    for (const value of [
      'https://&{prefix}.zztenant.example.org/am',
      'https://${HOST}.zztenant.example.org',
      'https://zztenant-&{env}.example.org:8443/x',
      'https://am.&{domain}/x',
      'https://&{a}.zztenant/x',
    ]) {
      expect(scanString(value)).toEqual(['HOST']);
    }
    for (const value of [
      'https://&{fqdn}:8443/am',
      'https://${HOST}/x',
      'https://&{a}.&{b}/x',
      'https://user@&{fqdn}/x',
    ]) {
      expect(scanString(value)).toEqual([]);
    }
  });

  it('leaves the user part of an URL, an IPv6 literal and a bare domain with an at sign out of the host rule', () => {
    // the user is not the host, so a user on localhost is on localhost
    expect(scanString('https://svc@localhost:8080/am')).toEqual([]);
    // an IPv6 literal is named in the README as found only by the denylist
    expect(scanString('http://[::1]:8080/am')).toEqual([]);
    // a name needs a local part to be an address
    expect(scanString('@zztenant.example.org')).toEqual([]);
  });

  it('never prints a key that holds a colon or an equals sign, or that is longer than a name can be', () => {
    const work = tmp();
    const deny = denyFile(work);
    for (const key of [
      'token:QaPlantedTok99',
      'token=QaPlantedTok99',
      'x?password=QaPlantedPw77&a=1',
      `${'k'.repeat(65)}QaPlantedLong`,
      'urn:QaPlantedUrn',
    ]) {
      const root = path.join(work, 'tree', String(key.length));
      put(root, 'settings/sample.json', {
        type: 'sample',
        scope: 'global',
        keep: [],
        default: { c: { [key]: 'a plain value' }, [key]: PLANTED.JWT },
      });
      const result = run(['--in', root, '--deny', deny]);
      expect(result.code).toBe(3);
      expect(result.out).toContain('default.<masked>');
      expect(result.out).not.toMatch(/QaPlanted/);
      expect(result.out).not.toContain('kkkk');
    }
    // a plain name of a field is printed, a slash and an underscore are fine
    const plain = scanOne('settings/sample.json', {
      type: 'sample',
      scope: 'global',
      keep: [],
      default: { 'servletfilter/cors': { client_secret: 'hunter2planted' } },
    });
    expect(plain.out).toContain('default.servletfilter/cors.client_secret');
  });
});

describe('paths', () => {
  it('formats and parses a path with dots and backslashes in a segment', () => {
    const segments = ['a.b', 'c\\d', '0', 'e'];
    expect(fmtPath(segments)).toBe('a\\.b.c\\\\d.0.e');
    expect(parsePath(fmtPath(segments))).toEqual(segments);
    expect(parsePath('a.b.0')).toEqual(['a', 'b', '0']);
  });
});
