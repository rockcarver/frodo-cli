import { jest } from '@jest/globals';
import { loadDeploymentMapAll } from '../utils/LoadDeploymentMapAll.js';

/**
 * The order of `frodo config delete`: what names an object is deleted before
 * that object, every realm before the tenant, the environment secrets and
 * variables last. The order is a graph, not a number: the table of what names
 * what is `DELETE_REFERENCES`, and this test reads it. Access Management
 * refuses to delete a journey that an OAuth2 client or a SAML provider names,
 * so the order is not the reverse of the order of an import.
 */
const deploymentMapAll = await loadDeploymentMapAll(jest);
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { authn: { journey: {} } },
}));
const { DELETE_REFERENCES, HOLDER_STEP } =
  await import('../../src/ops/ConfigDeleteReferences.ts');
const { DELETE_STEPS, PLANNED_STEPS, deploymentMapDelete } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

const DEPLOYMENTS = ['cloud', 'forgeops', 'classic'];

describe('holders before targets', () => {
  test.each(DEPLOYMENTS)(
    'on %s every edge between two steps has the holder first',
    (deployment) => {
      const order = deploymentMapDelete[deployment].map((step) => step.name);
      const edges = DELETE_REFERENCES.filter(
        (edge) => order.includes(edge.holder) && order.includes(edge.target)
      );
      for (const { holder, target } of edges) {
        expect([
          holder,
          target,
          order.indexOf(holder) < order.indexOf(target),
        ]).toEqual([holder, target, true]);
      }
    }
  );

  test('the table has edges that a test can check on the steps of this version', () => {
    const names = DELETE_STEPS.map((step) => step.name);
    const checkable = DELETE_REFERENCES.filter(
      (edge) => names.includes(edge.holder) && names.includes(edge.target)
    );
    expect(checkable.length).toBeGreaterThan(10);
    // the observed refusal of a journey that something names is in the table
    expect(
      DELETE_REFERENCES.some(
        (edge) => edge.target === 'journeys' && edge.fact === 'observed'
      )
    ).toBe(true);
  });

  test('every end of an edge is a step, a planned step, or a type of config pull all', () => {
    const pulled = new Set(
      DEPLOYMENTS.flatMap((deployment) =>
        deploymentMapAll[deployment].map((step) => step.name)
      )
    );
    const known = new Set([
      ...DELETE_STEPS.map((step) => step.name),
      ...Object.keys(PLANNED_STEPS),
    ]);
    for (const { holder, target } of DELETE_REFERENCES) {
      for (const end of [holder, target]) {
        expect([
          end,
          known.has(end) && (pulled.has(end) || end === 'telemetry'),
        ]).toEqual([end, true]);
      }
    }
  });

  test('a holder of a journey that this version deletes is deleted before the journeys', () => {
    for (const [source, step] of Object.entries(HOLDER_STEP)) {
      if (!step || step === 'journeys') continue;
      const names = DELETE_STEPS.map((candidate) => candidate.name);
      if (!names.includes(step)) continue;
      expect([source, names.indexOf(step) < names.indexOf('journeys')]).toEqual(
        [source, true]
      );
    }
  });
});

describe('the phases and the end of the order', () => {
  test.each(DEPLOYMENTS)(
    'on %s every realm step comes before every global one',
    (deployment) => {
      const phases = deploymentMapDelete[deployment].map((step) => step.phase);
      expect(phases).toEqual(
        [...phases].sort((a, b) => (a === b ? 0 : a === 'realm' ? -1 : 1))
      );
    }
  );

  test('the environment variables and secrets are the last two steps of a Cloud tenant', () => {
    expect(
      deploymentMapDelete.cloud.slice(-2).map((step) => step.name)
    ).toEqual(['variables', 'secrets']);
  });

  test('the journeys come before the scripts they use, and the scripts before the secrets', () => {
    const order = deploymentMapDelete.cloud.map((step) => step.name);
    expect(order.indexOf('journeys')).toBeLessThan(order.indexOf('scripts'));
    expect(order.indexOf('scripts')).toBeLessThan(order.indexOf('secrets'));
  });

  test('the order is not the reverse of the order of an import, which creates the scripts first', () => {
    // an import creates scripts before journeys; a delete deletes journeys first
    const order = deploymentMapDelete.cloud.map((step) => step.name);
    const importOrder = ['scripts', 'journeys'];
    expect(order.indexOf(importOrder[1])).toBeLessThan(
      order.indexOf(importOrder[0])
    );
  });
});
