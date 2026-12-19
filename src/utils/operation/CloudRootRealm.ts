import { frodo, state } from '@rockcarver/frodo-lib';
import { printMessage } from '../terminal/Console';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

/**
 * Whether a delete of the configuration of one realm has to leave the realm
 * alone because it is the root realm (`/`) of a Cloud tenant, and says so. The
 * delete code of the configuration types skips that realm, so the delete
 * commands of themes and scripts do too, and so does their dry run: a dry run
 * and the delete it previews take the same decision about the realm. The check
 * needs the deployment type, which is known once the login worked. Nothing to
 * delete in a skipped realm is a success for a delete of all; an object that was
 * named and could not be deleted is a failure, as it is for the delete of a
 * service.
 * @param {boolean} named true if the command line names the object to delete
 * @returns {boolean} true, after printing why, if nothing is to be done for the realm
 */
export function skipsCloudRootRealm(named: boolean): boolean {
  const realm = state.getRealm();
  // the library reads `/`, `//` and every run of slashes as the root realm
  const isRoot = typeof realm === 'string' && /^\/+$/.test(realm);
  if (isRoot && state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY) {
    printMessage(
      named
        ? 'The root realm (/) is skipped on a Cloud tenant. Nothing was deleted.'
        : 'The root realm (/) is skipped on a Cloud tenant.'
    );
    if (named) process.exitCode = 1;
    return true;
  }
  return false;
}
