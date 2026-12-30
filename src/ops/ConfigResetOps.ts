import { OperationRun } from '../utils/OperationRun';
import { printMessage } from '../utils/terminal/Console';
import type { Baseline } from './configDeleteBaseline';
import {
  dayOf,
  filterKeepsOf,
  NEVER_RESET,
  ownMember,
  plannedSteps,
  presetHeadLines,
  presetOf,
  resetFactsOf,
  resetHeadLines,
  resetWarningLines,
  type DeleteDeps,
  type DeleteRequest,
} from './ConfigDeleteOps';
import { presetName } from './ConfigDeletePresetResolve';
import {
  allResetItems,
  resetItemsAt,
  rowsBaselineOf,
  rowsOf,
  runResetItems,
  SHIPPED_BASELINES,
  typeResetByStep,
  type ResetPhaseDeps,
} from './ConfigDeleteResetRun';
import { RESET_RUNS } from './ConfigDeleteResetRuns';
import {
  baselineOf,
  type DeleteStep,
  type Deployment,
} from './ConfigDeleteSteps';
import {
  configManagerResetCorsFilterOutcome,
  type IdmFilterOutcome,
} from './configManager/FrConfigCorsOps';

/**
 * The runner of `frodo config reset --all`: the reset of `frodo config delete --all --reset` without its delete. For
 * every realm of the scope the settings types of a realm, then those of the tenant, are returned to their verified
 * default, with the same table, the same rows, the same writers and the same lines (`ConfigDeleteResetRun.ts`). Nothing
 * is deleted and nothing is created. The request is the one of the delete, with `reset` on, so that what decides which
 * settings a run reaches is decided in one place for both commands. The plan is the same run with `dryRun`: it reads,
 * says what would be written and writes nothing.
 */

/**
 * The reset of a settings type that a delete step resets as a part of its work, for a run that runs only that. `keep`
 * holds the key paths whose values a preset keeps.
 */
export type StepReset = (
  dryRun: boolean,
  keep: string[][]
) => Promise<IdmFilterOutcome>;

/** Those resets by step name: the step `cors` returns the IDM CORS filter, as `frodo service cors reset` does. */
export const STEP_RESETS: Readonly<Record<string, StepReset>> = Object.freeze(
  Object.assign(Object.create(null), {
    cors: configManagerResetCorsFilterOutcome,
  })
);

/** What the runner needs from the outside, so that a test needs no tenant and no library. */
export type ResetDeps = Pick<
  DeleteDeps,
  'setRealm' | 'getRealm' | 'baselines' | 'resets' | 'shippedRows' | 'now'
> & {
  /** The resets of the types that a step resets, by step name. Default: {@link STEP_RESETS}. */
  stepResets?: Readonly<Record<string, StepReset>>;
};

/** What a run answers. */
export type ResetRunOutcome = {
  /** True if every settings object is at its default (or would be), or was left alone on purpose: the exit code is 0. */
  ok: boolean;
  /** False if something that a plan needs could not be read: nothing is asked over such a plan. */
  complete: boolean;
};

/**
 * The delete steps that reset a settings type as a part of their work: the step `cors` returns the IDM CORS filter. A
 * reset runs that one reset and nothing else of the step.
 */
function resettingSteps(request: DeleteRequest): DeleteStep[] {
  const { include } = resetFactsOf(request);
  // the planned steps leave out what a preset leaves alone
  return plannedSteps(request).filter(
    (step) =>
      typeResetByStep(request.deployment, step.name, include) !== undefined
  );
}

/** The first line of a plan or a run: what is reset, and where. */
function headingOf(request: DeleteRequest): string {
  const realms =
    request.realms.length > 0
      ? `realms ${request.realms.join(', ')}`
      : 'no realm';
  return `Settings reset: ${request.host} (${request.deployment}), ${realms}${request.scope.includeGlobal ? ' and the tenant settings' : ''}`;
}

/**
 * The text of the question of a real run, with the warning of what cannot be undone. Pure.
 * @param {DeleteRequest} request the request
 * @param {Date} [now] now, for the age of the rows
 * @param {Partial<Record<Deployment, Baseline>>} [shippedRows] the rows that ship. Default: the ones of this version
 * @param {Baseline | undefined} [baseline] the baseline of the deployment type, if there is one
 * @returns {{ what: string; warning: string }} the noun phrase of the guard and the warning above the question
 */
export function resetConfirmationOf(
  request: DeleteRequest,
  now: Date = new Date(),
  shippedRows: Partial<Record<Deployment, Baseline>> = SHIPPED_BASELINES,
  baseline: Baseline | undefined = baselineOf(request.deployment)
): { what: string; warning: string } {
  const lines = [
    `This overwrites settings of ${request.host} (${request.deployment}) with their verified defaults, as the plan above says. Nothing is deleted.`,
    'It cannot be undone: export what you want to keep first (frodo config export).',
    ...resetWarningLines(
      request,
      resettingSteps(request),
      baseline,
      'It overwrites these settings objects',
      now,
      shippedRows
    ),
  ];
  const preset = presetOf(request);
  if (preset !== undefined) {
    const absent = request.preset?.resolution.notFound.length ?? 0;
    lines.push(
      `The preset ${presetName(preset)} is applied, as the plan above says.${absent > 0 ? ` ${absent} ${absent === 1 ? 'entry' : 'entries'} of it ${absent === 1 ? 'was' : 'were'} not found here: see the plan above.` : ''}`
    );
  }
  return { what: `the settings of ${request.host}`, warning: lines.join('\n') };
}

