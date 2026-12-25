/** The start of the id of a custom endpoint in the IDM configuration: `endpoint/zion-health`. */
export const ENDPOINT_ID_PREFIX = 'endpoint/';

/**
 * Whether a configuration entity is a custom endpoint that a delete may select:
 * the list that the picker of `-i` offers. It is the rule of the delete of
 * endpoints (`configManagerDeleteEndpoints`) as a pure function that the prompt
 * layer may import, which it may not do for the operation itself; a test runs
 * the delete and this function over the same tenant and requires the same
 * endpoints, so the picker never offers what the delete refuses.
 *
 * Selected are the entities whose id starts with `endpoint/` (a query by the
 * type also lists an id such as `endpointX`, which has no name and is not an
 * endpoint). Spared are the endpoints that run a script from a file, the ones
 * whose context starts with `util`, and `endpoint/linkedView`. The endpoints of
 * Identity Governance are selected here, as a delete by name takes them; a
 * delete of all leaves them (`src/ops/BuiltInConfig.ts`).
 * @param {object} endpoint a configuration entity that the query by the type `endpoint` returned
 * @param {string} endpoint._id the id of the entity; an entity without one is never selected
 * @param {unknown} endpoint.file the file that the endpoint runs, if it runs one
 * @param {unknown} endpoint.context the context of the endpoint
 * @returns {boolean} true if a delete may select the entity
 */
export function isDeletableEndpoint(endpoint: {
  _id?: string;
  file?: unknown;
  context?: unknown;
}): boolean {
  const id = endpoint._id;
  return (
    typeof id === 'string' &&
    id.startsWith(ENDPOINT_ID_PREFIX) &&
    !endpoint.file &&
    (typeof endpoint.context !== 'string' ||
      !endpoint.context.startsWith('util')) &&
    id !== 'endpoint/linkedView'
  );
}
