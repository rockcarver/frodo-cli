import { renderFramedBox } from '../utils/interactive/NavigationMenu';
import { terminalFrameWidth } from '../utils/interactive/TerminalWidth';
import { OperationRun } from '../utils/OperationRun';
import { shownName } from '../utils/PlainName';
import { quoteForCommandLine } from '../utils/terminal/CommandLineQuote';
import { printError, printMessage } from '../utils/terminal/Console';
import type { Baseline } from './configDeleteBaseline';
import type { EsvScanReport, EsvScanRequest } from './ConfigDeleteEsvScan';
import { standingKey, type EsvStanding } from './ConfigDeleteEsvUses';
import {
  INCLUDE_NAMES,
  parseInclude,
  parseResetInclude,
} from './ConfigDeleteInclude';
import type { KeptByDefaults } from './ConfigDeleteKeptByDefaults';
import {
  matchesPattern,
  objectPatterns,
  offeredTypes,
  PRESET_SETTINGS_TYPES,
  valuePaths,
  type ConfigDeletePreset,
} from './ConfigDeletePreset';
import {
  checkKeptValues,
  presetName,
  resolvePreset,
  type PresetDerived,
  type PresetListers,
  type PresetResolution,
} from './ConfigDeletePresetResolve';
import type { WarningFacts } from './ConfigDeletePresetWarnings';
import type { MissingPath } from './ConfigDeleteResetCore';
import {
  allResetItems,
  resetItemsAt,
  rowsBaselineOf,
  rowsOf,
  runResetItems,
  SHIPPED_BASELINES,
  typeResetByStep,
  type ResetFacts,
  type ResetItem,
  type ResetPhaseDeps,
  type ResetRows,
} from './ConfigDeleteResetRun';
import { RESET_RUNS, type ResetRun } from './ConfigDeleteResetRuns';
import { isRootRealm, type DeleteScope } from './ConfigDeleteScope';
import { describeSelf, type SelfIdentity } from './ConfigDeleteSelf';
import type {
  Spared,
  StepContext,
  StepResult,
  StepRun,
} from './ConfigDeleteStepRuns';
import {
  baselineKeys,
  baselineOf,
  DELETE_STEPS,
  ESV_STEPS,
  STEPS_THAT_NEED_THEIR_NAME,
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
  /** True where the tenant has Identity Governance or that is not known, as the delete commands ask it. Without it the line of what is never touched names nothing of it. */
  iga?: boolean;
  /** The names that were included with `--include`: what a run leaves out unless it is named. Without it nothing is included. */
  include?: ReadonlySet<string>;
  /** `--reset`: also return the settings types that have a verified default to it. Without it no settings type is touched. */
  reset?: boolean;
  /** The preset of `--preset`, with what the checks of it found (`preparePreset`). Without it the run is as `standard`. */
  preset?: { preset: ConfigDeletePreset; resolution: PresetResolution };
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
  /** The writers of the settings types, by type, for `--reset`. Default: the ones that exist (`RESET_RUNS`). */
  resets?: Readonly<Record<string, ResetRun>>;
  /** The rows that ship, by deployment type, used by `--reset` where the baseline holds none. Default: the ones of this version. */
  shippedRows?: Partial<Record<Deployment, Baseline>>;
  /** The keys of the objects of a step that exist now, to count what the baseline does not know. Without it the plan says that such objects are deleted. */
  listKeys?: (step: DeleteStep, realm?: string) => Promise<string[]>;
  /** The time, for the age of the baseline. */
  now?: () => Date;
  /** How the objects of a type are listed for a preset. */
  listers?: PresetListers;
  /** Which of the kept paths of a preset neither the CORS filter nor its default holds. */
  unknownFilterKeeps?: (keep: string[][]) => Promise<MissingPath[]>;
  /** What kept objects need that the run deletes. */
  warnings?: (
    facts: WarningFacts,
    deps: { listers: PresetListers; setRealm: (realm: string) => void }
  ) => Promise<string[]>;
  /** What uses the ESVs of the tenant, asked before the first step that deletes one. Without it those steps delete none. */
  scanEsvUses?: (request: EsvScanRequest) => Promise<EsvScanReport>;
  /** What that look-up will not look at, asked before the first step of a run that deletes ESVs, so that it is seen before anything is deleted. */
  esvNotesBeforeDelete?: () => Promise<string[]>;
  /** What the defaults that `--reset` writes name, which the delete steps then keep. Without it nothing is kept for them. */
  keptByDefaults?: (
    items: ResetItem[],
    realms: readonly string[]
  ) => Promise<KeptByDefaults | { refusal: string }>;
};

/** What a run answers. */
export type DeleteOutcome = {
  /** True if every step went well and nothing was kept: the exit code is 0. */
  ok: boolean;
  /** The steps that ran (or were planned), without counting the realms. */
  steps: number;
  /** True if the run was refused before its first write because what it has to keep cannot be read: a plan that says so asks nothing. */
  refused?: boolean;
};

/**
 * The steps of a request: the scope of the deployment type, with what is included and without what a preset leaves
 * alone.
 * @param {DeleteRequest} request the request
 * @returns {DeleteStep[]} the steps, in the order they run
 */
export function plannedSteps(request: DeleteRequest): DeleteStep[] {
  return stepsFor(
    request.deployment,
    request.scope,
    includedBy(request),
    excludedBy(request)
  );
}

/**
 * The names that were typed with `--include`: the request's own `include`, or none. A member that the request does not
 * hold itself (a polluted `Object.prototype` has one) is no name.
 */
function typedBy(request: DeleteRequest): ReadonlySet<string> {
  return Object.hasOwn(request, 'include') && request.include instanceof Set
    ? request.include
    : new Set<string>();
}

/** The preset of the request: its own member, or none. */
export function presetOf(
  request: DeleteRequest
): ConfigDeletePreset | undefined {
  return Object.hasOwn(request, 'preset') ? request.preset?.preset : undefined;
}

