import fs from 'fs';
import {
  frodo,
  FrodoError,
  state,
  type PolicySetExportInterface,
  type PolicySetExportOptions,
  type PolicySetImportOptions,
  type PolicySetSkeleton,
  type PolicySkeleton,
} from '@rockcarver/frodo-lib';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { printDryRunDelete } from '../utils/operation/DeletePreview';
import { countItems, recordImportOfFile } from '../utils/operation/ImportItems';
import { ALLOW_FAILURES_OPTION, OperationRun } from '../utils/OperationRun';
import {
  createObjectTable,
  createProgressIndicator,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/terminal/Console';

const {
  getRealmName,
  getTypedFilename,
  titleCase,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;
const { readPoliciesByPolicySet, deletePolicy } = frodo.authz.policy;
const {
  readPolicySets,
  readPolicySet,
  exportPolicySet,
  exportPolicySets,
  importPolicySet,
  importFirstPolicySet,
  importPolicySets,
  deletePolicySet,
} = frodo.authz.policySet;

/** What a delete says about a policy set that it leaves because a policy of it may still be there. */
const setKept = (policySetId: string): string =>
  `Policy set ${policySetId} was not deleted, because not all of its policies could be deleted.`;

/**
 * List policy sets
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listPolicySets(): Promise<boolean> {
  try {
    const policySets = await readPolicySets();
    policySets.sort((a, b) => a.name.localeCompare(b.name));
    for (const policySet of policySets) {
      printMessage(`${policySet.name}`, 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Describe policy set
 * @param {string} policySetId policy set id/name
 * @param {Object} json JSON output
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describePolicySet(
  policySetId: string,
  json: boolean = false
): Promise<boolean> {
  try {
    const policySet = await readPolicySet(policySetId);
    if (json) {
      printMessage(policySet, 'data');
    } else {
      const table = createObjectTable(policySet);
      printMessage(table.toString(), 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete a policy set and the policies in it. The set is deleted only when every policy in it was.
 * @param {string} policySetId policy set id/name
 * @param {boolean} allowFailures true to report what could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful (or failures are allowed), false otherwise
 */
export async function deletePolicySetById(
  policySetId: string,
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.deletePolicySet: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Deleting ${policySetId}...`
  );
  const errors = [];
  const policies: PolicySkeleton[] = await readPoliciesByPolicySet(policySetId);
  for (const policy of policies) {
    try {
      debugMessage(`Deleting policy ${policy._id}`);
      await deletePolicy(policy._id);
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error deleting policy ${policy._id} in policy set ${policySetId}`,
          error
        )
      );
    }
  }
  if (errors.length > 0) {
    stopProgressIndicator(
      indicatorId,
      `Error deleting policies in policy set ${policySetId}`,
      'fail'
    );
    for (const error of errors) {
      printError(error);
    }
    printMessage(setKept(policySetId), allowFailures ? 'warn' : 'error');
  } else {
    try {
      debugMessage(`Deleting policy set ${policySetId}`);
      await deletePolicySet(policySetId);
      stopProgressIndicator(indicatorId, `Deleted ${policySetId}.`, 'success');
      debugMessage(`cli.PolicySetOps.deletePolicySet: end`);
      return true;
    } catch (error) {
      stopProgressIndicator(
        indicatorId,
        `Error deleting policy set ${policySetId}`,
        'fail'
      );
      printError(error);
      // a named set that is not there is no operation that failed: the option does not forgive it
      if ((error as FrodoError).httpStatus === 404) return false;
    }
  }
  if (allowFailures) {
    printMessage(
      `The exit code stays 0 because ${ALLOW_FAILURES_OPTION} was given.`,
      'warn'
    );
  }
  return allowFailures;
}

/**
 * Preview the delete of one policy set: the policies that go with it, then the set
 * @param {string} policySetId policy set id/name
 * @returns {Promise<boolean>} true if the policy set and its policies can be read, false otherwise
 */
export async function previewDeletePolicySet(
  policySetId: string
): Promise<boolean> {
  try {
    await readPolicySet(policySetId);
    for (const policy of await readPoliciesByPolicySet(policySetId)) {
      printDryRunDelete('policy', policy._id);
    }
  } catch (error) {
    printError(error);
    return false;
  }
  printDryRunDelete('policy set', policySetId);
  return true;
}

