import {
  BASELINES,
  type Baseline,
  type BaselineDeployment,
} from './configDeleteBaseline';
import type { DeleteScope } from './ConfigDeleteScope';

/**
 * The steps of `frodo config delete`, in the order they run: what names an
 * object is deleted before that object (holders before targets), the realms
 * first and then the configuration of the tenant, and the environment secrets
 * and variables last. The table says nothing about HOW a step deletes: that is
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
  /** The name of the type in `config pull all` (`deploymentMapAll`); `telemetry` has none there. */
  name: string;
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
    name: 'schedules',
    label: 'schedules',
    phase: 'global',
    category: 'static',
    deployments: CLOUD_FORGEOPS,
    composes: 'idm schedule delete -a',
    never: ['the settings of the scheduler'],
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
    never: ['the CORS service entry', 'the IDM CORS filter'],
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
 * The types of `config pull all` that the whole-configuration delete does not
 * delete, and why. A type that is in neither this list, the steps nor
 * {@link PLANNED_STEPS} fails the coverage test: a new type has to be
 * classified before it ships.
 */
export const OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  'access-config': 'a settings object: it has no delete command',
  audit: 'a settings object: it has no delete command',
  authn: 'a settings object: it has no delete command',
  'config-metadata': 'a settings object: it has no delete command',
  'cookie-domains': 'a settings object: it has no delete command',
  csp: 'a settings object: it has no delete command',
  'email-provider': 'a settings object: it has no delete command',
  'idm-authentication': 'a settings object: it has no delete command',
  kba: 'a settings object: it has no delete command',
  'org-privileges': 'a settings object: it has no delete command',
  'password-policy': 'a settings object: it has no delete command',
  'ui-config': 'a settings object: it has no delete command',
  'service-objects': 'data, not configuration',
  raw: 'any API path as it is: data and paths, not a type',
  'managed-objects':
    'managed object types hold the users: not covered until a baseline of the shipped types exists',
};

/**
 * The types that have a delete command of their own group but no step in this
 * version: the whole-configuration delete leaves them alone and says so in its
 * plan. Each moves to the steps when it gets one.
 */
export const PLANNED_STEPS: Readonly<Record<string, string>> = {
  'authz-policies':
    'policies, policy sets and resource types: delete them with frodo authz policy|set|type delete',
  'oauth2-agents':
    'OAuth2 clients, agents and AI agents: delete them with frodo oauth client delete, frodo agent delete and frodo aiagent delete',
  saml: 'SAML providers: delete them with frodo saml delete',
  'internal-roles': 'internal roles: delete them with frodo role delete',
  'remote-proxies':
    'remote proxies: delete them with frodo idm remote-proxy delete',
  'iga-workflows': 'IGA workflows: delete them with frodo iga workflow delete',
};

/** The steps that a run covers, in the order they run. */
export function stepsFor(
  deployment: Deployment,
  scope: DeleteScope
): DeleteStep[] {
  return (deploymentMapDelete[deployment] ?? []).filter(
    (step) =>
      (step.category === 'static'
        ? scope.includeStatic
        : scope.includeDynamic) &&
      (step.phase === 'realm' ? scope.includeRealms : scope.includeGlobal)
  );
}

/** Which keys of a baseline a step asks for: the objects of a realm or the global ones. */
export type RealmKind = 'realm' | 'global';

/**
 * The keys of the platform defaults of one step, from the baseline of the
 * deployment type.
 * @param {string} deployment the deployment type
 * @param {string} step the name of the step
 * @param {RealmKind} realmKind whether the objects belong to a realm or to the tenant
 * @param {Partial<Record<Deployment, Baseline>>} data the baselines. Default: the ones that were harvested
 * @returns {Set<string> | undefined} the keys, an empty set for a step that the baseline has nothing for, and undefined if there is no baseline for the deployment type
 */
export function baselineKeys(
  deployment: string,
  step: string,
  realmKind: RealmKind,
  data: Partial<Record<Deployment, Baseline>> = BASELINES
): Set<string> | undefined {
  const baseline = data[deployment as Deployment];
  if (!baseline) return undefined;
  return new Set(baseline.lists[step]?.[realmKind] ?? []);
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
  return data[deployment as Deployment];
}
