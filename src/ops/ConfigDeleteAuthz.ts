import { frodo } from '@rockcarver/frodo-lib';
import type { KeepRule } from '../utils/operation/KeptItems';
import { printMessage } from '../utils/terminal/Console';
import {
  selectPlanDelete,
  type DeleteCandidate,
  type StepOutcome,
} from './ConfigDeleteSelect';

/**
 * The authorization step of `frodo config delete`: the policies, the policy sets
 * and the resource types of a realm, in that order. A policy names the policy
 * set it belongs to and the resource type it protects, and a policy set names
 * the resource types it offers, so a holder is deleted before the object it
 * names. Each of the three is its own select-plan-delete; a later one is not
 * started when an earlier one left an object behind, because that object would
 * still name what the later one deletes. That is a refusal and not a failed
 * delete: the exit code is 1 and `allowFailures` does not forgive it.
 *
 * The library lists neither the delegation policy set nor the delegation
 * resource type, so they are never deleted.
 */

/** The library values, read when a function runs and not at module level. */
const authz = () => frodo.authz;

/**
 * The policies of the realm as candidates: every one is deleted.
 * @param {{ _id?: string }[]} policies the policies the realm holds
 * @returns {DeleteCandidate[]} the candidates
 */
export function policyCandidates(
  policies: { _id?: string }[]
): DeleteCandidate[] {
  return policies.map((policy) => ({ id: policy._id as string }));
}

/**
 * The policy sets of the realm as candidates: every one is deleted.
 * @param {{ name?: string }[]} sets the policy sets the realm holds
 * @returns {DeleteCandidate[]} the candidates
 */
export function policySetCandidates(
  sets: { name?: string }[]
): DeleteCandidate[] {
  return sets.map((set) => ({ id: set.name as string }));
}

/**
 * The resource types of the realm as candidates: deleted by their uuid, named
 * by their name.
 * @param {{ uuid?: string; name?: string }[]} types the resource types the realm holds
 * @returns {DeleteCandidate[]} the candidates
 */
export function resourceTypeCandidates(
  types: { uuid?: string; name?: string }[]
): DeleteCandidate[] {
  return types.map((type) => ({
    id: type.uuid as string,
    label: type.name ? `${type.name} (${type.uuid})` : type.uuid,
  }));
}

/**
 * Deletes, or plans to delete, the policies, policy sets and resource types of
 * one realm. The realm is the active realm of the state.
 * @param {object} run what to do
 * @param {string} run.realm the realm
 * @param {boolean} run.dryRun true to say what would be deleted and delete nothing
 * @param {boolean} run.allowFailures true to forgive a failed delete
 * @param {KeepRule} [run.keep] why an object is kept (a preset): it is named and not deleted
 * @returns {Promise<StepOutcome>} whether it went well, and what was left because an earlier object was left
 */
export async function deleteAuthzOfRealm({
  realm,
  dryRun,
  allowFailures,
  keep,
}: {
  realm: string;
  dryRun: boolean;
  allowFailures: boolean;
  keep?: KeepRule;
}): Promise<StepOutcome> {
  const operations = [
    {
      noun: 'policy',
      nouns: 'policies',
      list: async () => policyCandidates(await authz().policy.readPolicies()),
      remove: (candidate: DeleteCandidate) =>
        authz().policy.deletePolicy(candidate.id),
    },
    {
      noun: 'policy set',
      nouns: 'policy sets',
      list: async () =>
        policySetCandidates(await authz().policySet.readPolicySets()),
      remove: (candidate: DeleteCandidate) =>
        authz().policySet.deletePolicySet(candidate.id),
    },
    {
      noun: 'resource type',
      nouns: 'resource types',
      list: async () =>
        resourceTypeCandidates(await authz().resourceType.readResourceTypes()),
      remove: (candidate: DeleteCandidate) =>
        authz().resourceType.deleteResourceType(candidate.id),
    },
  ];
  let ok = true;
  let left = 0;
  for (let index = 0; index < operations.length; index++) {
    const { noun, nouns, list, remove } = operations[index];
    const outcome = await selectPlanDelete({
      noun,
      nouns,
      realm,
      list: async () =>
        (await list()).map((candidate) => ({
          ...candidate,
          keep: keep?.(candidate.id, candidate.label?.replace(/ \(.*\)$/s, '')),
        })),
      remove,
      dryRun,
      allowFailures,
    });
    ok = ok && outcome.ok;
    left += outcome.left;
    // a failure that was forgiven still left an object that names the next type
    if (!outcome.ok || outcome.left > 0) {
      const rest = operations
        .slice(index + 1)
        .map((operation) => operation.nouns);
      if (rest.length === 0) return { ok, kept: [], left, spared: [] };
      printMessage(
        `Not deleting the ${rest.join(' and ')} of realm '${realm}': ${nouns} that name them are still there.`,
        'error'
      );
      return {
        ok,
        kept: [`${rest.join(' and ')} of realm '${realm}'`],
        left,
        spared: [],
      };
    }
  }
  return { ok, kept: [], left, spared: [] };
}
