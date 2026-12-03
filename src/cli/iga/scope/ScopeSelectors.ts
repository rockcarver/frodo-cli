import { printMessage } from '../../../utils/Console';

/**
 * Refuses a scope id or name that is nothing but blanks, before the command
 * logs in. An empty value is already refused while the command line is parsed
 * (`selectorOption`); a blank one gets through that and would be sent to the
 * tenant, where the library refuses it only after the login.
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
