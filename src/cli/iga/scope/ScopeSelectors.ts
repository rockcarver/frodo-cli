import { printMessage } from '../../../utils/terminal/Console';

/**
 * Refuses a scope id or name that is nothing but blanks, before the command
 * logs in. The check of the selectors that runs before every command already
 * refuses an empty or blank value that is typed or picked; this stays for a
 * caller that reaches the action without the command line, so that a blank value
 * is never sent to the tenant, where the library refuses it only after the login.
 * @param {object} options the parsed options of the command
 * @param {string} options.scopeId the value of -i, if given
 * @param {string} options.scopeName the value of -n, if given
 * @returns {boolean} false, after printing why, if one of them is blank
 */
export function checkScopeSelectors(options: {
  scopeId?: string;
  scopeName?: string;
}): boolean {
  const selectors: [string | undefined, string][] = [
    [options.scopeId, 'scope id (-i)'],
    [options.scopeName, 'scope name (-n)'],
  ];
  for (const [value, what] of selectors) {
    if (value !== undefined && value.trim() === '') {
      printMessage(`The ${what} must not be blank.`, 'error');
      return false;
    }
  }
  return true;
}
