import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterEach, describe, expect, it } from '@jest/globals';
import { main as extractMain } from '../../tools/baseline/baseline-extract.mjs';
import {
  main as leakscanMain,
  makeContext,
} from '../../tools/baseline/baseline-leakscan.mjs';
import {
  covers,
  diffLeaves,
  DROP_KEYS,
  dropKeys,
  main,
  readExtract,
  redact,
  removeAt,
  tokenizeRealm,
} from '../../tools/baseline/baseline-redact.mjs';

/**
 * tools/baseline/baseline-redact.mjs turns two takes of one tenant (and
 * optionally a second tenant) into rows of platform defaults: rules R1 to R7
 * of its README, then the leak scan R8. The takes are made here from the
 * synthetic tree test/unit/baseline-trees/fresh with baseline-extract and then
 * changed in the way each test needs. The planted values are built from parts
 * so that no test source holds a token, a key or an address.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TOOL = path.join(ROOT, 'tools/baseline/baseline-redact.mjs');
const FIXTURE = path.join(ROOT, 'test/unit/baseline-trees/fresh');

const PLANTED = {
  EMAIL: ['planted.person', 'tenant-sample.example'].join('@'),
  HOST: `https://planted-tenant.${['forge', 'blocks.com'].join('')}/am`,
  UUID: 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb',
  IPV4: '10.20.30.40',
  JWT: [
    'eyJhbGciOiJub25lIn0',
    'eyJzdWIiOiJwbGFudGVkLXVzZXIifQ',
    'c2lnbmF0dXJlcGxhbnRlZA',
  ].join('.'),
  CERT: [
    '-----BEGIN ',
    'CERTIFICATE',
    '-----\nMIIplantedcert\n-----END ',
    'CERTIFICATE',
    '-----',
  ].join(''),
  SECRET: 'hunter2planted',
  DENY: 'PlantedTenantName',
};
// what the platform ships for the SMTP user, with its stock default address
const PLATFORM_USER = `&{aic.customer.sasl.user|${['donotuse', 'pingidentity.com'].join('@')}}`;
const FRAGMENTS = [
  'planted.person',
  'planted-tenant',
  'aaaaaaaa-1111',
  '10.20.30.40',
  'eyJhbGci',
  'MIIplanted',
  'hunter2planted',
  'plantedtenantname',
];

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-redact-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

const quiet = { out: () => {}, err: () => {} };

/**
 * An extract folder made from the fixture; `edit` may change the settings
 * files: it gets a function `change(relative, fn)` that rewrites one JSON file.
 */
function takeFolder(edit) {
  const dir = path.join(tmp(), 'take');
  expect(extractMain(['--tree', FIXTURE, '--out', dir], quiet)).toBe(0);
  const change = (relative, fn) => {
    const file = path.join(dir, relative);
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const result = fn(value);
    fs.writeFileSync(
      file,
      JSON.stringify(result === undefined ? value : result)
    );
  };
  if (edit) edit(change, dir);
  return dir;
}

function denyFile(lines = ['PlantedTenantName']) {
  const file = path.join(tmp(), 'deny.txt');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

function run({ take1, take2, other, extra = [], deny }) {
  const out = [];
  const err = [];
  const outDir = path.join(tmp(), 'out');
  const args = [
    '--take1',
    take1,
    '--take2',
    take2,
    ...(other ? ['--other', other] : []),
    '--deny',
    deny ?? denyFile(),
    '--out',
    outDir,
    ...extra,
  ];
  const code = main(args, { out: (l) => out.push(l), err: (l) => err.push(l) });
  const read = (relative) =>
    JSON.parse(fs.readFileSync(path.join(outDir, relative), 'utf8'));
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    dir: outDir,
    read,
    report: () => read('redact-report.json'),
    rows: () =>
      fs.existsSync(path.join(outDir, 'settings'))
        ? fs.readdirSync(path.join(outDir, 'settings')).sort()
        : [],
  };
}

/** Same change in both takes, so that it is a property of the tenant and not a difference. */
function bothTakes(edit) {
  return { take1: takeFolder(edit), take2: takeFolder(edit) };
}

function expectNoValue(result) {
  const text = `${result.out}\n${result.err}\n${
    fs.existsSync(path.join(result.dir, 'redact-report.json'))
      ? fs.readFileSync(path.join(result.dir, 'redact-report.json'), 'utf8')
      : ''
  }`;
  for (const fragment of FRAGMENTS) {
    expect(text.toLowerCase()).not.toContain(fragment.toLowerCase());
  }
}

const hasKeyAnywhere = (value, key) =>
  Array.isArray(value)
    ? value.some((v) => hasKeyAnywhere(v, key))
    : value && typeof value === 'object'
      ? Object.keys(value).some(
          (k) => k === key || hasKeyAnywhere(value[k], key)
        )
      : false;

describe('R1: structural keys are dropped at any depth', () => {
  it('drops _rev from every row, and counts what it dropped', () => {
    const takes = bothTakes((change) => {
      change('settings/global/audit.json', (o) => ({
        ...o,
        _rev: '7',
        auditServiceConfig: { ...o.auditServiceConfig, _rev: '8' },
      }));
      change('settings/realm/alpha/authn.json', (o) => ({ ...o, _rev: '9' }));
    });
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.rows().length).toBeGreaterThan(0);
    for (const row of result.rows()) {
      expect(
        hasKeyAnywhere(result.read(`settings/${row}`).default, '_rev')
      ).toBe(false);
    }
    expect(result.report().dropped._rev).toBeGreaterThanOrEqual(4);
  });

  it('has the fixed list of dropped keys and no blanket word', () => {
    expect(DROP_KEYS).toEqual(
      expect.arrayContaining([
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
      ])
    );
    expect(DROP_KEYS).not.toContain('origin');
    expect(DROP_KEYS).not.toContain('uuid');
    const counts = {};
    expect(
      dropKeys({ a: [{ _rev: 1, b: { etag: 2, c: 3 } }], origin: 'x' }, counts)
    ).toEqual({ a: [{ b: { c: 3 } }], origin: 'x' });
    expect(counts).toEqual({ _rev: 1, etag: 1 });
  });
});

