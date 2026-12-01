import { jest } from '@jest/globals';
import { loadDeploymentMapAll } from '../utils/LoadDeploymentMapAll.js';

/**
 * The steps of `frodo config delete` against the types of `config pull all`
 * (`deploymentMapAll`): every type is a step, or is named with the reason that
 * it is none, or is a type whose step is still to come. A type that is added
 * to `config pull all` fails here until somebody has said what the delete does
 * with it, and a step is offered on exactly the deployment types where the
 * type is pulled.
 */
const deploymentMapAll = await loadDeploymentMapAll(jest);
const { DELETE_STEPS, OUT_OF_SCOPE, PLANNED_STEPS, deploymentMapDelete } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

const DEPLOYMENTS = ['cloud', 'forgeops', 'classic'];
/** The steps that `config pull all` has no type of its own for. */
const NOT_IN_PULL_ALL = { telemetry: ['cloud'] };

describe('every type of config pull all is classified', () => {
  const pulled = [
    ...new Set(
      DEPLOYMENTS.flatMap((deployment) =>
        deploymentMapAll[deployment].map((step) => step.name)
      )
    ),
  ].sort();

  test('the table of config pull all has the types this test was written for', () => {
    // a scan that finds nothing would pass for the wrong reason
    expect(pulled.length).toBeGreaterThan(35);
    expect(pulled).toEqual(
      expect.arrayContaining(['journeys', 'scripts', 'secrets', 'apps'])
    );
  });

  test.each(pulled)(
    '%s is a step, out of scope with a reason, or planned',
    (name) => {
      const classes = [
        DELETE_STEPS.some((step) => step.name === name),
        name in OUT_OF_SCOPE,
        name in PLANNED_STEPS,
      ];
      expect([name, classes.filter(Boolean).length]).toEqual([name, 1]);
    }
  );

  test('a reason is a sentence, not an empty word', () => {
    for (const [name, reason] of [
      ...Object.entries(OUT_OF_SCOPE),
      ...Object.entries(PLANNED_STEPS),
    ]) {
      expect([name, reason.length > 10]).toEqual([name, true]);
    }
  });
});

describe('a step is offered where its type is pulled', () => {
  test.each(DELETE_STEPS.map((step) => [step.name, step]))(
    '%s',
    (name, step) => {
      const pulledOn = DEPLOYMENTS.filter((deployment) =>
        deploymentMapAll[deployment].some(
          (candidate) => candidate.name === name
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

  test('a step is named once, and is neither out of scope nor planned', () => {
    const names = DELETE_STEPS.map((step) => step.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name in OUT_OF_SCOPE).toBe(false);
      expect(name in PLANNED_STEPS).toBe(false);
    }
  });

  test('a step has what the plan prints: a label, a phase, a category and the regular command it composes', () => {
    for (const step of DELETE_STEPS) {
      expect([step.name, step.label.length > 0]).toEqual([step.name, true]);
      expect(['realm', 'global']).toContain(step.phase);
      expect(['static', 'dynamic']).toContain(step.category);
      expect([
        step.name,
        /^[a-z -]+ -a$|^[a-z -]+ delete -a$/.test(step.composes),
      ]).toEqual([step.name, true]);
    }
  });
});
