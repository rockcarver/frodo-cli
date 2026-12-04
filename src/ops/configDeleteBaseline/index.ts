/**
 * The baseline of platform defaults that `frodo config delete` reads: for each
 * deployment type, the keys (ids or names, never content) of the objects that a
 * fresh tenant ships, step by step. An object whose key is in the baseline is a
 * platform default and is never deleted; an object that is not in it is the
 * customer's and is deleted.
 *
 * There is no baseline yet. A deployment type that has no entry here has no
 * baseline, and the run says so loudly: the list of what is protected is then
 * incomplete. A harvest adds one entry per deployment type, with the data files
 * next to this one.
 */

/** The deployment types a baseline can be harvested for. */
export type BaselineDeployment = 'cloud' | 'forgeops' | 'classic';

/** The keys of one step: the objects of a realm and the global ones. */
export type BaselineStepKeys = {
  realm?: string[];
  global?: string[];
};

/** What the harvest records about itself. */
export type BaselineManifest = {
  /** The day of the harvest, as `YYYY-MM-DD`. */
  harvestedOn: string;
};

/** The baseline of one deployment type. */
export type Baseline = {
  manifest: BaselineManifest;
  /** The keys by step name (the names of `deploymentMapAll`). */
  lists: Record<string, BaselineStepKeys>;
};

/** The baselines that exist, by deployment type. Empty until a harvest adds one. */
export const BASELINES: Partial<Record<BaselineDeployment, Baseline>> = {};
