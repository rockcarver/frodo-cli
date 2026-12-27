import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { loadDeploymentMapAll } from '../utils/LoadDeploymentMapAll.js';

/**
 * The table of the settings types that a reset returns to their default (src/ops/ConfigDeleteReset.ts). The table is code
 * on purpose: which type is guarded is decided here and pinned by this file, so that a refresh of the data cannot flip it.
 * Nothing here talks to a tenant.
 */
const deploymentMapAll = await loadDeploymentMapAll(jest);
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { DELETE_STEPS, OUT_OF_SCOPE } =
  await import('../../src/ops/ConfigDeleteSteps.ts');
const { deploymentMapAllStatic } =
  await import('../../src/ops/configManager/FrConfigAllOps.ts');

const cloud = deploymentMapReset.cloud;
const named = (entries) => entries.map((entry) => [entry.type, entry.scope]);
const byName = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

const SAFE = [
  ['cors', 'global'],
  ['kba', 'global'],
  ['ui-config', 'global'],
];
const GUARDED = [
  ['access-config', 'global'],
  ['audit', 'global'],
  ['authn', 'realm'],
  ['cookie-domains', 'global'],
  ['csp', 'global'],
  ['email-provider', 'global'],
  ['idm-authentication', 'global'],
  ['org-privileges', 'realm'],
  ['password-policy', 'realm'],
];
const WITHOUT_DEFAULT = [['config-metadata', 'global']];

describe('the table classifies the 13 settings types, and the classification is pinned', () => {
  test('exactly 3 are safe, 9 are guarded and 1 has no default, by name and scope', () => {
    const safe = cloud.filter((e) => !e.guarded && e.source !== 'none');
    const guarded = cloud.filter((e) => e.guarded);
    const none = cloud.filter((e) => e.source === 'none');
    expect(cloud).toHaveLength(13);
    expect(named(safe).sort(byName)).toEqual(SAFE);
    expect(named(guarded).sort(byName)).toEqual(GUARDED);
    expect(named(none)).toEqual(WITHOUT_DEFAULT);
  });

  test.each([
    ...SAFE.map((s) => [...s, false]),
    ...GUARDED.map((s) => [...s, true]),
  ])('%s (%s) has guarded %s', (type, scope, guarded) => {
    const entry = cloud.find((e) => e.type === type);
    expect([entry.scope, entry.guarded]).toEqual([scope, guarded]);
  });

  test('the source: cors is reset by its step, config-metadata has none with its reason, the other 11 have a row', () => {
    const cors = cloud.find((e) => e.type === 'cors');
    expect([cors.source, cors.step]).toEqual(['step', 'cors']);
    // the step that the table names is a step of the delete
    expect(DELETE_STEPS.some((step) => step.name === cors.step)).toBe(true);
    const metadata = cloud.find((e) => e.type === 'config-metadata');
    expect([metadata.source, metadata.reason]).toEqual([
      'none',
      'no verified default: kept',
    ]);
    const rows = cloud.filter((e) => e.source === 'row').map((e) => e.type);
    expect(rows).toHaveLength(11);
    expect(rows).not.toContain('cors');
    expect(rows).not.toContain('config-metadata');
  });

  test('a type is named once, and is offered on Cloud only', () => {
    expect(new Set(cloud.map((e) => e.type)).size).toBe(13);
    for (const entry of cloud) expect(entry.deployments).toEqual(['cloud']);
    expect(deploymentMapReset.forgeops).toEqual([]);
    expect(deploymentMapReset.classic).toEqual([]);
  });

  test('the table cannot be changed at run time, so a guarded flag cannot be flipped', () => {
    const entry = cloud.find((e) => e.type === 'audit');
    expect(Object.isFrozen(entry)).toBe(true);
    expect(() => {
      entry.guarded = false;
    }).toThrow(TypeError);
    expect(() => cloud.push(entry)).toThrow(TypeError);
    expect(cloud.find((e) => e.type === 'audit').guarded).toBe(true);
  });

  test('the list of deployments of an entry cannot be changed either: it would change them for every entry', () => {
    for (const entry of cloud) {
      expect(Object.isFrozen(entry.deployments)).toBe(true);
      expect(() => entry.deployments.push('forgeops')).toThrow(TypeError);
    }
    expect(cloud.every((entry) => entry.deployments.length === 1)).toBe(true);
    expect(deploymentMapReset.forgeops).toEqual([]);
  });

  test('the map has no prototype, so a name that is not a deployment type finds nothing', () => {
    expect(deploymentMapReset['__proto__']).toBeUndefined();
    expect(deploymentMapReset['constructor']).toBeUndefined();
    expect(deploymentMapReset['toString']).toBeUndefined();
  });
});

