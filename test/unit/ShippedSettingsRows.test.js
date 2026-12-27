import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from '@jest/globals';
import { main as scanMain } from '../../tools/baseline/baseline-leakscan.mjs';

const { SHIPPED_ROWS } = await import(
  '../../src/ops/configDeleteBaseline/cloud.ts'
);
const { BASELINES, validateBaseline } = await import(
  '../../src/ops/configDeleteBaseline/index.ts'
);
const { deploymentMapReset } = await import(
  '../../src/ops/ConfigDeleteReset.ts'
);
const { differingPaths, resetTargetOf } = await import(
  '../../src/ops/ConfigDeleteResetCore.ts'
);

/**
 * The rows that are shipped for Identity Cloud (src/ops/configDeleteBaseline/cloud). They are platform defaults and
 * nothing of a tenant, and a person read every value when they were committed. So the files are pinned by their digest:
 * a change of a row fails here until the digest is edited, and the diff of the row is read again.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const FOLDER = path.join(ROOT, 'src/ops/configDeleteBaseline/cloud');

const DIGESTS = {
  'access-config':
    'c0f47cfd6a864dba431b454e50734c4ed57203b0cd6cac39671e3a3a068d0480',
  audit: '996be6d4fbe1916b86abcd9185f2eca8495dee101e2f63bf1b3dbdbfc975cba1',
  authn: '9e6231cb2c44a5daf373a09849f896d576fdc2d97d5958a91d190aafe72c64d8',
  'cookie-domains':
    '39bf6c9639190d5ad33da16f00fbcf469ffda5b140555957dafef39cbe14d24c',
  csp: 'eddbab00d24e0ab7413ed55966464a5b08074a96254f2ffb0bf987309f7e740b',
  'email-provider':
    '4dff88dea98a0beba66de1bbeb8e74c9308579d96fb95bda332b24a81ea57a4e',
  'idm-authentication':
    '2a0283320547c4b56eebbd5cad573014b5214b7f0038946668f01ee21fbe7c24',
  kba: '684f74ee73b7daa23db948584a2c8964733c053fa8e7b386cf3f0912ab4d7c3c',
  'org-privileges':
    'cc91f7a33464c9394ae7ec6bb24c1038d7779fc830ffa38d970f9b38b987472e',
  'password-policy':
    '2176e126ba320c95baad47868960caf04504444271dde63daa8c1abf4e184c86',
  'ui-config':
    '1dc5d7f66beb9b1f1ca6d0f322afb1392fd12c2039d0af4127c62ed7d17019f6',
};

/** How often each realm row holds the token `{realm}`; a global row holds none. */
const REALM_TOKENS = {
  authn: 1,
  'org-privileges': 9,
  'password-policy': 5,
};

/**
 * The key paths whose value a reset takes from the tenant, reviewed: none. A refresh that moves a value into `keep`
 * has to add it here, so a person looks at it first.
 */
const KEPT = {};

/** The keys that are revisions and stamps of a read, which no default holds. */
const STAMPS = [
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

const tableTypes = deploymentMapReset.cloud
  .filter((entry) => entry.source === 'row')
  .map((entry) => entry.type)
  .sort();
const rowOf = (type) => SHIPPED_ROWS.settings.find((row) => row.type === type);
const readFile = (name) => fs.readFileSync(path.join(FOLDER, name), 'utf8');
const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])])
        )
      : value;

/** Every key and every text of a value. */
function* wordsOf(value) {
  if (typeof value === 'string') yield value;
  else if (value !== null && typeof value === 'object') {
    for (const [key, member] of Object.entries(value)) {
      yield key;
      yield* wordsOf(member);
    }
  }
}

