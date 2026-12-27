import { frodo, state } from '@rockcarver/frodo-lib';
import type { KeepRule } from '../utils/operation/KeptItems';
import { printMessage } from '../utils/terminal/Console';
import {
  selectPlanDelete,
  type DeleteCandidate,
  type StepOutcome,
} from './ConfigDeleteSelect';

/**
 * The steps of `frodo config delete` for two types of the tenant that have no
 * regular delete with a plan of their own: the workflows of an Identity
 * Governance tenant and the remote proxies of IDM. Each is a select-plan-delete
 * (see `ConfigDeleteSelect.ts`).
 */

/** A workflow as the tenant lists it: the draft and the published version of one id are two. */
export type WorkflowItem = { id: string; status: 'draft' | 'published' };

/**
 * The workflows of the tenant as candidates. A read-only workflow is one that
 * the platform ships, and it is kept. The draft and the published version of
 * one id are two candidates, named with their status, and each is deleted as
 * what it is.
 * @param {{ id: string; status: 'draft' | 'published'; mutable?: boolean }[]} workflows the workflows the tenant lists
 * @returns {DeleteCandidate<WorkflowItem>[]} the candidates
 */
export function workflowCandidates(
  workflows: {
    id: string;
    status: 'draft' | 'published';
    mutable?: boolean;
  }[]
): DeleteCandidate<WorkflowItem>[] {
  return workflows.map((workflow) => ({
    id: workflow.id,
    label: `${workflow.id} (${workflow.status})`,
    keep: workflow.mutable ? undefined : 'it is read-only',
    item: { id: workflow.id, status: workflow.status },
  }));
}

/**
 * Deletes, or plans to delete, the workflows of an IGA tenant. A tenant that has
 * no IGA has none: that is said in one plain line and is no failure.
 * @param {object} run what to do
 * @param {boolean} run.dryRun true to say what would be deleted and delete nothing
 * @param {boolean} run.allowFailures true to forgive a failed delete
 * @returns {Promise<StepOutcome>} whether it went well
 */
export async function deleteIgaWorkflows({
  dryRun,
  allowFailures,
  keep,
}: {
  dryRun: boolean;
  allowFailures: boolean;
  keep?: KeepRule;
}): Promise<StepOutcome> {
  if (!state.getIsIGA()) {
    printMessage('Skipped: this tenant has no IGA, so it has no workflows.');
    return { ok: true, kept: [], left: 0, spared: [] };
  }
  const outcome = await selectPlanDelete<WorkflowItem>({
    noun: 'workflow',
    nouns: 'workflows',
    list: async () =>
      workflowCandidates(await frodo.cloud.iga.workflow.readWorkflows()).map(
        (candidate) => ({
          ...candidate,
          keep: candidate.keep ?? keep?.(candidate.id),
        })
      ),
    remove: ({ item }) =>
      // not forced: a workflow that a request type names is refused and is one failed item
      item?.status === 'published'
        ? frodo.cloud.iga.workflow.deletePublishedWorkflow(item.id, {
            force: false,
          })
        : frodo.cloud.iga.workflow.deleteDraftWorkflow(item?.id as string, {
            force: false,
          }),
    dryRun,
    allowFailures,
  });
  return { ok: outcome.ok, kept: [], left: outcome.left, spared: [] };
}

/**
 * The remote proxies of the tenant as candidates, by name. Every one is a
 * candidate, also one whose name IDM cannot address (IDM keeps entities with
 * names that it cannot read back or delete again): the delete of such a name is
 * refused, and it is one failed item, as it is for `frodo idm remote-proxy
 * delete -a`. The whole configuration is not deleted with exit code 0 while a
 * proxy is left that the regular command would have reported. A name that is
 * not a plain name is refused by the step before any request is sent.
 * @param {{ _id?: string }[]} proxies the remote proxies the tenant holds
 * @param {string} prefix the prefix of the id of a remote proxy, up to and including the slash
 * @returns {DeleteCandidate[]} the candidates, in the order of the names
 */
export function remoteProxyCandidates(
  proxies: { _id?: string }[],
  prefix: string
): DeleteCandidate[] {
  return (
    proxies
      // an id that is no text is passed on as it is: the step refuses it as a failed item, and it ends no read
      .map((proxy) =>
        typeof proxy._id === 'string'
          ? proxy._id.replace(prefix, '')
          : (proxy._id as string)
      )
      .sort((a, b) => String(a).localeCompare(String(b)))
      .map((name) => ({ id: name }))
  );
}

/**
 * Deletes, or plans to delete, the remote proxies of the tenant. A plan cannot
 * know that IDM will refuse a name that is a plain name, so it lists it like any
 * other; a run reports it as a failed delete (exit code 1, forgiven by
 * `--allow-failures` as any failed delete is). A name that is not a plain name is
 * refused in the plan and in the run alike, and no request is sent for it.
 * @param {object} run what to do
 * @param {boolean} run.dryRun true to say what would be deleted and delete nothing
 * @param {boolean} run.allowFailures true to forgive a failed delete
 * @returns {Promise<StepOutcome>} whether it went well
 */
export async function deleteRemoteProxiesOfTenant({
  dryRun,
  allowFailures,
  keep,
}: {
  dryRun: boolean;
  allowFailures: boolean;
  keep?: KeepRule;
}): Promise<StepOutcome> {
  const outcome = await selectPlanDelete({
    noun: 'remote proxy',
    nouns: 'remote proxies',
    list: async () => {
      const proxy = frodo.idm.remoteProxy;
      return remoteProxyCandidates(
        await proxy.readRemoteProxies(),
        `${proxy.REMOTE_PROXY_TYPE}/`
      ).map((candidate) => ({ ...candidate, keep: keep?.(candidate.id) }));
    },
    remove: (candidate) =>
      frodo.idm.remoteProxy.deleteRemoteProxy(candidate.id),
    dryRun,
    allowFailures,
  });
  return { ok: outcome.ok, kept: [], left: outcome.left, spared: [] };
}
