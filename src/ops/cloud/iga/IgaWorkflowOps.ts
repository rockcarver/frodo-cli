import fs from 'fs';
import {
  frodo,
  FrodoError,
  type ApprovalTask,
  type ScriptTask,
  type WorkflowExportInterface,
  type WorkflowExportOptions,
  type WorkflowExpression,
  type WorkflowGroup,
  type WorkflowImportOptions,
} from '@rockcarver/frodo-lib';
import { extractDataToFile, getExtractedData } from '../../../utils/Config';
import { saveJsonToFile } from '../../../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../../../utils/configtree/TreeLinks';
import { nameInFolder, nameInStem } from '../../../utils/ConfigTreePath';
import {
  previewDeleteAll,
  printDryRunDelete,
} from '../../../utils/operation/DeletePreview';
import { OperationRun } from '../../../utils/OperationRun';
import { printable } from '../../../utils/PlainName';
import c from '../../../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  getTableRowsFromArray,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../../utils/terminal/Console';
import { readWithoutEncryptionNotice } from '../../../utils/terminal/ExportNotice';
import * as EmailTemplate from '../../EmailTemplateOps';
import { isEncryptedSecret, warnNotExtracted } from '../../ExportSecretsOps';
import type { ReplacementGuard } from '../../ReplacementGuard';
import { isScriptExtracted } from '../../ScriptOps';
import { errorHandler } from '../../utils/OpsUtils';
import {
  guardOfFormAssignments,
  type WorkflowImport,
} from './FormAssignmentGuard';
import * as Event from './IgaEventOps';

