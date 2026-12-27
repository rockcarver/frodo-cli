import type { KeepRule } from '../utils/operation/KeptItems';
import { configManagerDeleteEndpoints } from './configManager/FrConfigEndpointsOps';

/**
 * Delete the custom IDM endpoints of the tenant: the one with the given name,
 * or all of them. One function does the plan, the dry run and the delete (the
 * dry run is the same code with nothing sent), so what a preview shows is what
 * a delete does. An endpoint is the IDM configuration `endpoint/<name>`; the
 * endpoints that run a script from a file, the ones whose context starts with
 * `util` and `endpoint/linkedView` are spared, and a named one of them is not
 * found. A delete of all also keeps the endpoints of Identity Governance; one
 * of them that is named is deleted.
 * @param {string} endpointName optional exact name of the endpoint (the part of its id after `endpoint/`). If omitted, all eligible endpoints are selected.
 * @param {boolean} dryRun true to show which endpoints would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some endpoints could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the name is not found, the endpoints cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteEndpoints(
  endpointName?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteEndpoints(
    endpointName,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}
