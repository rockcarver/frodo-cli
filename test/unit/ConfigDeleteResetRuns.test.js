import { describe, expect, test } from '@jest/globals';

/**
 * The registry of the writers of a reset (src/ops/ConfigDeleteResetRuns.ts) and its two family modules, against the
 * table of the settings types: every type that is reset from a row has a writer or is on the pending list of its
 * family, and no type is on both. Nothing here talks to a tenant.
 */
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { RESET_RUNS } = await import('../../src/ops/ConfigDeleteResetRuns.ts');
const globalFamily = await import('../../src/ops/ConfigDeleteResetGlobal.ts');
const realmFamily = await import('../../src/ops/ConfigDeleteResetRealm.ts');

const cloud = deploymentMapReset.cloud;

describe('the registry of the writers has a writer or a pending entry for every type with a row', () => {
  const families = { global: globalFamily, realm: realmFamily };

  /** The problems of a registry against the table: a type with a row must be in `runs` or in `pending` of its family, never both. */
  function registryProblems(table, runs, pendingByScope, runsByScope) {
    const problems = [];
    for (const entry of table.filter((e) => e.source === 'row')) {
      const inRuns = Object.hasOwn(runs, entry.type);
      const inPending = pendingByScope[entry.scope].includes(entry.type);
      if (!inRuns && !inPending) problems.push(`${entry.type}: neither`);
      if (inRuns && inPending) problems.push(`${entry.type}: both`);
      if (inRuns && !Object.hasOwn(runsByScope[entry.scope], entry.type)) {
        problems.push(`${entry.type}: writer of the wrong family`);
      }
    }
    return problems;
  }

  const pendingByScope = {
    global: globalFamily.PENDING,
    realm: realmFamily.PENDING,
  };
  const runsByScope = { global: globalFamily.RUNS, realm: realmFamily.RUNS };

  test('each of the 8 global and the 3 realm types with a row has a writer, and nothing is pending', () => {
    expect(Object.keys(globalFamily.RUNS).sort()).toEqual([
      'access-config',
      'audit',
      'cookie-domains',
      'csp',
      'email-provider',
      'idm-authentication',
      'kba',
      'ui-config',
    ]);
    expect(Object.keys(realmFamily.RUNS).sort()).toEqual([
      'authn',
      'org-privileges',
      'password-policy',
    ]);
    expect(Object.keys(RESET_RUNS)).toHaveLength(11);
    expect(globalFamily.PENDING).toEqual([]);
    expect(realmFamily.PENDING).toEqual([]);
  });

  test('every type with a row is in RESET_RUNS or in the PENDING list of its family, and in no other', () => {
    expect(
      registryProblems(cloud, RESET_RUNS, pendingByScope, runsByScope)
    ).toEqual([]);
    for (const [scope, family] of Object.entries(families)) {
      for (const type of family.PENDING) {
        const entry = cloud.find((e) => e.type === type);
        expect([type, entry.source, entry.scope]).toEqual([type, 'row', scope]);
      }
      for (const type of Object.keys(family.RUNS)) {
        const entry = cloud.find((e) => e.type === type);
        expect([type, entry.source, entry.scope]).toEqual([type, 'row', scope]);
      }
    }
    // cors (a step) and config-metadata (no default) are in no list
    for (const type of ['cors', 'config-metadata']) {
      expect(globalFamily.PENDING).not.toContain(type);
      expect(realmFamily.PENDING).not.toContain(type);
    }
  });

  test('the check itself fails for a type that is in neither list, for one that is in both, and for a writer in the wrong family', () => {
    const withoutKba = Object.fromEntries(
      Object.entries(RESET_RUNS).filter(([type]) => type !== 'kba')
    );
    expect(
      registryProblems(cloud, withoutKba, pendingByScope, runsByScope)
    ).toEqual(['kba: neither']);
    const pendingKba = { ...pendingByScope, global: ['kba'] };
    expect(
      registryProblems(cloud, RESET_RUNS, pendingKba, runsByScope)
    ).toEqual(['kba: both']);
    expect(
      registryProblems(cloud, RESET_RUNS, pendingByScope, {
        global: {},
        realm: runsByScope.realm,
      }).filter((problem) => problem.startsWith('kba'))
    ).toEqual(['kba: writer of the wrong family']);
  });

  test('the registry and the family lists have no prototype and are frozen: a type name such as __proto__ finds no writer', () => {
    for (const registry of [RESET_RUNS, globalFamily.RUNS, realmFamily.RUNS]) {
      expect(Object.getPrototypeOf(registry)).toBeNull();
      expect(Object.isFrozen(registry)).toBe(true);
      for (const name of [
        '__proto__',
        'constructor',
        'toString',
        'hasOwnProperty',
      ]) {
        expect(registry[name]).toBeUndefined();
      }
    }
    expect(Object.isFrozen(globalFamily.PENDING)).toBe(true);
    expect(Object.isFrozen(realmFamily.PENDING)).toBe(true);
  });

  test('a polluted Object.prototype adds no writer', () => {
    Object.prototype['config-metadata'] = async () => ({ outcome: 'already' });
    try {
      expect(RESET_RUNS['config-metadata']).toBeUndefined();
      expect(globalFamily.RUNS['config-metadata']).toBeUndefined();
    } finally {
      delete Object.prototype['config-metadata'];
    }
  });
});