const { getTypedFilename, getFilePath, getWorkingDirectory } = frodo.utils;
const {
  publishWorkflow: _publishWorkflow,
  importWorkflows,
  readWorkflowGroups,
  exportWorkflow,
  exportWorkflows,
  deleteWorkflow: _deleteWorkflow,
  deleteWorkflows: _deleteWorkflows,
} = frodo.cloud.iga.workflow;
/**
 * List all the workflows
 * @param {boolean} long Long version, all the fields
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function listWorkflows(long: boolean = false): Promise<boolean> {
  let workflows: WorkflowGroup[];
  try {
    workflows = await readWorkflowGroups();
    if (!long) {
      for (const workflow of workflows) {
        printMessage(
          `${workflow.published ? workflow.published.id : workflow.draft.id}`,
          'data'
        );
      }
      return true;
    }
    const table = createTable([
      'ID',
      'Name',
      'Drafted',
      'Published',
      'Mutable',
    ]);
    for (const workflowGroup of workflows) {
      const workflow = workflowGroup.published ?? workflowGroup.draft;
      table.push([
        `${workflow.id}`,
        workflow.name,
        workflowGroup.draft ? c.positive('true') : c.negative('false'),
        workflowGroup.published ? c.positive('true') : c.negative('false'),
        workflow.mutable ? c.positive('true') : c.negative('false'),
      ]);
    }
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Describe a workflow
 * @param {string} workflowId workflow id
 * @param {string} file the workflow export file
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeWorkflow(
  workflowId?: string,
  file?: string
): Promise<boolean> {
  try {
    const workflowExport = file
      ? getWorkflowExportFromFile(getFilePath(file))
      : await readWithoutEncryptionNotice(() =>
          exportWorkflow(workflowId, {
            deps: true,
            useStringArrays: false,
            coords: true,
            includeReadOnly: true,
          })
        );
    if (!workflowId) {
      const ids = Object.keys(workflowExport.workflow);
      if (ids.length === 0)
        throw new FrodoError(`No workflows found in export file ${file}`);
      workflowId = ids[0];
    }
    // Workflow Details
    for (const workflow of [
      workflowExport.workflow[workflowId].draft,
      workflowExport.workflow[workflowId].published,
    ].filter((w) => w)) {
      printMessage(
        `${workflow.status.charAt(0).toUpperCase() + workflow.status.slice(1)} Workflow`,
        'data'
      );
      const table = createKeyValueTable();
      table.push([c.heading('Id'), workflow.id]);
      table.push([c.heading('Name'), workflow.name]);
      table.push([c.heading('Display Name'), workflow.displayName]);
      table.push([c.heading('Description'), workflow.description]);
      if (workflow.type) table.push([c.heading('Type'), workflow.type]);
      table.push([c.heading('Status'), workflow.status]);
      table.push([
        c.heading('Mutable'),
        workflow.mutable ? c.positive('true') : c.negative('false'),
      ]);
      table.push([
        c.heading('ChildType'),
        workflow.childType ? c.positive('true') : c.negative('false'),
      ]);
      getTableRowsFromArray(
        table,
        `Steps (${workflow.steps.length})`,
        workflow.steps.map((s) => s.name)
      );
      printMessage(table.toString() + '\n', 'data');
    }
    // Email Templates
    if (Object.entries(workflowExport.emailTemplate).length) {
      printMessage(
        `\nEmail Templates (${
          Object.entries(workflowExport.emailTemplate).length
        }):`,
        'data'
      );
      for (const templateData of Object.values(workflowExport.emailTemplate)) {
        printMessage(
          `- ${EmailTemplate.getOneLineDescription(templateData)}`,
          'data'
        );
      }
    }
    // Events
    if (Object.entries(workflowExport.event).length) {
      printMessage(
        `\nEvents (${Object.entries(workflowExport.event).length}):`,
        'data'
      );
      for (const eventData of Object.values(workflowExport.event)) {
        printMessage(`- ${Event.getOneLineDescription(eventData)}`, 'data');
      }
    }
    // Request Forms
    if (Object.entries(workflowExport.requestForm).length) {
      printMessage(
        `\nRequest Forms (${
          Object.entries(workflowExport.requestForm).length
        }):`,
        'data'
      );
      for (const formData of Object.values(workflowExport.requestForm)) {
        printMessage(`- [${formData.id}] ${formData.name}`, 'data');
      }
    }
    // Request Types
    if (Object.entries(workflowExport.requestType).length) {
      printMessage(
        `\nRequest Types (${
          Object.entries(workflowExport.requestType).length
        }):`,
        'data'
      );
      for (const typeData of Object.values(workflowExport.requestType)) {
        printMessage(`- [${typeData.id}] ${typeData.displayName}`, 'data');
      }
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export workflow to file
 * @param {string} workflowId workflow id
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} extract extracts the scripts from the export into separate files if true. Default: false
 * @param {WorkflowExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportWorkflowToFile(
  workflowId: string,
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  extract: boolean = false,
  options: WorkflowExportOptions = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  }
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${workflowId}...`
  );
  try {
    const exportData = await exportWorkflow(workflowId, options);
    if (!file) {
      file = getTypedFilename(workflowId, 'workflow');
    }
    const filePath = getFilePath(file, true);
    if (extract) extractWorkflowScriptsToFiles(exportData);
    updateProgressIndicator(
      indicatorId,
      `Saving ${workflowId} to ${filePath}...`
    );
    saveJsonToFile(
      exportData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      indicatorId,
      `Exported workflow ${workflowId} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting workflow ${workflowId} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all workflows to file
 * The library reports every workflow to the result callback of an {@link OperationRun}, so a workflow that
 * cannot be exported is named in one summary and the file is still written with the others (record 0040).
 * A failure to read the workflows fails the command whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {WorkflowExportOptions} options export options
 * @param {boolean} allowFailures true to report workflows that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportWorkflowsToFile(
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: WorkflowExportOptions = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'workflow', allowFailures });
  try {
    const exportData = await exportWorkflows(options, run.resultCallback());
    if (!file) {
      file = getTypedFilename(`allWorkflows`, 'workflow');
    }
    saveJsonToFile(
      exportData,
      getFilePath(file, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting workflows to file`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export all workflows to separate files
 * The library reports every workflow to the result callback, and every workflow is saved as its own
 * operation: a workflow that cannot be exported or saved is printed and counted, the others are still
 * saved, and one summary names the ones that failed (record 0040). A failure to read the workflows fails
 * the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} extract extracts the scripts from the exports into separate files if true. Default: false
 * @param {WorkflowExportOptions} options export options
 * @param {boolean} allowFailures true to report workflows that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportWorkflowsToFiles(
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  extract: boolean = false,
  options: WorkflowExportOptions = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'workflow', allowFailures });
  const report = run.resultCallback();
  try {
    // We use the result callback here in order to ensure each saved file contains it's respective dependencies in the event options.deps is true
    await exportWorkflows(options, (e, workflowExport) => {
      if (e) {
        report(e);
        return;
      }
      const workflowId = Object.keys(workflowExport.workflow)[0];
      // a failed save is recorded here and not thrown: the library would report a throwing callback a second time
      try {
        if (extract) extractWorkflowScriptsToFiles(workflowExport);
        saveJsonToFile(
          workflowExport,
          getFilePath(getTypedFilename(workflowId, 'workflow'), true),
          includeMeta,
          false,
          keepModifiedProperties
        );
        run.recordSuccess();
      } catch (error) {
        printError(error);
        run.recordFailure(workflowId, error);
      }
    });
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting workflows to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * The end of an import that was not made: a dry run says which workflows it would write.
 * @param {'preview' | 'refused'} outcome what the guard answered
 * @param {string[]} ids the workflows of the import
 * @returns {boolean} true for a dry run
 */
