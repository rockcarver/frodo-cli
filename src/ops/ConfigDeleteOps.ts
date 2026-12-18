import { printError, printMessage } from '../utils/Console';
import { renderFramedBox } from '../utils/interactive/NavigationMenu';
import { terminalFrameWidth } from '../utils/interactive/TerminalWidth';
import { OperationRun } from '../utils/OperationRun';
import type { Baseline } from './configDeleteBaseline';
import { INCLUDE_NAMES, parseInclude } from './ConfigDeleteInclude';
import { isRootRealm, type DeleteScope } from './ConfigDeleteScope';
import { describeSelf, type SelfIdentity } from './ConfigDeleteSelf';
import type { StepResult, StepRun } from './ConfigDeleteStepRuns';
import {
  baselineKeys,
  baselineOf,
  DELETE_STEPS,
  stepsFor,
  type DeleteStep,
  type Deployment,
} from './ConfigDeleteSteps';

/**
 * The runner of `frodo config delete`: it visits every realm of the scope, then
 * the configuration of the tenant, and runs each step that the deployment type
 * offers, in the order of the table. Every step runs even after one failed, and
 * one summary lists what failed (cli record 0040, run them all and then fail).
 * The plan is the same run with `dryRun`: it reads, says what would be deleted
 * and deletes nothing.
 */

/** After this many days the baseline of platform defaults is said to be old. */
export const BASELINE_OLD_AFTER_DAYS = 180;

/** What the run is asked to do. */
export type DeleteRequest = {
  deployment: Deployment;
  /** The host name of the tenant, as it is shown in the plan and typed to confirm. */
  host: string;
  scope: DeleteScope;
  /** The realms to visit: concrete names, never the root realm of a Cloud tenant, never "every realm". */
  realms: string[];
  /** Why a realm was left out, one line each. */
  skippedRealms: string[];
  /** The identities the run logs in as: never deleted. */
  self: SelfIdentity[];
  dryRun: boolean;
  allowFailures: boolean;
  force: boolean;
  /** The names that were included with `--include`: what a run leaves out unless it is named. Without it nothing is included. */
  include?: ReadonlySet<string>;
};

/** What the runner needs from the outside, so that a test needs no tenant and no library. */
export type DeleteDeps = {
  /** How each step deletes. */
  runs: Record<string, StepRun>;
  /** Makes a realm the active one for the calls of a realm step. */
  setRealm: (realm: string) => void;
  /** The active realm, to put back at the end. */
  getRealm: () => string | undefined;
  /** The baselines that exist. Default: the ones that were harvested. */
  baselines?: Partial<Record<Deployment, Baseline>>;
  /** The keys of the objects of a step that exist now, to count what the baseline does not know. Without it the plan says that such objects are deleted. */
  listKeys?: (step: DeleteStep, realm?: string) => Promise<string[]>;
  /** The time, for the age of the baseline. */
  now?: () => Date;
};

/** What a run answers. */
export type DeleteOutcome = {
  /** True if every step went well and nothing was kept: the exit code is 0. */
  ok: boolean;
  /** The steps that ran (or were planned), without counting the realms. */
  steps: number;
};

/**
 * The names that the request includes: its own `include`, or none. A member that
 * the request does not hold itself (a polluted `Object.prototype` has one) is no
 * name.
 */
function includedBy(request: DeleteRequest): ReadonlySet<string> {
  return Object.hasOwn(request, 'include') && request.include instanceof Set
    ? request.include
    : new Set<string>();
}

/**
 * The steps that this deployment type and this scope offer and that the run
 * leaves out because their name was not included: with every name included they
 * would be in the plan.
 */
function leftOutForWantOfTheirName(
  request: DeleteRequest,
  steps: DeleteStep[]
): DeleteStep[] {
  const planned = new Set(steps.map((step) => step.name));
  return stepsFor(
    request.deployment,
    request.scope,
    new Set(INCLUDE_NAMES)
  ).filter((step) => !planned.has(step.name));
}

/**
 * The line of a plan and of a run for `--include secrets` that reaches nothing:
 * the scope leaves the secrets out, or the deployment type has none. Nothing is
 * deleted for it and it is no failure. Undefined when the secrets were not
 * included, or are in the plan.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the run
 * @returns {string | undefined} the line
 */
