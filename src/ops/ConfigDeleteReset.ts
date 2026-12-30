import type { Deployment } from './ConfigDeleteSteps';

/**
 * The settings types that `frodo config delete --all --reset` returns to their default (the table), next to the
 * steps that delete (`ConfigDeleteSteps.ts`). A settings type is never removed: it is one object that every tenant
 * holds, so the whole-configuration run has nothing to delete of it and returns it to its default instead. The table
 * says WHICH types, in which scope, whether the run needs a second word from the person (`guarded`) and where the
 * default comes from. It says nothing about HOW a type is reset: that is a writer per type (`ConfigDeleteResetRuns.ts`).
 * It is a table in code on purpose: whether a type is guarded is a decision that a refresh of the data (a new baseline)
 * must not be able to flip, and a test pins it. This file imports no library code, so a test can read the whole table.
 */

/**
 * One settings type.
 *
 * `guarded` is for the types whose default comes from a baseline row (or a step) and that are reset only when the run
 * also names them (`--include <type>`); the others are safe and a reset alone returns them. The flag has no meaning
 * for a type with source `none`: that type is never reset.
 */
export type ResetStep = {
  /** The name of the type in `config pull all` (`deploymentMapAll`). */
  type: string;
  /** Whether the object belongs to a realm or to the tenant. */
  scope: 'realm' | 'global';
  /** True if a reset alone does not return the type: the run must name it as well. */
  guarded: boolean;
  /** The deployment types where the type is reset (`deploymentMapAll` has the type there). */
  deployments: readonly Deployment[];
  /**
   * Where the default of the type comes from: `row` is a row of the baseline, `step` is the step of
   * `config delete` that resets it as a part of its work (named in `step`), `none` is a type for which no default
   * is known (the reason is in `reason`).
   */
  source: 'row' | 'step' | 'none';
  /** For source `step`: the name of the step of `config delete`. */
  step?: string;
  /** For source `none`: why there is no default, as a short fixed text. */
  reason?: string;
  /**
   * When the reset runs relative to the delete steps of its phase (the steps of a realm for a realm type, the steps of
   * the tenant for a global type): `first` is before them, `last` after them, the safe types before the guarded ones.
   * Only `authn` is `first`: the default authentication settings of a realm may name journeys, so the realm is
   * reset before its journeys are deleted. A type reset by its step (source `step`) runs where that step runs.
   */
  runs: 'first' | 'last';
};

/** One frozen list for all entries: a table that is frozen must not hand out a list that can be changed. */
const CLOUD: readonly Deployment[] = Object.freeze(['cloud'] as Deployment[]);

/** The settings types, by name. A reset is for Cloud only for now. */
const RESET_STEPS: readonly ResetStep[] = Object.freeze(
  [
    // the safe types: a reset alone returns them
    {
      type: 'cors',
      scope: 'global',
      guarded: false,
      deployments: CLOUD,
      runs: 'last',
      source: 'step',
      step: 'cors',
    },
    {
      type: 'kba',
      scope: 'global',
      guarded: false,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'ui-config',
      scope: 'global',
      guarded: false,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    // the guarded types: a reset returns them only when the run names them as well. The content security policy and the
    // password policy are among them because a reset of either can leave a tenant less protected than it was
    {
      type: 'access-config',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'audit',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'authn',
      scope: 'realm',
      guarded: true,
      deployments: CLOUD,
      runs: 'first',
      source: 'row',
    },
    {
      type: 'cookie-domains',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'csp',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'email-provider',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'idm-authentication',
      scope: 'global',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'org-privileges',
      scope: 'realm',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    {
      type: 'password-policy',
      scope: 'realm',
      guarded: true,
      deployments: CLOUD,
      runs: 'last',
      source: 'row',
    },
    // a type that no default is known for: it stays as it is
    {
      type: 'config-metadata',
      scope: 'global',
      guarded: false,
      deployments: CLOUD,
      runs: 'last',
      source: 'none',
      reason: 'no verified default: kept',
    },
  ].map((entry) => Object.freeze(entry) as ResetStep)
);

/**
 * The settings types by deployment type, in the shape of `deploymentMapAll` and `deploymentMapDelete`. Only Cloud has
 * entries for now. The map has no prototype, so a deployment type that is not one (`__proto__`, `constructor`) finds nothing.
 */
export const deploymentMapReset: Readonly<
  Record<Deployment, readonly ResetStep[]>
> = Object.freeze(
  Object.assign(Object.create(null), {
    cloud: Object.freeze(
      RESET_STEPS.filter((entry) => entry.deployments.includes('cloud'))
    ),
    forgeops: Object.freeze(
      RESET_STEPS.filter((entry) => entry.deployments.includes('forgeops'))
    ),
    classic: Object.freeze(
      RESET_STEPS.filter((entry) => entry.deployments.includes('classic'))
    ),
  })
);