function saidDryRun(outcome: 'preview' | 'refused', ids: string[]): boolean {
  if (outcome === 'refused') return false;
  printMessage(
    `Dry run: nothing was sent. The import would write these workflows: ${ids.map(printable).join(', ') || 'none'}. What else it imports (its dependencies) was not checked.`,
    'info'
  );
  return true;
}

/**
 * Import a workflow from file
 * @param {string} workflowId workflow id
 * @param {string} file import file name
 * @param {WorkflowImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importWorkflowFromFile(
  workflowId: string,
  file: string,
  options: WorkflowImportOptions = {
    deps: true,
  },
  guard?: ReplacementGuard
): Promise<boolean> {
  let indicatorId: string;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      'Importing workflow...'
    );
  };
  try {
    const importData = getWorkflowExportFromFile(getFilePath(file));
    if (guard) {
      const outcome = await guardOfFormAssignments(
        [{ data: importData, workflowId }],
        guard,
        `file ${printable(file)}`
      );
      if (outcome !== 'go') return saidDryRun(outcome, [workflowId]);
    }
    startIndicator();
    updateProgressIndicator(indicatorId, 'Importing workflow...');
    await importWorkflows(workflowId, importData, options);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported workflow ${workflowId}.`,
      'success'
    );
    return true;
  } catch (error) {
    startIndicator();
    stopProgressIndicator(
      indicatorId,
      `Error importing workflow ${workflowId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import workflows from file
 * The library reports every workflow (and every dependency) to the result callback of an {@link OperationRun}, so
 * the ones that can be imported are imported whatever happens to the others and one summary names the ones that
 * could not be (record 0040). A file that cannot be read or parsed, or the workflows of the tenant that cannot be
 * read, fail the command whatever `--allow-failures` says.
 * @param {String} file file name
 * @param {WorkflowImportOptions} options import options
 * @param {boolean} allowFailures true to report workflows that could not be imported but still succeed. Default: false
 * @param {ReplacementGuard} guard optional: what the command line said (`-y`, `-d`). Default: nothing is asked
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importWorkflowsFromFile(
  file: string,
  options: WorkflowImportOptions = {
    deps: true,
  },
  allowFailures: boolean = false,
  guard?: ReplacementGuard
): Promise<boolean> {
  const run = new OperationRun({ unit: 'workflow', allowFailures });
  let indicatorId: string;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      'Importing workflows...'
    );
  };
  try {
    const importData = getWorkflowExportFromFile(getFilePath(file));
    if (guard) {
      const outcome = await guardOfFormAssignments(
        [{ data: importData }],
        guard,
        `file ${printable(file)}`
      );
      if (outcome !== 'go') {
        return saidDryRun(outcome, Object.keys(importData.workflow));
      }
    }
    startIndicator();
    updateProgressIndicator(indicatorId, 'Importing workflows...');
    await importWorkflows(undefined, importData, options, run.resultCallback());
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing workflow(s) from file ${file}.`
        : `Successfully imported workflow(s) from file ${file}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read or the workflows of the tenant not be listed
    startIndicator();
    stopProgressIndicator(indicatorId, `Error importing workflow(s).`, 'fail');
    printError(error, `Error importing workflow(s) from file ${file}`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import all workflows from separate files
 * Every workflow (and every dependency) of every file is one operation, and a file that cannot be read or parsed is
 * a failure that is named too: the others are still imported and one summary names the failures (record 0040). A
 * directory that cannot be read fails the command whatever `--allow-failures` says.
 * @param {WorkflowImportOptions} options import options
 * @param {boolean} allowFailures true to report workflows that could not be imported but still succeed. Default: false
 * @param {ReplacementGuard} guard optional: what the command line said (`-y`, `-d`). Default: nothing is asked
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importWorkflowsFromFiles(
  options: WorkflowImportOptions = {
    deps: true,
  },
  allowFailures: boolean = false,
  guard?: ReplacementGuard
): Promise<boolean> {
  const run = new OperationRun({ unit: 'workflow', allowFailures });
  let indicatorId: string;
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    const workflowFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.workflow.json')
    );
    if (guard) {
      // every file is read before anything is asked or sent; a file that cannot be read is told by the import of it
      const imports: WorkflowImport[] = [];
      for (const file of workflowFiles) {
        try {
          refuseImportLinkOut(getFilePath(file));
          imports.push({ data: getWorkflowExportFromFile(getFilePath(file)) });
        } catch (error) {
          if (guard.dryRun) {
            printError(error, `Error importing workflows from ${file}`);
            run.recordFailure(file, error);
          }
        }
      }
      const outcome = await guardOfFormAssignments(
        imports,
        guard,
        `directory ${printable(getWorkingDirectory())}`
      );
      if (outcome !== 'go') {
        const said = saidDryRun(
          outcome,
          imports.flatMap(({ data }) => Object.keys(data.workflow))
        );
        return outcome === 'preview' ? run.finish() : said;
      }
    }
    indicatorId = createProgressIndicator(
      'determinate',
      workflowFiles.length,
      'Importing workflows...'
    );
    for (const file of workflowFiles) {
      try {
        updateProgressIndicator(
          indicatorId,
          `Importing workflows from file ${file}...`
        );
        refuseImportLinkOut(getFilePath(file));
        const importData = getWorkflowExportFromFile(getFilePath(file));
        await importWorkflows(
          undefined,
          importData,
          options,
          run.resultCallback()
        );
      } catch (error) {
        printError(error, `Error importing workflows from ${file}`);
        run.recordFailure(file, error);
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing workflows.`
        : `Successfully imported workflows.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(indicatorId, `Error(s) importing workflows.`, 'fail');
    printError(error, `Error importing workflows from files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import first workflow from file
 * @param {string} file import file name
 * @param {WorkflowImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstWorkflowFromFile(
  file: string,
  options: WorkflowImportOptions = {
    deps: true,
  },
  guard?: ReplacementGuard
): Promise<boolean> {
  let indicatorId: string;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      'Importing workflow...'
    );
  };
  try {
    const importData = getWorkflowExportFromFile(getFilePath(file));
    const ids = Object.keys(importData.workflow);
    if (ids.length === 0)
      throw new FrodoError(`No workflows found in import data`);
    if (guard) {
      const outcome = await guardOfFormAssignments(
        [{ data: importData, workflowId: ids[0] }],
        guard,
        `file ${printable(file)}`
      );
      if (outcome !== 'go') return saidDryRun(outcome, [ids[0]]);
    }
    startIndicator();
    await importWorkflows(ids[0], importData, options);
    stopProgressIndicator(
      indicatorId,
      `Imported workflow from ${file}`,
      'success'
    );
    return true;
  } catch (error) {
    startIndicator();
    stopProgressIndicator(
      indicatorId,
      `Error importing workflow from ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete workflow. If both deleteDraft and deletePublished are truthy or falsy, attempt to delete both, otherwise deletes only one of them.
 * @param {string} workflowId workflow id
 * @param {boolean} deleteDraft true to delete only the draft workflow, false otherwise
 * @param {boolean} deletePublished true to delete only the published workflow, false otherwise
 * @param {boolean} force true to forcefully delete the workflow, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteWorkflow(
  workflowId: string,
  deleteDraft?: boolean,
  deletePublished?: boolean,
  force?: boolean
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting workflow ${workflowId}...`
  );
  try {
    const result = await _deleteWorkflow(
      workflowId,
      deleteDraft || !deletePublished,
      deletePublished || !deleteDraft,
      { force },
      errorHandler
    );
    if (!result.draft && !result.published) {
      throw new FrodoError(`Failed to delete workflow ${workflowId}`);
    }
    stopProgressIndicator(
      spinnerId,
      `Deleted workflow ${workflowId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * The versions of the workflows that a delete removes: the drafts, the
 * published ones, or both, as `deleteWorkflow` and `deleteWorkflows` take them.
 */
