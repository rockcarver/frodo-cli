import { beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * The line that says that the plan before a question is a plan. Its lines are
 * the ones of a dry run, and nothing has been deleted yet. Every command whose
 * question shows such a plan wraps the plan with `planAfterHeading`; which
 * commands do is pinned by the rows of NewDeleteCommands.test.js (the
 * `heading` rows) and by the terminal test that reads the question.
 */
const printMessage = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({ printMessage }));

const { PLAN_HEADING, planAfterHeading } =
  await import('../../src/utils/operation/PlanHeading.ts');

beforeEach(() => {
  jest.resetAllMocks();
});

describe('planAfterHeading', () => {
  it('says the heading once, then runs the plan, which is not run before', async () => {
    const plan = jest.fn(async () => true);
    const shown = planAfterHeading(plan);
    expect(plan).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();

    expect(await shown()).toBe(true);

    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(PLAN_HEADING);
    expect(plan).toHaveBeenCalledTimes(1);
    expect(printMessage.mock.invocationCallOrder[0]).toBeLessThan(
      plan.mock.invocationCallOrder[0]
    );
  });

  it('answers what the plan answers, a failed plan included', async () => {
    expect(await planAfterHeading(async () => false)()).toBe(false);
  });

  it('is the words that say that nothing has been deleted yet', () => {
    expect(PLAN_HEADING).toBe('Plan (nothing is deleted yet):');
  });
});