function secretsNotReachedLine(
  request: DeleteRequest,
  steps: DeleteStep[]
): string | undefined {
  if (!includedBy(request).has('secrets')) return undefined;
  if (steps.some((step) => step.name === 'secrets')) return undefined;
  const reasons =
    request.deployment === 'cloud'
      ? [
          ...(request.scope.includeDynamic ? [] : ['the scope is static only']),
          ...(request.scope.includeGlobal
            ? []
            : ['the scope leaves out the tenant configuration']),
        ]
      : [`a ${request.deployment} deployment has no ESV secrets`];
  return `--include secrets was given, but ${reasons.join(' and ')}, so no ESV secret is deleted.`;
}

/** The steps of a deployment type that a scope leaves out, for the summary. */
function skippedSteps(deployment: Deployment, planned: DeleteStep[]): number {
  return (
    DELETE_STEPS.filter((step) => step.deployments.includes(deployment))
      .length - planned.length
  );
}

/**
 * The age of a baseline in whole days.
 * @param {string} harvestedOn the day of the harvest, `YYYY-MM-DD`
 * @param {Date} now now
 * @returns {number} the days since the harvest, 0 for a date that cannot be read
 */
export function baselineAgeDays(harvestedOn: string, now: Date): number {
  const day = Date.parse(`${harvestedOn}T00:00:00Z`);
  if (Number.isNaN(day)) return 0;
  return Math.max(0, Math.floor((now.getTime() - day) / 86_400_000));
}

/**
 * What is deleted although the platform ships it, by deployment type: a regular
 * delete command spares only what it can tell by a flag or by name (default
 * scripts, `DataStoreService`, global services), so the default theme, the
 * platform schedules, the platform email templates and the locale en of an
 * Identity Cloud tenant go with the customer's, and so does what a ForgeOps or
 * a classic installation ships of the same types, which the deployment may need
 * to run.
 */
const SHIPPED_AND_DELETED: Record<string, string> = {
  cloud:
    'The objects that the platform ships (for example the default theme, the platform schedules, the platform email templates and the locale en) WILL be deleted together with yours.',
  forgeops:
    'The objects that the product and the deployment ship (journeys, scripts, themes, and the schedules, email templates, endpoints, locales and terms and conditions of IDM) WILL be deleted together with yours, and the deployment may need some of them to run.',
  classic:
    'The objects that the installation ships (journeys, scripts, services and nodes) WILL be deleted together with yours, and the deployment may need some of them to log in and to run.',
};

/** The warning that says the protected list is incomplete: there is no baseline for this deployment type, and what that means on it. */
export const NO_BASELINE_LINES = (deployment: string): string[] => [
  `There is no baseline of platform defaults for a ${deployment} deployment.`,
  'The list of objects that this command spares is INCOMPLETE: it spares only what the regular delete commands spare.',
  SHIPPED_AND_DELETED[deployment] ??
    'The objects that the platform ships WILL be deleted together with yours.',
];

/**
 * The lines about the baseline for the head of the plan: its date and age and
 * the warning when it is old, or the framed warning when there is none.
 * @param {string} deployment the deployment type
 * @param {Baseline | undefined} baseline the baseline of the deployment type
 * @param {Date} now now
 * @returns {{ lines: string[]; warn: boolean; framed: boolean }} the lines, and whether they are a warning, and whether they are drawn as a frame
 */
export function baselineHeadLines(
  deployment: string,
  baseline: Baseline | undefined,
  now: Date
): { lines: string[]; warn: boolean; framed: boolean } {
  if (!baseline) {
    return { lines: NO_BASELINE_LINES(deployment), warn: true, framed: true };
  }
  const days = baselineAgeDays(baseline.manifest.harvestedOn, now);
  const lines = [
    `Baseline of platform defaults: ${baseline.manifest.harvestedOn} (${days} days old).`,
  ];
  const old = days > BASELINE_OLD_AFTER_DAYS;
  if (old) {
    lines.push(
      `The baseline is more than ${BASELINE_OLD_AFTER_DAYS} days old: platform defaults added since are NOT protected. Run with -d first and read the plan.`
    );
  }
  return { lines, warn: old, framed: false };
}

/**
 * The first lines of a plan or a run: what is deleted, where, and in which scope.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope
 * @returns {string} the heading line
 */