async function readWorkflowVersions(
  deleteDraft?: boolean,
  deletePublished?: boolean
) {
  const workflows = await frodo.cloud.iga.workflow.readWorkflows();
  return workflows.filter(
    (workflow) =>
      (workflow.status === 'draft' && (deleteDraft || !deletePublished)) ||
      (workflow.status === 'published' && (deletePublished || !deleteDraft))
  );
}

/**
 * Preview the delete of all workflows, which leaves the read only ones alone
 * @param {boolean} deleteDraft true to delete only the draft workflows
 * @param {boolean} deletePublished true to delete only the published workflows
 * @param {boolean} allowFailures the value of `--allow-failures`. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewDeleteWorkflows(
  deleteDraft?: boolean,
  deletePublished?: boolean,
  allowFailures = false
): Promise<boolean> {
  return previewDeleteAll({
    kind: 'workflow',
    plural: 'workflows',
    read: async () =>
      (await readWorkflowVersions(deleteDraft, deletePublished)).filter(
        (workflow) => workflow.mutable
      ),
    nameOf: (workflow) => `${workflow.id} (${workflow.status})`,
    allowFailures,
  });
}

/**
 * Preview the delete of one workflow
 * @param {string} workflowId workflow id
 * @param {boolean} deleteDraft true to delete only the draft workflow
 * @param {boolean} deletePublished true to delete only the published workflow
 * @returns {Promise<boolean>} true if there is a version that can be deleted, false otherwise
 */