describe('the shipped rows', () => {
  test('pass the check of a baseline, with the day of the read and no keys of objects', () => {
    expect(validateBaseline(SHIPPED_ROWS, '2026-12-26')).toEqual([]);
    expect(SHIPPED_ROWS.manifest).toEqual({ harvestedOn: '2026-12-17' });
    expect(SHIPPED_ROWS.lists).toEqual({});
  });

  test('are not an entry of the list baselines, which would say that the platform objects are spared', () => {
    expect(BASELINES).toEqual({});
  });

  test('are one row for every settings type of the table that is reset from a row, and no other', () => {
    expect(SHIPPED_ROWS.settings.map((row) => row.type).sort()).toEqual(
      tableTypes
    );
    expect(tableTypes).toHaveLength(11);
    for (const row of SHIPPED_ROWS.settings) {
      const entry = deploymentMapReset.cloud.find((e) => e.type === row.type);
      expect([row.type, row.scope]).toEqual([row.type, entry.scope]);
      // a realm row is shared by the realms: none is of one realm
      expect([row.type, Object.hasOwn(row, 'realm')]).toEqual([
        row.type,
        false,
      ]);
    }
  });

  test('are the files of the folder, each in one stable form, with the digest that was reviewed', () => {
    expect(fs.readdirSync(FOLDER).sort()).toEqual([
      'manifest.json',
      'settings',
    ]);
    expect(fs.readdirSync(path.join(FOLDER, 'settings')).sort()).toEqual(
      tableTypes.map((type) => `${type}.json`)
    );
    for (const type of tableTypes) {
      const text = readFile(`settings/${type}.json`);
      const parsed = JSON.parse(text);
      expect([type, text]).toEqual([
        type,
        `${JSON.stringify(sorted(parsed), null, 2)}\n`,
      ]);
      expect(rowOf(type)).toEqual(parsed);
      expect([
        type,
        crypto.createHash('sha256').update(text).digest('hex'),
      ]).toEqual([type, DIGESTS[type]]);
    }
    expect(JSON.parse(readFile('manifest.json'))).toEqual(
      SHIPPED_ROWS.manifest
    );
  });

  test('hold no host, address, id, certificate or secret value, by the patterns of the scan', () => {
    const lines = [];
    const code = scanMain(['--in', FOLDER, '--patterns-only'], {
      out: (line) => lines.push(line),
      err: (line) => lines.push(line),
    });
    expect({ code, findings: lines.filter((l) => l.startsWith('LEAK')) }).toEqual(
      { code: 0, findings: [] }
    );
  });

  test('hold no stamp of a read, no time and no name of a file', () => {
    for (const row of SHIPPED_ROWS.settings) {
      for (const word of wordsOf(row.default)) {
        expect([row.type, STAMPS.includes(word)]).toEqual([row.type, false]);
        expect([row.type, /\d{4}-\d{2}-\d{2}T\d{2}:/.test(word)]).toEqual([
          row.type,
          false,
        ]);
        expect([row.type, word.includes('file://')]).toEqual([row.type, false]);
      }
    }
  });

  test('keep nothing of the tenant', () => {
    for (const row of SHIPPED_ROWS.settings) {
      expect([row.type, row.keep]).toEqual([row.type, KEPT[row.type] ?? []]);
    }
  });

  test('hold the realm token in the rows of realm types only, and no realm name in them', () => {
    for (const row of SHIPPED_ROWS.settings) {
      const words = [...wordsOf(row.default)];
      const tokens = words.reduce(
        (n, word) => n + word.split('{realm}').length - 1,
        0
      );
      expect([row.type, tokens]).toEqual([
        row.type,
        REALM_TOKENS[row.type] ?? 0,
      ]);
      if (row.scope === 'realm') {
        expect([
          row.type,
          words.filter((word) => /alpha|bravo/i.test(word)),
        ]).toEqual([row.type, []]);
      }
    }
  });

  test('give a target for each realm with no token left, and a tenant that holds the target differs nowhere', () => {
    for (const row of SHIPPED_ROWS.settings) {
      const realms = row.scope === 'realm' ? ['alpha', 'bravo'] : [undefined];
      for (const realm of realms) {
        const target = resetTargetOf({
          current: {},
          row,
          ...(realm ? { realm } : {}),
        });
        expect(JSON.stringify(target)).not.toContain('{realm}');
        // the revision that a tenant stamps on its objects is no difference
        expect(
          differingPaths({ ...target, _rev: 'sample-revision' }, target)
        ).toEqual([]);
        // a value that the default does not name is gone from the target, and said
        const changed = { ...target, zzAdded: 'sample' };
        expect(
          differingPaths(
            changed,
            resetTargetOf({
              current: changed,
              row,
              ...(realm ? { realm } : {}),
            })
          )
        ).toEqual(['zzAdded']);
      }
    }
  });
});
