import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';
import { loadCommandTree } from '../utils/CommandExamples.js';

/**
 * Decision record 0038 for `-i, --check-id` of `security check describe`: the
 * command family says once how to list the checks. The list is the one that the
 * command itself loads, so the layers and the policy of the command line count,
 * and it is read from local files only, so the pick needs no login.
 */
const { familyEntityPicks } =
  await import('../../src/utils/interactive/EntityPickRegistry.ts');
const { registerEntityPickFamilies } =
  await import('../../src/utils/interactive/EntityPickFamilies.ts');

registerEntityPickFamilies();

/** A layer of a customer with one check. */
const LAYER = {
  schema: 1,
  catalogue: 'acme',
  namespace: 'acme',
  checks: [
    {
      id: 'acme.lockout-count',
      family: 'XAT',
      title: 'Lockout count is high',
      name: 'Lockout count',
      risk: 'low',
      explanation: 'The count of failures before a lockout is high.',
      riskRationale: 'A high count lets an attacker try many passwords.',
      requires: { lib: '5.0.0-71' },
      applies: { deployments: ['cloud', 'forgeops', 'classic'] },
      read: 'authn-settings',
      evaluate: {
        type: 'property',
        path: 'accountlockout.loginFailureCount',
        op: 'gt',
        value: 20,
      },
      subject: { type: 'authn-settings', id: '{realm}' },
      evidence: ['accountlockout.loginFailureCount'],
      mitigation: [
        {
          level: 1,
          strategy: 'manual',
          summary: 'Lower the count.',
          reversible: true,
          manual: { console: 'Realm > Authentication > Settings' },
          preconditions: [],
        },
      ],
      tests: [
        {
          name: 'a high count is a finding',
          data: { accountlockout: { loginFailureCount: 30 } },
          expect: 'finding',
        },
        {
          name: 'a low count is clean',
          data: { accountlockout: { loginFailureCount: 5 } },
          expect: 'none',
        },
      ],
    },
  ],
};

let leaves;
let work;
let layerFile;

beforeAll(async () => {
  ({ leaves } = await loadCommandTree());
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-check-pick-'));
  layerFile = path.join(work, 'layer.json');
  fs.writeFileSync(layerFile, JSON.stringify(LAYER));
});

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

const fullPathOf = (command) => {
  const names = [];
  for (let c = command; c; c = c.parent) names.unshift(c.name());
  return names.join(' ');
};

const leafOf = (name) => leaves.find((leaf) => fullPathOf(leaf) === name);

const pickOf = () => familyEntityPicks(leafOf('security check describe'))[0];

const idsOf = async (load) => {
  const pick = pickOf();
  return (await load(pick)).map((check) => pick.label(check));
};

describe('the picker of security check describe -i, --check-id', () => {
  it('is the pick of the check id, and needs no login', () => {
    const picks = familyEntityPicks(leafOf('security check describe'));
    expect(picks.map((pick) => pick.name)).toEqual(['checkId']);
    expect(picks[0].needsLogin).toBe(false);
    expect(picks[0].kind).toBe('security check');
  });

  it('belongs to no other security command', () => {
    for (const name of [
      'security check list',
      'security check validate',
      'security check status',
      'security scan',
      'security describe',
      'security baseline accept',
    ]) {
      expect(familyEntityPicks(leafOf(name))).toEqual([]);
    }
  });

  it('offers the ids of the checks that come with frodo, sorted', async () => {
    const ids = await idsOf((pick) => pick.load());
    expect(ids).toContain('authn.lockout-disabled');
    expect(ids).toEqual([...ids].sort((a, b) => a.localeCompare(b)));
    expect(ids).toHaveLength(frodo.security.checks.load().checks.length);
  });

  it('offers the checks of the layers that the command line names', async () => {
    const command = leafOf('security check describe');
    command.setOptionValueWithSource('catalogue', [layerFile], 'cli');
    try {
      const ids = await idsOf((pick) => pick.loadFor(command));
      expect(ids).toContain('acme.lockout-count');
      expect(ids).toContain('authn.lockout-disabled');
    } finally {
      command.setOptionValueWithSource('catalogue', undefined, 'default');
    }
  });

  it('fails when a layer cannot be read, so that the pick is declined', async () => {
    const command = leafOf('security check describe');
    command.setOptionValueWithSource(
      'catalogue',
      [path.join(work, 'no-such-layer.json')],
      'cli'
    );
    try {
      await expect(pickOf().loadFor(command)).rejects.toThrow(
        'no-such-layer.json'
      );
    } finally {
      command.setOptionValueWithSource('catalogue', undefined, 'default');
    }
  });
});