export async function previewDeleteWorkflow(
  workflowId: string,
  deleteDraft?: boolean,
  deletePublished?: boolean
): Promise<boolean> {
  try {
    const versions = (
      await readWorkflowVersions(deleteDraft, deletePublished)
    ).filter((workflow) => workflow.id === workflowId);
    const mutable = versions.filter((workflow) => workflow.mutable);
    if (mutable.length === 0) {
      printMessage(
        versions.length === 0
          ? `The workflow '${workflowId}' was not found.`
          : `The workflow '${workflowId}' is read only and cannot be deleted.`,
        'error'
      );
      return false;
    }
    for (const workflow of mutable) {
      printDryRunDelete('workflow', `${workflow.id} (${workflow.status})`);
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete workflows. If both deleteDraft and deletePublished are truthy or falsy, attempt to delete all of both types, otherwise deletes only those of one type.
 * @param {boolean} deleteDraft true to delete only the draft workflows, false otherwise
 * @param {boolean} deletePublished true to delete only the published workflows, false otherwise
 * @param {boolean} force true to forcefully delete the workflow, false otherwise
 * @param {boolean} allowFailures true to report workflows that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteWorkflows(
  deleteDraft?: boolean,
  deletePublished?: boolean,
  force?: boolean,
  allowFailures = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting workflows...`
  );
  const run = new OperationRun({ unit: 'workflow', allowFailures });
  try {
    await _deleteWorkflows(
      deleteDraft || !deletePublished,
      deletePublished || !deleteDraft,
      { force },
      run.resultCallback()
    );
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some workflows could not be deleted.`
        : `Deleted workflows.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the library could not even read what to delete
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 *
 * @param {string} workflowId workflow id
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function publishWorkflow(workflowId: string): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Publishing workflow ${workflowId}...`
  );
  try {
    await _publishWorkflow(workflowId);
    stopProgressIndicator(
      spinnerId,
      `Published workflow ${workflowId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Get a workflow export from json file.
 *
 * @param file The path to the workflow export file
 * @returns The workflow export
 */
export function getWorkflowExportFromFile(
  file: string
): WorkflowExportInterface {
  const exportData = JSON.parse(
    fs.readFileSync(file, 'utf8')
  ) as WorkflowExportInterface;
  for (const workflowGroup of Object.values(exportData.workflow)) {
    for (const workflow of [
      workflowGroup.draft,
      workflowGroup.published,
    ].filter((w) => w)) {
      for (const step of workflow.steps) {
        switch (step.type) {
          case 'approvalTask':
          case 'fulfillmentTask':
          case 'violationTask': {
            const actors = (step[step.type] as ApprovalTask)?.actors;
            if (
              !actors ||
              Array.isArray(actors) ||
              !actors.isExpression ||
              !isScriptExtracted(actors.value)
            )
              continue;
            const scriptRaw = getExtractedData(
              actors.value as string,
              file.substring(0, file.lastIndexOf('/'))
            );
            actors.value = scriptRaw;
            const uiConfigActors =
              workflow.staticNodes?.uiConfig?.[step.name]?.actors;
            if (
              !uiConfigActors ||
              Array.isArray(uiConfigActors) ||
              !uiConfigActors.isExpression ||
              !isScriptExtracted(uiConfigActors.value)
            )
              continue;
            uiConfigActors.value = scriptRaw;
            continue;
          }
          case 'scriptTask': {
            const scriptTask = step[step.type] as ScriptTask;
            if (!isScriptExtracted(scriptTask.script)) continue;
            const scriptRaw = getExtractedData(
              scriptTask.script as string,
              file.substring(0, file.lastIndexOf('/'))
            );
            scriptTask.script = scriptRaw;
            continue;
          }
          default:
            continue;
        }
      }
    }
  }
  return exportData;
}

/**
 * The folder of the extracted scripts of a workflow, which the references of the export start with.
 * @param {{ id: string; status: string }} workflow the workflow
 * @returns {string} `<id>/<status>`, each one name
 */
function workflowFolder(workflow: { id: string; status: string }): string {
  return `${nameInStem(workflow.id, '')}/${nameInFolder(workflow.status, '')}`;
}

/**
 * Extracts scripts from a workflow export into separate files.
 * @param {WorkflowExportInterface} exportData The workflow export
 * @param {string} workflowId The workflow id to extract a specific script from. If undefined, will extract scripts from all workflows.
 * @param {string} directory The directory within the base directory to save the script files
 * @returns {boolean} true if successful, false otherwise
 */
export function extractWorkflowScriptsToFiles(
  exportData: WorkflowExportInterface,
  workflowId?: string,
  directory?: string
): boolean {
  try {
    // a file of an encrypted script would be the script in the clear, or a file that no import reads
    const encrypted: string[] = [];
    const workflows = workflowId
      ? [exportData.workflow[workflowId]]
      : Object.values(exportData.workflow);
    for (const workflowGroup of workflows) {
      for (const workflow of [
        workflowGroup.draft,
        workflowGroup.published,
      ].filter((w) => w)) {
        for (const step of workflow.steps) {
          switch (step.type) {
            case 'approvalTask':
            case 'fulfillmentTask':
            case 'violationTask': {
              const actors = (step[step.type] as ApprovalTask)?.actors;
              if (!actors || Array.isArray(actors) || !actors.isExpression)
                continue;
              if (isEncryptedSecret(actors.value)) {
                encrypted.push(step.name);
                continue;
              }
              const scriptText = Array.isArray(actors.value)
                ? actors.value.join('\n')
                : actors.value;
              const scriptFileName = getTypedFilename(
                step.name,
                'workflow',
                'js'
              );
              const extractedFile = extractDataToFile(
                scriptText,
                `${workflowFolder(workflow)}/${scriptFileName}`,
                directory
              );
              (
                (step[step.type] as ApprovalTask).actors as WorkflowExpression
              ).value = extractedFile;
              const uiConfigActors =
                workflow.staticNodes?.uiConfig?.[step.name]?.actors;
              if (
                !uiConfigActors ||
                Array.isArray(uiConfigActors) ||
                !uiConfigActors.isExpression
              )
                continue;
              (uiConfigActors as WorkflowExpression).value = extractedFile;
              continue;
            }
            case 'scriptTask': {
              const script = (step[step.type] as ScriptTask).script;
              if (isEncryptedSecret(script)) {
                encrypted.push(step.name);
                continue;
              }
              const scriptText = Array.isArray(script)
                ? script.join('\n')
                : script;
              const scriptFileName = getTypedFilename(
                step.name,
                'workflow',
                (step[step.type] as ScriptTask).language === 'javascript'
                  ? 'js'
                  : 'unknown'
              );
              (step[step.type] as ScriptTask).script = extractDataToFile(
                scriptText,
                `${workflowFolder(workflow)}/${scriptFileName}`,
                directory
              );
              continue;
            }
            default:
              continue;
          }
        }
      }
    }
    warnNotExtracted(encrypted);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}
