import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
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
    const result = scanOne('data/lists.json', {
      names: ['Login', 'Registration'],
      note: 'localhost 127.0.0.1 0.0.0.0',
    });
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
    const base64 = 'dGhlIHF1aWNrIEJyb3duIGZveDEyMzQ1Njc4OTBhYmNkZWY=';
    for (const value of [
      hex,
      hex.slice(0, 32),
      base64,
      `${base64.slice(0, 20)}\n${base64.slice(20)}`,
    ]) {
      const result = scanOne('data/lists.json', { note: value });
      expect(result.code).toBe(3);
      expect(result.out).toContain('LEAK BLOB data/lists.json note');
      expect(result.out).not.toContain(hex.slice(0, 12));
      expect(result.out).not.toContain(base64.slice(0, 12));
    }
    // short ids, words, paths and dotted names are no blob
    for (const value of [
      hex.slice(0, 31),
      'z'.repeat(60),
      'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ',
      // mixed case without a digit, a digit without an upper case letter, a digit without a lower case letter
      'GhIjKl'.repeat(10),
      'z1'.repeat(30),
      'Z1'.repeat(30),
      'org.forgerock.openidm.sample.configuration.Service1',
      '/am/json/realms/root/realms/alpha/realm-config/services',
    ]) {
      expect(scanString(value)).toEqual([]);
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
    expect(run(['--in', root, '--deny', deny]).code).toBe(0);

    fs.rmSync(path.join(root, 'manifest.json'));
    const ids = path.join(work, 'ids.json');
    fs.writeFileSync(ids, JSON.stringify([PLANTED.UUID]));
    expect(
      run(['--in', root, '--deny', deny, '--platform-ids', ids]).code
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

  it('is only checked in the rows of defaults, not in lists or other data', () => {
    expect(scanOne('lists.json', { secrets: ['alpha-store'] }).code).toBe(0);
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
    expect(run(['--in', root, '--patterns-only']).code).toBe(0);
    expect(run(['--in', root, '--patterns-only']).out).toContain(
      'NOTE denylist not used'
    );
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
    const without = run(['--in', root, '--patterns-only']);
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

  it('says when the secret-key rule had no row to read', () => {
    const work = tmp();
    const deny = denyFile(work);
    // the rows folder pointed at directly: the file is no row of a folder named settings
    const inside = path.join(work, 'settings');
    put(inside, 'x.json', { default: { password: 'hunter2planted' } });
    const lost = run(['--in', inside, '--deny', deny]);
    expect(lost.code).toBe(0);
    expect(lost.out).toContain(
      'NOTE SECRET-KEY not applied: no JSON file below a folder named settings'
    );
    // the same file one level up is a row, and the rule applies
    const found = run(['--in', work, '--deny', deny]);
    expect(found.code).toBe(3);
    expect(found.out).not.toContain('NOTE SECRET-KEY not applied');
    // another folder name is an option
    put(path.join(work, 'rows'), 'y.json', { default: { token: 'x1' } });
    expect(
      run(['--in', path.join(work, 'rows'), '--deny', deny]).out
    ).toContain('no JSON file below a folder named settings');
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
      [TOOL, '--in', root, '--deny', deny],
      { encoding: 'utf8' }
    );
    expect(clean.status).toBe(0);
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
