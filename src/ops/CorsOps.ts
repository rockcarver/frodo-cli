import {
  configManagerDeleteCors,
  configManagerResetCorsFilter,
  configManagerResetCorsFilterOutcome,
  type IdmFilterOutcome,
} from './configManager/FrConfigCorsOps';

/**
 * Delete the named CORS configurations of the global CORS service: the one with
 * the given id, or all of them. One function does the plan, the dry run and the
 * delete (the dry run is the same code with nothing sent), so what a preview
 * shows is what a delete does. The service entry itself (the switch that turns
 * the CORS filter of AM on and off) is never changed, and neither is the IDM
 * CORS filter, unless `deep` is set, which resets its `initParams` and
 * `urlPatterns` to the default values and deletes nothing more.
 * @param {string} corsId optional exact id (the name) of the configuration, for example `cors`. If omitted, all named configurations are selected.
 * @param {boolean} dryRun true to show what would be deleted or reset and change nothing. Default: false
 * @param {boolean} allowFailures true to succeed although some operations failed. Default: false
 * @param {object} options more options
 * @param {boolean} options.deep true to also reset the IDM CORS filter to its default values (a classic deployment has none). Default: false
 * @param {boolean} options.plan true if the dry run is the plan shown before a question, so that its lines say plan. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the id is empty or not found, the configurations cannot be read, or an operation failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteCors(
  corsId?: string,
  dryRun = false,
  allowFailures = false,
  options: { deep?: boolean; plan?: boolean } = {}
): Promise<boolean> {
  return configManagerDeleteCors(corsId, dryRun, allowFailures, options);
}

/**
 * Return the IDM CORS filter to its default values. Its `initParams` and `urlPatterns` are written, every other key
 * stays, and nothing is deleted. It writes only if something differs, and it never makes a filter that is not there.
 * @param {boolean} dryRun true to show what would be reset and change nothing. Default: false
 * @returns {Promise<boolean>} true if the filter is at its default values or, in a dry run, would be, false otherwise
 */
export async function resetCors(dryRun = false): Promise<boolean> {
  return configManagerResetCorsFilter(dryRun);
}

/**
 * The reset of {@link resetCors}, answering how it ended: for a run that resets every settings type, where a filter
 * that the tenant does not have is not a failure.
 * @param {boolean} dryRun true to show what would be reset and change nothing. Default: false
 * @returns {Promise<IdmFilterOutcome>} how it ended
 */
export async function resetCorsOutcome(
  dryRun = false
): Promise<IdmFilterOutcome> {
  return configManagerResetCorsFilterOutcome(dryRun);
}
