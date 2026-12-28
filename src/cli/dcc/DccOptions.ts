import { Option } from 'commander';
import { parseTimeoutSeconds } from '../config-manager/config-manager-promote/WaitTimeout';

/**
 * `-w, --wait` and `-T, --timeout <seconds>` of `frodo dcc session init`,
 * `apply` and `abort`, spelled and parsed as `frodo config promote` does.
 * @param {string} until what the wait ends at, as a clause that ends the sentence
 * @returns {Option[]} the two options
 */
export function waitOptions(until: string): Option[] {
  return [
    new Option(
      '-w, --wait',
      `Wait ${until}. Reads the state every 10 seconds. Times out after 2700 seconds (45 minutes) by default, but can be overridden using --timeout.`
    ),
    new Option(
      '-T, --timeout <seconds>',
      'Specify a timeout in seconds how long the tool should wait. Requires --wait.'
    ).argParser(parseTimeoutSeconds),
  ];
}

/** What is said when `--timeout` is given without `--wait`. */
export const TIMEOUT_NEEDS_WAIT = '--timeout requires --wait.';