/** The names that the request includes: the ones of `--include` and the ones of the preset. */
function includedBy(request: DeleteRequest): ReadonlySet<string> {
  const preset = presetOf(request);
  return preset === undefined
    ? typedBy(request)
    : new Set([...typedBy(request), ...preset.include]);
}

/** The types that the preset leaves alone. */
function excludedBy(request: DeleteRequest): ReadonlySet<string> {
  return presetOf(request)?.exclude ?? new Set<string>();
}

/** Who included a name, as the start of a sentence about it. */
const includedAs = (request: DeleteRequest, name: string): string =>
  typedBy(request).has(name)
    ? `--include ${name} was given`
    : `The preset includes ${name}`;

/** Why an object is kept by a preset: expected, and never a failure. */
const KEPT_BY_PRESET: Spared = Object.freeze({
  reason: 'kept by the preset',
  refused: false,
});

/**
 * The `spare` of the context of one step: what a preset keeps of it, what a default that the run writes names and, for
 * a step that deletes ESVs, what uses them. The first one that keeps an object says why. A step that deletes ESVs has
 * none without the look-up of the ESVs, and then deletes none.
 * @param {ConfigDeletePreset | undefined} preset the preset of the run
 * @param {string} type the name of the step
 * @param {string | undefined} realm the realm of a realm step
 * @param {Function | undefined} esvUses why an ESV is kept, for the steps that delete ESVs
 * @param {PresetDerived[]} derived what is kept with a kept object
 * @param {Function | undefined} byDefaults why an object is kept for what `--reset` writes
 * @returns {object} the `spare` member of the context, or none
 */
function spareFor(
  preset: ConfigDeletePreset | undefined,
  type: string,
  realm: string | undefined,
  esvUses: StepContext['spare'],
  derived: PresetDerived[] = [],
  byDefaults?: StepContext['spare']
): Pick<StepContext, 'spare'> {
  const rules: NonNullable<StepContext['spare']>[] = [];
  if (preset !== undefined) {
    const patterns = objectPatterns(preset, type, realm);
    const needed = derived.filter(
      (one) => one.type === type && (one.realm ?? realm) === realm
    );
    rules.push(({ id, name }) => {
      if (
        patterns.some(({ pattern }) =>
          [id, name].some(
            (one) => typeof one === 'string' && matchesPattern(pattern, one)
          )
        )
      ) {
        return KEPT_BY_PRESET;
      }
      const part = needed.find((one) => one.id === id || one.id === name);
      return part === undefined
        ? undefined
        : { reason: part.reason, refused: false };
    });
  }
  if (byDefaults !== undefined) rules.push(byDefaults);
  if (ESV_STEPS.has(type)) {
    if (esvUses === undefined) return {};
    rules.push(esvUses);
  }
  if (rules.length === 0) return {};
  if (rules.length === 1) return { spare: rules[0] };
  return {
    spare: (object) => {
      for (const rule of rules) {
        const spared = rule(object);
        if (spared !== undefined) return spared;
      }
      return undefined;
    },
  };
}

/** What is kept with what the preset keeps. */
function derivedOf(request: DeleteRequest): PresetDerived[] {
  return presetOf(request) === undefined
    ? []
    : (request.preset?.resolution.derived ?? []);
}

/** The steps whose objects can name a journey. */
const HOLDER_STEPS = new Set([
  'oauth-clients',
  'saml',
  'agents',
  'authz-policies',
  'oauth-cimd-profiles',
]);

/** The objects that a preset keeps by name in a realm and that can name a journey, as `<step>:<id>`. */
function presetHeldIn(
  request: DeleteRequest,
  realm: string | undefined
): Set<string> {
  if (presetOf(request) === undefined) return new Set();
  return new Set([
    ...(request.preset?.resolution.kept ?? [])
      .filter((group) => HOLDER_STEPS.has(group.type) && group.realm === realm)
      .flatMap((group) => group.ids.map((id) => `${group.type}:${id}`)),
    ...derivedOf(request)
      .filter((one) => HOLDER_STEPS.has(one.type) && one.realm === realm)
      .map((one) => `${one.type}:${one.id}`),
  ]);
}

/** The key paths of the CORS filter that the preset keeps on a reset. */
export function filterKeepsOf(request: DeleteRequest): string[][] {
  const preset = presetOf(request);
  return preset === undefined || !resetOn(request)
    ? []
    : valuePaths(preset, 'cors').map((path) => path.segments);
}

/** Whether the request asks for `--reset`: its own member, `true` and nothing else (a polluted `Object.prototype` asks for nothing). */
function resetOn(request: DeleteRequest): boolean {
  return Object.hasOwn(request, 'reset') && request.reset === true;
}

/** What decides which settings types the request reaches, and what a preset keeps of them. */
export function resetFactsOf(request: DeleteRequest): ResetFacts {
  const preset = presetOf(request);
  return {
    deployment: request.deployment,
    scope: request.scope,
    realms: request.realms,
    include: includedBy(request),
    exclude: preset?.exclude,
    keepValues:
      preset === undefined
        ? undefined
        : (type: string, realm?: string) =>
            valuePaths(preset, type, realm).map((path) => path.segments),
  };
}

/** The day that counts as today, `YYYY-MM-DD`, in UTC: what the date of a baseline is compared with. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

/**
 * A member that the deps hold themselves, as plain data, read once: a polluted `Object.prototype` and a getter
 * supply none, so a member that the caller left out is never one that somebody else put there.
 */
export function ownMember<T>(deps: object, name: string): T | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(deps, name);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
    ? (descriptor.value as T)
    : undefined;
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
    new Set(INCLUDE_NAMES),
    excludedBy(request)
  ).filter((step) => !planned.has(step.name));
}

/** What the lines of a step that needs its name call its objects, one and many. */
const NAMED_STEP_OBJECTS: Readonly<Record<string, [string, string]>> =
  Object.freeze({
    secrets: ['ESV secret', 'ESV secrets'],
    telemetry: ['log exporter', 'log exporters'],
  });

/**
 * The lines of a plan and of a run for an `--include` of a step that reaches
 * nothing: the scope leaves the step out, or the deployment type has none.
 * Nothing is deleted for it and it is no failure.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the run
 * @returns {string[]} a line for each included step that is not in the plan
 */
