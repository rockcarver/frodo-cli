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

const POLICY_HELP =
  'Policy override JSON file with only the values that differ, in the sections session, password and crypto. Order: defaults, profile, this file. Default: .frodo/security-scan/policy.json, if it exists.';

/** `--policy <file>` */
export const policyOption = (): Option =>
  new Option('--policy <file>', POLICY_HELP);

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

/** The levels that `--level` takes: a number, or the word of the hard stop. */
export const SECURITY_LEVEL_CHOICES = ['1', '2', '3', '4', '5', 'hard-stop'];

/** `--level <level>`. A saved default would change which change every later run makes, so it is never saved. */
export const levelOption = (): Option =>
  markNeverSaved(
    new Option(
      '--level <level>',
      'The level of the mitigation, for every finding of the run. For a journey check, level 1 makes the journey inner tree only, and the level hard-stop disables it: it is a hard stop, is chosen by that name and never by a number, and only for findings that -i names. Without --level a finding with one level has that one, and a finding with several is asked about on a terminal and refused elsewhere.'
    ).choices(SECURITY_LEVEL_CHOICES)
  );

/**
 * `-i, --finding-id <id>`, given once for each finding: a list of values after one `-i` would also take the
 * connection that is named after it.
 */
export const findingIdsOption = (description: string): Option =>
  markNeverSaved(
    new Option('-i, --finding-id <id>', description).argParser(
      (value: string, previous: string[] | undefined) => [
        ...(previous ?? []),
        value,
      ]
    )
  );

/** The value of `--level` as the library takes it. */
export const levelOfOption = (value: string): number | 'hard-stop' =>
  value === 'hard-stop' ? value : Number(value);
