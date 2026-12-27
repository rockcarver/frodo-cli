import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
  entriesOf,
  main,
  SETTINGS,
} from '../../tools/baseline/baseline-extract.mjs';

/**
 * tools/baseline/baseline-extract.mjs picks the settings objects and the list
 * keys out of one tree that a read of a tenant found. The trees here are synthetic
 * (test/unit/baseline-trees/fresh holds the layout of `config export -A -D`
 * and of `config pull ... -D`, one sub folder each, as a read of a tenant writes
 * them) and never hold a value of a tenant.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TOOL = path.join(ROOT, 'tools/baseline/baseline-extract.mjs');
const FIXTURE = path.join(ROOT, 'test/unit/baseline-trees/fresh');

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-extract-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

/** A copy of the fixture tree that a test may change. */
function copyFixture() {
  const copy = path.join(tmp(), 'tree');
  fs.cpSync(FIXTURE, copy, { recursive: true });
  return copy;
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

function extract(tree, extra = []) {
  const out = path.join(tmp(), 'out');
  const result = run(['--tree', tree, '--out', out, ...extra]);
  return { ...result, dir: out };
}

const readJson = (dir, relative) =>
  JSON.parse(fs.readFileSync(path.join(dir, relative), 'utf8'));

describe('the settings objects', () => {
  it('finds all 13 in the fixture layout and writes each as it was read', () => {
    expect(SETTINGS).toHaveLength(13);
    const result = extract(FIXTURE);
    expect(result.code).toBe(0);
    expect(result.out).toContain('13 of 13 settings types found');
    expect(result.out).not.toContain('absent:');

    const report = readJson(result.dir, 'extract-report.json');
    expect(report.settings.typesFound).toBe(13);
    expect(report.settings.absent).toEqual([]);
    // 10 global objects and 3 realm types in 2 realms
    expect(report.settings.found).toHaveLength(16);

    expect(readJson(result.dir, 'settings/global/access-config.json')).toEqual(
      readJson(FIXTURE, 'f-t1-b1/global/idm/access.idm.json').idm.access
    );
    // an entity of the export is unwrapped from `idm.<id>`, an id with a slash included
    expect(readJson(result.dir, 'settings/global/cors.json')._id).toBe(
      'servletfilter/cors'
    );
    expect(readJson(result.dir, 'settings/global/ui-config.json')._id).toBe(
      'ui/configuration'
    );
    // a realm-scoped entity is read once per realm, with the realm in its id
    expect(
      readJson(result.dir, 'settings/realm/alpha/org-privileges.json')._id
    ).toBe('alphaOrgPrivileges');
    expect(
      readJson(result.dir, 'settings/realm/bravo/org-privileges.json')._id
    ).toBe('bravoOrgPrivileges');
    expect(
      readJson(result.dir, 'settings/realm/bravo/password-policy.json')._id
    ).toBe('fieldPolicy/bravo_user');
    expect(
      readJson(result.dir, 'settings/realm/alpha/authn.json')._type.name
    ).toBe('Core');
  });

  it('takes cookie domains and the content security policy from the pull layout, which the export does not hold', () => {
    const result = extract(FIXTURE);
    const report = readJson(result.dir, 'extract-report.json');
    const source = (type) =>
      report.settings.found.find((f) => f.type === type).source;
    expect(source('cookie-domains')).toBe(
      'f-t1-b2/cookie-domains/cookie-domains.json'
    );
    expect(source('csp')).toBe('f-t1-b2/csp/csp.json');
    // where both layouts hold an object, the export wins and the other source is named
    const access = report.settings.found.find(
      (f) => f.type === 'access-config'
    );
    expect(access.source).toBe('f-t1-b1/global/idm/access.idm.json');
    expect(access.alsoIn).toEqual(['f-t1-b2/access-config/access.json']);
  });

  it('reads a tree that holds the pull layout only', () => {
    const work = tmp();
    const tree = path.join(work, 'pull');
    const files = {
      'audit/audit.json': { _id: 'audit' },
      'cors/cors-config.json': {
        corsServiceGlobal: { enabled: true },
        idmCorsConfig: { _id: 'servletfilter/cors', urlPatterns: ['/*'] },
      },
      'realms/alpha/realm-config/authentication.json': { _id: '', core: {} },
      'realms/alpha/password-policy/alpha_user-password-policy.json': {
        _id: 'fieldPolicy/alpha_user',
      },
      'org-privileges/alphaOrgPrivileges.json': { _id: 'alphaOrgPrivileges' },
    };
    for (const [relative, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tree, relative)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(tree, relative), JSON.stringify(content));
    }
    const result = extract(tree, ['--realms', 'alpha']);
    expect(result.code).toBe(0);
    expect(readJson(result.dir, 'settings/global/cors.json')).toEqual({
      _id: 'servletfilter/cors',
      urlPatterns: ['/*'],
    });
    expect(readJson(result.dir, 'settings/realm/alpha/authn.json')._id).toBe(
      ''
    );
    const report = readJson(result.dir, 'extract-report.json');
    expect(report.settings.typesFound).toBe(5);
  });

  it('reports an absent object by type and does not stop', () => {
    const tree = copyFixture();
    fs.rmSync(
      path.join(tree, 'f-t1-b1/global/idm/custom-config.metadata.idm.json')
    );
    fs.rmSync(
      path.join(tree, 'f-t1-b1/global/idm/bravoOrgPrivileges.idm.json')
    );
    const result = extract(tree);
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      '12 of 13 settings types found (absent: config-metadata)'
    );
    expect(result.out).toContain('2 unit(s) absent');
    const report = readJson(result.dir, 'extract-report.json');
    expect(report.settings.absent).toEqual([
      { type: 'config-metadata', scope: 'global' },
      { type: 'org-privileges', scope: 'realm', realm: 'bravo' },
    ]);
    expect(
      fs.existsSync(
        path.join(result.dir, 'settings/global/config-metadata.json')
      )
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(result.dir, 'settings/realm/bravo/org-privileges.json')
      )
    ).toBe(false);
    expect(
      fs.existsSync(
        path.join(result.dir, 'settings/realm/alpha/org-privileges.json')
      )
    ).toBe(true);
  });

  it('reads one command folder given directly, and reports what only the other folder holds', () => {
    const result = extract(path.join(FIXTURE, 'f-t1-b1'));
    expect(result.code).toBe(0);
    expect(result.out).toContain(
      '10 of 13 settings types found (absent: cookie-domains, csp, idm-authentication)'
    );
  });

  it('takes the IDM authentication configuration from the pull layout only, because the export names a file in place of its script', () => {
    const tree = copyFixture();
    const form = path.join(
      tree,
      'f-t1-b1/global/idm/authentication/authentication.idm.json'
    );
    fs.mkdirSync(path.dirname(form), { recursive: true });
    fs.writeFileSync(
      form,
      JSON.stringify({
        idm: {
          authentication: {
            _id: 'authentication',
            rsFilter: {
              augmentSecurityContext: { source: 'file://sample.js' },
            },
          },
        },
      })
    );
    const result = extract(tree);
    expect(result.code).toBe(0);
    const found = readJson(result.dir, 'extract-report.json').settings.found;
    expect(found.find((f) => f.type === 'idm-authentication')).toEqual({
      type: 'idm-authentication',
      scope: 'global',
      source: 'f-t1-b4a/idm-authentication-config/authentication.json',
      alsoIn: [],
    });
    expect(
      readJson(result.dir, 'settings/global/idm-authentication.json')._id
    ).toBe('authentication');
    expect(
      JSON.stringify(
        readJson(result.dir, 'settings/global/idm-authentication.json')
      )
    ).not.toContain('file://');
  });

  it('reads the realms it is told to read', () => {
    const result = extract(FIXTURE, ['--realms', 'alpha']);
    const report = readJson(result.dir, 'extract-report.json');
    expect(report.realms).toEqual(['alpha']);
    expect(
      report.settings.found.filter((f) => f.scope === 'realm')
    ).toHaveLength(3);
    expect(report.lists.otherRealms).toEqual(['bravo']);
    expect(
      run([
        '--tree',
        FIXTURE,
        '--out',
        path.join(tmp(), 'o'),
        '--realms',
        'a/b',
      ]).code
    ).toBe(2);
    expect(
      run(['--tree', FIXTURE, '--out', path.join(tmp(), 'o'), '--realms', ''])
        .code
    ).toBe(2);
  });
});