function notReachedLines(
  request: DeleteRequest,
  steps: DeleteStep[]
): string[] {
  return [...STEPS_THAT_NEED_THEIR_NAME]
    .filter(
      (name) =>
        includedBy(request).has(name) &&
        !excludedBy(request).has(name) &&
        !steps.some((step) => step.name === name)
    )
    .map((name) => {
      const [one, many] = NAMED_STEP_OBJECTS[name];
      const reasons =
        request.deployment === 'cloud'
          ? [
              ...(request.scope.includeDynamic
                ? []
                : ['the scope is static only']),
              ...(request.scope.includeGlobal
                ? []
                : ['the scope leaves out the tenant configuration']),
            ]
          : [`a ${request.deployment} deployment has no ${many}`];
      return `${includedAs(request, name)}, but ${reasons.join(' and ')}, so no ${one} is deleted.`;
    });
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
  const reset = resetOn(request);
  const parts = [
    rootVisited
      ? 'the root realm itself (only its configuration is deleted, because it was named)'
      : 'the root realm (it is visited only when it is named, and never on Identity Cloud)',
    'system objects',
    // with --reset the lines of the settings types say what is done to each of them, so they are not listed as untouched
    ...(reset
      ? []
      : [
          'settings objects (access, audit, authentication, email provider, UI, ...)',
        ]),
    'managed object types',
    ...(reset ? NEVER_RESET : []),
    ...(request.self.length > 0
      ? [`the identity this run uses (${describeSelf(request.self)})`]
      : []),
    ...steps.flatMap((step) => [
      ...step.never,
      ...(request.iga === true ? (step.neverWithIga ?? []) : []),
      // what a step returns to its default with --reset is not "never touched" then
      ...(reset &&
      typeResetByStep(request.deployment, step.name, includedBy(request)) !==
        undefined
        ? []
        : (step.neverUnlessReset ?? [])),
    ]),
    ...leftOutForWantOfTheirName(request, steps).map(
      (step) =>
        `${step.name === 'secrets' ? 'the values of ESV secrets' : `the ${step.label}`} (--include ${step.name} adds them)`
    ),
  ];
  return `Never touched: ${[...new Set(parts)].join(', ')}.`;
}

/**
 * What no run touches, whatever it is called with, and what a reset never touches either: it returns settings types
 * to their default and nothing else. They are named when `--reset` is on, because a person who is told that settings
 * are reset may think that this reaches them.
 */
export const NEVER_RESET = [
  'custom domains (the custom domains of the tenant and the DNS aliases of a realm)',
  'admin federation',
  'certificates',
  'service accounts',
  'log keys',
];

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
  stays: string[];
  keptNameNothing: boolean;
} {
  return typeof result === 'boolean'
    ? {
        ok: result,
        kept: [],
        left: 0,
        spared: [],
        stays: [],
        keptNameNothing: false,
      }
    : {
        ok: result.ok,
        kept: result.kept,
        left: result.left ?? 0,
        spared: result.spared ?? [],
        stays: result.stays ?? [],
        keptNameNothing: result.keptNameNothing === true,
      };
}

/**
 * What a plan believes the run leaves: the settings types that its reset
 * writes, and, as the steps add to it, what each step deletes and keeps.
 */
function standingOf(
  request: DeleteRequest,
  steps: DeleteStep[],
  rows: ResetRows
): {
  emptied: Set<string>;
  stays: Set<string>;
  reset: Set<string>;
  kept: Map<string, string[][]>;
} {
  const reset = new Set<string>();
  const stays = new Set<string>();
  const kept = new Map<string, string[][]>();
  const preset = presetOf(request);
  if (preset !== undefined) {
    // what the checks of the preset found that it keeps is still there after the steps
    for (const group of request.preset?.resolution.kept ?? []) {
      for (const id of group.ids) {
        stays.add(`${standingKey(group.realm, group.type)}:${id}`);
      }
    }
    for (const one of derivedOf(request)) {
      stays.add(`${standingKey(one.realm, one.type)}:${one.id}`);
    }
    // an application leaves what it owns of a type that is left alone
    for (const [type, kind] of [
      ['connectors', 'connector'],
      ['connector-mappings', 'mapping'],
    ]) {
      if (!preset.exclude.has(type)) continue;
      for (const realm of request.realms) {
        stays.add(`${standingKey(realm, 'apps')}:${kind}`);
      }
    }
  }
  if (resetOn(request)) {
    const facts = resetFactsOf(request);
    for (const item of allResetItems(facts, rows)) {
      if (item.action === 'call') {
        const key = standingKey(item.realm, item.entry.type);
        reset.add(key);
        if (item.keep !== undefined) kept.set(key, item.keep);
      }
    }
    for (const step of steps) {
      const type = typeResetByStep(
        request.deployment,
        step.name,
        facts.include
      );
      if (type !== undefined) {
        reset.add(standingKey(undefined, type));
        const keeps = filterKeepsOf(request);
        if (keeps.length > 0) kept.set(standingKey(undefined, type), keeps);
      }
    }
  }
  return { emptied: new Set(), stays, reset, kept };
}

/** Why an ESV that the look-up did not see is kept. */
const NOT_LOOKED_AT: Spared = {
  reason: 'what uses it was not looked up',
  refused: true,
};

/**
 * Asks what uses the ESVs, says what could not be read, and answers why each
 * ESV is kept. A look-up that fails keeps every ESV.
 */
