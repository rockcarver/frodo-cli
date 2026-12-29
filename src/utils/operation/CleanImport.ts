import { checkProceed, confirmProceed } from '../BulkDeleteGuard';

/**
 * The question of `--clean` of an import, which deletes each service that the
 * import holds and writes it again: several objects are destroyed at once, so
 * it asks as a delete of many does
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first).
 */

const WHAT = 'delete the services of the import and write them again';

/** The help of `--clean` of `config import`. */
export const CLEAN_HELP =
  'Delete the existing service(s) before importing them again. A terminal is asked first (see -y).';

/** The help of `--clean` of `service import`, which asks only for several services. */
export const SERVICE_CLEAN_HELP =
  'Delete the existing service(s) before importing them again. With -a or -A a terminal is asked first (see -y).';

/** The help of the `-y, --yes` that answers the question of `--clean`. */
export const CLEAN_YES_HELP =
  'Do not ask for confirmation before --clean deletes services. Required with --clean when there is no terminal.';

/**
 * Refuses, before the login, a `--clean` that nobody can be asked about.
 * @param {boolean} yes the value of `-y, --yes`
 * @param {boolean} dryRunAvailable true if the command has `--dry-run`, which the refusal then names. Default: false
 * @returns {boolean} false, after printing the error, if the import is refused
 */
export function checkCleanImport(
  yes?: boolean,
  dryRunAvailable = false
): boolean {
  return checkProceed({ what: WHAT, yes, dryRunAvailable });
}

/**
 * Asks before `--clean` deletes services, once the login named the tenant.
 * @param {boolean} yes the value of `-y, --yes`
 * @returns {Promise<boolean>} true if the import may go ahead
 */
export async function confirmCleanImport(yes?: boolean): Promise<boolean> {
  return confirmProceed({
    what: WHAT,
    yes,
    dryRunAvailable: false,
    warning:
      '--clean deletes each service that the import holds and then writes it again. A service that cannot be written again stays deleted.',
  });
}
