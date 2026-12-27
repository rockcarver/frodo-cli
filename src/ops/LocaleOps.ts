import type { KeepRule } from '../utils/operation/KeptItems';
import { configManagerDeleteLocales } from './configManager/FrConfigLocalesOps';

/**
 * Delete the IDM UI locales of the tenant: the one with the given name, or all
 * of them. One function does the plan, the dry run and the delete (the dry run
 * is the same code with nothing sent), so what a preview shows is what a delete
 * does. A locale is the IDM configuration `uilocale/<name>`; configuration whose
 * id does not start with `uilocale/` is never selected, and no locale is spared,
 * the default one included.
 * @param {string} localeName optional exact name of the locale (`en`, without the `uilocale/` prefix). If omitted, all locales are selected.
 * @param {boolean} dryRun true to show which locales would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some locales could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the name is empty or not found, the locales cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteLocales(
  localeName?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteLocales(
    localeName,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}
