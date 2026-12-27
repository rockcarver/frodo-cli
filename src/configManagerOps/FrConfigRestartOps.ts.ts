import { frodo, state } from '@rockcarver/frodo-lib';
import { confirmProceed } from '../utils/BulkDeleteGuard';
import { printError, printMessage } from '../utils/terminal/Console';

const { checkForUpdates, applyUpdates, readStatus } = frodo.cloud.startup;

/**
 * Restart the environment to apply pending ESV updates.
 * @param {boolean} status if true, only report the current restart status without restarting
 * @param {boolean} check if true, only restart if there are ESVs that need loading
 * @param {boolean} wait if true, wait for the restart to complete before returning
 * @param {boolean} yes if true, restart without asking. Without it a terminal is asked, and without a terminal the restart is refused (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md, confirmation first)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerRestart(
  status?: boolean,
  check?: boolean,
  wait?: boolean,
  yes?: boolean
): Promise<boolean> {
  try {
    const restartStatus = await readStatus();
    if (status) {
      printMessage(restartStatus);
      return true;
    }
    if (restartStatus === 'restarting') {
      printMessage('Environment already restarting.', 'error');
      return false;
    }
    if (check) {
      const updates = await checkForUpdates();
      const updateCount =
        (updates.secrets?.length || 0) + (updates.variables?.length || 0);
      if (updateCount === 0) {
        printMessage('All ESVs loaded - not restarting');
        return true;
      }
    }
    // a restart never happens unasked: a terminal is asked here, and a run that nobody can be asked about is refused, which is
    // where --check learns that it would restart (a plain restart was refused before the login)
    if (
      !(await confirmProceed({
        what: 'restart the environment',
        yes,
        dryRunAvailable: false,
        warning: `This restarts the AM and IDM pods of ${state.getHost()} to apply the pending changes to secrets and variables. It can take up to 10 minutes, during which no further updates can be made.`,
      }))
    ) {
      return false;
    }
    return await applyUpdates(!!wait);
  } catch (error) {
    printError(error, 'Error restarting environment');
    return false;
  }
}
