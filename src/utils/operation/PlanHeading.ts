import { printMessage } from '../terminal/Console';

/**
 * Said before the plan that the question of a delete shows. The lines of such a
 * plan are the ones that a dry run prints (`Dry run: Deleting ...`), and in a
 * real run nothing has been deleted yet, so they need a word that says so.
 */
export const PLAN_HEADING = 'Plan (nothing is deleted yet):';

/**
 * A plan for the question of a delete that starts with {@link PLAN_HEADING}.
 * @param {() => Promise<boolean>} plan prints what would be deleted and resolves to false if that failed
 * @returns {() => Promise<boolean>} the same plan, with the heading before its lines
 */
export function planAfterHeading(
  plan: () => Promise<boolean>
): () => Promise<boolean> {
  return async () => {
    printMessage(PLAN_HEADING);
    return plan();
  };
}