async function lookUpEsvUses(
  request: DeleteRequest,
  scan: NonNullable<DeleteDeps['scanEsvUses']>,
  standing: EsvStanding,
  secrets: boolean,
  said: ReadonlySet<string>
): Promise<(candidate: { id: string }) => Spared | undefined> {
  printMessage(
    `Looking up what uses the environment variables${secrets ? ' and secrets' : ''}.`
  );
  let report: EsvScanReport;
  try {
    report = await scan({
      self: request.self,
      iga: request.iga !== false,
      secrets,
      // a run reads after its deletes and resets, so what it reads is what is left
      ...(request.dryRun ? { standing } : {}),
    });
  } catch (error) {
    printError(error, 'Error looking up what uses the ESVs');
    return () => NOT_LOOKED_AT;
  }
  for (const place of report.unread) {
    printMessage(`Not read: ${place.label} (${place.why}).`, 'error');
  }
  // what was said before the first step is not said again
  for (const note of report.notes) {
    if (!said.has(note)) printMessage(note, 'warn');
  }
  if (request.dryRun && report.checked.size > 0) {
    printMessage(
      'This plan counts what the run will neither delete nor reset. The run reads the tenant again after its deletes and decides then.'
    );
  }
  return ({ id }) => {
    if (!report.checked.has(id)) return NOT_LOOKED_AT;
    const keep = report.keeps.get(id);
    return keep === undefined
      ? undefined
      : { reason: keep.reason, refused: keep.doubt };
  };
}

/**
 * The text of the question of a real run, with the warning of what cannot be
 * undone. Pure.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope
 * @param {Baseline | undefined} baseline the baseline of the deployment type
 * @param {Date} [now] now, for the age of the rows of the baseline
 * @param {Partial<Record<Deployment, Baseline>>} [shippedRows] the rows that ship. Default: the ones of this version
 * @returns {{ what: string; warning: string }} the noun phrase of the guard and the warning above the question
 */
export function confirmationOf(
  request: DeleteRequest,
  steps: DeleteStep[],
  baseline: Baseline | undefined,
  now: Date = new Date(),
  shippedRows: Partial<Record<Deployment, Baseline>> = SHIPPED_BASELINES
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
  const preset = presetOf(request);
  if (preset !== undefined) {
    const { objects, types } = presetCounts(request);
    const absent = request.preset?.resolution.notFound.length ?? 0;
    lines.push(
      `The preset ${presetName(preset)} keeps ${counted(objects, 'object')} and leaves ${counted(types, 'type')} alone, as the plan above says.${absent > 0 ? ` ${counted(absent, 'entry')} of it ${absent === 1 ? 'was' : 'were'} not found here: see the plan above.` : ''}`
    );
  }
  if (resetOn(request)) {
    lines.push(
      ...resetWarningLines(
        request,
        steps,
        baseline,
        '--reset overwrites these settings objects',
        now,
        shippedRows
      )
    );
  }
  return {
    what: `the whole configuration of ${request.host}`,
    warning: lines.join('\n'),
  };
}

/**
 * The lines of the question of a reset: the settings objects that the run overwrites, and the guarded types that were
 * included. Pure.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope that the run has
 * @param {Baseline | undefined} baseline the baseline of the deployment type
 * @param {string} overwrites the first words of the line, what overwrites the objects
 * @param {Date} now now, for the age of the rows of the baseline
 * @param {Partial<Record<Deployment, Baseline>>} shippedRows the rows that ship
 * @returns {string[]} the lines, none for a run that overwrites nothing and includes nothing
 */
export function resetWarningLines(
  request: DeleteRequest,
  steps: DeleteStep[],
  baseline: Baseline | undefined,
  overwrites: string,
  now: Date,
  shippedRows: Partial<Record<Deployment, Baseline>>
): string[] {
  const lines: string[] = [];
  // the types that this run writes: the ones that a step resets with its own lines, and the ones that have a row
  // (a guarded type is among them only when its name was included); a type without a verified default is not
  const facts = resetFactsOf(request);
  const items = allResetItems(
    facts,
    rowsOf(
      rowsBaselineOf(request.deployment, baseline, dayOf(now), shippedRows),
      dayOf(now)
    )
  );
  const stepped = steps.flatMap((step) => {
    const type = typeResetByStep(request.deployment, step.name, facts.include);
    return type === undefined ? [] : [type];
  });
  const types = [
    ...new Set([
      ...stepped,
      ...items
        .filter((item) => item.action === 'call')
        .map((item) => item.entry.type),
    ]),
  ];
  // the guarded types that were included and that the run reaches: a type that has no row is named too, and says so
  const guarded = new Map<string, boolean>();
  for (const item of items) {
    if (!item.entry.guarded || !facts.include.has(item.entry.type)) continue;
    guarded.set(
      item.entry.type,
      (guarded.get(item.entry.type) ?? false) || item.action === 'call'
    );
  }
  if (types.length > 0) {
    lines.push(
      `${overwrites} with their verified default, and what they hold now cannot be recovered from the tenant: ${types.join(', ')}.`
    );
  }
  if (guarded.size > 0) {
    lines.push(
      `The guarded types that were included: ${[...guarded].map(([type, written]) => (written ? type : `${type} (no verified default: kept)`)).join(', ')}.`
    );
  }
  return lines;
}

/**
 * The lines of a plan and of a run that say what `--reset` will do, before the first step: the head of the block (the
 * date and age of the baseline or of the shipped defaults, and a warning when the shipped ones are old), the one line of
 * a scope that reaches no settings type, and a line for each included name that the run does not reach. The lines of the
 * settings types come at their places in the order of the run.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the scope
 * @param {Baseline | undefined} rowsBaseline what the rows come from
 * @param {boolean} shipped true if the rows are the shipped ones and not those of the baseline of the objects
 * @param {ResetRows} rows the rows
 * @param {Date} now now
 * @param {string} [closing] the end of the sentence that says what a settings type goes back to
 * @returns {string[]} the lines
 */
