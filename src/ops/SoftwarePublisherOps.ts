import { frodo, state } from '@rockcarver/frodo-lib';
import type { KeepRule } from '../utils/operation/KeptItems';
import { printMessage } from '../utils/terminal/Console';
import {
  configManagerDeleteSoftwarePublishers,
  showSoftwarePublisherDeletePlan,
} from './SoftwarePublisherConfigOps';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

/**
 * The one realm of the connection, which a delete of software publishers must
 * be given: the delete code of a realm that is not named looks at every realm
 * of the tenant, so a realm that is not set must never reach it.
 * @returns {string | undefined} the realm, or undefined after printing why there is none
 */
function realmOfConnection(): string | undefined {
  const realm = state.getRealm();
  if (!realm || realm === DEFAULT_REALM_KEY) {
    printMessage(
      'The realm of the software publisher delete is not set.',
      'error'
    );
    return undefined;
  }
  return realm;
}

/**
 * Delete the software publishers of the realm of the connection: the one with
 * the given id, or all of them. A software publisher is an agent of the type
 * `SoftwarePublisher`; agents of another type are never selected, and nothing in
 * any other realm is touched. The dry run is the same code with nothing sent.
 * The id is matched exactly, or ignoring case when that is one publisher.
 * @param {string} publisherId optional id of the publisher. If omitted, all publishers of the realm are selected.
 * @param {boolean} dryRun true to show which publishers would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some publishers could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the realm is not set, the id is empty or not found, the publishers cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteSoftwarePublishers(
  publisherId?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  const realm = realmOfConnection();
  if (!realm) return false;
  return configManagerDeleteSoftwarePublishers(
    publisherId,
    realm,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}

/**
 * Show which software publishers a delete would delete in the realm of the
 * connection, and what that does to the registrations they allow, deleting
 * nothing. It selects exactly as the delete does.
 * @param {string} publisherId optional id of the publisher. If omitted, the plan of the delete of all of them is shown.
 * @returns {Promise<boolean>} false, after printing why, if the realm is not set, the id is not found or the publishers cannot be read
 */
export async function showSoftwarePublisherPlan(
  publisherId?: string
): Promise<boolean> {
  const realm = realmOfConnection();
  if (!realm) return false;
  return showSoftwarePublisherDeletePlan(publisherId, realm);
}
