import { frodo, state } from '@rockcarver/frodo-lib';
import { causeOf, isNotFoundError } from '../../utils/advice/ErrorCause';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownIdInSingleQuotes,
} from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { keptValuesOf, type MissingPath } from '../ConfigDeleteResetCore';
import { pullToFolder, pushFromFolder } from '../FileSetRuns';

const { getFilePath } = frodo.utils;
const { readConfigEntity, updateConfigEntity } = frodo.idm.config;
const { exportService, deleteServiceNextDescendent } = frodo.service;
const { CLASSIC_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

/** The file of the global CORS configuration in the file set of the library. */
const CORS_FILE = 'cors/cors-config.json';

/**
 * Export the global CORS configuration json in fr-config manager format: the library's pull of the entry of the global service
 * `CorsService`, its configurations and the IDM filter, written as the one file `cors/cors-config.json`. A part that cannot be
 * read ends the export with nothing written: the library makes no file from half of the parts.
 * @returns {Promise<boolean>} True if the file was successfully saved
 */
export async function configManagerExportCors(): Promise<boolean> {
  return pullToFolder(
    () => frodo.service.pullCorsConfig(),
    'CORS configuration'
  );
}

/**
 * Import the global CORS configuration from the file `cors/cors-config.json`: the library's push writes the IDM filter (unless
 * the deployment is a classic one), then the entry of the global service and each of its configurations, one part after the
 * other, and does not stop at a part that fails. Nothing is deleted.
 * @returns {Promise<boolean>} True if every part was written
 */
export async function configManagerImportCors(): Promise<boolean> {
  let missing = false;
  const succeeded = await pushFromFolder(async (reader) => {
    // the library words a missing file as the error of an outcome; this command has always said it in its own words
    if ((await reader.readFile(CORS_FILE)) === undefined) {
      missing = true;
      return [];
    }
    return frodo.service.pushCorsConfig(reader);
  }, 'CORS configuration');
  if (missing) {
    printMessage(
      `No CORS file found: ${getFilePath(CORS_FILE)} does not exist.`,
      'error'
    );
    return false;
  }
  return succeeded;
}

/**
 * The values of the IDM CORS filter (`servletfilter/cors`) that `delete cors --deep` resets it to:
 * its `initParams` and its `urlPatterns`. Nothing in the product documentation states a default for
 * this configuration, so these are the values that a tenant answers with, taken from 51 reads of a
 * Cloud tenant (2024-08-09 to 2026-09-23) and 11 more from 2026-10-19, and from the Cloud and
 * ForgeOps fixtures of this repository: the parameters were the same in all of them, only the
 * header list grew once between 2023 and 2024. The filter class (`filterClass`) is NOT part of the
 * default, because the reads and the fixtures differ in it (some hold one, some do not): the reset
 * keeps whatever class the tenant has, and every other key too. A test
 * compares this constant with the fixtures (IdmCorsFilterDefaults.test.js), so that a fixture that
 * is re-recorded with other values fails it. Written 2026-11-24; it moves into the library with
 * the CORS code.
 */
export const IDM_CORS_FILTER_DEFAULTS = {
  initParams: {
    allowCredentials: false,
    allowedHeaders:
      'authorization,accept,content-type,origin,x-requested-with,cache-control,accept-api-version,if-match,if-none-match',
    allowedMethods: 'GET,POST,PUT,DELETE,PATCH',
    allowedOrigins: '*',
    chainPreflight: false,
    exposedHeaders: 'WWW-Authenticate',
  },
  urlPatterns: ['/*'],
} as const;

/** The id of the IDM configuration that holds the CORS filter. */
const IDM_CORS_FILTER_ID = 'servletfilter/cors';

/** The id of the global AM service that holds the CORS configurations. */
const CORS_SERVICE_ID = 'CorsService';

/** What the library lists for a CORS configuration: an id and a type (always `configuration`). */
type ListedCorsConfiguration = { _id?: string; _type?: { _id?: string } };

/** How the IDM CORS filter part of a run ended. */
export type IdmFilterOutcome =
  'reset' | 'already' | 'classic' | 'not-found' | 'failed';

/**
 * The text in front of a line that says what a run would do: a dry run and the plan that is shown
 * before a question say the same things.
 * @param {boolean} plan true for the plan shown before a question
 * @returns {string} `Plan: ` or `Dry run: `
 */
const leadOf = (plan: boolean): string => (plan ? 'Plan: ' : 'Dry run: ');

/**
 * A JSON value as text, so that two values are the same when they hold the same data. No default of
 * the filter is an object, so the order of keys cannot make two values differ.
 * @param {unknown} value the value
 * @returns {string | undefined} the text, undefined for undefined
 */
function canonical(value: unknown): string | undefined {
  return JSON.stringify(value);
}

/** The part of the filter that a reset writes: its defaults, with the values that a preset keeps put back. */
type FilterTarget = {
  initParams: Record<string, unknown>;
  urlPatterns?: unknown;
};

/**
 * What the filter is returned to: the default `initParams` and `urlPatterns`, with the values that the tenant holds at
 * the kept paths (`initParams.<name>`, `urlPatterns`) put back.
 * @param {Record<string, any>} entity the IDM CORS filter as the tenant has it
 * @param {string[][]} keep the kept key paths, as parts
 * @returns {{ target: FilterTarget; kept: string[]; missing: string[] }} the target, the paths that made a difference and the ones that neither has
 */
function filterTarget(
  entity: Record<string, any>,
  keep: string[][]
): { target: FilterTarget; kept: string[]; missing: MissingPath[] } {
  const defaults = {
    initParams: { ...IDM_CORS_FILTER_DEFAULTS.initParams },
    urlPatterns: [...IDM_CORS_FILTER_DEFAULTS.urlPatterns],
  };
  if (keep.length === 0) return { target: defaults, kept: [], missing: [] };
  const values = keptValuesOf({ current: entity, target: defaults, keep });
  return {
    target: values.target as FilterTarget,
    kept: values.kept,
    missing: values.missing,
  };
}

/**
 * The keys of `initParams` that differ from the target (a key that the tenant has and the target
 * has not counts: the reset removes it), and whether `urlPatterns` differs.
 * @param {Record<string, any>} entity the IDM CORS filter as the tenant has it
 * @param {FilterTarget} target what the reset writes
 * @returns {{ initParams: string[]; urlPatterns: boolean }} what differs, by name only
 */
function filterDifferences(
  entity: Record<string, any>,
  target: FilterTarget
): {
  initParams: string[];
  urlPatterns: boolean;
} {
  const wanted = target.initParams;
  const have =
    entity.initParams &&
    typeof entity.initParams === 'object' &&
    !Array.isArray(entity.initParams)
      ? (entity.initParams as Record<string, unknown>)
      : {};
  const keys = [...new Set([...Object.keys(wanted), ...Object.keys(have)])];
  return {
    initParams: keys.filter(
      (key) => canonical(have[key]) !== canonical(wanted[key])
    ),
    urlPatterns:
      canonical(entity.urlPatterns) !== canonical(target.urlPatterns),
  };
}

/**
 * The IDM CORS filter as a reset writes it: the entity that the tenant has, with `initParams` and
 * `urlPatterns` replaced by the target. Every other key stays (the filter class among them).
 * @param {Record<string, any>} entity the IDM CORS filter as the tenant has it
 * @param {FilterTarget} target what the reset writes
 * @returns {Record<string, any>} the entity to write
 */
function resetFilter(
  entity: Record<string, any>,
  target: FilterTarget
): Record<string, any> {
  const written: Record<string, any> = {
    ...entity,
    initParams: { ...target.initParams },
    urlPatterns: target.urlPatterns,
  };
  // a kept path that the tenant does not hold is absent in what is written
  if (target.urlPatterns === undefined) delete written.urlPatterns;
  return written;
}

/** ` (kept: a, b)` for the kept paths that made a difference, and nothing for none. */
const keptText = (kept: string[]): string =>
  kept.length > 0
    ? ` (kept: ${kept.map((path) => printable(path)).join(', ')})`
    : '';

/**
 * Resets the IDM CORS filter to its defaults, as one operation of the run: reads it, merges the
 * defaults into it and writes it only if that makes a difference. It is never deleted. A classic
 * deployment has no IDM, so the part is skipped there; a tenant that has no such configuration is
 * a warning, not a failure. Nothing is written in a dry run or for a plan.
 * @param {OperationRun} run the run that counts the operations
 * @param {boolean} dryRun true to only read and say what would be reset
 * @param {boolean} plan true for the plan shown before a question
 * @param {string[][]} keep the key paths that a preset keeps, as parts
 * @returns {Promise<IdmFilterOutcome>} how the part ended
 */
async function resetIdmCorsFilter(
  run: OperationRun,
  dryRun: boolean,
  plan: boolean,
  keep: string[][] = []
): Promise<IdmFilterOutcome> {
  if (state.getDeploymentType() === CLASSIC_DEPLOYMENT_TYPE_KEY) {
    printMessage(
      'IDM CORS filter: not applicable on a classic deployment, skipped'
    );
    return 'classic';
  }
  let entity: Record<string, any>;
  try {
    entity = await readConfigEntity(IDM_CORS_FILTER_ID);
  } catch (error) {
    if (isNotFoundError(error)) {
      printMessage('IDM CORS filter: not found, nothing to reset', 'warn');
      return 'not-found';
    }
    if (dryRun) {
      printMessage(
        'IDM CORS filter: cannot be read, so it is not known what would be reset',
        'error'
      );
    } else {
      printError(error, 'Error reading the IDM CORS filter');
    }
    run.recordFailure('IDM CORS filter', causeOf(error));
    return 'failed';
  }
  // a kept path that is nowhere has nothing to keep; a preset says so before the run
  const { target, kept } = filterTarget(entity, keep);
  const differences = filterDifferences(entity, target);
  if (differences.initParams.length === 0 && !differences.urlPatterns) {
    run.recordSuccess();
    printMessage(
      kept.length === 0
        ? 'IDM CORS filter: already at the default values, nothing to write'
        : `IDM CORS filter: already at the default values apart from what is kept${keptText(kept)}, nothing to write`
    );
    return 'already';
  }
  if (dryRun) {
    const parts = [
      ...(differences.initParams.length > 0
        ? [`initParams (${differences.initParams.join(', ')})`]
        : []),
      ...(differences.urlPatterns ? ['urlPatterns'] : []),
    ];
    run.recordSuccess();
    printMessage(
      `${leadOf(plan)}Resetting IDM CORS filter: ${parts.join(' and ')} would be set to the default values${'filterClass' in entity ? ', the filter class is kept' : ''}${keptText(kept)}`
    );
    return 'reset';
  }
  try {
    await updateConfigEntity(IDM_CORS_FILTER_ID, resetFilter(entity, target));
    run.recordSuccess();
    printMessage(
      kept.length === 0
        ? 'Reset IDM CORS filter: initParams and urlPatterns are at the default values.'
        : `Reset IDM CORS filter: initParams and urlPatterns are at the default values apart from what is kept${keptText(kept)}.`
    );
    return 'reset';
  } catch (error) {
    printError(error, 'Error resetting the IDM CORS filter');
    run.recordFailure('IDM CORS filter', causeOf(error));
    return 'failed';
  }
}

/** The closing line of the IDM part, so that nothing is left unsaid after `--deep`. */
const IDM_CLOSING: Record<IdmFilterOutcome, string> = {
  reset: 'IDM CORS filter: reset.',
  already: 'IDM CORS filter: already at the default values.',
  classic: 'IDM CORS filter: skipped (classic deployment).',
  'not-found': 'IDM CORS filter: not found.',
  failed: 'IDM CORS filter: not reset (failed, see above).',
};

/**
 * The IDM CORS filter alone returned to its default values, for `frodo service cors reset`: the part that
 * `delete cors --deep` runs, without a delete. A filter that the tenant does not have is not made.
 * @param {boolean} dryRun true to only read and say what would be reset. Default: false
 * @returns {Promise<boolean>} true if the filter is at the default values (reset, or already there; in a dry run, would be), false if it is not there or cannot be read or written
 */
export async function configManagerResetCorsFilter(
  dryRun: boolean = false
): Promise<boolean> {
  const outcome = await configManagerResetCorsFilterOutcome(dryRun);
  return outcome === 'reset' || outcome === 'already';
}

/**
 * The IDM CORS filter as the tenant has it, for the list of the values that a preset can keep.
 * @returns {Promise<Record<string, unknown> | undefined>} the filter, or nothing on a deployment or a tenant without it
 */
export async function configManagerReadCorsFilter(): Promise<
  Record<string, unknown> | undefined
> {
  if (state.getDeploymentType() === CLASSIC_DEPLOYMENT_TYPE_KEY) {
    return undefined;
  }
  try {
    return await readConfigEntity(IDM_CORS_FILTER_ID);
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw error;
  }
}

/**
 * The kept paths of a preset that neither the filter of the tenant nor the default holds, read before a run writes
 * anything.
 * @param {string[][]} keep the key paths, as parts
 * @returns {Promise<MissingPath[]>} the paths that neither holds; none on a deployment or a tenant without the filter
 * @throws {Error} if the filter cannot be read
 */
export async function configManagerUnknownCorsKeeps(
  keep: string[][]
): Promise<MissingPath[]> {
  if (state.getDeploymentType() === CLASSIC_DEPLOYMENT_TYPE_KEY) return [];
  let entity: Record<string, any>;
  try {
    entity = await readConfigEntity(IDM_CORS_FILTER_ID);
  } catch (error) {
    if (isNotFoundError(error)) return [];
    throw error;
  }
  return filterTarget(entity, keep).missing;
}

/**
 * The same reset of the IDM CORS filter, answering how it ended, for `frodo config reset`: a filter that the tenant does
 * not have is not a failure there.
 * @param {boolean} dryRun true to only read and say what would be reset. Default: false
 * @param {string[][]} keep the key paths that a preset keeps, as parts. Default: none
 * @returns {Promise<IdmFilterOutcome>} how it ended
 */
export async function configManagerResetCorsFilterOutcome(
  dryRun: boolean = false,
  keep: string[][] = []
): Promise<IdmFilterOutcome> {
  const run = new OperationRun({ unit: 'CORS operation' });
  return resetIdmCorsFilter(run, dryRun, false, keep);
}

/**
 * Delete the named configurations of the global CORS service: one, or all of them. The service
 * entry itself is never changed, and neither is the IDM CORS filter,
 * unless `deep` is true, which also resets the filter to its defaults and deletes nothing more.
 * The configurations are read first, and what is deleted is the id that the tenant LISTS for the
 * one that matches the typed id exactly: a typed id that is a path, or another case, is a
 * configuration that does not exist, and a listed id that is not a plain name is never sent.
 * Every configuration and the filter reset are operations of one {@link OperationRun}: one that
 * fails does not stop the others, one summary names it, and `--allow-failures` keeps the exit code
 * at 0 for it. A named configuration that is not there, a list that cannot be read and a blank id
 * end the command with failure whatever `--allow-failures` says. Nothing is written in a dry run.
 * @param {string} id the id (the name) of the one configuration to delete; undefined for all of them
 * @param {boolean} dryRun true to only say what would be deleted or reset. Default: false
 * @param {boolean} allowFailures true to report failed operations but still succeed. Default: false
 * @param {object} options more options
 * @param {boolean} options.deep true to also reset the IDM CORS filter to its defaults. Default: false
 * @param {boolean} options.plan true if the dry run is the plan shown before a question, so its lines say plan. Default: false
 * @param {string[][]} options.keep with `deep`, the key paths of the filter whose values are kept. Default: none
 * @param {KeepRule} options.keepConfiguration for a delete of all, why a configuration is kept (a preset)
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerDeleteCors(
  id?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  {
    deep = false,
    plan = false,
    keep = [],
    keepConfiguration,
  }: {
    deep?: boolean;
    plan?: boolean;
    keep?: string[][];
    keepConfiguration?: KeepRule;
  } = {}
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty id must never select every configuration
  const named = id !== undefined;
  if (named && id.trim() === '') {
    printMessage(
      'The CORS configuration id (-i) must not be empty. To delete all CORS configurations, use -a.',
      'error'
    );
    return false;
  }

  const run = new OperationRun({ unit: 'CORS operation', allowFailures });

  let listed: ListedCorsConfiguration[] = [];
  let listFailed = false;
  try {
    const exported = await exportService(CORS_SERVICE_ID, true);
    listed = (exported.service[CORS_SERVICE_ID]?.nextDescendents ??
      []) as ListedCorsConfiguration[];
  } catch (error) {
    printError(error, 'Error reading the CORS configurations');
    listFailed = true;
  }

  if (!listFailed) {
    const selected = named
      ? listed.filter((configuration) => configuration._id === id)
      : withoutKept(
          listed,
          'CORS configuration',
          keepConfiguration,
          (configuration) => ({ id: configuration._id as string })
        );
    if (named && selected.length === 0) {
      printMessage(
        `CORS configuration ${shownIdInSingleQuotes(id)} not found.`,
        'error'
      );
      return false;
    }
    if (!named && selected.length === 0) {
      printMessage('No CORS configurations found to delete.', 'warn');
    }
    for (const configuration of selected) {
      const listedId = configuration._id ?? '';
      const typeId = configuration._type?._id ?? '';
      const label = `CORS configuration ${printable(listedId)}`;
      if (!isPlainName(listedId) || !isPlainName(typeId)) {
        const problem = `CORS configuration ${shownIdInSingleQuotes(listedId)} is listed with a type or an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`;
        printMessage(problem, 'error');
        if (named) return false;
        run.recordFailure(label, 'its type or its id is not a plain name');
        continue;
      }
      if (dryRun) {
        run.recordSuccess();
        printMessage(
          `${leadOf(plan)}Deleting CORS configuration: ${printable(listedId)}`
        );
        continue;
      }
      try {
        await deleteServiceNextDescendent(CORS_SERVICE_ID, listedId, true);
        run.recordSuccess();
        printMessage(`Deleted CORS configuration: ${printable(listedId)}`);
      } catch (error) {
        printError(
          error,
          `Error deleting CORS configuration ${shownIdInSingleQuotes(listedId)}`
        );
        run.recordFailure(label, causeOf(error));
      }
    }
  }

  const idmOutcome = deep
    ? await resetIdmCorsFilter(run, dryRun, plan, keep)
    : undefined;

  const succeeded = run.finish();
  if (deep && !dryRun) {
    printMessage(
      [
        IDM_CLOSING[idmOutcome as IdmFilterOutcome],
        'CORS service entry: not changed.',
      ].join('\n')
    );
  }
  // a list that could not be read ends the command whatever --allow-failures says
  return !listFailed && succeeded;
}