export function resetHeadLines(
  request: DeleteRequest,
  steps: DeleteStep[],
  rowsBaseline: Baseline | undefined,
  shipped: boolean,
  rows: ResetRows,
  now: Date,
  closing: string = 'and nothing that was deleted is recreated'
): string[] {
  const facts = resetFactsOf(request);
  const reached = new Set(
    allResetItems(facts, rows).map((item) => item.entry.type)
  );
  for (const step of steps) {
    const type = typeResetByStep(request.deployment, step.name, facts.include);
    if (type !== undefined) reached.add(type);
  }
  const lines: string[] = [];
  if (!request.scope.includeStatic) {
    lines.push(
      'Reset: the settings types are static configuration, and the scope leaves it out (--dynamic), so no settings type is reset.'
    );
  } else if (reached.size === 0) {
    lines.push(
      'Reset: no settings type is in the scope of this run, so none is reset.'
    );
  } else if (rowsBaseline) {
    const day = rowsBaseline.manifest.harvestedOn;
    const days = baselineAgeDays(day, now);
    lines.push(
      `Reset (${shipped ? 'defaults of' : 'baseline'} ${day}, ${days} days old, ${request.deployment}): a settings type goes back to its verified default where its line says so, ${closing}.`
    );
    // the age of the baseline of the objects is said at the head of the run
    if (shipped && days > BASELINE_OLD_AFTER_DAYS) {
      lines.push(
        `The defaults are more than ${BASELINE_OLD_AFTER_DAYS} days old: a setting that the platform has changed since goes back to the old value. Run with -d first and read the lines.`
      );
    }
  }
  // a name that was included and that this run does not reach says so: it resets less than it was asked for, never more
  for (const name of INCLUDE_NAMES) {
    if (
      STEPS_THAT_NEED_THEIR_NAME.has(name) ||
      !facts.include.has(name) ||
      reached.has(name)
    ) {
      continue;
    }
    lines.push(
      `${includedAs(request, name)}, but this run does not reach it, so it is not reset.`
    );
  }
  return lines;
}

/** The types that a preset leaves alone and that this deployment offers, sorted. */
function leftAloneOf(request: DeleteRequest): string[] {
  const offered = offeredTypes(request.deployment);
  return [...excludedBy(request)].filter((type) => offered.has(type)).sort();
}

/**
 * The value paths that a reset keeps, one text for each type: the paths, and the realms where they are not kept in
 * every realm of the run.
 */
function keptValueTexts(
  request: DeleteRequest,
  steps: DeleteStep[],
  items: ResetItem[]
): string[] {
  const byPaths = new Map<
    string,
    { type: string; paths: string; realms: string[] }
  >();
  for (const item of items) {
    if (item.action !== 'call' || item.keep === undefined) continue;
    const paths = valuePaths(
      presetOf(request) as ConfigDeletePreset,
      item.entry.type,
      item.realm
    )
      .map((path) => shownName(path.path, 200))
      .sort()
      .join(', ');
    const key = JSON.stringify([item.entry.type, paths]);
    const group = byPaths.get(key) ?? {
      type: item.entry.type,
      paths,
      realms: [],
    };
    if (item.realm !== undefined) group.realms.push(item.realm);
    byPaths.set(key, group);
  }
  const texts = [...byPaths.values()].map(({ type, paths, realms }) =>
    realms.length === 0 || realms.length === request.realms.length
      ? `${type} ${paths}`
      : `${type} (realm ${realms.join(', ')}) ${paths}`
  );
  const filterKeeps = filterKeepsOf(request);
  if (filterKeeps.length > 0 && steps.some((step) => step.name === 'cors')) {
    texts.push(
      `cors ${valuePaths(presetOf(request) as ConfigDeletePreset, 'cors')
        .map((path) => shownName(path.path, 200))
        .sort()
        .join(', ')}`
    );
  }
  return texts.sort();
}

/**
 * The lines of a plan and of a run that say which preset is used and what it keeps, before the first step.
 * @param {DeleteRequest} request the request
 * @param {DeleteStep[]} steps the steps of the run
 * @param {ResetItem[]} items the reset items of the run
 * @param {boolean} [settingsOnly] for a run that deletes nothing: only the settings types that are left alone are named
 * @returns {string[]} the lines; none without a preset
 */
export function presetHeadLines(
  request: DeleteRequest,
  steps: DeleteStep[],
  items: ResetItem[],
  settingsOnly = false
): string[] {
  const preset = presetOf(request);
  if (preset === undefined) return [];
  const { resolution } = request.preset as NonNullable<DeleteRequest['preset']>;
  const extended =
    preset.extends === undefined ? '' : `, extends ${preset.extends}`;
  const lines = [
    `Preset: ${preset.builtIn ? `${preset.argument}, built in${extended}` : `${shownName(preset.argument, 200)}${extended} (sha256 ${preset.digest})`}${preset.title ? `: ${shownName(preset.title, 200)}` : ''}`,
  ];
  const kept: string[] = [];
  const leftAlone = leftAloneOf(request).filter(
    (type) =>
      !settingsOnly ||
      PRESET_SETTINGS_TYPES.realm.includes(type) ||
      PRESET_SETTINGS_TYPES.tenant.includes(type)
  );
  if (leftAlone.length > 0) {
    kept.push(`  types left alone: ${leftAlone.join(', ')}`);
  }
  if (resetOn(request)) {
    const values = keptValueTexts(request, steps, items);
    if (values.length > 0) {
      kept.push(`  values kept on reset: ${values.join('; ')}`);
    }
  }
  const derived = resolution.derived ?? [];
  const realms = [
    ...new Set([
      ...resolution.kept.map((group) => group.realm),
      ...derived.map((one) => one.realm),
    ]),
  ];
  // the realms first, then the tenant
  realms.sort((a, b) => Number(a === undefined) - Number(b === undefined));
  for (const realm of realms) {
    if (realm !== undefined) kept.push(`  realm ${shownName(realm, 80)}:`);
    const indent = realm === undefined ? '  ' : '    ';
    for (const group of resolution.kept.filter((one) => one.realm === realm)) {
      const names = group.names.map((name) => `'${shownName(name, 80)}'`);
      const patterns =
        group.patterns.length > 0
          ? ` (${group.patterns.map((pattern) => shownName(pattern, 80)).join(', ')})`
          : '';
      kept.push(
        `${indent}${names.length === 1 ? group.one : group.many} ${names.join(', ')}${patterns}`
      );
    }
    for (const one of derived.filter((other) => other.realm === realm)) {
      kept.push(
        `${indent}${one.one} '${shownName(one.shown, 80)}' (${shownName(one.reason, 200)})`
      );
    }
  }
  if (kept.length > 0) lines.push('Kept by the preset:', ...kept);
  if (resolution.notFound.length > 0) {
    lines.push(
      'Not found here (the run goes on):',
      ...resolution.notFound.map((line) => `  ${line}`)
    );
  }
  lines.push(...resolution.notes);
  // what a preset says about settings has an effect only with --reset
  const guarded = [...preset.include].some(
    (type) =>
      PRESET_SETTINGS_TYPES.realm.includes(type) ||
      PRESET_SETTINGS_TYPES.tenant.includes(type)
  );
  const values =
    preset.keep.values.size > 0 ||
    [...preset.realms.values()].some((keeps) => keeps.values.size > 0);
  if (!resetOn(request) && (guarded || values)) {
    lines.push(
      'Preset: without --reset nothing is reset, so what it says about settings has no effect.'
    );
  }
  return lines;
}

