import {
  BASELINES,
  type Baseline,
  type BaselineDeployment,
} from './configDeleteBaseline';
import type { DeleteScope } from './ConfigDeleteScope';

/**
 * The steps of `frodo config delete`, in the order they run: what names an
 * object is deleted before that object (holders before targets), the realms
 * first and then the configuration of the tenant, and the environment variables
 * and secrets last (the secrets, like the log exporters, only when they are
 * included). The table says nothing about HOW a step deletes: that is
 * `ConfigDeleteStepRuns.ts`, which composes the regular delete command of the
 * type. This file imports no library code, so a test can read the whole table.
 */

/** The deployment types, as the library names them. */
export type Deployment = BaselineDeployment;

/** Whether a step acts in a realm or on the configuration of the tenant. */
export type StepPhase = 'realm' | 'global';

/**
 * `static` is what an environment promotion carries, `dynamic` the rest: the
 * split of `config export --static|--dynamic`.
 */
export type StepCategory = 'static' | 'dynamic';

export type DeleteStep = {
  /** The name of the step: the name of the type in `config pull all` (`deploymentMapAll`) unless `pulledAs` says otherwise; `telemetry` has none there. */
  name: string;
  /** The name of the type in `config pull all` when it differs from the name of the step (one type that the delete has two steps for), or the names of the types when the step deletes more than one (the agents step also deletes the AI agents, a type of its own in `config pull all`). */
  pulledAs?: string | string[];
  /** The plural noun the plan and the summary use. */
  label: string;
  phase: StepPhase;
  category: StepCategory;
  /** The deployment types the step is offered on (`deploymentMapAll` has the type there). */
  deployments: Deployment[];
  /** The regular command whose delete of everything the step runs, as the words after `frodo`. */
  composes: string;
  /** What the step leaves alone, in the words of the "Never touched" line of the plan. */
  never: string[];
  /** What the step leaves alone only without `--reset`: with it the run returns that to its default, so the line does not list it. */
  neverUnlessReset?: string[];
  /** What the step leaves alone only where the tenant has or may have Identity Governance, so that the line lists it only there. */
  neverWithIga?: string[];
  /**
   * True if the step can spare the objects of the baseline of platform defaults.
   * A step that deletes through the regular `-a` of its type cannot, so it is
   * not run once a baseline protects something of its type (see the runner).
   */
  sparesBaseline: boolean;
};

const ALL: Deployment[] = ['cloud', 'forgeops', 'classic'];
const CLOUD_FORGEOPS: Deployment[] = ['cloud', 'forgeops'];
const CLOUD: Deployment[] = ['cloud'];

/** What the steps of schedules, email templates and endpoints leave of Identity Governance: the line says it once for the three. */
const IGA_BUILT_INS =
  'the endpoints, schedules and email templates of Identity Governance';

