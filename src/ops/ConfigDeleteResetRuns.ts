import type { SettingsRow } from './configDeleteBaseline';
import type { ResetStep } from './ConfigDeleteReset';
import { RUNS as GLOBAL_RUNS } from './ConfigDeleteResetGlobal';
import { RUNS as REALM_RUNS } from './ConfigDeleteResetRealm';

/**
 * The contract of a reset writer, and the registry of the writers. A writer returns ONE settings object of ONE type (and
 * realm) to its default: it reads what the tenant holds, makes the target of the row (`resetTargetOf`), and writes it
 * if it differs (`differingPaths`). The runner of `frodo config delete --reset` finds the writer of a type in
 * `RESET_RUNS`, calls it once per type (once per realm for a realm-scoped type), and prints from the result: a writer
 * NEVER prints, so that one place decides what a person sees of a settings object, and that is key paths and nothing else.
 */

/** What a writer is given. */
export type ResetContext = {
  /** The entry of the table for the type. */
  step: ResetStep;
  /** The realm, for a realm-scoped type. Not for a global type. */
  realm?: string;
  /**
   * The row of the baseline for the type and the realm: the shared row, or the row of this realm. The token `{realm}` is
   * still in it: `resetTargetOf` puts the realm in, and nothing else does, so that the realm is put in once.
   */
  row: SettingsRow;
  /** True for a dry run: the writer makes the same reads and writes nothing. */
  dryRun: boolean;
  /** The key paths, as parts, whose values of the tenant a preset keeps. */
  keep?: string[][];
};

/**
 * What a writer answers. It never throws for a tenant that answers badly: that is a `failed` result.
 *
 * - `reset`: the object differs from its target. `paths` are the key paths that differ (or that were changed, in a real run), sorted,
 *   in the syntax of the baseline tools, with no value. A dry run answers the same, and has written nothing.
 * - `already`: the object is its target. Nothing was written.
 * - `not-applicable`: the object has no meaning on this tenant. `reason` is a fixed text of the writer, never built from what the tenant answered.
 * - `not-found`: the tenant holds no such object, and a reset never creates one.
 * - `failed`: a read or a write failed. `message` is a fixed text of the writer: it holds no value of a settings object and
 *   nothing that the tenant answered.
 *
 * `kept` of `reset` and `already` names the kept paths (`keep`) that made a difference, and `missing` the ones that
 * neither the tenant object nor the default holds, where there is nothing to keep.
 * - `refused`: the default names a stock object that could not be verified to exist (see `ConfigDeleteResetStock.ts`), so
 *   nothing was written and, in a dry run, nothing would be. It is never forgiven. `unread` says that it is not known whether
 *   the object is there, not that it is missing: a plan that says so is incomplete.
 */
export type ResetResult =
  | {
      outcome: 'reset';
      paths: string[];
      kept?: string[];
      missing?: { path: string; near?: string }[];
    }
  | {
      outcome: 'already';
      kept?: string[];
      missing?: { path: string; near?: string }[];
    }
  | { outcome: 'not-applicable'; reason: string }
  | { outcome: 'not-found' }
  | { outcome: 'failed'; message: string }
  | { outcome: 'refused'; message: string; unread: boolean };

/** The writer of one settings type. */
export type ResetRun = (context: ResetContext) => Promise<ResetResult>;

/**
 * The writers by settings type, from the two families: the global types are `ConfigDeleteResetGlobal.ts`, the realm
 * types `ConfigDeleteResetRealm.ts`. A type that has a row and no writer is in the `PENDING` list of its family, and a test
 * fails if a type is in neither, so a type cannot be forgotten. The registry has no prototype: a type name such as
 * `__proto__` or `constructor` finds no writer.
 */
export const RESET_RUNS: Readonly<Record<string, ResetRun>> = Object.freeze(
  Object.assign(Object.create(null), GLOBAL_RUNS, REALM_RUNS)
);
