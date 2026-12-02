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
const { DELETE_STEPS, deploymentMapDelete } =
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

  test('every end of an edge is a step that deletes a type of config pull all', () => {
    const pulled = new Set(
      DEPLOYMENTS.flatMap((deployment) =>
        deploymentMapAll[deployment].map((step) => step.name)
      )
    );
    const known = new Map(DELETE_STEPS.map((step) => [step.name, step]));
    for (const { holder, target } of DELETE_REFERENCES) {
      for (const end of [holder, target]) {
        const step = known.get(end);
        expect([
          end,
          step !== undefined &&
            (pulled.has(step.pulledAs ?? step.name) || end === 'telemetry'),
        ]).toEqual([end, true]);
      }
    }
  });

  test('every edge is checkable now that every type has a step: both ends are steps of this version', () => {
    const names = new Set(DELETE_STEPS.map((step) => step.name));
    expect(
      DELETE_REFERENCES.filter(
        (edge) => !names.has(edge.holder) || !names.has(edge.target)
      )
    ).toEqual([]);
  });

  test('the observed refusals have their holders in steps that run before the journeys, on every deployment that has both', () => {
    for (const deployment of DEPLOYMENTS) {
      const order = deploymentMapDelete[deployment].map((step) => step.name);
      for (const holder of ['oauth-clients', 'agents', 'saml']) {
        expect([deployment, holder, order.includes(holder)]).toEqual([
          deployment,
          holder,
          true,
        ]);
        expect([
          deployment,
          holder,
          order.indexOf(holder) < order.indexOf('journeys'),
        ]).toEqual([deployment, holder, true]);
      }
    }
  });

  test('a holder of a journey that this version deletes is deleted before the journeys', () => {
    const names = DELETE_STEPS.map((candidate) => candidate.name);
    let checked = 0;
    for (const [source, step] of Object.entries(HOLDER_STEP)) {
      if (!step || step === 'journeys') continue;
      // every step that a source names is a step of this version
      expect([source, names.includes(step)]).toEqual([source, true]);
      checked += 1;
      expect([source, names.indexOf(step) < names.indexOf('journeys')]).toEqual(
        [source, true]
      );
    }
    expect(checked).toBeGreaterThanOrEqual(6);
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

  test('the internal roles come after the log exporters and before the environment variables and secrets', () => {
    const order = deploymentMapDelete.cloud.map((step) => step.name);
    expect(order.indexOf('telemetry')).toBeLessThan(
      order.indexOf('internal-roles')
    );
    expect(order.indexOf('internal-roles')).toBeLessThan(
      order.indexOf('variables')
    );
  });

  test('the steps are numbered as the plan numbers them, 1 to 29, in the order of the table', () => {
    expect(DELETE_STEPS.map((step) => step.name)).toEqual([
      'apps',
      'authz-policies',
      'oauth-clients',
      'agents',
      'saml',
      'oauth-cimd-profiles',
      'oauth-issuers',
      'oauth-software-publishers',
      'themes',
      'services',
      'journeys',
      'scripts',
      'secretstore-mappings',
      'iga-workflows',
      'schedules',
      'connector-mappings',
      'connectors',
      'connector-servers',
      'remote-proxies',
      'nodes',
      'email-templates',
      'endpoints',
      'locales',
      'terms-and-conditions',
      'cors',
      'telemetry',
      'internal-roles',
      'variables',
      'secrets',
    ]);
  });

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