/** How many objects and types a preset keeps, as a sentence says it; empty when it keeps none. */
function presetCounts(request: DeleteRequest): {
  objects: number;
  types: number;
} {
  const objects =
    presetOf(request) === undefined
      ? 0
      : (request.preset?.resolution.kept ?? []).reduce(
          (sum, group) => sum + group.names.length,
          derivedOf(request).length
        );
  return { objects, types: leftAloneOf(request).length };
}

const counted = (count: number, one: string): string =>
  `${count} ${count === 1 ? one : one.endsWith('y') ? `${one.slice(0, -1)}ies` : `${one}s`}`;

/**
 * Checks a preset against the tenant before a run, and says what it keeps: the realms that it names exist, every keep
 * of the file matches something in the run, and every value to keep is there. Nothing is written.
 * @param {DeleteRequest} request what the run is asked to do, without the preset
 * @param {ConfigDeletePreset} preset the preset
 * @param {string[]} tenantRealms every realm of the tenant
 * @param {DeleteDeps} deps how to list, how to reset and how to make a realm the active one
 * @param {object} [options] what kind of run this is
 * @param {boolean} [options.deletes] false for `config reset`, which deletes nothing. Default: true
 * @returns {Promise<{ resolution: PresetResolution } | { refusal: string }>} what the preset keeps, or why the run is refused
 */
