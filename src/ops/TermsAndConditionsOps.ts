import type { KeepRule } from '../utils/operation/KeptItems';
import { configManagerDeleteTermsAndConditions } from './configManager/FrConfigTermsAndConditionsOps';

/**
 * Delete versions of the IDM terms and conditions: the one with the given
 * version, or all of them. One function does the plan, the dry run and the
 * delete (the dry run is the same code with nothing sent), so what a preview
 * shows is what a delete does. All versions live in the one configuration
 * `selfservice.terms`, and a version is deleted by writing that configuration
 * again without it: the configuration and its other fields stay, `active`
 * included, so the field can name a version that is gone.
 * @param {string} version optional exact version (for example `0.1`). If omitted, all versions are selected.
 * @param {boolean} dryRun true to show which versions would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some versions could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the version is empty or not found, the terms and conditions cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteTermsAndConditions(
  version?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteTermsAndConditions(
    version,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}