/**
 * Resets the settings, or plans it.
 * @param {DeleteRequest} request what to reset and where, with `reset` on
 * @param {ResetDeps} deps the writers and the state
 * @returns {Promise<ResetRunOutcome>} whether the run went well
 */
export async function runConfigReset(
  request: DeleteRequest,
  deps: ResetDeps
): Promise<ResetRunOutcome> {
  const clock = ownMember<NonNullable<ResetDeps['now']>>(deps, 'now');
  const now = (clock ?? (() => new Date()))();
  const facts = resetFactsOf(request);
  const baseline = baselineOf(
    request.deployment,
    ownMember<ResetDeps['baselines']>(deps, 'baselines')
  );
  const rowsBaseline = rowsBaselineOf(
    request.deployment,
    baseline,
    dayOf(now),
    ownMember<NonNullable<ResetDeps['shippedRows']>>(deps, 'shippedRows') ??
      SHIPPED_BASELINES
  );
  const rows = rowsOf(rowsBaseline, dayOf(now));
  // rows that cannot be trusted are refused before anything is written
  if (rows.problems.length > 0) {
    printMessage(
      `The default settings cannot be used: ${rows.problems[0]}${rows.problems.length > 1 ? ` (and ${rows.problems.length - 1} more ${rows.problems.length === 2 ? 'problem' : 'problems'})` : ''}. Nothing was changed.`,
      'error'
    );
    return { ok: false, complete: false };
  }

  const steps = resettingSteps(request);
  printMessage(headingOf(request));
  for (const skipped of request.skippedRealms) {
    printMessage(`Skipped: ${skipped}.`);
  }
  printMessage(
    `Nothing is deleted or created: only the settings are written. Never touched: ${NEVER_RESET.join(', ')}.`
  );
  for (const line of resetHeadLines(
    request,
    steps,
    rowsBaseline,
    rowsBaseline !== baseline,
    rows,
    now,
    'and nothing is deleted or created'
  )) {
    printMessage(line);
  }
  for (const line of presetHeadLines(
    request,
    steps,
    allResetItems(facts, rows),
    true
  )) {
    printMessage(line);
  }

  const run = new OperationRun({ unit: 'settings type', allowFailures: false });
  let complete = true;
  let looked = 0;
  const phase: ResetPhaseDeps = {
    dryRun: request.dryRun,
    allowFailures: request.allowFailures,
    writers:
      ownMember<NonNullable<ResetDeps['resets']>>(deps, 'resets') ?? RESET_RUNS,
    run,
    setRealm: (realm) => deps.setRealm(realm),
    onUnread: () => {
      complete = false;
    },
  };
  /** The reset of the settings types of one place. */
  const resetAt = async (
    where: 'realm' | 'global',
    when: 'first' | 'last',
    realm?: string
  ) => {
    const items = resetItemsAt(facts, rows, where, when, realm);
    looked += items.length;
    await runResetItems(items, phase);
  };
  /** The reset of the types that a step resets: the IDM CORS filter. */
  const resetOfSteps = async () => {
    const resets =
      ownMember<NonNullable<ResetDeps['stepResets']>>(deps, 'stepResets') ??
      STEP_RESETS;
    for (const step of steps) {
      looked += 1;
      if (!Object.hasOwn(resets, step.name)) {
        printMessage(
          `Settings ${step.name}: failed: no reset for this type, so it was not reset`,
          'error'
        );
        complete = false;
        run.recordFailure(`settings ${step.name}`, 'no reset');
        continue;
      }
      const outcome = await resets[step.name](
        request.dryRun,
        filterKeepsOf(request)
      );
      if (outcome !== 'failed') {
        run.recordSuccess();
        continue;
      }
      complete = false;
      if (request.allowFailures) run.recordSuccess();
      else run.recordFailure(`settings ${step.name}`, 'see the lines above');
    }
  };

  const realmBefore = deps.getRealm();
  try {
    for (const realm of request.realms) {
      await resetAt('realm', 'first', realm);
      await resetAt('realm', 'last', realm);
    }
    await resetAt('global', 'first');
    await resetOfSteps();
    await resetAt('global', 'last');
  } finally {
    if (realmBefore !== undefined) deps.setRealm(realmBefore);
  }

  printMessage(
    `Summary: ${looked} settings ${request.dryRun ? 'planned' : 'checked'}, nothing deleted.`
  );
  const ok = run.finish();
  if (!ok && !request.dryRun) {
    printMessage(
      'The reset is partly done. Run the same command again once what failed is fixed: what is at its default stays as it is. `frodo config import` of an export taken before restores what an export holds.',
      'warn'
    );
  }
  return { ok, complete };
}