export async function preparePreset(
  request: DeleteRequest,
  preset: ConfigDeletePreset,
  tenantRealms: readonly string[],
  deps: Pick<
    DeleteDeps,
    | 'setRealm'
    | 'getRealm'
    | 'listers'
    | 'warnings'
    | 'now'
    | 'baselines'
    | 'resets'
    | 'shippedRows'
    | 'unknownFilterKeeps'
  >,
  { deletes = true }: { deletes?: boolean } = {}
): Promise<{ resolution: PresetResolution } | { refusal: string }> {
  const withPreset: DeleteRequest = {
    ...request,
    preset: { preset, resolution: { kept: [], notFound: [], notes: [] } },
  };
  const listers = ownMember<PresetListers>(deps, 'listers') ?? {};
  const realmBefore = deps.getRealm();
  const setRealm = (realm: string) => deps.setRealm(realm);
  try {
    const found = await resolvePreset(
      preset,
      {
        deployment: request.deployment,
        scope: request.scope,
        realms: request.realms,
        tenantRealms,
        include: includedBy(withPreset),
        reset: resetOn(request),
        deletes,
      },
      { listers, setRealm }
    );
    if (Object.hasOwn(found, 'refusal')) return found;
    // a run that deletes nothing has nothing to warn about
    const warnings = deletes
      ? ownMember<NonNullable<DeleteDeps['warnings']>>(deps, 'warnings')
      : undefined;
    const warned = async (resolution: PresetResolution) => ({
      resolution: {
        ...resolution,
        warnings:
          warnings === undefined
            ? []
            : await warnings(
                {
                  preset,
                  realms: request.realms,
                  steps: plannedSteps(withPreset),
                  resolution,
                  authnReset:
                    resetOn(request) &&
                    includedBy(withPreset).has('authn') &&
                    !preset.exclude.has('authn'),
                },
                { listers, setRealm }
              ),
      },
    });
    if (!resetOn(request)) {
      return await warned(
        (found as { resolution: PresetResolution }).resolution
      );
    }
    const now = (
      ownMember<NonNullable<DeleteDeps['now']>>(deps, 'now') ??
      (() => new Date())
    )();
    const baseline = baselineOf(
      request.deployment,
      ownMember<DeleteDeps['baselines']>(deps, 'baselines')
    );
    const rows = rowsOf(
      rowsBaselineOf(
        request.deployment,
        baseline,
        dayOf(now),
        ownMember<NonNullable<DeleteDeps['shippedRows']>>(
          deps,
          'shippedRows'
        ) ?? SHIPPED_BASELINES
      ),
      dayOf(now)
    );
    const steps = plannedSteps(withPreset);
    const values = await checkKeptValues(
      preset,
      allResetItems(resetFactsOf(withPreset), rows),
      {
        writers:
          ownMember<NonNullable<DeleteDeps['resets']>>(deps, 'resets') ??
          RESET_RUNS,
        setRealm,
        filterKeeps: steps.some((step) => step.name === 'cors')
          ? filterKeepsOf(withPreset)
          : [],
        unknownFilterKeeps: ownMember<
          NonNullable<DeleteDeps['unknownFilterKeeps']>
        >(deps, 'unknownFilterKeeps'),
      }
    );
    if (Object.hasOwn(values, 'refusal')) return values as { refusal: string };
    const { resolution } = found as { resolution: PresetResolution };
    const { notFound } = values as { notFound: string[] };
    return await warned({
      ...resolution,
      notFound: [...resolution.notFound, ...notFound],
    });
  } finally {
    if (realmBefore !== undefined) deps.setRealm(realmBefore);
  }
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
  const baselines = ownMember<DeleteDeps['baselines']>(deps, 'baselines');
  const listKeys = ownMember<DeleteDeps['listKeys']>(deps, 'listKeys');
  const clock = ownMember<NonNullable<DeleteDeps['now']>>(deps, 'now');
  const now = (clock ?? (() => new Date()))();
  const steps = plannedSteps(request);
  const baseline = baselineOf(request.deployment, baselines);
  const reset = resetOn(request);
  const facts = resetFactsOf(request);
  // the rows are looked at only for a reset: a run without it never reads them
  const rowsBaseline = reset
    ? rowsBaselineOf(
        request.deployment,
        baseline,
        dayOf(now),
        ownMember<NonNullable<DeleteDeps['shippedRows']>>(
          deps,
          'shippedRows'
        ) ?? SHIPPED_BASELINES
      )
    : undefined;
  const rows = rowsOf(rowsBaseline, dayOf(now));
  // rows that cannot be trusted are refused before anything is written: a reset must not run on half of a baseline
  if (reset && rows.problems.length > 0) {
    printMessage(
      `The baseline of platform defaults cannot be used for --reset: ${rows.problems[0]}${rows.problems.length > 1 ? ` (and ${rows.problems.length - 1} more ${rows.problems.length === 2 ? 'problem' : 'problems'})` : ''}. Nothing was deleted.`,
      'error'
    );
    return { ok: false, steps: 0 };
  }

  // what the defaults that the run writes name is read before the first write: the delete steps keep it, and a run that
  // cannot tell what that is deletes nothing
  const readKept = ownMember<NonNullable<DeleteDeps['keptByDefaults']>>(
    deps,
    'keptByDefaults'
  );
  let keptByDefaults: KeptByDefaults | undefined;
  if (reset && readKept) {
    const found = await readKept(allResetItems(facts, rows), request.realms);
    if (Object.hasOwn(found, 'refusal')) {
      printMessage(
        `${(found as { refusal: string }).refusal} Nothing was deleted.`,
        'error'
      );
      return { ok: false, steps: 0, refused: true };
    }
    keptByDefaults = found as KeptByDefaults;
  }

  // after the refusal: the head reads the date of the baseline, which only a baseline that passed the check is sure to have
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
  // an `--include` of a step that reaches nothing says so: it deletes less than
  // it was asked for, never more
  for (const line of notReachedLines(request, steps)) printMessage(line);
  if (reset) {
    for (const line of resetHeadLines(
      request,
      steps,
      rowsBaseline,
      rowsBaseline !== baseline,
      rows,
      now
    )) {
      printMessage(line);
    }
    for (const line of keptByDefaults?.lines ?? []) printMessage(line);
  }
  for (const line of presetHeadLines(
    request,
    steps,
    reset ? allResetItems(facts, rows) : []
  )) {
    printMessage(line);
  }
  for (const line of presetOf(request) === undefined
    ? []
    : (request.preset?.resolution.warnings ?? [])) {
    printMessage(line, 'warn');
  }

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
      baselines
    );
    if (keys && keys.size > 0) refused.set(step.name, keys.size);
  }

  const run = new OperationRun({ unit: 'step', allowFailures: false });
  // whether a delete step failed or kept something: the closing sentence says what is partly done
  let stepFailed = false;
  const failStep = (name: string, reason: unknown) => {
    stepFailed = true;
    run.recordFailure(name, reason);
  };
  const realmBefore = deps.getRealm();
  // the writers of the settings types: the run's own member of the deps, else the ones that exist
  const writers =
    ownMember<NonNullable<DeleteDeps['resets']>>(deps, 'resets') ?? RESET_RUNS;
  const resetPhase: ResetPhaseDeps = {
    dryRun: request.dryRun,
    allowFailures: request.allowFailures,
    writers,
    run,
    setRealm: (realm) => deps.setRealm(realm),
  };
  /** The reset of the settings types of one place, when `--reset` is on. */
  const resetAt = async (
    phase: 'realm' | 'global',
    when: 'first' | 'last',
    realm?: string
  ) => {
    if (reset) {
      await runResetItems(
        resetItemsAt(facts, rows, phase, when, realm),
        resetPhase
      );
    }
  };
  const total = steps.length;
  const standing = standingOf(request, steps, rows);
  const scan = ownMember<NonNullable<DeleteDeps['scanEsvUses']>>(
    deps,
    'scanEsvUses'
  );
  // what the look-up will not see is said before anything is deleted, also in a run without a plan
  const said = new Set<string>();
  const notesBefore = ownMember<
    NonNullable<DeleteDeps['esvNotesBeforeDelete']>
  >(deps, 'esvNotesBeforeDelete');
  if (notesBefore && steps.some((step) => ESV_STEPS.has(step.name))) {
    for (const note of await notesBefore()) {
      said.add(note);
      printMessage(note, 'warn');
    }
  }
  // asked once, before the first step that deletes an ESV
  let spare: Promise<(candidate: { id: string }) => Spared | undefined>;
  const esvSpare = () =>
    (spare ??=
      scan === undefined
        ? Promise.resolve(undefined)
        : lookUpEsvUses(
            request,
            scan,
            standing,
            steps.some((step) => step.name === 'secrets'),
            said
          ));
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
      failStep(name, 'not run: it cannot spare the platform defaults');
      return;
    }
    if (baseline && listKeys) {
      try {
        const keys = baselineKeys(
          request.deployment,
          step.name,
          step.phase,
          baselines
        );
        const listed = await listKeys(step, realm);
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
      const kept = ESV_STEPS.has(step.name) ? await esvSpare() : undefined;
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
          // the step that resets a settings type returns it to its default as well
          deep:
            reset &&
            typeResetByStep(request.deployment, step.name, facts.include) !==
              undefined,
          leftAlone: excludedBy(request),
          filterKeeps: filterKeepsOf(request),
          presetHeld: presetHeldIn(request, realm),
          sparedIn: (type: string) =>
            spareFor(
              presetOf(request),
              type,
              realm,
              undefined,
              derivedOf(request),
              keptByDefaults?.spareOf(type, realm)
            ).spare,
          ...spareFor(
            presetOf(request),
            step.name,
            realm,
            kept,
            derivedOf(request),
            keptByDefaults?.spareOf(step.name, realm)
          ),
        })
      );
      if (result.ok && result.left === 0) {
        const key = standingKey(realm, step.name);
        standing.emptied.add(key);
        for (const id of [
          ...result.spared,
          ...result.stays,
          // what a written default names stays, so that a plan counts what it uses
          ...(keptByDefaults?.namesOf(step.name, realm) ?? []),
        ]) {
          standing.stays.add(`${key}:${id}`);
        }
      }
      if (!result.ok) failStep(name, 'see the messages above');
      else if (result.kept.length > 0) {
        failStep(name, `kept ${result.kept.join('; ')}`);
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
      failStep(name, error);
    }
  };

  try {
    const realmSteps = steps.filter((step) => step.phase === 'realm');
    for (const realm of request.realms) {
      // what was deleted before a step is what this realm's steps deleted
      const ran = new Set<string>();
      const stillThere = new Set<string>();
      await resetAt('realm', 'first', realm);
      for (const step of realmSteps) {
        await runStep(step, steps.indexOf(step), ran, stillThere, realm);
      }
      await resetAt('realm', 'last', realm);
    }
    const ranGlobal = new Set<string>();
    const stillThereGlobal = new Set<string>();
    await resetAt('global', 'first');
    const globalSteps = steps.filter(
      (candidate) => candidate.phase === 'global'
    );
    for (const step of globalSteps.filter(({ name }) => !ESV_STEPS.has(name))) {
      await runStep(step, steps.indexOf(step), ranGlobal, stillThereGlobal);
    }
    // the reset of the settings types goes before the ESVs: what a setting no longer names after it can be deleted
    await resetAt('global', 'last');
    for (const step of globalSteps.filter(({ name }) => ESV_STEPS.has(name))) {
      await runStep(step, steps.indexOf(step), ranGlobal, stillThereGlobal);
    }
  } finally {
    if (realmBefore !== undefined) deps.setRealm(realmBefore);
  }

  const skipped = skippedSteps(request.deployment, steps);
  // the steps that the run would have had without the preset
  const leftSteps = stepsFor(
    request.deployment,
    request.scope,
    includedBy(request)
  ).some((step) => excludedBy(request).has(step.name));
  const { objects, types } = presetCounts(request);
  const presetSentence =
    objects + types > 0
      ? ` The preset kept ${counted(objects, 'object')} and left ${counted(types, 'type')} alone.`
      : '';
  printMessage(
    `Summary: ${total} steps ${request.dryRun ? 'planned' : 'run'}, ${skipped} skipped (not offered here, outside the scope${leftSteps ? ', not included or left alone by the preset' : ' or not included'}).${presetSentence}`
  );
  const ok = run.finish();
  if (!ok && !request.dryRun) {
    // the values of ESV secrets are lost only when this run deleted them
    const lost = steps.some((step) => step.name === 'secrets')
      ? 'the values of ESV secrets and the secrets of OAuth2 clients and agents'
      : 'the secrets of OAuth2 clients and agents';
    printMessage(
      `${stepFailed ? 'The configuration is partly deleted.' : 'The reset is partly done.'} Run the same command again: it continues where this run stopped. \`frodo config import\` of an export taken before restores what an export holds, but not ${lost}, which an export never holds in the clear.`,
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
 * @param {'delete' | 'reset'} [run.command] the command of the line: `config delete` (the default) or `config reset`, which takes no `--reset`, `--static`, `--dynamic` or `--force`
 * @param {string} run.host the host as it was typed, or the host name
 * @param {string} run.realm the realm named after the host, if one was
 * @param {boolean} run.static `--static` was given
 * @param {boolean} run.dynamic `--dynamic` was given
 * @param {boolean} run.realmOnly `--realm-only` was given
 * @param {boolean} run.globalOnly `--global-only` was given
 * @param {boolean} run.force `--force` was given
 * @param {boolean} run.allowFailures `--allow-failures` was given
 * @param {boolean} run.reset `--reset` was given
 * @param {unknown} run.include the values of `--include`, as the option holds them: only the names that the option takes are written, each once, so that what is copied includes what the plan shows and no text of the caller reaches the line
 * @param {string} run.preset the preset of the run: the name of a built-in or the path of its file, quoted where the shell needs it. Without it the copied line would delete what the preset keeps
 * @returns {string} the command line
 */
export function rerunCommand(run: {
  command?: 'delete' | 'reset';
  host: string;
  realm?: string;
  static?: boolean;
  dynamic?: boolean;
  realmOnly?: boolean;
  globalOnly?: boolean;
  force?: boolean;
  allowFailures?: boolean;
  reset?: boolean;
  include?: unknown;
  preset?: string;
}): string {
  // own members only, read from one copy: a polluted `Object.prototype` adds no
  // word to the line that a person copies
  const {
    command,
    host,
    realm,
    static: staticOnly,
    dynamic,
    realmOnly,
    globalOnly,
    force,
    allowFailures,
    reset,
    include,
    preset,
  } = Object.assign(Object.create(null), run) as typeof run;
  const isReset = command === 'reset';
  const parsed = isReset
    ? parseResetInclude(include)
    : parseInclude(include, reset === true);
  const included = Object.hasOwn(parsed, 'include')
    ? [...(parsed as { include: ReadonlySet<string> }).include]
    : [];
  return [
    `frodo config ${isReset ? 'reset' : 'delete'} --all`,
    ...(staticOnly ? ['--static'] : []),
    ...(dynamic ? ['--dynamic'] : []),
    ...(realmOnly ? ['--realm-only'] : []),
    ...(globalOnly ? ['--global-only'] : []),
    ...(force ? ['--force'] : []),
    ...(allowFailures ? ['--allow-failures'] : []),
    ...(reset === true && !isReset ? ['--reset'] : []),
    ...included.flatMap((name) => ['--include', name]),
    ...(typeof preset === 'string'
      ? ['--preset', quoteForCommandLine(preset)]
      : []),
    '--yes',
    host,
    ...(realm ? [realm] : []),
  ].join(' ');
}
