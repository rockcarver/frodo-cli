import type { KeepRule } from '../utils/operation/KeptItems';
import { configManagerDeleteSchedules } from './configManager/FrConfigSchedulesOps';

/**
 * Delete the IDM schedules of the tenant: the one with the given name, or all
 * of them. One function does the plan, the dry run and the delete (the dry run
 * is the same code with nothing sent), so what a preview shows is what a delete
 * does. A schedule is the IDM configuration `schedule/<name>`; configuration
 * whose id does not start with `schedule/` (the settings of the scheduler
 * among them) is never selected. A delete of all keeps the schedules of
 * Identity Governance; one of them that is named is deleted.
 * @param {string} scheduleName optional exact name of the schedule (the part of its id after `schedule/`). If omitted, all schedules are selected that are not built in.
 * @param {boolean} dryRun true to show which schedules would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some schedules could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the name is empty or not found, the schedules cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteSchedules(
  scheduleName?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteSchedules(
    scheduleName,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}
