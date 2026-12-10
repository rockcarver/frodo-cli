import { jest } from '@jest/globals';
import { loadDeploymentMapAll } from '../utils/LoadDeploymentMapAll.js';

/**
 * The steps of `frodo config delete` against the types of `config pull all`
 * (`deploymentMapAll`): every type is a step, or is named with the reason that
 * it is none. A type that is added to `config pull all` fails here until
 * somebody has said what the delete does with it, and a step is offered on
 * exactly the deployment types where the type is pulled. The delete has 29
 * steps; one type of `config pull all` (`oauth2-agents`) has two of them, and one
 * step (`agents`) deletes two types (`oauth2-agents` and `aiagents`).
 */
const deploymentMapAll = await loadDeploymentMapAll(jest);
const { DELETE_STEPS, OUT_OF_SCOPE, deploymentMapDelete } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

const DEPLOYMENTS = ['cloud', 'forgeops', 'classic'];
/** The steps that `config pull all` has no type of its own for: a separate command pulls them. */
const NOT_IN_PULL_ALL = { telemetry: ['cloud'], 'iga-workflows': ['cloud'] };
/** The types of `config pull all` that a step deletes: the step of the agents deletes two, the OAuth2 agents and the AI agents. */
const pulledTypes = (step) => [step.pulledAs ?? step.name].flat();

describe('every type of config pull all is classified', () => {
  const pulled = [
    ...new Set(
      DEPLOYMENTS.flatMap((deployment) =>
        deploymentMapAll[deployment].map((step) => step.name)
      )
    ),
  ].sort();

  test('the delete has 29 steps, and the types of config pull all that it has none for are named', () => {
    expect(DELETE_STEPS).toHaveLength(29);
    expect(Object.keys(OUT_OF_SCOPE).sort()).toEqual([
      'access-config',
      'audit',
      'authn',
      'config-metadata',
      'cookie-domains',
      'csp',
      'email-provider',
      'idm-authentication',
      'kba',
      'managed-objects',
      'org-privileges',
      'password-policy',
      'raw',
      'service-objects',
      'ui-config',
    ]);
  });

  test('the table of config pull all has the types this test was written for', () => {
    // a scan that finds nothing would pass for the wrong reason
    expect(pulled.length).toBeGreaterThan(35);
    expect(pulled).toEqual(
      expect.arrayContaining(['journeys', 'scripts', 'secrets', 'apps'])
    );
  });

  test.each(pulled)('%s is a step, or out of scope with a reason', (name) => {
    const classes = [
      DELETE_STEPS.some((step) => pulledTypes(step).includes(name)),
      name in OUT_OF_SCOPE,
    ];
    expect([name, classes.filter(Boolean).length]).toEqual([name, 1]);
  });

  test('a reason is a sentence, not an empty word', () => {
    for (const [name, reason] of Object.entries(OUT_OF_SCOPE)) {
      expect([name, reason.length > 10]).toEqual([name, true]);
    }
  });

  test('a type that two steps delete is the one type of config pull all that they share', () => {
    const byType = new Map();
    for (const step of DELETE_STEPS) {
      for (const type of pulledTypes(step)) {
        byType.set(type, [...(byType.get(type) ?? []), step.name]);
      }
    }
    expect(
      [...byType.entries()].filter(([, steps]) => steps.length > 1)
    ).toEqual([['oauth2-agents', ['oauth-clients', 'agents']]]);
  });

  test('the AI agents of config pull all are deleted by the step of the agents, on every deployment type that pulls them', () => {
    const agents = DELETE_STEPS.find((step) => step.name === 'agents');
    expect(pulledTypes(agents)).toEqual(['oauth2-agents', 'aiagents']);
    expect(
      DELETE_STEPS.filter((step) => pulledTypes(step).includes('aiagents')).map(
        (step) => step.name
      )
    ).toEqual(['agents']);
    expect(agents.composes).toContain('aiagent delete -a');
    for (const deployment of DEPLOYMENTS) {
      expect([
        deployment,
        deploymentMapAll[deployment].some((step) => step.name === 'aiagents'),
        agents.deployments.includes(deployment),
      ]).toEqual([deployment, true, true]);
    }
  });
});

describe('a step is offered where its type is pulled', () => {
  test.each(DELETE_STEPS.map((step) => [step.name, step]))(
    '%s',
    (name, step) => {
      const pulledOn = DEPLOYMENTS.filter((deployment) =>
        pulledTypes(step).every((type) =>
          deploymentMapAll[deployment].some((candidate) => candidate.name === type)
        )
      );
      const expected = NOT_IN_PULL_ALL[name] ?? pulledOn;
      expect([name, [...step.deployments].sort()]).toEqual([
        name,
        [...expected].sort(),
      ]);
    }
  );

  test('the table by deployment type lists the steps of that type, in the order of the steps', () => {
    for (const deployment of DEPLOYMENTS) {
      expect(deploymentMapDelete[deployment]).toEqual(
        DELETE_STEPS.filter((step) => step.deployments.includes(deployment))
      );
    }
  });

  test.each([
    ['cloud', 29],
    ['forgeops', 23],
    ['classic', 12],
  ])('%s has %i steps', (deployment, count) => {
    expect(deploymentMapDelete[deployment]).toHaveLength(count);
  });

  test('a step is named once, and is not out of scope', () => {
    const names = DELETE_STEPS.map((step) => step.name);
    expect(new Set(names).size).toBe(names.length);
    for (const step of DELETE_STEPS) {
      expect(pulledTypes(step).some((type) => type in OUT_OF_SCOPE)).toBe(false);
    }
  });

  test('a step has what the plan prints: a label, a phase, a category and the regular command it composes', () => {
    for (const step of DELETE_STEPS) {
      expect([step.name, step.label.length > 0]).toEqual([step.name, true]);
      expect(['realm', 'global']).toContain(step.phase);
      expect(['static', 'dynamic']).toContain(step.category);
      expect([
        step.name,
        /^[a-z -]+ delete -a(, [a-z -]+ delete -a)*$/.test(step.composes),
      ]).toEqual([step.name, true]);
    }
  });
});
