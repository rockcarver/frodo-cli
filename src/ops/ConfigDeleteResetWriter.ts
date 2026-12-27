import { isNotFoundError } from '../utils/advice/ErrorCause';
import {
  differingPaths,
  keptValuesOf,
  ResetTargetError,
  resetTargetOf,
  type MissingPath,
} from './ConfigDeleteResetCore';
import type { ResetResult, ResetRun } from './ConfigDeleteResetRuns';
import { stockProblemsOf, type StockProblem } from './ConfigDeleteResetStock';

/**
 * The one flow of every writer of a settings type that is reset from a row: read what the tenant holds, make the target
 * of the row (`resetTargetOf`), compare by key path (`differingPaths`), write the whole object only if something differs
 * and every stock object that the default names exists (`ConfigDeleteResetStock.ts`), and read it back. A writer adds
 * only how its object is read and written ({@link SettingsObject}). The row is written as it is: nothing fills a
 * placeholder in it, so a reference such as `&{name}` reaches the tenant as text. An object that the tenant does not
 * hold is never made: a reset writes only after a read. No message holds a value of a settings object or anything that
 * the tenant answered, only fixed words, key paths and the HTTP status.
 */

/** How the object of one settings type is read from the tenant and written to it, for one realm or for the tenant. */
export type SettingsObject = {
  /** What the tenant holds now. */
  read: () => Promise<unknown>;
  /** Writes `target`, the whole object, over `current`, what `read` answered. */
  write: (
    target: Record<string, unknown>,
    current: Record<string, unknown>
  ) => Promise<unknown>;
};

/** The realm cannot be named in the address of a request (it holds a slash, or it is the root realm, or it is none). */
export class UnnamableRealmError extends Error {}

/** ` (HTTP 403)` for an error of a request that was answered, at any depth, and nothing for any other. */
function statusOf(error: unknown): string {
  const seen = new Set<unknown>();
  const find = (link: unknown): number | undefined => {
    if (!link || typeof link !== 'object' || seen.has(link)) return undefined;
    seen.add(link);
    const { httpStatus, response, originalErrors } = link as {
      httpStatus?: unknown;
      response?: { status?: unknown };
      originalErrors?: unknown;
    };
    for (const status of [httpStatus, response?.status]) {
      if (typeof status === 'number' && Number.isInteger(status)) return status;
    }
    if (Array.isArray(originalErrors)) {
      for (const below of originalErrors) {
        const status = find(below);
        if (status !== undefined) return status;
      }
    }
    return undefined;
  };
  const status = find(error);
  return status === undefined ? '' : ` (HTTP ${status})`;
}

/** Whether the library says that the object has no meaning where it was asked for. */
function isNotAvailable(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'OPERATION_NOT_AVAILABLE'
  );
}

/** A failed result, with a fixed text. */
const failed = (message: string): ResetResult => ({
  outcome: 'failed',
  message,
});

/** The result of a default that names stock objects which could not be verified or used: each one, and why. */
function refused(problems: StockProblem[]): ResetResult {
  return {
    outcome: 'refused',
    message: problems
      .map(({ what, unread, disabled, error }) =>
        unread
          ? `its default names ${what}, and whether it exists cannot be verified${statusOf(error)}`
          : `its default names ${what}, which ${disabled ? 'is disabled' : 'does not exist'}`
      )
      .join('; '),
    unread: problems.some((problem) => problem.unread),
  };
}

/**
 * The writer of a settings type whose object is read and written by `objectOf`.
 * @param {(realm: string | undefined) => SettingsObject} objectOf how the object is read and written, for the realm of a realm type (undefined for a type of the tenant). It throws {@link UnnamableRealmError} for a realm that no request can name
 * @returns {ResetRun} the writer
 */
export function settingsWriter(
  objectOf: (realm: string | undefined) => SettingsObject
): ResetRun {
  return async ({ step, realm, row, dryRun, keep }) => {
    let object: SettingsObject;
    try {
      object = objectOf(realm);
    } catch (error) {
      if (!(error instanceof UnnamableRealmError)) throw error;
      return failed('the realm has a name that no request can address');
    }

    let current: unknown;
    try {
      current = await object.read();
    } catch (error) {
      if (isNotFoundError(error)) return { outcome: 'not-found' };
      if (isNotAvailable(error)) {
        return {
          outcome: 'not-applicable',
          reason: 'the realm does not offer these settings',
        };
      }
      return failed(`the current settings cannot be read${statusOf(error)}`);
    }
    if (current === undefined || current === null) {
      return { outcome: 'not-found' };
    }

    let target: Record<string, unknown>;
    let paths: string[];
    let kept: string[] = [];
    let missing: MissingPath[] = [];
    try {
      target = resetTargetOf({
        current,
        row,
        ...(realm === undefined ? {} : { realm }),
      });
      // what a preset keeps goes into the target of the row, after it
      if (keep !== undefined && keep.length > 0) {
        ({ target, kept, missing } = keptValuesOf({ current, target, keep }));
      }
      paths = differingPaths(current, target);
    } catch (error) {
      // the message of the core is a fixed text
      return failed(
        error instanceof ResetTargetError
          ? error.message
          : 'the settings cannot be compared with their default'
      );
    }
    const keptToo = {
      ...(kept.length > 0 ? { kept } : {}),
      ...(missing.length > 0 ? { missing } : {}),
    };
    if (paths.length === 0) return { outcome: 'already', ...keptToo };
    // a default that names a stock object is written only when that object is there, so a plan refuses as a run
    // does; a value that is kept is the tenant's own and is not checked
    const problems = await stockProblemsOf(step.type, target, realm, keep);
    if (problems.length > 0) return refused(problems);
    if (dryRun) return { outcome: 'reset', paths, ...keptToo };

    try {
      await object.write(target, current as Record<string, unknown>);
    } catch (error) {
      return failed(`the write failed${statusOf(error)}`);
    }
    // what was written is read back: a tenant that still answers other settings has not been reset
    try {
      const left = differingPaths(await object.read(), target);
      if (left.length > 0) {
        return failed(
          `the write was accepted, but these settings still differ: ${left.join(', ')}`
        );
      }
    } catch (error) {
      return failed(
        `the write was accepted, but the settings cannot be read back${statusOf(error)}`
      );
    }
    return { outcome: 'reset', paths, ...keptToo };
  };
}