describe('the lists', () => {
  it('keeps id and name of the objects per type and realm, sorted', () => {
    const result = extract(FIXTURE);
    const { types } = readJson(result.dir, 'lists.json');
    expect(Object.keys(types)).toEqual([...Object.keys(types)].sort());
    expect(types.theme.realm.alpha).toEqual([
      { id: '11111111-1111-1111-1111-111111111111', name: 'Starter Theme' },
    ]);
    expect(types.theme.realm.bravo).toEqual([
      { id: '22222222-2222-2222-2222-222222222222', name: 'Starter Theme' },
    ]);
    expect(types.policyset.realm.alpha).toEqual([
      { id: 'oauth2Scopes', name: 'oauth2Scopes' },
    ]);
    expect(types.service.realm.alpha.map((e) => e.id)).toEqual([
      'DataStoreService',
      'baseurl',
    ]);
    expect(types.script.realm.bravo).toEqual([
      { id: '33333333-3333-3333-3333-333333333333', name: 'Sample Script' },
    ]);
    expect(types.emailTemplate.global).toEqual([
      { id: 'emailTemplate/welcome', name: 'welcome' },
    ]);
    expect(types.internalRole.global.map((e) => e.id)).toEqual(['sample-role']);
    // the IDM entities are listed by their ids, a nested id included
    const idm = types.idm.global.map((e) => e.id);
    expect(idm).toEqual(
      expect.arrayContaining([
        'access',
        'servletfilter/cors',
        'fieldPolicy/alpha_user',
      ])
    );
    // a singleton without an id of its own is listed by its wrapper
    expect(types.authentication.realm.alpha).toEqual([
      { id: 'authentication' },
    ]);
  });

  it('reads the shapes of the wrappers: objects by key, singletons, providers and circles of trust', () => {
    expect(
      entriesOf(
        {
          meta: { x: 1 },
          theme: { t1: { _id: 't1', name: 'N' }, t2: { _id: 't2' } },
        },
        'theme'
      )
    ).toEqual([{ id: 't1', name: 'N' }, { id: 't2' }]);
    expect(
      entriesOf(
        { authentication: { _id: 'sample', core: { a: 1 } } },
        'authentication'
      )
    ).toEqual([{ id: 'sample' }]);
    expect(
      entriesOf({ serverVersion: { version: '1' } }, 'serverVersion')
    ).toEqual([{ id: 'serverVersion' }]);
    expect(
      entriesOf(
        {
          saml: {
            hosted: { h1: { entityId: 'e1' } },
            remote: { r1: {} },
            metadata: { h1: {} },
            cot: {},
          },
        },
        'saml'
      )
    ).toEqual([{ id: 'h1', name: 'e1' }, { id: 'r1' }]);
    expect(
      entriesOf(
        {
          saml: {
            cot: { c1: { name: 'C' } },
            hosted: {},
            remote: {},
            metadata: {},
          },
        },
        'cot'
      )
    ).toEqual([{ id: 'c1', name: 'C' }]);
    expect(entriesOf([], 'x')).toEqual([]);
    expect(entriesOf({ list: [1] }, 'x')).toEqual([]);
  });
});