/** The steps of this version, in the order they run. */
export const DELETE_STEPS: readonly DeleteStep[] = [
  {
    name: 'apps',
    label: 'applications',
    phase: 'realm',
    category: 'dynamic',
    deployments: CLOUD_FORGEOPS,
    composes: 'app delete -a',
    never: ['objects that another application names'],
    sparesBaseline: false,
  },
  {
    name: 'authz-policies',
    label: 'policies, policy sets and resource types',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes:
      'authz policy delete -a, authz set delete -a, authz type delete -a',
    never: ['the delegation policy set and resource type'],
    sparesBaseline: false,
  },
  {
    name: 'oauth-clients',
    pulledAs: 'oauth2-agents',
    label: 'OAuth2 clients',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'oauth client delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'agents',
    pulledAs: ['oauth2-agents', 'aiagents'],
    label: 'agents and AI agents',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'agent delete -a, aiagent delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'saml',
    label: 'SAML providers and circles of trust',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'saml delete -a, saml cot delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'oauth-cimd-profiles',
    label: 'CIMD profiles',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'oauth cimd delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'oauth-issuers',
    label: 'trusted JWT issuers',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'oauth issuer delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'oauth-software-publishers',
    label: 'software publishers',
    phase: 'realm',
    category: 'dynamic',
    deployments: ALL,
    composes: 'oauth publisher delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'themes',
    label: 'themes',
    phase: 'realm',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'theme delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'services',
    label: 'services',
    phase: 'realm',
    category: 'static',
    deployments: ALL,
    composes: 'service delete -a',
    never: ['DataStoreService', 'global services'],
    sparesBaseline: false,
  },
  {
    name: 'journeys',
    label: 'journeys',
    phase: 'realm',
    category: 'static',
    deployments: ALL,
    composes: 'journey delete -a',
    never: ['journeys that an object outside the run names'],
    sparesBaseline: false,
  },
  {
    name: 'scripts',
    label: 'scripts',
    phase: 'realm',
    category: 'static',
    deployments: ALL,
    composes: 'script delete -a',
    never: ['default scripts'],
    // the platform flags its own scripts: the regular command spares them
    sparesBaseline: true,
  },
  {
    name: 'secretstore-mappings',
    label: 'secret store mappings',
    phase: 'realm',
    category: 'static',
    deployments: CLOUD,
    composes: 'secretstore mapping delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'iga-workflows',
    label: 'IGA workflows',
    phase: 'global',
    category: 'dynamic',
    deployments: CLOUD,
    composes: 'iga workflow delete -a',
    never: ['read-only workflows'],
    sparesBaseline: false,
  },
  {
    name: 'schedules',
    label: 'schedules',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'idm schedule delete -a',
    never: ['the settings of the scheduler'],
    neverWithIga: [IGA_BUILT_INS],
    sparesBaseline: false,
  },
  {
    name: 'connector-mappings',
    label: 'connector mappings',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'mapping delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'connectors',
    label: 'connectors',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'connector delete -a',
    never: ['the connector server configuration'],
    sparesBaseline: false,
  },
  {
    name: 'connector-servers',
    label: 'connector servers',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'connector server delete -a',
    never: ['the connector info provider entity itself'],
    sparesBaseline: false,
  },
  {
    name: 'remote-proxies',
    label: 'remote proxies',
    phase: 'global',
    category: 'static',
    deployments: CLOUD,
    composes: 'idm remote-proxy delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'nodes',
    label: 'custom nodes',
    phase: 'global',
    category: 'static',
    deployments: ALL,
    composes: 'node delete -a',
    never: ['built-in nodes'],
    sparesBaseline: false,
  },
  {
    name: 'email-templates',
    label: 'email templates',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'email template delete -a',
    never: [],
    neverWithIga: [IGA_BUILT_INS],
    sparesBaseline: false,
  },
  {
    name: 'endpoints',
    label: 'endpoints',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'idm endpoint delete -a',
    never: ['endpoints that run a script file'],
    neverWithIga: [IGA_BUILT_INS],
    sparesBaseline: false,
  },
  {
    name: 'locales',
    label: 'locales',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'idm locale delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'terms-and-conditions',
    label: 'terms and conditions',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'idm terms-and-conditions delete -a',
    never: ['the terms entity and its active version'],
    sparesBaseline: false,
  },
  {
    name: 'cors',
    label: 'CORS configurations',
    phase: 'global',
    category: 'static',
    deployments: ALL,
    composes: 'service cors delete -a',
    never: ['the CORS service entry'],
    neverUnlessReset: ['the IDM CORS filter'],
    sparesBaseline: false,
  },
  {
    name: 'telemetry',
    label: 'log exporters',
    phase: 'global',
    category: 'dynamic',
    deployments: CLOUD,
    composes: 'log exporter delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'internal-roles',
    label: 'internal roles',
    phase: 'global',
    category: 'dynamic',
    deployments: CLOUD_FORGEOPS,
    // the step checks every listed id first (a role whose id is not a plain name is one failed item, in the plan as in
    // the run) and then calls the delete of all roles that `role delete -a` runs, `deleteRoles`, for the others
    composes: 'role delete -a',
    never: ['internal system roles'],
    sparesBaseline: false,
  },
  {
    name: 'variables',
    label: 'environment variables',
    phase: 'global',
    category: 'dynamic',
    deployments: CLOUD,
    composes: 'esv variable delete -a',
    never: [],
    sparesBaseline: false,
  },
  {
    name: 'secrets',
    label: 'environment secrets',
    phase: 'global',
    category: 'dynamic',
    deployments: CLOUD,
    composes: 'esv secret delete -a',
    never: [],
    sparesBaseline: false,
  },
];

/**
 * The steps by deployment type, in the order they run (the shape of
 * `deploymentMapAll`, which lists what `config pull all` pulls).
 */
export const deploymentMapDelete: Record<Deployment, DeleteStep[]> = {
  cloud: DELETE_STEPS.filter((step) => step.deployments.includes('cloud')),
  forgeops: DELETE_STEPS.filter((step) =>
    step.deployments.includes('forgeops')
  ),
  classic: DELETE_STEPS.filter((step) => step.deployments.includes('classic')),
};

/**
 * What a settings type is, as the reasons below say it (the table is `ConfigDeleteReset.ts`, which a test checks
 * these words against): one object that every tenant holds, which no delete removes. A reset returns it to its
 * default, never removes it.
 */
const SETTINGS_SAFE =
  'a settings object: `--reset` returns it to its default, it is never removed';
