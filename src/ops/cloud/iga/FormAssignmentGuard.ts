import {
  frodo,
  state,
  type WorkflowExportInterface,
} from '@rockcarver/frodo-lib';
import { confirmBulkDelete } from '../../../utils/BulkDeleteGuard';
import { printable } from '../../../utils/PlainName';
import { printError, printMessage } from '../../../utils/terminal/Console';
import type { ReplacementGuard } from '../../ReplacementGuard';

/**
 * The import of workflows ends with a cleanup of the library: every assignment of a request form to a node of a workflow
 * that the tenant no longer has, or to a node that neither its draft nor its published version has, is removed. An import
 * is therefore a command that can delete more than the one object it names
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first), and the command says which assignments that will
 * be, before it writes anything. It works them out by the rules of the library's cleanup, which
 * test/unit/FormAssignmentGuardFakeTenant.test.js holds it against.
 */

/** What one import of workflows writes: its data, and the workflow that the import and its cleanup are limited to. */
export type WorkflowImport = {
  data: WorkflowExportInterface;
  workflowId?: string;
};

/** One version of a workflow, as an export holds it. */
type Version = NonNullable<
  WorkflowExportInterface['workflow'][string]['draft']
>;

/** A request form assignment to a node of a workflow. */
type Assignment = { form: string; objectId: string };

/** The versions of a workflow of the tenant. */
type Group = { draft?: Version; published?: Version };

/**
 * The assignments of request forms to nodes of workflows that the cleanup looks at.
 * @param {string | undefined} workflowId the workflow that the import is limited to
 * @returns {Promise<Assignment[]>} the assignments
 * @throws {Error} if the forms or their assignments cannot be read
 */
async function assignmentsToWorkflows(
  workflowId?: string
): Promise<Assignment[]> {
  const found: Assignment[] = [];
  for (const form of await frodo.cloud.iga.requestForm.readRequestForms()) {
    const exported = await frodo.cloud.iga.requestForm.exportRequestForm(
      form.id,
      { deps: false, useStringArrays: false }
    );
    for (const { objectId } of exported.requestForm[form.id]?.assignments ??
      []) {
      const [kind, id] = objectId.split('/');
      if (
        !objectId.startsWith('workflow') ||
        (workflowId && (kind !== 'workflow' || id !== workflowId))
      ) {
        continue;
      }
      found.push({ form: form.name ?? form.id, objectId });
    }
  }
  return found;
}

/**
 * The workflows of the tenant as the cleanup sees them: without a named workflow, the ones that cannot be changed are not
 * among them.
 * @param {string | undefined} workflowId the workflow that the import is limited to
 * @returns {Promise<Map<string, Group>>} the draft and the published version of each workflow, by id
 * @throws {Error} if the workflows cannot be read
 */
async function workflowsOfTenant(
  workflowId?: string
): Promise<Map<string, Group>> {
  const groups = new Map<string, Group>();
  for (const workflow of await frodo.cloud.iga.workflow.readWorkflows()) {
    if (workflowId ? workflow.id !== workflowId : !workflow.mutable) continue;
    groups.set(workflow.id, {
      ...groups.get(workflow.id),
      [workflow.status]: workflow,
    });
  }
  return groups;
}

/**
 * Puts the versions of one import into the workflows of the tenant, as the import writes them.
 * @param {Map<string, Group>} groups the workflows of the tenant, which are changed
 * @param {WorkflowImport} written what the import writes
 */
function apply(
  groups: Map<string, Group>,
  { data, workflowId }: WorkflowImport
): void {
  const before = new Map(groups);
  for (const { draft, published } of Object.values(data.workflow ?? {})) {
    const versions = [draft, published].filter(Boolean);
    if (
      versions.length === 0 ||
      versions.some(
        (version) =>
          !version.mutable || (workflowId && workflowId !== version.id)
      )
    ) {
      continue;
    }
    const written = draft ?? before.get(published.id)?.draft;
    if (published) {
      groups.set(published.id, { ...groups.get(published.id), published });
    }
    if (written) {
      groups.set(written.id, { ...groups.get(written.id), draft: written });
    }
  }
}

/**
 * The assignments that the cleanups of these imports, made one after the other, remove.
 * @param {WorkflowImport[]} imports the imports
 * @returns {Promise<Assignment[]>} the assignments, each once
 * @throws {Error} if the tenant cannot be read
 */
async function assignmentsThatWouldGo(
  imports: WorkflowImport[]
): Promise<Assignment[]> {
  if (imports.length === 0) return [];
  // one import of a named workflow looks at that workflow only; the imports of a directory or a file look at all of them
  const [{ workflowId }] = imports;
  const assignments = await assignmentsToWorkflows(workflowId);
  if (assignments.length === 0) return [];
  const groups = await workflowsOfTenant(workflowId);
  const gone = new Set<Assignment>();
  for (const written of imports) {
    apply(groups, written);
    for (const assignment of assignments) {
      const parts = assignment.objectId.split('/');
      const group = groups.get(parts[1]);
      const node = parts[parts.length - 1];
      const holds = (version?: Version) =>
        version?.steps?.some((step) => step.name === node) === true;
      if (!group || (!holds(group.draft) && !holds(group.published))) {
        gone.add(assignment);
      }
    }
  }
  return [...gone];
}

/**
 * Asks before an import of workflows removes request form assignments: with `-y` nothing is asked or read, a dry run says
 * which it would remove, a terminal is asked when there are some, and without one the import is refused.
 * @param {WorkflowImport[]} imports what the command imports, in the order in which it imports it
 * @param {ReplacementGuard} guard what the command line said
 * @param {string} source where the workflows come from, as the words name it: `file zion.workflow.json`
 * @returns {Promise<'go' | 'preview' | 'refused'>} `go` when the import may be made, `preview` for a dry run, `refused` when nothing is to be sent (the reason is printed)
 */
export async function guardOfFormAssignments(
  imports: WorkflowImport[],
  guard: ReplacementGuard,
  source: string
): Promise<'go' | 'preview' | 'refused'> {
  if (guard.yes && !guard.dryRun) return 'go';
  let gone: Assignment[];
  try {
    gone = await assignmentsThatWouldGo(imports);
  } catch (error) {
    printError(
      error as Error,
      'Error reading the request form assignments of the tenant'
    );
    return 'refused';
  }
  const list = gone
    .map(({ form, objectId }) => `${printable(form)} on ${printable(objectId)}`)
    .join(', ');
  const showPlan = async () => {
    printMessage(
      `Request form assignments that the import of the ${source} would remove, because their workflow or node is gone after it: ${list || 'none'}`,
      'info'
    );
    return true;
  };
  if (guard.dryRun) {
    await showPlan();
    return 'preview';
  }
  if (gone.length === 0) return 'go';
  const what = `${gone.length} request form assignment${gone.length === 1 ? '' : 's'} whose workflow or node is gone after the import of the ${source} (${list})`;
  if (
    !(await confirmBulkDelete({
      what,
      showPlan,
      // workflows and request forms belong to no realm
      warning: `This permanently deletes ${what} from ${state.getHost()}.`,
    }))
  ) {
    printMessage('Nothing was sent.', 'info');
    return 'refused';
  }
  return 'go';
}
