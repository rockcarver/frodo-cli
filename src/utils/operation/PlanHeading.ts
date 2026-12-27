import { printMessage } from '../terminal/Console';

/**
 * Said before the plan that the question of a delete shows. The lines of such a
 * plan are the ones that a dry run prints (`Dry run: Deleting ...`), and in a
 * real run nothing has been deleted yet, so they need a word that says so.
 */
export const PLAN_HEADING = 'Plan (nothing is deleted yet):';

/** The same for the question of a command that changes and does not delete. */
export const PLAN_CHANGE_HEADING = 'Plan (nothing is changed yet):';

/** What the help of a command says about its dry run and its plan, in one wording. */
export const DRY_RUN_HELP =
  'A dry run (-d) deletes nothing and follows --allow-failures like the run it previews.\nA plan with a failure asks nothing.\n';

/** The same two sentences for a command that changes and does not delete. */
export const DRY_RUN_CHANGE_HELP =
  'A dry run (-d) changes nothing and follows --allow-failures like the run it previews.\nA plan with a failure asks nothing.\n';

/**
 * A plan for the question of a delete that starts with {@link PLAN_HEADING}.
 * @param {() => Promise<boolean>} plan prints what would be deleted and resolves to false if that failed
 * @param {string} [heading] the words before the lines. Default: {@link PLAN_HEADING}
 * @returns {() => Promise<boolean>} the same plan, with the heading before its lines
 */
export function planAfterHeading(
  plan: () => Promise<boolean>,
  heading: string = PLAN_HEADING
): () => Promise<boolean> {
  return async () => {
    printMessage(heading);
    return plan();
  };
}