describe('the table against the types of config pull all and the steps of the delete', () => {
  /**
   * Two of the 13 are not a step of `config pull all` on Cloud, and one of them not of `config pull all-static` either.
   * `config-metadata` is a step of the static list only: only a push writes it, and only when it is asked for. The IDM
   * authentication configuration is a step of `pull all` and `all-static` on ForgeOps only (`config pull idm-authentication`
   * reads it on any deployment). The exceptions are pinned, so that a step added for Cloud fails this test until it is taken out here.
   */
  const NOT_IN_PULL_ALL_ON_CLOUD = ['config-metadata', 'idm-authentication'];
  const NOT_IN_PULL_ALL_STATIC_ON_CLOUD = ['idm-authentication'];

  test('the types that config pull all pulls on Cloud, and the types of config pull all-static, are the 13 less the pinned exceptions', () => {
    const pulled = deploymentMapAll.cloud.map((step) => step.name);
    const pulledStatic = deploymentMapAllStatic.cloud.map((step) => step.name);
    expect(pulled.length).toBeGreaterThan(35);
    for (const entry of cloud) {
      expect([
        entry.type,
        pulled.includes(entry.type),
        pulledStatic.includes(entry.type),
      ]).toEqual([
        entry.type,
        !NOT_IN_PULL_ALL_ON_CLOUD.includes(entry.type),
        !NOT_IN_PULL_ALL_STATIC_ON_CLOUD.includes(entry.type),
      ]);
    }
    expect(
      deploymentMapAllStatic.forgeops.some(
        (step) => step.name === 'idm-authentication'
      )
    ).toBe(true);
  });

  test('every settings type of OUT_OF_SCOPE is an entry of the table, and the table adds only cors, which a step handles', () => {
    const settings = Object.keys(OUT_OF_SCOPE).filter((name) =>
      cloud.some((e) => e.type === name)
    );
    expect(settings).toHaveLength(12);
    const outside = cloud
      .map((e) => e.type)
      .filter((type) => !(type in OUT_OF_SCOPE));
    expect(outside).toEqual(['cors']);
    expect(DELETE_STEPS.some((step) => step.name === 'cors')).toBe(true);
  });

  test('the twelve reasons say what is true now: returned to its default by --reset, never removed', () => {
    for (const entry of cloud.filter((e) => e.type !== 'cors')) {
      const reason = OUT_OF_SCOPE[entry.type];
      expect([entry.type, reason]).not.toEqual([
        entry.type,
        expect.stringContaining('no delete command'),
      ]);
      expect([entry.type, reason]).toEqual([
        entry.type,
        expect.stringContaining('never removed'),
      ]);
      if (entry.source === 'none') {
        expect(reason).toContain('no verified default');
        expect(reason).not.toContain('returns it to its default');
      } else {
        expect(reason).toContain('returns it to its default');
        // a guarded type says that the run names it, a safe one does not
        expect([entry.type, reason.includes('`--include`')]).toEqual([
          entry.type,
          entry.guarded,
        ]);
      }
    }
  });
});

describe('the core of a reset is pure', () => {
  const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/ops'
  );
  // the files of the table, the core, the writer contract and the validator of the baseline, and what each may import
  const FILES = {
    'ConfigDeleteReset.ts': ['./ConfigDeleteSteps'],
    'ConfigDeleteResetCore.ts': [
      'node:util',
      '../utils/PlainName',
      './configDeleteBaseline',
    ],
    'ConfigDeleteResetRuns.ts': [
      './ConfigDeleteReset',
      './ConfigDeleteResetGlobal',
      './ConfigDeleteResetRealm',
      './configDeleteBaseline',
    ],
    'ConfigDeleteResetWriter.ts': [
      '../utils/advice/ErrorCause',
      './ConfigDeleteResetCore',
      './ConfigDeleteResetRuns',
      './ConfigDeleteResetStock',
    ],
    'configDeleteBaseline/index.ts': [
      '../ConfigDeleteReset',
      '../ConfigDeleteResetCore',
    ],
  };

  test.each(Object.entries(FILES))(
    '%s imports nothing but what it is meant to, and never the file system, the state, the console or the process',
    (file, allowed) => {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const imports = [
        ...source.matchAll(/^import[^;]*?from '([^']+)'/gms),
      ].map((match) => match[1]);
      for (const imported of imports) expect(allowed).toContain(imported);
      expect(source).not.toMatch(/\brequire\(|\bimport\(/);
      expect(source).not.toMatch(/\bconsole\./);
      expect(source).not.toMatch(/\bprocess\./);
      expect(source).not.toMatch(/node:fs|@rockcarver|\bstate\b\./);
    }
  );

  // the writers read and write the tenant: through the facade and the state of the library, and nothing else
  test.each([
    'ConfigDeleteResetGlobal.ts',
    'ConfigDeleteResetRealm.ts',
    'ConfigDeleteResetStock.ts',
  ])(
    '%s, the writers, take from the library only the facade and the state, and never the file system, the console or the process',
    (file) => {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const library = [
        ...source.matchAll(
          /^import\s*\{([^}]*)\}\s*from '@rockcarver\/frodo-lib'/gms
        ),
      ].flatMap((match) =>
        match[1]
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean)
      );
      for (const name of library) {
        expect(['frodo', 'state', 'type IdObjectSkeletonInterface']).toContain(
          name
        );
      }
      expect(source).not.toMatch(/\brequire\(|\bimport\(/);
      expect(source).not.toMatch(/\bconsole\.|\bprocess\.|node:fs/);
      expect(source).not.toMatch(/printMessage|printError/);
    }
  );
});