export function headingLine(
  request: DeleteRequest,
  steps: DeleteStep[]
): string {
  const realms = steps.some((step) => step.phase === 'realm')
    ? request.realms.length > 0
      ? `realms ${request.realms.join(', ')}`
      : 'no realm'
    : 'no realm';
  const categories =
    request.scope.includeStatic && request.scope.includeDynamic
      ? 'static and dynamic'
      : request.scope.includeStatic
        ? 'static only'
        : 'dynamic only';
  return `Whole-configuration delete: ${request.host} (${request.deployment}), ${realms}${request.scope.includeGlobal ? ' and the tenant configuration' : ''}, ${categories}, ${request.force ? 'forced' : 'safe mode'}`;
}

/**
 * The "Never touched" line: what a run leaves alone however it is called.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope
 * @returns {string} the line
 */
export function neverTouchedLine(
  request: DeleteRequest,
  steps: DeleteStep[]
): string {
  // the realm itself is never deleted; its configuration is, when it was named
  const rootVisited = request.realms.some(isRootRealm);
  const parts = [
    rootVisited
      ? 'the root realm itself (only its configuration is deleted, because it was named)'
      : 'the root realm (it is visited only when it is named, and never on Identity Cloud)',
    'system objects',
    'settings objects (access, audit, authentication, email provider, UI, ...)',
    'managed object types',
    ...(request.self.length > 0
      ? [`the identity this run uses (${describeSelf(request.self)})`]
      : []),
    ...steps.flatMap((step) => step.never),
    ...(leftOutForWantOfTheirName(request, steps).some(
      (step) => step.name === 'secrets'
    )
      ? ['the values of ESV secrets (--include secrets adds them)']
      : []),
  ];
  return `Never touched: ${[...new Set(parts)].join(', ')}.`;
}

/** The lines of a framed warning. */
function framedWarning(lines: string[]): string {
  return renderFramedBox({
    title: 'Warning',
    lines: lines.map((line) => ({ text: line, plain: line })),
    width: terminalFrameWidth(),
  });
}

/**
 * What a step answered, as what the runner works with: whether it went well,
 * what it kept, how many objects its failed deletes left on the tenant, which
 * objects it spared (a step that answers a boolean, or does not count them, left
 * and spared none that it knows), and whether what it kept names nothing (a key
 * that a step leaves out or sets to `undefined` has its default, as if it were
 * not there).
 */
function resultOf(result: StepResult): {
  ok: boolean;
  kept: string[];
  left: number;
  spared: string[];
  keptNameNothing: boolean;
} {
  return typeof result === 'boolean'
    ? { ok: result, kept: [], left: 0, spared: [], keptNameNothing: false }
    : {
        ok: result.ok,
        kept: result.kept,
        left: result.left ?? 0,
        spared: result.spared ?? [],
        keptNameNothing: result.keptNameNothing === true,
      };
}

/**
 * The text of the question of a real run, with the warning of what cannot be
 * undone. Pure.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope
 * @param {Baseline | undefined} baseline the baseline of the deployment type
 * @returns {{ what: string; warning: string }} the noun phrase of the guard and the warning above the question
 */
export function confirmationOf(
  request: DeleteRequest,
  steps: DeleteStep[],
  baseline: Baseline | undefined
): { what: string; warning: string } {
  const lines = [
    `This permanently deletes the configuration in the plan above from ${request.host} (${request.deployment}).`,
    'It cannot be undone: export what you want to keep first (frodo config export).',
  ];
  // the sentence says what the plan deletes: the secrets when they are in it,
  // else the variables when they are, else nothing
  if (steps.some((step) => step.name === 'secrets')) {
    lines.push(
      'The values of ESV secrets and variables cannot be recovered, and an export never holds the values of secrets.'
    );
  } else if (steps.some((step) => step.name === 'variables')) {
    lines.push(
      'The values of ESV variables cannot be recovered from the tenant once they are deleted.'
    );
  }
  if (!baseline) {
    lines.push(
      `There is no baseline of platform defaults for a ${request.deployment} deployment: the list of objects this command spares is INCOMPLETE, and the objects that the platform ships will be deleted together with yours, except what the regular delete commands spare.`
    );
  }
  return {
    what: `the whole configuration of ${request.host}`,
    warning: lines.join('\n'),
  };
}