/**
 * Preview the delete of all policy sets: for each one its policies, then the set.
 * A set whose policies cannot be read is a failed one, as in the delete.
 * @param {boolean} allowFailures the value of `--allow-failures`. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewDeletePolicySets(
  allowFailures = false
): Promise<boolean> {
  let policySets: PolicySetSkeleton[];
  try {
    policySets = await readPolicySets();
  } catch (error) {
    printError(error);
    return false;
  }
  if (policySets.length === 0) {
    printMessage('No policy sets found to delete.');
    return true;
  }
  const run = new OperationRun({ unit: 'policy set', allowFailures });
  for (const { name } of policySets) {
    await run.run(name, () => previewDeletePolicySet(name));
  }
  return run.finish();
}

/**
 * Delete all policy sets
 * @param {boolean} allowFailures true to report policy sets and policies that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deletePolicySets(
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.deletePolicySets: begin`);
  const run = new OperationRun({
    unit: 'deletion',
    allowFailures,
  });
  let readFailed = false;
  const errors = [];
  let policySets: PolicySetSkeleton[] = [];
  let indicatorId: string;
  let indicatorId2: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Retrieving all policy sets...`
    );
    try {
      policySets = await readPolicySets();
      stopProgressIndicator(
        indicatorId,
        `Found ${policySets.length} policy sets.`,
        'success'
      );
    } catch (error) {
      stopProgressIndicator(
        indicatorId,
        `Error retrieving all policy sets`,
        'fail'
      );
      throw new FrodoError(`Error retrieving all policy sets`, error);
    }
    if (policySets.length)
      indicatorId2 = createProgressIndicator(
        'determinate',
        policySets.length,
        `Deleting ${policySets.length} policy sets...`
      );
    for (const policySet of policySets) {
      const policySetId = policySet.name;
      let everyPolicyDeleted = true;
      try {
        const policies: PolicySkeleton[] =
          await readPoliciesByPolicySet(policySetId);
        for (const policy of policies) {
          try {
            debugMessage(`Deleting policy ${policy._id}`);
            await deletePolicy(policy._id);
            run.recordSuccess();
          } catch (error) {
            everyPolicyDeleted = false;
            errors.push(
              new FrodoError(
                `Error deleting policy ${policy._id} in policy set ${policySetId}`,
                error
              )
            );
            run.recordFailure(
              `policy ${policy._id} in policy set ${policySetId}`,
              error
            );
          }
        }
      } catch (error) {
        everyPolicyDeleted = false;
        errors.push(error);
        run.recordFailure(`policies of policy set ${policySetId}`, error);
      }
      if (!everyPolicyDeleted) {
        printMessage(setKept(policySetId), allowFailures ? 'warn' : 'error');
        updateProgressIndicator(indicatorId2, `Kept ${policySetId}`);
        continue;
      }
      try {
        debugMessage(`Deleting policy set ${policySetId}`);
        await deletePolicySet(policySetId);
        updateProgressIndicator(indicatorId2, `Deleted ${policySetId}`);
        run.recordSuccess();
      } catch (error) {
        errors.push(
          new FrodoError(`Error deleting policy set ${policySetId}`, error)
        );
        run.recordFailure(`policy set ${policySetId}`, error);
      }
    }
  } catch (error) {
    errors.push(new FrodoError(`Error deleting policy sets`, error));
    readFailed = true;
  } finally {
    if (errors.length) {
      if (policySets.length)
        stopProgressIndicator(indicatorId2, `Error deleting all policy sets`);
      // the failures were collected but never shown
      for (const error of errors) {
        printError(error);
      }
    } else {
      if (policySets.length)
        stopProgressIndicator(
          indicatorId2,
          `Deleted ${policySets.length} policy sets.`
        );
    }
  }
  debugMessage(`cli.PolicySetOps.deletePolicySets: end`);
  return run.finish() && !readFailed;
}

/**
 * Export policy set to file
 * @param {string} policySetId policy set id/name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {PolicySetExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportPolicySetToFile(
  policySetId: string,
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: PolicySetExportOptions = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  }
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.exportPolicySetToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting ${policySetId}...`
  );
  try {
    let fileName = getTypedFilename(policySetId, 'policyset.authz');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportPolicySet(policySetId, options);
    saveJsonToFile(
      exportData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      indicatorId,
      `Exported ${policySetId} to ${filePath}.`,
      'success'
    );
    debugMessage(`cli.PolicySetOps.exportPolicySetToFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting ${policySetId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export policy sets to file
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {PolicySetExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportPolicySetsToFile(
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: PolicySetExportOptions = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  }
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.exportPolicySetsToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting all policy sets...`
  );
  try {
    let fileName = getTypedFilename(
      `all${titleCase(getRealmName(state.getRealm()))}PolicySets`,
      'policyset.authz'
    );
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportPolicySets(options);
    saveJsonToFile(
      exportData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      indicatorId,
      `Exported all policy sets to ${filePath}.`,
      'success'
    );
    debugMessage(`cli.PolicySetOps.exportPolicySetsToFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error exporting policy sets`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Export all policy sets to separate files
 * Every policy set is its own operation: a policy set that cannot be exported or saved is printed and
 * counted, the others are still exported, and one summary names the ones that failed (record 0040). A
 * failure to read the policy sets fails the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {PolicySetExportOptions} options export options
 * @param {boolean} allowFailures true to report policy sets that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportPolicySetsToFiles(
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: PolicySetExportOptions = {
    deps: true,
    prereqs: false,
    useStringArrays: true,
  },
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.exportPolicySetsToFiles: begin`);
  const run = new OperationRun({ unit: 'policy set', allowFailures });
  const errors: FrodoError[] = [];
  let readFailed = false;
  let indicatorId: string;
  try {
    const policySets: PolicySetSkeleton[] = await readPolicySets();
    indicatorId = createProgressIndicator(
      'determinate',
      policySets.length,
      'Exporting policy sets...'
    );
    for (const policySet of policySets) {
      const file = getTypedFilename(policySet.name, 'policyset.authz');
      try {
        const exportData: PolicySetExportInterface = await exportPolicySet(
          policySet.name,
          options
        );
        saveJsonToFile(
          exportData,
          getFilePath(file, true),
          includeMeta,
          false,
          keepModifiedProperties
        );
        updateProgressIndicator(indicatorId, `Exported ${policySet.name}.`);
        run.recordSuccess();
      } catch (error) {
        errors.push(
          new FrodoError(`Error exporting policy set ${policySet.name}`, error)
        );
        run.recordFailure(policySet.name, error);
        updateProgressIndicator(
          indicatorId,
          `Error exporting ${policySet.name}.`
        );
      }
    }
    if (errors.length > 0) {
      stopProgressIndicator(indicatorId, `Error exporting policy sets`, 'fail');
    } else {
      stopProgressIndicator(indicatorId, `Export complete.`);
    }
  } catch (error) {
    readFailed = true;
    stopProgressIndicator(indicatorId, `Error exporting policy sets`, 'fail');
    printError(error);
  }
  for (const error of errors) {
    printError(error);
  }
  debugMessage(`cli.PolicySetOps.exportPolicySetsToFiles: end`);
  return run.finish() && !readFailed;
}

/**
 * Import policy set from file
 * @param {string} policySetId policy set id/name
 * @param {string} file file name
 * @param {PolicySetImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importPolicySetFromFile(
  policySetId: string,
  file: string,
  options: PolicySetImportOptions = { deps: true, prereqs: false }
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.importPolicySetFromFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing ${policySetId}...`
  );
  try {
    const data = fs.readFileSync(getFilePath(file), 'utf8');
    const fileData = JSON.parse(data);
    const set = await importPolicySet(policySetId, fileData, options);
    if (set) {
      stopProgressIndicator(indicatorId, `Imported ${policySetId}.`, 'success');
    } else {
      stopProgressIndicator(
        indicatorId,
        `Did not import ${policySetId} since no changes were made.`,
        'warn'
      );
    }
    debugMessage(`cli.PolicySetOps.importPolicySetFromFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing ${policySetId}.`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import first policy set from file
 * @param {string} file file name
 * @param {PolicySetImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstPolicySetFromFile(
  file: string,
  options: PolicySetImportOptions = { deps: true, prereqs: false }
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.importFirstPolicySetFromFile: begin`);
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing first policy set from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    const policySet = await importFirstPolicySet(fileData, options);
    if (policySet) {
      stopProgressIndicator(
        indicatorId,
        `Imported first policy set '${policySet.name}'`,
        'success'
      );
    } else {
      stopProgressIndicator(
        indicatorId,
        `Did not import first policy set from ${filePath} since no changes were made.`,
        'warn'
      );
    }
    debugMessage(`cli.PolicySetOps.importFirstPolicySetFromFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first policy set`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import policy sets from file
 * Every policy set of the file is one operation: the policy sets that cannot be imported are printed and named in
 * one summary, and the others are still imported (record 0040). A file that cannot be read or parsed fails the
 * command whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {PolicySetImportOptions} options import options
 * @param {boolean} allowFailures true to report policy sets that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importPolicySetsFromFile(
  file: string,
  options: PolicySetImportOptions = { deps: true, prereqs: false },
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`cli.PolicySetOps.importPolicySetsFromFile: begin`);
  const run = new OperationRun({ unit: 'policy set', allowFailures });
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing ${filePath}...`
  );
  let fileData: PolicySetExportInterface;
  try {
    fileData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing policy sets`, 'fail');
    printError(error);
    return false;
  }
  const { result: sets, error } = await recordImportOfFile({
    run,
    itemCount: countItems(fileData, 'policyset'),
    fileName: filePath,
    importItems: () => importPolicySets(fileData, options),
  });
  if (error) {
    stopProgressIndicator(indicatorId, `Error importing policy sets`, 'fail');
    printError(error);
  } else {
    stopProgressIndicator(
      indicatorId,
      `Imported ${sets.length} policy sets from ${filePath}.`,
      sets.length ? 'success' : 'warn'
    );
  }
  debugMessage(`cli.PolicySetOps.importPolicySetsFromFile: end`);
  return run.finish();
}

/**
 * Import policy sets from files
 * Every policy set of every file is one operation, and a file that cannot be read or parsed is a failure that is
 * named too: the others are still imported and one summary names the failures (record 0040). A directory that
 * cannot be read fails the command whatever `--allow-failures` says.
 * @param {PolicySetImportOptions} options import options
 * @param {boolean} allowFailures true to report policy sets that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importPolicySetsFromFiles(
  options: PolicySetImportOptions = { deps: true, prereqs: false },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'policy set', allowFailures });
  let indicatorId: string;
  try {
    debugMessage(`cli.PolicySetOps.importPolicySetsFromFiles: begin`);
    const names = fs.readdirSync(getWorkingDirectory());
    const files = names
      .filter((name) => {
        const normalizedName = name.toLowerCase();
        return (
          normalizedName.endsWith('.policyset.authz.json') ||
          normalizedName.endsWith('.policyset.json')
        );
      })
      .map((name) => getFilePath(name));
    indicatorId = createProgressIndicator(
      'determinate',
      files.length,
      'Importing policy sets...'
    );
    let total = 0;
    for (const file of files) {
      let fileData: PolicySetExportInterface;
      try {
        refuseImportLinkOut(file);
        fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        printError(error);
        run.recordFailure(file, error);
        updateProgressIndicator(
          indicatorId,
          `Error importing policy sets from ${file}`
        );
        continue;
      }
      const { result: sets, error } = await recordImportOfFile({
        run,
        itemCount: countItems(fileData, 'policyset'),
        fileName: file,
        importItems: () => importPolicySets(fileData, options),
      });
      if (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing policy sets from ${file}`
        );
        printError(error);
      } else {
        total += sets.length;
        updateProgressIndicator(
          indicatorId,
          `Imported ${sets.length} policy sets from ${file}`
        );
      }
    }
    if (run.hasFailures) {
      stopProgressIndicator(
        indicatorId,
        `Failed after processing ${total} policy sets from ${files.length} files; some could not be imported.`,
        'fail'
      );
    } else {
      stopProgressIndicator(
        indicatorId,
        `Finished importing ${total} policy sets from ${files.length} files.`,
        total ? 'success' : 'warn'
      );
    }
    debugMessage(`cli.PolicySetOps.importPolicySetsFromFiles: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(
      indicatorId,
      `Error importing policy sets from files.`,
      'fail'
    );
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}
