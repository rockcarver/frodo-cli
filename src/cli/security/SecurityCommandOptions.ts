/**
 * The options that several `frodo security` commands share, so that each is spelled and explained once. A day of
 * `--as-of` and what a run leaves out or also writes are decided on the command line of a run and never saved as a
 * default: a saved one would change every later run without a word. The profile has its own place to be kept, the
 * `profile` of `.frodo/security-scan/config.json`.
 */

import { Option } from 'commander';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';

const PROFILE_HELP =
  'Security profile: the id of a bundled profile (nist, pqc-strict), the id of a profile in .frodo/security-scan/profiles, or a profile file. Default: the profile of .frodo/security-scan/config.json, else nist.';

/** `--profile <name|file>` */
export const profileOption = (): Option =>
  markNeverSaved(new Option('--profile <name|file>', PROFILE_HELP));

/** `--as-of <date>` */
export const asOfOption = (): Option =>
  markNeverSaved(
    new Option(
      '--as-of <date>',
      'Preview a later day, YYYY-MM-DD (UTC), today or later: risks, the end of acceptances and the exit code are those of that day.'
    )
  );

/** `--realm-only`; `writes` says it for a command that writes the baseline. */
export const realmOnlyOption = (writes = false): Option => {
  const option = markNeverSaved(
    new Option(
      '--realm-only',
      `Leave out the checks that belong to no realm (Identity Management and Cloud Environment).${writes ? ' Cannot be used with --include-none-realm.' : ''}`
    ).default(false)
  );
  return writes ? option.conflicts(['includeNoneRealm']) : option;
};

/** `--include-none-realm`, of the commands that write the baseline. */
export const includeNoneRealmOption = (): Option =>
  markNeverSaved(
    new Option(
      '--include-none-realm',
      'With a realm named, also write the findings that belong to no realm (Identity Management and Cloud Environment); without a realm they are always written. Cannot be used with --realm-only.'
    ).default(false)
  ).conflicts(['realmOnly']);