describe('R2: a tenant-specific leaf is removed and its path is kept, never replaced', () => {
  it.each([
    ['host', PLANTED.HOST],
    ['e-mail address', PLANTED.EMAIL],
    ['UUID', PLANTED.UUID],
    ['IPv4 address', PLANTED.IPV4],
    ['certificate', PLANTED.CERT],
  ])(
    'a %s goes to keep, and the output holds no trace of it',
    (_name, value) => {
      const takes = bothTakes((change) => {
        change('settings/global/cors.json', (o) => ({
          ...o,
          initParams: { ...o.initParams, allowedOrigins: value },
        }));
      });
      const result = run(takes);
      expect(result.code).toBe(0);
      const row = result.read('settings/cors.json');
      expect(row.default.initParams).toEqual({
        allowedMethods: 'GET,POST',
        chainPreflight: false,
      });
      expect(row.keep).toEqual(['initParams.allowedOrigins']);
      expect(JSON.stringify(row)).not.toContain('allowedOrigins":');
      expect(result.report().kept).toEqual([
        { type: 'cors', scope: 'global', path: 'initParams.allowedOrigins' },
      ]);
      expectNoValue(result);
    }
  );

  it('takes the whole array when one of its scalar elements is tenant-specific, and only the leaf of an object element', () => {
    const takes = bothTakes((change) => {
      change('settings/global/cors.json', (o) => ({
        ...o,
        urlPatterns: ['/*', PLANTED.HOST],
      }));
      change('settings/global/access-config.json', (o) => ({
        ...o,
        configs: [{ ...o.configs[0], roles: PLANTED.EMAIL }, o.configs[1]],
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.read('settings/cors.json').keep).toEqual(['urlPatterns']);
    expect(
      result.read('settings/cors.json').default.urlPatterns
    ).toBeUndefined();
    const access = result.read('settings/access-config.json');
    expect(access.keep).toEqual(['configs.0.roles']);
    expect(access.default.configs).toHaveLength(2);
    expect(access.default.configs[0].pattern).toBe('info/*');
    expect(access.default.configs[0].roles).toBeUndefined();
  });

  it('removes a key that is tenant-specific and keeps the parent with a wildcard', () => {
    const takes = bothTakes((change) => {
      change('settings/global/audit.json', (o) => ({
        ...o,
        byRealm: { [PLANTED.UUID]: { a: 1 }, other: 2 },
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.read('settings/audit.json').default.byRealm).toEqual({
      other: 2,
    });
    expect(result.read('settings/audit.json').keep).toEqual(['byRealm.*']);
    expectNoValue(result);
  });

  it('lets the placeholder that the platform ships for the SMTP user stay, and removes any other address, with or without a placeholder around it', () => {
    const kept = run(
      bothTakes((change) => {
        change('settings/global/email-provider.json', (o) => ({
          ...o,
          auth: { ...o.auth, username: PLATFORM_USER },
        }));
      })
    );
    expect(kept.code).toBe(0);
    expect(
      kept.read('settings/email-provider.json').default.auth.username
    ).toBe(PLATFORM_USER);
    expect(kept.report().allowUsed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'email-provider',
          path: 'auth.username',
          count: 1,
        }),
      ])
    );

    for (const value of [
      PLANTED.EMAIL,
      `&{aic.customer.sasl.user|${PLANTED.EMAIL}}`,
      `&{esv.mine|${PLANTED.EMAIL}}`,
    ]) {
      const other = run(
        bothTakes((change) => {
          change('settings/global/email-provider.json', (o) => ({
            ...o,
            auth: { ...o.auth, username: value },
          }));
        })
      );
      expect(other.code).toBe(0);
      expect(
        other.read('settings/email-provider.json').default.auth.username
      ).toBeUndefined();
      expect(other.read('settings/email-provider.json').keep).toEqual([
        'auth.username',
      ]);
      expectNoValue(other);
    }
  });

  it("takes the paths a maintainer names as the customer's out of the default and into keep", () => {
    const keep = path.join(tmp(), 'keep.json');
    fs.writeFileSync(
      keep,
      JSON.stringify({
        cors: ['filterClass', 'initParams.chainPreflight', 'no.such.path'],
      })
    );
    const result = run({ ...bothTakes(), extra: ['--keep', keep] });
    expect(result.code).toBe(0);
    const row = result.read('settings/cors.json');
    expect(row.default.filterClass).toBeUndefined();
    expect(row.keep).toEqual(['filterClass', 'initParams.chainPreflight']);
  });
});

describe('R3 and R8: a secret-like key must hold a placeholder, and the scan stops the run', () => {
  it('fails a secret-like key that holds a value: exit 3, no row, no value anywhere', () => {
    const takes = bothTakes((change) => {
      change('settings/global/idm-authentication.json', (o) => ({
        ...o,
        rsFilter: { ...o.rsFilter, clientSecret: PLANTED.SECRET },
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(3);
    expect(result.out).toContain(
      'FINDING SECRET-KEY settings/idm-authentication.json default.rsFilter.clientSecret'
    );
    expect(result.rows()).toEqual([]);
    expect(result.report().findings).toEqual([
      {
        rule: 'SECRET-KEY',
        file: 'settings/idm-authentication.json',
        path: 'default.rsFilter.clientSecret',
      },
    ]);
    expectNoValue(result);
  });

  it('lets references without a default, booleans, null and empty strings through', () => {
    const takes = bothTakes((change) => {
      change('settings/global/idm-authentication.json', (o) => ({
        ...o,
        rsFilter: {
          ...o.rsFilter,
          clientSecret: '&{sample.secret}',
          tokenOk: true,
          passwordNull: null,
          secretEmpty: '',
        },
      }));
    });
    expect(run(takes).code).toBe(0);
  });

  it('stops on a placeholder with a clear-text default under a secret-like key', () => {
    const takes = bothTakes((change) => {
      change('settings/global/idm-authentication.json', (o) => ({
        ...o,
        rsFilter: {
          ...o.rsFilter,
          clientSecret: `&{sample.secret|${PLANTED.SECRET}}`,
        },
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(3);
    expect(result.out).toContain(
      'FINDING SECRET-KEY settings/idm-authentication.json default.rsFilter.clientSecret'
    );
    expect(result.rows()).toEqual([]);
    expectNoValue(result);
  });

  it('knows the platform fields that look like secrets and are none', () => {
    const result = run(bothTakes());
    expect(result.code).toBe(0);
    expect(
      result.read('settings/idm-authentication.json').default.rsFilter
        .tokenIntrospectUrl
    ).toBe('http://am/am/oauth2/introspect');
    expect(
      result.read('settings/password-policy.json').default.passwordAttribute
    ).toBe('password');
    const used = result
      .report()
      .allowUsed.map((a) => `${a.type}:${a.path}`)
      .sort();
    expect(used).toEqual([
      'idm-authentication:rsFilter.tokenIntrospectUrl',
      'password-policy:passwordAttribute',
    ]);
  });

  it.each([
    ['a JWT', PLANTED.JWT, 'JWT'],
    ['a denylist string', `the ${PLANTED.DENY} tenant`, 'DENY'],
  ])('stops on %s in a leaf instead of removing it', (_name, value, rule) => {
    const takes = bothTakes((change) => {
      change('settings/global/kba.json', (o) => ({ ...o, note: value }));
    });
    const result = run(takes);
    expect(result.code).toBe(3);
    expect(result.out).toContain(
      `FINDING ${rule} settings/kba.json default.note`
    );
    expect(result.rows()).toEqual([]);
    expectNoValue(result);
  });

  it('masks a path segment that is itself the finding', () => {
    const takes = bothTakes((change) => {
      change('settings/global/kba.json', (o) => ({
        ...o,
        [PLANTED.DENY.toLowerCase()]: 'x',
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(3);
    expect(result.out).toContain('default.<masked>');
    expectNoValue(result);
  });
});

describe('R4: the realm name becomes {realm} only if the realms are equal afterwards', () => {
  it('writes one row with {realm} when alpha and bravo are equal, and no literal realm name in it', () => {
    const result = run(bothTakes());
    expect(result.code).toBe(0);
    expect(result.rows()).toEqual(
      expect.arrayContaining([
        'org-privileges.json',
        'password-policy.json',
        'authn.json',
      ])
    );
    expect(result.rows().filter((r) => /\.(alpha|bravo)\./.test(r))).toEqual(
      []
    );
    const row = result.read('settings/org-privileges.json');
    expect(row.scope).toBe('realm');
    expect(row.realm).toBeUndefined();
    expect(JSON.stringify(row)).toContain('{realm}OrgPrivileges');
    expect(JSON.stringify(row)).not.toMatch(/alpha|bravo/);
    expect(
      result.read('settings/password-policy.json').default.resourceCollection
    ).toBe('managed/{realm}_user');
  });

  it('writes one row per realm, with the names as they are, when the realms differ', () => {
    const takes = bothTakes((change) => {
      change('settings/realm/bravo/authn.json', (o) => ({
        ...o,
        general: { ...o.general, defaultAuthLevel: 5 },
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.rows()).toEqual(
      expect.arrayContaining(['authn.alpha.json', 'authn.bravo.json'])
    );
    expect(result.rows()).not.toContain('authn.json');
    expect(result.read('settings/authn.bravo.json')).toMatchObject({
      realm: 'bravo',
      scope: 'realm',
    });
    expect(
      result.read('settings/authn.bravo.json').default.general.defaultAuthLevel
    ).toBe(5);
    expect(
      result.read('settings/authn.alpha.json').default.general.defaultAuthLevel
    ).toBe(0);
    // the types that are equal stay one row
    expect(result.rows()).toContain('org-privileges.json');
  });

  it("does not unify when the other realm's name still stands in the object, or when only one realm was read", () => {
    const mentions = bothTakes((change) => {
      change('settings/realm/alpha/org-privileges.json', (o) => ({
        ...o,
        link: 'managed/bravo_user',
      }));
    });
    expect(run(mentions).rows()).toEqual(
      expect.arrayContaining([
        'org-privileges.alpha.json',
        'org-privileges.bravo.json',
      ])
    );
    const one = run({ ...bothTakes(), extra: ['--realms', 'alpha'] });
    expect(one.rows()).toEqual(expect.arrayContaining(['authn.alpha.json']));
    expect(one.rows()).not.toContain('authn.json');
  });

  it('replaces a realm name in keys and values but not inside a longer word', () => {
    expect(
      tokenizeRealm(
        {
          alpha_user: [
            'alphaOrgPrivileges',
            'alphanumeric',
            'managed/alpha_user',
          ],
          k: 1,
        },
        'alpha'
      )
    ).toEqual({
      '{realm}_user': [
        '{realm}OrgPrivileges',
        'alphanumeric',
        'managed/{realm}_user',
      ],
      k: 1,
    });
  });
});

describe('R5: take 1 and take 2 must agree', () => {
  const differ = () => ({
    take1: takeFolder(),
    take2: takeFolder((change) => {
      change('settings/global/audit.json', (o) => ({
        ...o,
        auditServiceConfig: {
          ...o.auditServiceConfig,
          handlerForQueries: 'csv',
        },
      }));
    }),
  });

  it('exits 4 when a leaf differs outside the named volatile fields, writes no row and names the path', () => {
    const result = run(differ());
    expect(result.code).toBe(4);
    expect(result.out).toContain(
      'UNSTABLE audit auditServiceConfig.handlerForQueries'
    );
    expect(result.rows()).toEqual([]);
    expect(result.report().unstable).toEqual([
      expect.objectContaining({
        type: 'audit',
        path: 'auditServiceConfig.handlerForQueries',
      }),
    ]);
    expectNoValue(result);
  });

  it('drops a leaf that the maintainer named volatile, lists its path, and goes on', () => {
    const volatile = path.join(tmp(), 'volatile.json');
    fs.writeFileSync(
      volatile,
      JSON.stringify([
        { type: 'audit', path: 'auditServiceConfig.handlerForQueries' },
      ])
    );
    const result = run({ ...differ(), extra: ['--volatile', volatile] });
    expect(result.code).toBe(0);
    expect(
      result.read('settings/audit.json').default.auditServiceConfig
    ).toEqual({
      availableAuditEventHandlers: [
        'org.forgerock.audit.handlers.json.JsonAuditEventHandler',
      ],
    });
    expect(result.report().volatile).toEqual([
      expect.objectContaining({
        type: 'audit',
        path: 'auditServiceConfig.handlerForQueries',
      }),
    ]);
    // a name that did its work is not reported as unused
    expect(result.report().unusedVolatile).toEqual([]);
    expect(result.out).not.toContain('matched nothing');
    // the name applies to its own type and path only
    const other = path.join(tmp(), 'volatile2.json');
    fs.writeFileSync(
      other,
      JSON.stringify([
        { type: 'kba', path: 'auditServiceConfig.handlerForQueries' },
      ])
    );
    expect(run({ ...differ(), extra: ['--volatile', other] }).code).toBe(4);
  });

  it('exits 4 for an object that only one take holds', () => {
    const result = run({
      take1: takeFolder(),
      take2: takeFolder((_change, dir) =>
        fs.rmSync(path.join(dir, 'settings/global/kba.json'))
      ),
    });
    expect(result.code).toBe(4);
    expect(result.out).toContain('UNSTABLE kba');
  });

  it('compares arrays by length and position, and an array of scalars as one path', () => {
    expect(
      diffLeaves({ a: [1, 2], b: [{ c: 1 }] }, { a: [1, 3], b: [{ c: 2 }] })
    ).toEqual([['a'], ['b', '0', 'c']]);
    expect(diffLeaves({ a: [1] }, { a: [1, 2] })).toEqual([['a']]);
    expect(diffLeaves({ a: 1 }, { b: 1 })).toEqual([['a'], ['b']]);
    expect(diffLeaves({ a: 1 }, { a: { b: 1 } })).toEqual([['a']]);
    expect(diffLeaves({ a: { b: [1] } }, { a: { b: [1] } })).toEqual([]);
    expect(removeAt({ a: { b: 1, c: 2 }, d: [1, 2] }, ['a', 'b'])).toEqual({
      a: { c: 2 },
      d: [1, 2],
    });
    expect(removeAt({ d: [{ x: 1 }] }, ['d', '0', 'x'])).toEqual({});
    expect(covers(['a', '*'], ['a', 'b', 'c'])).toBe(true);
    expect(covers(['a', 'b'], ['a'])).toBe(false);
  });
});

describe('R6: what differs from the second tenant is listed, as paths only', () => {
  it('lists the leaves that differ, including the tenant-specific ones that R2 removes, and does not change the default', () => {
    const takes = bothTakes();
    const other = takeFolder((change) => {
      change('settings/global/kba.json', (o) => ({
        ...o,
        minimumAnswersToDefine: 4,
      }));
      change('settings/global/cors.json', (o) => ({
        ...o,
        initParams: { ...o.initParams, allowedOrigins: PLANTED.HOST },
      }));
      change('settings/realm/bravo/org-privileges.json', (o) => ({
        ...o,
        extra: PLANTED.EMAIL,
      }));
    });
    const result = run({ ...takes, other });
    expect(result.code).toBe(0);
    const paths = result
      .report()
      .crossTenant.map(
        (c) => `${c.type}${c.realm ? `@${c.realm}` : ''}:${c.path}`
      )
      .sort();
    expect(paths).toEqual([
      'cors:initParams.allowedOrigins',
      'kba:minimumAnswersToDefine',
      'org-privileges@bravo:extra',
    ]);
    expect(
      result.read('settings/kba.json').default.minimumAnswersToDefine
    ).toBe(2);
    expectNoValue(result);
    expect(run({ ...takes, other: takeFolder() }).report().crossTenant).toEqual(
      []
    );
  });
});

describe('R7: the rows have one stable form', () => {
  it('sorts the keys at every depth, uses two spaces and ends with a newline, and records one sha256 per file', () => {
    const result = run(
      bothTakes((change) => {
        change('settings/global/kba.json', () => ({
          z: { b: 1, a: [{ y: 1, x: 2 }] },
          a: 1,
        }));
      })
    );
    expect(result.code).toBe(0);
    const text = fs.readFileSync(
      path.join(result.dir, 'settings/kba.json'),
      'utf8'
    );
    expect(text.endsWith('}\n')).toBe(true);
    expect(text).toBe(
      '{\n  "default": {\n    "a": 1,\n    "z": {\n      "a": [\n        {\n          "x": 2,\n          "y": 1\n        }\n      ],\n      "b": 1\n    }\n  },\n  "keep": [],\n  "scope": "global",\n  "type": "kba"\n}\n'
    );
    const report = result.report();
    for (const file of result.rows()) {
      const bytes = fs.readFileSync(path.join(result.dir, 'settings', file));
      expect(report.files[`settings/${file}`]).toBe(
        `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`
      );
    }
    expect(Object.keys(report.files)).toHaveLength(result.rows().length);
  });

  it('gives the same bytes for the same input, whatever the order of the keys in the input', () => {
    const a = run(bothTakes());
    const b = run(
      bothTakes((change) => {
        change('settings/global/kba.json', (o) =>
          Object.fromEntries(Object.entries(o).reverse())
        );
      })
    );
    for (const file of a.rows()) {
      expect(fs.readFileSync(path.join(b.dir, 'settings', file), 'utf8')).toBe(
        fs.readFileSync(path.join(a.dir, 'settings', file), 'utf8')
      );
    }
  });
});

describe('what the tool reads and writes', () => {
  it('exits 2 on a bad command line and on inputs it cannot use', () => {
    const takes = bothTakes();
    const base = [
      '--take1',
      takes.take1,
      '--take2',
      takes.take2,
      '--deny',
      denyFile(),
    ];
    const go = (args) => main(args, quiet);
    expect(go([])).toBe(2);
    expect(go([...base])).toBe(2); // no --out
    expect(
      go([...base, '--out', path.join(tmp(), 'o'), '--realms', 'a b'])
    ).toBe(2);
    expect(
      go([
        ...base,
        '--out',
        path.join(tmp(), 'o'),
        '--volatile',
        path.join(tmp(), 'missing.json'),
      ])
    ).toBe(2);
    expect(
      go([...base, '--out', path.join(tmp(), 'o'), '--keep', takes.take1])
    ).toBe(2);
    expect(
      go([
        '--take1',
        takes.take1,
        '--take2',
        path.join(tmp(), 'missing'),
        '--deny',
        denyFile(),
        '--out',
        path.join(tmp(), 'o'),
      ])
    ).toBe(2);
    expect(go(['--help'])).toBe(0);
  });

  it('writes only below --out, which must be new or empty and apart from the inputs', () => {
    const takes = bothTakes();
    const args = (out, more = []) => [
      '--take1',
      takes.take1,
      '--take2',
      takes.take2,
      '--deny',
      denyFile(),
      '--out',
      out,
      ...more,
    ];
    const busy = tmp();
    fs.writeFileSync(path.join(busy, 'x'), '1');
    expect(main(args(busy), quiet)).toBe(2);
    expect(fs.readdirSync(busy)).toEqual(['x']);
    expect(main(args(path.join(takes.take1, 'inside')), quiet)).toBe(2);
    expect(fs.existsSync(path.join(takes.take1, 'inside'))).toBe(false);
    const before = fs
      .readdirSync(path.dirname(takes.take1), { recursive: true })
      .sort()
      .join('\n');
    expect(main(args(path.join(tmp(), 'ok')), quiet)).toBe(0);
    expect(
      fs
        .readdirSync(path.dirname(takes.take1), { recursive: true })
        .sort()
        .join('\n')
    ).toBe(before);
  });

  it('puts the report where --report says, but only inside --out', () => {
    const takes = bothTakes();
    const withReport = (name) => {
      const out = path.join(tmp(), 'out');
      const err = [];
      const code = main(
        [
          '--take1',
          takes.take1,
          '--take2',
          takes.take2,
          '--deny',
          denyFile(),
          '--out',
          out,
          '--report',
          name,
        ],
        { out: () => {}, err: (line) => err.push(line) }
      );
      return { code, out, err: err.join('\n') };
    };
    const inside = withReport('notes.json');
    expect(inside.code).toBe(0);
    expect(fs.existsSync(path.join(inside.out, 'notes.json'))).toBe(true);
    expect(fs.existsSync(path.join(inside.out, 'redact-report.json'))).toBe(
      false
    );
    const escaped = withReport('../escaped.json');
    expect(escaped.code).toBe(2);
    expect(escaped.err).toBe('baseline-redact: REPORT-OUTSIDE-OUT --report');
    expect(
      fs.existsSync(path.join(path.dirname(escaped.out), 'escaped.json'))
    ).toBe(false);
    // a sibling folder whose name starts like --out is outside it too
    const sibling = withReport('../out-sibling/report.json');
    expect(sibling.code).toBe(2);
    expect(sibling.err).toBe('baseline-redact: REPORT-OUTSIDE-OUT --report');
    const elsewhere = withReport(path.join(tmp(), 'elsewhere.json'));
    expect(elsewhere.code).toBe(2);
    expect(elsewhere.err).toBe('baseline-redact: REPORT-OUTSIDE-OUT --report');
  });

  it('refuses a link in a take and a settings file in a layout it does not know', () => {
    const takes = bothTakes();
    const secret = path.join(tmp(), 'secret.json');
    fs.writeFileSync(secret, '{"leak": "outside-the-take"}');
    fs.symlinkSync(
      secret,
      path.join(takes.take1, 'settings/global/linked.json')
    );
    const linked = run(takes);
    expect(linked.code).toBe(2);
    expect(linked.err).toBe(
      'baseline-redact: SYMLINK settings/global/linked.json'
    );
    expect(`${linked.out}${linked.err}`).not.toContain('outside-the-take');

    const odd = bothTakes((_change, dir) =>
      fs.writeFileSync(path.join(dir, 'settings/stray.json'), '{}')
    );
    const result = run(odd);
    expect(result.code).toBe(2);
    expect(result.err).toBe(
      'baseline-redact: EXTRACT-LAYOUT settings/stray.json'
    );
  });

  it('refuses a denylist that holds no string', () => {
    const takes = bothTakes();
    const result = run({ ...takes, deny: denyFile(['# nothing here', '']) });
    expect(result.code).toBe(2);
    expect(result.err).toBe('baseline-redact: DENY-EMPTY --deny');
    expect(fs.existsSync(result.dir)).toBe(false);
  });

  it('exits 5 for a folder that holds no settings object, and names the option', () => {
    const good = takeFolder();
    const nothing = tmp();
    fs.writeFileSync(path.join(nothing, 'lists.json'), '{}');
    const first = run({ take1: nothing, take2: good });
    expect(first.code).toBe(5);
    expect(first.err).toBe('baseline-redact: EMPTY-TAKE --take1');
    const second = run({ take1: good, take2: tmp() });
    expect(second.code).toBe(5);
    expect(second.err).toBe('baseline-redact: EMPTY-TAKE --take2');
    const third = run({ take1: good, take2: takeFolder(), other: tmp() });
    expect(third.code).toBe(5);
    expect(third.err).toBe('baseline-redact: EMPTY-TAKE --other');
    // nothing was made
    expect(fs.existsSync(first.dir)).toBe(false);
    expect(fs.existsSync(third.dir)).toBe(false);
  });

  it('does not say that rows exist when it stopped, and lists none in the report', () => {
    const leak = (change) =>
      change('settings/global/kba.json', (o) => ({
        ...o,
        note: PLANTED.JWT,
      }));
    const stopped = run(bothTakes(leak));
    expect(stopped.code).toBe(3);
    expect(stopped.out).toContain('redact: stopped, 0 rows written');
    expect(stopped.out).not.toMatch(/[1-9]\d* rows written/);
    expect(stopped.report().rows).toEqual([]);
    expect(stopped.report().files).toEqual({});
    const unstable = run({
      take1: takeFolder(),
      take2: takeFolder((change) =>
        change('settings/global/kba.json', (o) => ({
          ...o,
          minimumAnswersToDefine: 9,
        }))
      ),
    });
    expect(unstable.code).toBe(4);
    expect(unstable.out).toContain('redact: stopped, 0 rows written');
    expect(unstable.report().rows).toEqual([]);
    const done = run(bothTakes());
    expect(done.out).toContain('redact: 13 rows written');
  });

  it('puts a leak (3) before an unstable take (4)', () => {
    const leak = (change) =>
      change('settings/global/kba.json', (o) => ({ ...o, note: PLANTED.JWT }));
    const result = run({
      take1: takeFolder(leak),
      take2: takeFolder((change) => {
        leak(change);
        change('settings/global/audit.json', (o) => ({ ...o, extra: 1 }));
      }),
    });
    expect(result.out).toContain('UNSTABLE audit extra');
    expect(result.out).toContain('FINDING JWT settings/kba.json default.note');
    expect(result.code).toBe(3);
    expectNoValue(result);
  });

  it('names the --keep and --volatile entries that matched nothing', () => {
    const keep = path.join(tmp(), 'keep.json');
    fs.writeFileSync(
      keep,
      JSON.stringify({ cors: ['filterClass', 'filterClas'], kba: ['nope'] })
    );
    const volatile = path.join(tmp(), 'volatile.json');
    fs.writeFileSync(
      volatile,
      JSON.stringify([{ type: 'audit', path: 'no.such.field' }])
    );
    const result = run({
      ...bothTakes(),
      extra: ['--keep', keep, '--volatile', volatile],
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      'NOTE --keep entry matched nothing: cors filterClas'
    );
    expect(result.out).toContain('NOTE --keep entry matched nothing: kba nope');
    expect(result.out).toContain(
      'NOTE --volatile entry matched nothing: audit no.such.field'
    );
    expect(result.out).not.toContain('matched nothing: cors filterClass');
    const report = result.report();
    expect(report.unusedKeep).toEqual([
      { type: 'cors', path: 'filterClas' },
      { type: 'kba', path: 'nope' },
    ]);
    expect(report.unusedVolatile).toEqual([
      { type: 'audit', path: 'no.such.field' },
    ]);
    // an entry that did something is not listed
    const used = run({ ...bothTakes(), extra: ['--keep', keep] });
    expect(used.report().unusedKeep.map((u) => u.path)).not.toContain(
      'filterClass'
    );
  });

  it('exits 5 for a take that holds only files of a type it does not know', () => {
    const odd = takeFolder((_change, dir) => {
      for (const entry of fs.readdirSync(path.join(dir, 'settings'))) {
        fs.rmSync(path.join(dir, 'settings', entry), { recursive: true });
      }
      fs.mkdirSync(path.join(dir, 'settings/global'), { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'settings/global/some-other-type.json'),
        '{"a": 1}'
      );
    });
    const good = takeFolder();
    for (const [takes, option] of [
      [{ take1: odd, take2: good }, '--take1'],
      [{ take1: good, take2: odd }, '--take2'],
      [{ take1: good, take2: takeFolder(), other: odd }, '--other'],
    ]) {
      const result = run(takes);
      expect(result.code).toBe(5);
      expect(result.err).toBe(`baseline-redact: EMPTY-TAKE ${option}`);
      expect(fs.existsSync(result.dir)).toBe(false);
    }
  });

  it("keeps every platform value of the repository's public export fixtures in the default", () => {
    const tree = path.join(ROOT, 'test/e2e/exports/full-export-separate');
    const take = path.join(tmp(), 'take');
    expect(extractMain(['--tree', tree, '--out', take], quiet)).toBe(0);
    const result = run({ take1: take, take2: take });
    expect(result.code).toBe(0);
    expect(result.report().findings).toEqual([]);
    // nothing of a platform default is taken for a tenant's value: the one leaf that moves
    // is a URL on a host of a demo tenant (any other absolute URL would go as well)
    expect(result.report().kept).toEqual([
      {
        type: 'authn',
        scope: 'realm',
        realm: 'alpha',
        path: 'general.externalLoginPageUrl',
      },
    ]);
    expect(result.read('settings/authn.alpha.json').keep).toEqual([
      'general.externalLoginPageUrl',
    ]);
    expect(
      result.read('settings/authn.alpha.json').default.general
    ).not.toHaveProperty('externalLoginPageUrl');
    const audit = result.read('settings/audit.json');
    const excluded =
      audit.default.auditServiceConfig.filterPolicies.value.excludeIf;
    expect(excluded.length).toBeGreaterThan(20);
    expect(excluded).toContain('/access/http/request/queryParameters/IDToken1');
    expect(audit.keep).toEqual([]);
  });

  it('runs the documented check of the rows: the scan of the output folder of redact ends 0', () => {
    const takes = bothTakes();
    const result = run(takes);
    expect(result.code).toBe(0);
    const deny = denyFile();
    const out = [];
    const code = leakscanMain(['--in', result.dir, '--deny', deny], {
      out: (l) => out.push(l),
      err: () => {},
    });
    expect(out.join('\n')).toContain('0 findings');
    expect(code).toBe(0);
    // and it stops on a row that was changed after redact wrote it
    const row = path.join(result.dir, 'settings/kba.json');
    fs.writeFileSync(
      row,
      fs
        .readFileSync(row, 'utf8')
        .replace(
          '"keep"',
          '"note": "hunter2planted", "token": "hunter2planted", "keep"'
        )
    );
    expect(
      leakscanMain(['--in', result.dir, '--deny', deny], {
        out: () => {},
        err: () => {},
      })
    ).toBe(3);
  });

  it('judges the name of the report before it makes anything, and keeps the report out of the rows folder', () => {
    const takes = bothTakes();
    for (const name of [
      'x y.json',
      'a..b.json',
      'settings/ui-config.json',
      'settings/report.json',
      'settings',
    ]) {
      const out = path.join(tmp(), 'out');
      const err = [];
      const code = main(
        [
          '--take1',
          takes.take1,
          '--take2',
          takes.take2,
          '--deny',
          denyFile(),
          '--out',
          out,
          '--report',
          name,
        ],
        { out: () => {}, err: (l) => err.push(l) }
      );
      expect(code).toBe(2);
      expect(err).toEqual(['baseline-redact: REPORT-NAME --report']);
      expect(fs.existsSync(out)).toBe(false);
    }
  });

  it.each([
    'x?password=QaPlantedPw77&a=1',
    'token:QaPlantedTok99',
    'token=QaPlantedTok99',
    'a;b=QaPlantedPw77',
  ])(
    'does not print the name %s that holds a secret, in the findings or in the report',
    (keyed) => {
      const takes = bothTakes((change) => {
        change('settings/global/kba.json', (o) => ({
          ...o,
          [keyed]: PLANTED.JWT,
        }));
      });
      const result = run(takes);
      expect(result.code).toBe(3);
      expect(result.out).toContain(
        'FINDING JWT settings/kba.json default.<masked>'
      );
      const text = `${result.out}${result.err}${fs.readFileSync(path.join(result.dir, 'redact-report.json'), 'utf8')}`;
      expect(text).not.toContain('QaPlanted');
      expect(text).not.toContain('hunter2planted');
    }
  );

  it.each([
    [
      'a Cloud tenant on forgeblocks',
      `https://planted-tenant.${['forge', 'blocks.com'].join('')}/am`,
    ],
    ['an identity cloud tenant', 'https://planted-tenant.id.forgerock.io/am'],
    ['a PingOne environment', 'https://auth.pingone.com/planted'],
    ['a host that no pattern knows', 'https://login.planted.example.org/am'],
    ['a directory with a port', 'directory.planted.internal:389'],
  ])(
    'moves a URL of %s to keep, and the output holds no trace of it',
    (_name, value) => {
      const takes = bothTakes((change) => {
        change('settings/global/cors.json', (o) => ({
          ...o,
          initParams: { ...o.initParams, allowedOrigins: value },
        }));
      });
      const result = run(takes);
      expect(result.code).toBe(0);
      expect(result.read('settings/cors.json').keep).toEqual([
        'initParams.allowedOrigins',
      ]);
      expect(
        result.read('settings/cors.json').default.initParams
      ).not.toHaveProperty('allowedOrigins');
      expectNoValue(result);
    }
  );

  it('keeps an absolute URL whose host is localhost, or a reference, or is named by an exact allow-list entry', () => {
    const takes = bothTakes((change) => {
      change('settings/global/cors.json', (o) => ({
        ...o,
        a: 'http://localhost:8080/am',
        b: 'https://&{fqdn}/am',
      }));
    });
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.read('settings/cors.json').default.a).toBe(
      'http://localhost:8080/am'
    );
    expect(result.read('settings/cors.json').default.b).toBe(
      'https://&{fqdn}/am'
    );
    // a URL on a tenant host that a maintainer has read and named exactly stays
    const allow = path.join(tmp(), 'allow.json');
    fs.writeFileSync(
      allow,
      JSON.stringify([
        {
          type: 'cors',
          path: 'c',
          rules: ['HOST'],
          exact: ['https://login.planted.example.org/am'],
          reason: 'the host of a demo tenant of the platform',
        },
      ])
    );
    const named = run({
      ...bothTakes((change) => {
        change('settings/global/cors.json', (o) => ({
          ...o,
          c: 'https://login.planted.example.org/am',
          d: 'https://login.planted.example.org/other',
        }));
      }),
      extra: ['--allow', allow],
    });
    expect(named.code).toBe(0);
    expect(named.read('settings/cors.json').default.c).toBe(
      'https://login.planted.example.org/am'
    );
    expect(named.read('settings/cors.json').keep).toEqual(['d']);
  });

  it('drops every volatile leaf of an object, not only the first', () => {
    const volatile = path.join(tmp(), 'volatile.json');
    fs.writeFileSync(
      volatile,
      JSON.stringify([
        { type: 'kba', path: 'minimumAnswersToDefine' },
        { type: 'kba', path: 'minimumAnswersToVerify' },
      ])
    );
    const result = run({
      take1: takeFolder(),
      take2: takeFolder((change) =>
        change('settings/global/kba.json', (o) => ({
          ...o,
          minimumAnswersToDefine: 7,
          minimumAnswersToVerify: 8,
        }))
      ),
      extra: ['--volatile', volatile],
    });
    expect(result.code).toBe(0);
    const row = result.read('settings/kba.json').default;
    expect(row).not.toHaveProperty('minimumAnswersToDefine');
    expect(row).not.toHaveProperty('minimumAnswersToVerify');
    expect(result.report().volatile).toHaveLength(2);
  });

  it('reads only the realms it is told to read: a take that holds nothing else is no take', () => {
    const other = takeFolder((_change, dir) => {
      for (const entry of fs.readdirSync(path.join(dir, 'settings'))) {
        fs.rmSync(path.join(dir, 'settings', entry), { recursive: true });
      }
      fs.mkdirSync(path.join(dir, 'settings/realm/charlie'), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(dir, 'settings/realm/charlie/authn.json'),
        '{"_id": "x"}'
      );
    });
    const result = run({ take1: other, take2: takeFolder() });
    expect(result.code).toBe(5);
    expect(result.err).toBe('baseline-redact: EMPTY-TAKE --take1');
    const named = run({
      take1: other,
      take2: other,
      extra: ['--realms', 'charlie'],
    });
    expect(named.err).not.toContain('EMPTY-TAKE');
  });

  it('returns no row from the function either when a rule stopped the run', () => {
    const takes = bothTakes((change) => {
      change('settings/global/kba.json', (o) => ({ ...o, note: PLANTED.JWT }));
    });
    const realms = ['alpha', 'bravo'];
    const stopped = redact({
      take1: readExtract(takes.take1, realms),
      take2: readExtract(takes.take2, realms),
      realms,
      ctx: makeContext({ deny: ['plantedtenantname'] }),
    });
    expect(stopped.exit).toBe(3);
    expect(stopped.rows).toEqual([]);
    const fine = bothTakes();
    const done = redact({
      take1: readExtract(fine.take1, realms),
      take2: readExtract(fine.take2, realms),
      realms,
      ctx: makeContext({ deny: ['plantedtenantname'] }),
    });
    expect(done.exit).toBe(0);
    expect(done.rows.length).toBe(13);
  });

  it('refuses a take with a repeated key in a file, and a file that is nested too deep', () => {
    const dup = takeFolder((_change, dir) =>
      fs.writeFileSync(
        path.join(dir, 'settings/global/kba.json'),
        '{"a": 1, "a": 2}'
      )
    );
    const result = run({ take1: dup, take2: takeFolder() });
    expect(result.code).toBe(2);
    expect(result.err).toBe(
      'baseline-redact: DUPLICATE-KEY settings/global/kba.json'
    );
    const deep = takeFolder((_change, dir) =>
      fs.writeFileSync(
        path.join(dir, 'settings/global/kba.json'),
        `${'['.repeat(300)}${']'.repeat(300)}`
      )
    );
    const tooDeep = run({ take1: deep, take2: takeFolder() });
    expect(tooDeep.code).toBe(2);
    expect(tooDeep.err).toBe(
      'baseline-redact: TOO-DEEP settings/global/kba.json'
    );
  });

  it('reports the units that no take holds, by type', () => {
    const takes = bothTakes((_change, dir) =>
      fs.rmSync(path.join(dir, 'settings/global/config-metadata.json'))
    );
    const result = run(takes);
    expect(result.code).toBe(0);
    expect(result.report().absent).toEqual([
      { type: 'config-metadata', scope: 'global' },
    ]);
    expect(result.rows()).not.toContain('config-metadata.json');
  });

  it('exits with its codes as a process and prints no value on either stream', () => {
    const takes = bothTakes((change) => {
      change('settings/global/kba.json', (o) => ({
        ...o,
        secretNote: PLANTED.SECRET,
        host: PLANTED.HOST,
      }));
    });
    const out = path.join(tmp(), 'out');
    const result = spawnSync(
      process.execPath,
      [
        TOOL,
        '--take1',
        takes.take1,
        '--take2',
        takes.take2,
        '--deny',
        denyFile(),
        '--out',
        out,
      ],
      { encoding: 'utf8' }
    );
    expect(result.status).toBe(3);
    for (const fragment of FRAGMENTS) {
      expect(`${result.stdout}${result.stderr}`).not.toContain(fragment);
    }
    const calm = bothTakes();
    const unstable = spawnSync(
      process.execPath,
      [
        TOOL,
        '--take1',
        calm.take1,
        '--take2',
        takeFolder((change) =>
          change('settings/global/kba.json', (o) => ({
            ...o,
            minimumAnswersToDefine: 9,
          }))
        ),
        '--deny',
        denyFile(),
        '--out',
        path.join(tmp(), 'o2'),
      ],
      { encoding: 'utf8' }
    );
    expect(unstable.status).toBe(4);
    const good = calm;
    const ok = spawnSync(
      process.execPath,
      [
        TOOL,
        '--take1',
        good.take1,
        '--take2',
        good.take2,
        '--deny',
        denyFile(),
        '--out',
        path.join(tmp(), 'o3'),
      ],
      { encoding: 'utf8' }
    );
    expect(ok.status).toBe(0);
  });
});