/**
 * Runs the steps, or plans them.
 * @param {DeleteRequest} request what to delete and where
 * @param {DeleteDeps} deps the step functions and the state
 * @returns {Promise<DeleteOutcome>} whether the run went well
 */
export async function runConfigDelete(
  request: DeleteRequest,
  deps: DeleteDeps
): Promise<DeleteOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const steps = stepsFor(
    request.deployment,
    request.scope,
    includedBy(request)
  );
  const baseline = baselineOf(request.deployment, deps.baselines);
  const head = baselineHeadLines(request.deployment, baseline, now);

  printMessage(headingLine(request, steps));
  if (head.framed) {
    printMessage(framedWarning(head.lines), 'warn');
  } else {
    printMessage(head.lines.join('\n'), head.warn ? 'warn' : 'info');
  }
  for (const skipped of request.skippedRealms)
    printMessage(`Skipped: ${skipped}.`);
  // what is never touched, and the identity this run uses, is said before the
  // first step: a run with -y has no plan and no question, so this line is the
  // only place that says it before something is deleted
  printMessage(neverTouchedLine(request, steps));
  // `--include secrets` that reaches nothing says so: it deletes less than it
  // was asked for, never more
  const notReached = secretsNotReachedLine(request, steps);
  if (notReached) printMessage(notReached);

  // a step that cannot spare the platform defaults of the baseline does not run
  // once the baseline names some of its objects: a delete of all of them would
  // delete the defaults too
  const refused = new Map<string, number>();
  for (const step of steps) {
    if (step.sparesBaseline) continue;
    const keys = baselineKeys(
      request.deployment,
      step.name,
      step.phase,
      deps.baselines
    );
    if (keys && keys.size > 0) refused.set(step.name, keys.size);
  }

  const run = new OperationRun({ unit: 'step', allowFailures: false });
  const realmBefore = deps.getRealm();
  const total = steps.length;
  const runStep = async (
    step: DeleteStep,
    index: number,
    ran: Set<string>,
    stillThere: Set<string>,
    realm?: string
  ) => {
    const where = realm !== undefined ? ` (realm ${realm})` : '';
    const name = `${step.label}${where}`;
    printMessage(`Step ${index + 1}/${total} ${name}`);
    const protectedCount = refused.get(step.name);
    if (protectedCount !== undefined) {
      printMessage(
        `Not run: the baseline of platform defaults names ${protectedCount} ${step.label} that this step cannot spare yet.`,
        'error'
      );
      run.recordFailure(name, 'not run: it cannot spare the platform defaults');
      return;
    }
    if (baseline && deps.listKeys) {
      try {
        const keys = baselineKeys(
          request.deployment,
          step.name,
          step.phase,
          deps.baselines
        );
        const listed = await deps.listKeys(step, realm);
        const unknown = listed.filter((key) => !keys?.has(key)).length;
        if (unknown > 0) {
          printMessage(
            `${unknown} ${step.label} are not in the baseline of ${baseline.manifest.harvestedOn}: they are deleted as yours.`
          );
        }
      } catch (error) {
        printError(error, `Error listing the ${step.label}`);
      }
    }
    try {
      if (realm !== undefined) deps.setRealm(realm);
      const result = resultOf(
        await deps.runs[step.name]({
          realm,
          dryRun: request.dryRun,
          allowFailures: request.allowFailures,
          force: request.force,
          before: new Set(ran),
          stillThere: new Set(stillThere),
          self: request.self,
        })
      );
      if (!result.ok) run.recordFailure(name, 'see the messages above');
      else if (result.kept.length > 0) {
        run.recordFailure(name, `kept ${result.kept.join('; ')}`);
      } else run.recordSuccess();
      // only a step that deleted all it found counts as having deleted what it
      // names: a failed delete that --allow-failures forgave left its object on
      // the tenant, so what that object names (the journey of an AI agent, an
      // OAuth2 client or a SAML provider) is still named and is kept by the
      // journeys step; the failure is forgiven, the kept journey is not. An
      // object that the step spared (the identity of the run) is still there
      // too, but the step did delete the others, so it counts as having run and
      // names the spared objects: only the journeys that they name are kept. What
      // a step kept does not hold that back when it names nothing (a circle of
      // trust lists providers and names no journey, and the providers were deleted)
      if (
        result.ok &&
        result.left === 0 &&
        (result.kept.length === 0 || result.keptNameNothing)
      ) {
        ran.add(step.name);
        for (const id of result.spared) stillThere.add(`${step.name}:${id}`);
      }
    } catch (error) {
      printError(error);
      run.recordFailure(name, error);
    }
  };

  try {
    const realmSteps = steps.filter((step) => step.phase === 'realm');
    for (const realm of request.realms) {
      // what was deleted before a step is what this realm's steps deleted
      const ran = new Set<string>();
      const stillThere = new Set<string>();
      for (const step of realmSteps) {
        await runStep(step, steps.indexOf(step), ran, stillThere, realm);
      }
    }
    const ranGlobal = new Set<string>();
    const stillThereGlobal = new Set<string>();
    for (const step of steps.filter(
      (candidate) => candidate.phase === 'global'
    )) {
      await runStep(step, steps.indexOf(step), ranGlobal, stillThereGlobal);
    }
  } finally {
    if (realmBefore !== undefined) deps.setRealm(realmBefore);
  }

  const skipped = skippedSteps(request.deployment, steps);
  printMessage(
    `Summary: ${total} steps ${request.dryRun ? 'planned' : 'run'}, ${skipped} skipped (not offered here, outside the scope or not included).`
  );
  const ok = run.finish();
  if (!ok && !request.dryRun) {
    // the values of ESV secrets are lost only when this run deleted them
    const lost = steps.some((step) => step.name === 'secrets')
      ? 'the values of ESV secrets and the secrets of OAuth2 clients and agents'
      : 'the secrets of OAuth2 clients and agents';
    printMessage(
      `The configuration is partly deleted. Run the same command again: it continues where this run stopped. \`frodo config import\` of an export taken before restores what an export holds, but not ${lost}, which an export never holds in the clear.`,
      'warn'
    );
  }
  return { ok, steps: total };
}