const SETTINGS_GUARDED =
  'a settings object: `--reset` with `--include` of its name returns it to its default, it is never removed';
const SETTINGS_WITHOUT_DEFAULT =
  'a settings object that is never removed: no verified default is known, so `--reset` keeps it as it is';

/**
 * The types of `config pull all` that the whole-configuration delete does not
 * delete, and why. A type that is neither in this list nor a step fails the
 * coverage test: a new type has to be classified before it ships.
 */
export const OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  'access-config': SETTINGS_GUARDED,
  audit: SETTINGS_GUARDED,
  authn: SETTINGS_GUARDED,
  'config-metadata': SETTINGS_WITHOUT_DEFAULT,
  'cookie-domains': SETTINGS_GUARDED,
  csp: SETTINGS_GUARDED,
  'email-provider': SETTINGS_GUARDED,
  'idm-authentication': SETTINGS_GUARDED,
  kba: SETTINGS_SAFE,
  'org-privileges': SETTINGS_GUARDED,
  'password-policy': SETTINGS_GUARDED,
  'ui-config': SETTINGS_SAFE,
  'service-objects': 'data, not configuration',
  raw: 'any API path as it is: data and paths, not a type',
  'managed-objects':
    'managed object types hold the users: not covered until a baseline of the shipped types exists',
};

/**
 * The steps that run only when their name is included (`--include <name>`): the
 * values of the ESV secrets are deleted by the step `secrets`, and by it alone,
 * because they cannot be restored; the log exporters by the step `telemetry`,
 * because a tenant that is emptied to be used again stays connected to where its
 * logs are kept. A step that is not named here runs whenever the scope covers it.
 */
export const STEPS_THAT_NEED_THEIR_NAME: ReadonlySet<string> = new Set([
  'secrets',
  'telemetry',
]);

/**
 * The steps that delete environment variables and secrets (ESVs): they run after everything else, the reset of the
 * settings types included, because they keep what is still used by then.
 */
export const ESV_STEPS: ReadonlySet<string> = new Set(['variables', 'secrets']);

/**
 * The steps that a run covers, in the order they run.
 * @param {Deployment} deployment the deployment type
 * @param {DeleteScope} scope what the scope words select
 * @param {ReadonlySet<string>} include the names that were included (`--include`); without it the run leaves out every step that needs its name, which deletes less
 * @param {ReadonlySet<string>} exclude the types that a preset leaves alone: their steps are not run
 * @returns {DeleteStep[]} the steps
 */
export function stepsFor(
  deployment: Deployment,
  scope: DeleteScope,
  include: ReadonlySet<string> = new Set<string>(),
  exclude: ReadonlySet<string> = new Set<string>()
): DeleteStep[] {
  const steps = Object.hasOwn(deploymentMapDelete, deployment)
    ? deploymentMapDelete[deployment]
    : [];
  return steps.filter(
    (step) =>
      (step.category === 'static'
        ? scope.includeStatic
        : scope.includeDynamic) &&
      (step.phase === 'realm' ? scope.includeRealms : scope.includeGlobal) &&
      (!STEPS_THAT_NEED_THEIR_NAME.has(step.name) || include.has(step.name)) &&
      !exclude.has(step.name)
  );
}

/**
 * The keys of the platform defaults of one step, from the baseline of the
 * deployment type.
 * @param {string} deployment the deployment type
 * @param {string} step the name of the step
 * @param {StepPhase} phase whether the objects belong to a realm or to the tenant
 * @param {Partial<Record<Deployment, Baseline>>} data the baselines. Default: the ones that were harvested
 * @returns {Set<string> | undefined} the keys, an empty set for a step that the baseline has nothing for, and undefined if there is no baseline for the deployment type
 */
export function baselineKeys(
  deployment: string,
  step: string,
  phase: StepPhase,
  data: Partial<Record<Deployment, Baseline>> = BASELINES
): Set<string> | undefined {
  const baseline = Object.hasOwn(data, deployment)
    ? data[deployment as Deployment]
    : undefined;
  if (!baseline) return undefined;
  return new Set(baseline.lists[step]?.[phase] ?? []);
}

/**
 * The baseline of a deployment type, for its age and the day it was harvested.
 * @param {string} deployment the deployment type
 * @param {Partial<Record<Deployment, Baseline>>} data the baselines. Default: the ones that were harvested
 * @returns {Baseline | undefined} the baseline, or undefined if there is none
 */
export function baselineOf(
  deployment: string,
  data: Partial<Record<Deployment, Baseline>> = BASELINES
): Baseline | undefined {
  // an own member only: a polluted `Object.prototype` has no baseline
  return Object.hasOwn(data, deployment)
    ? data[deployment as Deployment]
    : undefined;
}
