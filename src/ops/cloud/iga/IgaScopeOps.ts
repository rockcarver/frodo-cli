import fs from 'fs';
import {
  frodo,
  FrodoError,
  type ScopeExportInterface,
  type ScopeSkeleton,
} from '@rockcarver/frodo-lib';
import {
  saveJsonToFile,
  saveToFile,
} from '../../../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../../../utils/configtree/TreeLinks';
import { sameOnAnyFileSystem } from '../../../utils/ConfigTreePath';
import { OperationRun } from '../../../utils/OperationRun';
import { printable } from '../../../utils/PlainName';
import c from '../../../utils/terminal/ColorTheme';
import {
  buildConditionFilterTreeOutput,
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  getTableRowsFromArray,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../../utils/terminal/Console';

const { getTypedFilename, getFilePath, getWorkingDirectory, readJsonFile } =
  frodo.utils;
const {
  importScopes,
  readScope,
  readScopeByName,
  readScopes,
  exportScope,
  exportScopeByName,
  exportScopes,
  deleteScope: _deleteScope,
  deleteScopeByName,
  deleteScopes: _deleteScopes,
} = frodo.cloud.iga.scope;

const PERMISSIONS = [
  'createEntitlement',
  'createRole',
  'createUser',
  'deleteRole',
  'deleteUser',
  'modifyEntitlement',
  'modifyRole',
  'modifyUser',
  'publishRole',
  'viewGrants',
  'viewUserAccess',
];

/**
 * List all the scopes
 * @param {boolean} long Long version, all the fields
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function listScopes(long: boolean = false): Promise<boolean> {
  try {
    const scopes = await readScopes();
    if (!long) {
      for (const scope of scopes) {
        printMessage(`${scope.name || scope.id}`, 'data');
      }
      return true;
    }
    const table = createTable([
      'ID',
      'Name',
      'Description',
      'Status',
      'Permissions',
      'Allowed Access',
    ]);
    for (const scope of scopes) {
      table.push([
        scope.id,
        scope.name,
        scope.description,
        scope.status === 'active'
          ? c.positive(scope.status)
          : c.negative(scope.status),
        (scope.permissions ? Object.values(scope.permissions) : []).filter(
          (v) => v
        ).length,
        Object.keys(scope.targetCondition ?? {}).join(', '),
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
 * Describe scope. If both scopeId or scopeName provided, prioritizes scopeId.
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeScope(
  scopeId?: string,
  scopeName?: string
): Promise<boolean> {
  try {
    const scope = scopeId
      ? await readScope(scopeId)
      : await readScopeByName(scopeName);
    const propTable = createKeyValueTable();
    propTable.push([c.heading('Id'), scope.id]);
    propTable.push([c.heading('Name'), scope.name]);
    propTable.push([c.heading('Description'), scope.description]);
    propTable.push([
      c.heading('Status'),
      scope.status === 'active'
        ? c.positive(scope.status)
        : c.negative(scope.status),
    ]);
    printMessage(propTable.toString(), 'data');
    if (!scope.permissions) scope.permissions = {};
    printMessage('\nPermissions', 'data');
    const permissionsTable = createKeyValueTable();
    // We use the PERMISSIONS to get a list of possible permissions, but in case there are new ones that get added later we can still display them by merging the two sets
    const permissions = new Set([
      ...PERMISSIONS,
      ...Object.keys(scope.permissions),
    ]);
    for (const permission of permissions) {
      permissionsTable.push([
        c.heading(permission),
        scope.permissions[permission]
          ? c.positive('true')
          : c.negative('false'),
      ]);
    }
    printMessage(permissionsTable.toString(), 'data');

    const sourceConditions = scope.sourceCondition
      ? Object.entries(scope.sourceCondition).map(([k, v]) => ({
          type: k,
          filter: v.filter,
        }))
      : [];
    if (sourceConditions.length) {
      printMessage('\nApplies To', 'data');
      const sourceConditionTable = createKeyValueTable();
      for (const condition of sourceConditions) {
        getTableRowsFromArray(
          sourceConditionTable,
          condition.type,
          Object.keys(condition.filter).length
            ? buildConditionFilterTreeOutput(condition.filter)
            : ['all']
        );
      }
      printMessage(sourceConditionTable.toString(), 'data');
    }

    const targetConditions = scope.targetCondition
      ? Object.entries(scope.targetCondition).map(([k, v]) => ({
          type: k,
          filter: v.filter,
        }))
      : [];
    if (targetConditions.length) {
      printMessage('\nAccess', 'data');
      const targetConditionTable = createKeyValueTable();
      for (const condition of targetConditions) {
        getTableRowsFromArray(
          targetConditionTable,
          condition.type,
          Object.keys(condition.filter).length
            ? buildConditionFilterTreeOutput(condition.filter)
            : ['all']
        );
      }
      printMessage(targetConditionTable.toString(), 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export scope to file
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScopeToFile(
  scopeId?: string,
  scopeName?: string,
  file?: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  const identifier = scopeId || scopeName;
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${identifier}...`
  );
  try {
    const exportData = scopeId
      ? await exportScope(scopeId)
      : await exportScopeByName(scopeName);
    // a bare -f (an optional value that was left out) is `true`, not a file name
    if (typeof file !== 'string' || !file) {
      file = getTypedFilename(identifier, 'scope');
    }
    const filePath = getFilePath(file, true);
    updateProgressIndicator(
      indicatorId,
      `Saving ${identifier} to ${filePath}...`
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
      `Exported scope ${identifier} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting scope ${identifier} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all scopes to file
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScopesToFile(
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  try {
    const exportData = await exportScopes();
    // a bare -f (an optional value that was left out) is `true`, not a file name
    if (typeof file !== 'string' || !file) {
      file = getTypedFilename(`allScopes`, 'scope');
    }
    saveJsonToFile(
      exportData,
      getFilePath(file, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    return true;
  } catch (error) {
    printError(error, `Error exporting scopes to file`);
  }
  return false;
}

/**
 * Orders two scopes by id, then by name, as text (code units, so that the order does not depend on the
 * language of the machine).
 * @param {ScopeSkeleton} a the first scope
 * @param {ScopeSkeleton} b the second scope
 * @returns {number} negative if a comes first, positive if b does, 0 if neither
 */
function byIdThenName(a: ScopeSkeleton, b: ScopeSkeleton): number {
  const compare = (x: unknown, y: unknown) => {
    const left = String(x ?? '');
    const right = String(y ?? '');
    return left < right ? -1 : left > right ? 1 : 0;
  };
  return compare(a.id, b.id) || compare(a.name, b.name);
}

/**
 * Export all scopes to separate files named <scope-name>.scope.json. Scope names are unique, but two
 * names can still give one file name (`Zion Operators` and `Zion-Operators`, `a/b` and `ab`, or `Test`
 * and `test` on a file system that ignores case): the scope that comes second is not exported, so that
 * it cannot silently replace the first one, and it is counted as failed with a message that names both.
 * The scopes are taken in the order of their ids (as text, then their names), not in the order in which
 * the tenant lists them, so that the scope that is written is the same whatever the order of the listing.
 * A scope that cannot be saved is printed and counted, the others are still saved, and one summary
 * names the ones that failed. A failure to read the scopes fails the command whatever
 * `allowFailures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report scopes that could not be exported but still succeed. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScopesToFiles(
  includeMeta: boolean = true,
  allowFailures: boolean = false,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'scope', allowFailures });
  try {
    const exportData = await exportScopes();
    // the scope that each file of this run was written for, by the key of the file name on any file system
    const written = new Map<string, { name: string; file: string }>();
    for (const scope of Object.values(exportData.scope).sort(byIdThenName)) {
      // a scope whose file cannot be written is recorded, and the others are still saved
      try {
        const file = getTypedFilename(scope.name, 'scope');
        const key = sameOnAnyFileSystem(file);
        const first = written.get(key);
        if (first) {
          // another scope of this run has the file already: this one is not written, and fails with both names
          const reason =
            `not exported: its file ${file} is already taken by the scope ${printable(first.name)}` +
            (file === first.file
              ? ''
              : ` (${first.file}, the same file on a file system that ignores case)`);
          printMessage(`Scope ${printable(scope.name)} ${reason}`, 'error');
          run.recordFailure(printable(scope.name), new Error(reason));
          continue;
        }
        saveToFile(
          'scope',
          scope,
          'id',
          getFilePath(file, true),
          includeMeta,
          keepModifiedProperties
        );
        written.set(key, { name: scope.name, file });
        run.recordSuccess();
      } catch (error) {
        printError(error);
        run.recordFailure(scope.name, error);
      }
    }
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting scope to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Reads an import file and checks that it is an export of scopes: valid JSON
 * that holds a `scope` object. Anything else (`{}`, `null`, a list, a text) is
 * refused with a sentence that names the file, before anything is sent.
 * @param {string} file import file name
 * @returns {ScopeExportInterface} the content of the file
 * @throws {FrodoError} if the file holds no `scope` section
 */
function readImportFile(file: string): ScopeExportInterface {
  const importData = readJsonFile(
    getFilePath(file),
    false
  ) as ScopeExportInterface;
  const scopes = importData?.scope;
  if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes)) {
    throw new FrodoError(
      `The file ${file} holds no scopes: it is not an export of scopes (it has no "scope" section)`
    );
  }
  return importData;
}

