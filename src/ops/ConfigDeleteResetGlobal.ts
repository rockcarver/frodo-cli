import type { ResetRun } from './ConfigDeleteResetRuns';

/**
 * The writers of the settings types of the tenant (scope global) that are reset from a row of the baseline. No writer
 * exists yet: every type of the family is in `PENDING`, and whoever adds a writer moves its type from `PENDING` to `RUNS`.
 * A test checks that every type of the table with a row is in `RUNS` of its family or in `PENDING` of it, and never both.
 */

/** The settings types of this family that have a row and no writer yet. */
export const PENDING: readonly string[] = Object.freeze([
  'access-config',
  'audit',
  'cookie-domains',
  'csp',
  'email-provider',
  'idm-authentication',
  'kba',
  'ui-config',
]);

/** The writers of this family, by settings type. */
export const RUNS: Readonly<Record<string, ResetRun>> = Object.freeze(
  Object.create(null)
);