describe('what the tool reads and writes', () => {
  it('never changes the tree, and writes only below --out', () => {
    const tree = copyFixture();
    const listing = () =>
      fs.readdirSync(path.dirname(tree), { recursive: true }).sort().join('\n');
    const before = listing();
    const out = path.join(tmp(), 'out');
    const outParent = path.dirname(out);
    expect(run(['--tree', tree, '--out', out]).code).toBe(0);
    expect(listing()).toBe(before);
    expect(fs.readdirSync(outParent)).toEqual(['out']);
  });

  it('makes every file and folder of its output readable by its owner only', () => {
    const result = extract(FIXTURE);
    const entries = [
      result.dir,
      ...fs
        .readdirSync(result.dir, { recursive: true })
        .map((name) => path.join(result.dir, name)),
    ];
    expect(entries.length).toBeGreaterThan(10);
    for (const entry of entries) {
      expect(fs.statSync(entry).mode & 0o077).toBe(0);
    }
  });

  it('refuses an output folder that holds something, or lies inside the tree, or holds the tree', () => {
    const tree = copyFixture();
    const busy = tmp();
    fs.writeFileSync(path.join(busy, 'x'), '1');
    const full = run(['--tree', tree, '--out', busy]);
    expect(full.code).toBe(2);
    expect(full.err).toBe('baseline-extract: OUT-NOT-EMPTY --out');
    expect(fs.readdirSync(busy)).toEqual(['x']);
    expect(run(['--tree', tree, '--out', path.join(tree, 'inside')]).code).toBe(
      2
    );
    expect(fs.existsSync(path.join(tree, 'inside'))).toBe(false);
    expect(run(['--tree', tree, '--out', path.dirname(tree)]).code).toBe(2);
  });

  it('exits 5 for a tree of another layout, names the option and makes no output', () => {
    const unknown = path.join(tmp(), 'unknown');
    fs.mkdirSync(path.join(unknown, 'some', 'folder'), { recursive: true });
    fs.writeFileSync(
      path.join(unknown, 'some', 'folder', 'a.json'),
      '{"a": 1}'
    );
    fs.writeFileSync(path.join(unknown, 'notes.txt'), 'text');
    const result = extract(unknown);
    expect(result.code).toBe(5);
    expect(result.err).toBe('baseline-extract: NOTHING-FOUND --tree');
    expect(result.out).toBe('');
    expect(fs.existsSync(result.dir)).toBe(false);

    const empty = path.join(tmp(), 'empty');
    fs.mkdirSync(empty);
    expect(extract(empty).code).toBe(5);
    // a tree that holds one object, and no other, is a tree
    const one = path.join(tmp(), 'one');
    fs.mkdirSync(path.join(one, 'audit'), { recursive: true });
    fs.writeFileSync(path.join(one, 'audit', 'audit.json'), '{"_id": "audit"}');
    expect(extract(one).code).toBe(0);
  });

  it('refuses an output folder that is a link, also when it points to an empty folder', () => {
    const work = tmp();
    const target = path.join(work, 'target');
    fs.mkdirSync(target);
    const link = path.join(work, 'out');
    fs.symlinkSync(target, link);
    const result = run(['--tree', FIXTURE, '--out', link]);
    expect(result.code).toBe(2);
    expect(result.err).toBe('baseline-extract: OUT-NOT-A-FOLDER --out');
    expect(fs.readdirSync(target)).toEqual([]);
    // a link to a folder inside the tree is no way in either
    const tree = copyFixture();
    const inside = path.join(work, 'inside');
    fs.symlinkSync(path.join(tree, 'f-t1-b2'), inside);
    const into = run(['--tree', tree, '--out', inside]);
    expect(into.code).toBe(2);
    expect(fs.readdirSync(path.join(tree, 'f-t1-b2')).sort()).toEqual([
      'access-config',
      'cookie-domains',
      'csp',
    ]);
  });

  it('refuses a link in the tree instead of reading what it points to', () => {
    const tree = copyFixture();
    const secret = path.join(tmp(), 'secret.json');
    fs.writeFileSync(
      secret,
      JSON.stringify({ idm: { audit: { value: 'outside-the-tree' } } })
    );
    fs.symlinkSync(
      secret,
      path.join(
        tree,
        'f-t1-b1/global/idm/audit.idm.json'.replace('audit', 'linked')
      )
    );
    const result = extract(tree);
    expect(result.code).toBe(2);
    expect(result.err).toBe(
      'baseline-extract: SYMLINK f-t1-b1/global/idm/linked.idm.json'
    );
    expect(`${result.out}${result.err}`).not.toContain('outside-the-tree');
    expect(fs.existsSync(path.join(result.dir, 'settings'))).toBe(false);
  });

  it('refuses a file with a repeated key, and a file that is nested too deep, and names the file', () => {
    const dup = copyFixture();
    fs.writeFileSync(
      path.join(dup, 'f-t1-b1/global/idm/audit.idm.json'),
      '{"idm": {"audit": {"a": "one", "a": "two"}}}'
    );
    const first = extract(dup);
    expect(first.code).toBe(2);
    expect(first.err).toBe(
      'baseline-extract: DUPLICATE-KEY f-t1-b1/global/idm/audit.idm.json'
    );
    expect(`${first.out}${first.err}`).not.toContain('one');
    const deep = copyFixture();
    fs.writeFileSync(
      path.join(deep, 'f-t1-b1/global/idm/audit.idm.json'),
      `${'['.repeat(300)}${']'.repeat(300)}`
    );
    const second = extract(deep);
    expect(second.code).toBe(2);
    expect(second.err).toBe(
      'baseline-extract: TOO-DEEP f-t1-b1/global/idm/audit.idm.json'
    );
  });

  it('exits 2, not 3, for a file that cannot be read', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    const tree = copyFixture();
    const locked = path.join(tree, 'f-t1-b1/global/idm/audit.idm.json');
    fs.chmodSync(locked, 0o000);
    try {
      const result = extract(tree);
      expect(result.code).toBe(2);
      expect(result.err).toBe(
        'baseline-extract: READ f-t1-b1/global/idm/audit.idm.json'
      );
    } finally {
      fs.chmodSync(locked, 0o600);
    }
  });

  it('names a file that is not JSON and never quotes its text', () => {
    const tree = copyFixture();
    fs.writeFileSync(
      path.join(tree, 'f-t1-b1/global/idm/audit.idm.json'),
      '{"idm": hunter2planted-text'
    );
    const result = extract(tree);
    expect(result.code).toBe(2);
    expect(result.err).toBe(
      'baseline-extract: JSON-PARSE f-t1-b1/global/idm/audit.idm.json'
    );
    expect(`${result.out}${result.err}`).not.toContain('hunter2');
  });

  it('exits 2 on a bad command line, and with the right codes as a process', () => {
    expect(run([]).code).toBe(2);
    expect(run(['--tree', FIXTURE]).code).toBe(2);
    expect(
      run([
        '--tree',
        path.join(tmp(), 'missing'),
        '--out',
        path.join(tmp(), 'o'),
      ]).code
    ).toBe(2);
    expect(run(['--bogus']).code).toBe(2);
    expect(run(['--help']).out).toContain('usage:');
    const out = path.join(tmp(), 'out');
    const ok = spawnSync(
      process.execPath,
      [TOOL, '--tree', FIXTURE, '--out', out],
      { encoding: 'utf8' }
    );
    expect(ok.status).toBe(0);
    const again = spawnSync(
      process.execPath,
      [TOOL, '--tree', FIXTURE, '--out', out],
      { encoding: 'utf8' }
    );
    expect(again.status).toBe(2);
  });
});