/**
 * The scopes of an import file that an import by id or by name selects: the
 * scope with the given id and the given name (each one only when it is given),
 * which is the rule the library imports by.
 * @param {ScopeExportInterface} importData the content of the import file
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @returns {ScopeSkeleton[]} the selected scopes, none when the file holds no such scope
 */
function selectedScopes(
  importData: ScopeExportInterface,
  scopeId?: string,
  scopeName?: string
) {
  return Object.values(importData.scope).filter(
    (scope) =>
      (!scopeId || scope.id === scopeId) &&
      (!scopeName || scope.name === scopeName)
  );
}

/**
 * Import a scope from file
 * @param {string} file import file name
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importScopeFromFile(
  file: string,
  scopeId?: string,
  scopeName?: string
): Promise<boolean> {
  const identifier = scopeId || scopeName;
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Importing scope ${identifier}...`
  );
  try {
    const importData = readImportFile(file);
    // the library imports the scopes of the file that match and skips the others without a
    // word, and it also skips a scope that the tenant has already: its result cannot tell
    // "the file holds no such scope" from "nothing to change". So the file is asked first.
    const selected = selectedScopes(importData, scopeId, scopeName);
    const which = scopeId ? `with the id ${scopeId}` : `named ${scopeName}`;
    if (selected.length === 0) {
      throw new FrodoError(`No scope ${which} found in the file ${file}`);
    }
    // one scope is imported by -i or -n: a file that holds the id or the name more than once
    // does not say which one is meant, and the library would import all of them
    if (selected.length > 1) {
      // a name is told apart by the id; an id that is held twice only by fixing the file
      const remedy = scopeId
        ? 'A scope id must be held once: fix the file'
        : 'Import them all with -a, or name the one to import by its id (-i)';
      throw new FrodoError(
        `The file ${file} holds ${selected.length} scopes ${which}: nothing was imported. ${remedy}`
      );
    }
    await importScopes(importData, scopeId, scopeName);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported scope ${identifier}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing scope ${identifier}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import scopes from file
 * @param {String} file file name
 * @param {boolean} allowFailures true to report scopes that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importScopesFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'scope', allowFailures });
  let indicatorId: string;
  try {
    const importData = readImportFile(file);
    const count = Object.keys(importData.scope).length;
    if (count === 0) {
      // a file that is an export and holds no scope: there is nothing to import, and nothing is
      printMessage(
        `The file ${file} holds no scopes: nothing was imported.`,
        'info'
      );
      return true;
    }
    indicatorId = createProgressIndicator(
      'determinate',
      count,
      `Importing scopes...`
    );
    await importScopes(importData, undefined, undefined, (e, s) => {
      updateProgressIndicator(
        indicatorId,
        e ? 'Error importing scope' : `Imported scope ${s.name}`
      );
      run.resultCallback()(e, s);
    });
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing scopes from file ${file}.`
        : `Successfully imported scopes from file ${file}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing scopes.`, 'fail');
    printError(error, `Error importing scopes from file ${file}`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import all scopes from separate files
 * @param {boolean} allowFailures true to report scopes that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importScopesFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'scope', allowFailures });
  let indicatorId: string;
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    const scopeFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.scope.json')
    );
    if (scopeFiles.length === 0) {
      // nothing to import is not a failure
      // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md),
      // as for the other commands that import all the files of a directory
      // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md)
      const directory = getWorkingDirectory();
      printMessage(
        `No scope files (*.scope.json) found in ${directory === '.' ? 'the current directory' : directory}: nothing was imported.`,
        'warn'
      );
      return true;
    }
    indicatorId = createProgressIndicator(
      'determinate',
      scopeFiles.length,
      'Importing scopes...'
    );
    for (const file of scopeFiles) {
      try {
        refuseImportLinkOut(getFilePath(file));
        const importData = readImportFile(file);
        await importScopes(
          importData,
          undefined,
          undefined,
          run.resultCallback()
        );
        updateProgressIndicator(
          indicatorId,
          `Imported scopes from file ${file}...`
        );
      } catch (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing scopes from file ${file}...`
        );
        printError(error, `Error importing scopes from ${file}`);
        run.recordFailure(file, error);
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing scopes.`
        : `Successfully imported scopes.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(indicatorId, `Error importing scopes.`, 'fail');
    printError(error, `Error importing scopes from files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import first scope from file
 * @param {string} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstScopeFromFile(file: string): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Importing first scope from file ${file}...`
  );
  try {
    const importData = readImportFile(file);
    const first = Object.values(importData.scope)[0];
    if (!first) throw new FrodoError(`No scopes found in import data`);
    // without an id the library would import every scope of the file
    if (!first.id) {
      throw new FrodoError(`The first scope of the file ${file} has no id`);
    }
    await importScopes(importData, first.id);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported first scope ${first.name} from file ${file}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first scope from file ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete scope. If both scopeId or scopeName provided, prioritizes scopeId.
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteScope(
  scopeId?: string,
  scopeName?: string
): Promise<boolean> {
  const identifier = scopeId || scopeName;
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting scope ${identifier}...`
  );
  try {
    if (scopeId) {
      await _deleteScope(scopeId);
    } else {
      await deleteScopeByName(scopeName);
    }
    stopProgressIndicator(
      spinnerId,
      `Deleted scope ${identifier}...`,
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
 * Show which scopes a delete of all of them would remove, and delete nothing.
 * @returns {Promise<boolean>} true if the scopes could be read, false after printing why
 */
