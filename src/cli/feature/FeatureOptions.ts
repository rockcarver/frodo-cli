import { Option } from 'commander';
import { FEATURE_SOURCES } from '../../utils/domain/FeatureRows';
import { parseSeconds } from '../../utils/operation/SecondsOption';

/**
 * `--source <source>`: which of the two kinds of features is meant. It has no
 * short letter.
 * @param {string} description what the option does in this command
 * @returns {Option} the option
 */
export function sourceOption(description: string): Option {
  return new Option('--source <source>', description).choices([
    ...FEATURE_SOURCES,
  ]);
}

/** The description of `--source` of a command that acts on one feature. */
export const ONE_FEATURE_SOURCE =
  'Source of the feature: idm (IDM tenant-configuration features) or cloud (features of the environment). Without it the source is found by the id, which reads both lists.';

/**
 * `--wait` and `--timeout <seconds>` of an install or an uninstall.
 * @param {string} status what the wait ends at, for example "installed"
 * @returns {Option[]} the two options
 */
export function waitOptions(status: string): Option[] {
  return [
    new Option(
      '--wait',
      `Wait until the platform reports the feature ${status}. Applies to cloud features only.`
    ),
    new Option(
      '--timeout <seconds>',
      'How long --wait waits, in seconds. Default: 1200 (20 minutes). Requires --wait.'
    ).argParser(parseSeconds),
  ];
}

/** What is said when `--timeout` is given without `--wait`. */
export const TIMEOUT_NEEDS_WAIT = '--timeout requires --wait.';