/**
 * The command line that runs what the plan shows without a question: the scope
 * words, `--force` and `--allow-failures` of this run, `--yes`, the host as it
 * was typed and the realm named after it. It is the footer of the typed
 * question, which exists to be copied, so it must delete what the plan above it
 * says and no more. The credentials are not part of it.
 * @param {object} run what this run was called with
 * @param {string} run.host the host as it was typed, or the host name
 * @param {string} run.realm the realm named after the host, if one was
 * @param {boolean} run.static `--static` was given
 * @param {boolean} run.dynamic `--dynamic` was given
 * @param {boolean} run.realmOnly `--realm-only` was given
 * @param {boolean} run.globalOnly `--global-only` was given
 * @param {boolean} run.force `--force` was given
 * @param {boolean} run.allowFailures `--allow-failures` was given
 * @param {unknown} run.include the values of `--include`, as the option holds them: only the names that the option takes are written, each once, so that what is copied includes what the plan shows and no text of the caller reaches the line
 * @returns {string} the command line
 */
export function rerunCommand(run: {
  host: string;
  realm?: string;
  static?: boolean;
  dynamic?: boolean;
  realmOnly?: boolean;
  globalOnly?: boolean;
  force?: boolean;
  allowFailures?: boolean;
  include?: unknown;
}): string {
  // own members only, read from one copy: a polluted `Object.prototype` adds no
  // word to the line that a person copies
  const {
    host,
    realm,
    static: staticOnly,
    dynamic,
    realmOnly,
    globalOnly,
    force,
    allowFailures,
    include,
  } = Object.assign(Object.create(null), run) as typeof run;
  const parsed = parseInclude(include);
  const included = Object.hasOwn(parsed, 'include')
    ? [...(parsed as { include: ReadonlySet<string> }).include]
    : [];
  return [
    'frodo config delete --all',
    ...(staticOnly ? ['--static'] : []),
    ...(dynamic ? ['--dynamic'] : []),
    ...(realmOnly ? ['--realm-only'] : []),
    ...(globalOnly ? ['--global-only'] : []),
    ...(force ? ['--force'] : []),
    ...(allowFailures ? ['--allow-failures'] : []),
    ...included.flatMap((name) => ['--include', name]),
    '--yes',
    host,
    ...(realm ? [realm] : []),
  ].join(' ');
}