export async function printScopePlan(): Promise<boolean> {
  try {
    const scopes = await readScopes();
    if (scopes.length === 0) {
      printMessage('No scopes found.', 'info');
      return true;
    }
    printMessage('The following scopes would be deleted:', 'info');
    for (const scope of scopes) {
      printMessage(`  ${scope.id}  ${scope.name}`, 'data');
    }
    return true;
  } catch (error) {
    printError(error, 'Error reading the scopes');
  }
  return false;
}

/**
 * Show which scope a delete by id or by name would remove, and delete nothing.
 * The scope is looked up the way the delete looks it up, so a scope that is not
 * there is an error here too. If both scopeId and scopeName are provided, scopeId wins.
 * @param {string} scopeId The scope ID
 * @param {string} scopeName The scope name
 * @returns {Promise<boolean>} true if the scope exists, false after printing why
 */
export async function previewScopeDelete(
  scopeId?: string,
  scopeName?: string
): Promise<boolean> {
  try {
    const scope = scopeId
      ? await readScope(scopeId)
      : await readScopeByName(scopeName);
    printMessage('The following scope would be deleted:', 'info');
    printMessage(`  ${scope.id}  ${scope.name}`, 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete scopes.
 * @param {boolean} allowFailures true to report scopes that could not be deleted but still succeed. Default: false
 * @param {boolean} dryRun true to show which scopes would be deleted and delete nothing. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteScopes(
  allowFailures?: boolean,
  dryRun: boolean = false
): Promise<boolean> {
  if (dryRun) return printScopePlan();
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting scopes...`
  );
  const run = new OperationRun({ unit: 'scope', allowFailures });
  const report = run.resultCallback<ScopeSkeleton>();
  let seen = 0;
  try {
    await _deleteScopes((error?: FrodoError, result?: ScopeSkeleton) => {
      seen++;
      report(error, result);
    });
    if (seen === 0) {
      // nothing to delete is not a failure, and nothing was deleted
      stopProgressIndicator(spinnerId, `No scopes found to delete.`, 'success');
      return true;
    }
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some scopes could not be deleted.`
        : `Deleted ${seen} ${seen === 1 ? 'scope' : 'scopes'}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}
