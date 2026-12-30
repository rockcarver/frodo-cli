import fs from 'fs';
import {
  frodo,
  state,
  type ResolvedIdentity,
  type VariableExpressionType,
  type VariablesExportInterface,
  type VariableSkeleton,
} from '@rockcarver/frodo-lib';
import {
  getFullExportConfigForSearch,
  getIdLocations,
} from '../../utils/Config';
import { saveJsonToFile } from '../../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../../utils/configtree/TreeLinks';
import { refuseListedId } from '../../utils/ListedId';
import {
  countItems,
  recordImportOfFile,
} from '../../utils/operation/ImportItems';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import c from '../../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  debugMessage,
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  stopProgressIndicator,
  succeedSpinner,
  updateProgressIndicator,
  warnSpinner,
} from '../../utils/terminal/Console';
import { configManagerDeleteVariables } from '../configManager/FrConfigVariableOps';
import wordwrap from '../utils/Wordwrap';

const { decodeBase64, getFilePath, getTypedFilename, getWorkingDirectory } =
  frodo.utils;
const { resolveIdentity } = frodo.idm.managed;
const {
  createVariable: _createVariable,
  readVariables,
  readVariable,
  exportVariable,
  exportVariables,
  deleteVariable,
  updateVariable: _updateVariable,
  importVariable,
  importVariables,
} = frodo.cloud.variable;

/**
 * Formats a resolved identity the way callers of the old
 * resolvePerpetratorUuid string helper expect: a human-readable label, or the
 * raw id unchanged when nothing could be resolved.
 */
function formatResolvedIdentity(identity: ResolvedIdentity): string {
  switch (identity.kind) {
    case 'admin':
      return `Admin user: ${identity.displayName} (${identity.username})`;
    case 'service':
      return `Service account: ${identity.username} (${identity.displayName})`;
    case 'user':
      return `${identity.realm} user: ${identity.displayName} (${identity.username})`;
    case 'admin-unconfirmed':
      return `Tenant admin (unconfirmed): ${identity.id}`;
    default:
      return identity.id;
  }
}

/**
 * List variables
 * @param {boolean} long Long version, all the fields besides usage
 * @param {boolean} usage Display usage field
 * @param {String | null} file Optional filename to determine usage
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listVariables(
  long: boolean = false,
  usage: boolean = false,
  file: string | null = null
): Promise<boolean> {
  let spinnerId: string;
  let variables: VariableSkeleton[];
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Reading variables...`
    );
    variables = await readVariables();
    variables.sort((a, b) => a._id.localeCompare(b._id));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${variables.length} variables.`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error reading variables`, 'fail');
    printError(error);
    return false;
  }
  if (!long && !usage) {
    variables.forEach((variable) => {
      printMessage(variable._id, 'data');
    });
    return true;
  }
  let fullExport = null;
  const headers = long
    ? [
        c.heading('Id'),
        c.heading('Value'),
        c.heading('Status'),
        c.heading('Description'),
        c.heading('Modifier'),
        c.heading('Modified (UTC)'),
      ]
    : [c.heading('Id')];
  if (usage) {
    try {
      fullExport = await getFullExportConfigForSearch(file);
    } catch (error) {
      printMessage(`Error determining variable usage`, 'error');
      printError(error);
      return false;
    }
    //Delete variables from full export so they aren't mistakenly used for determining usage
    delete fullExport.global.variable;
    headers.push(c.heading('Used'));
  }
  const table = createTable(headers);
  for (const variable of variables) {
    const values = long
      ? [
          variable._id,
          wordwrap(
            variable.valueBase64
              ? decodeBase64(variable.valueBase64)
              : variable.value,
            40
          ),
          variable.loaded ? c.positive('loaded') : c.negative('unloaded'),
          wordwrap(variable.description, 40),
          state.getUseBearerTokenForAmApis()
            ? variable.lastChangedBy
            : formatResolvedIdentity(
                await resolveIdentity(variable.lastChangedBy)
              ),
          new Date(variable.lastChangeDate).toUTCString(),
        ]
      : [variable._id];
    if (usage) {
      const locations = getIdLocations(fullExport, variable._id, true);
      values.push(
        locations.length > 0
          ? `${c.positive('yes')} (${locations.length === 1 ? `at` : `${locations.length} uses, including:`} ${locations[0]})`
          : c.negative('no')
      );
    }
    table.push(values);
  }
  printMessage(table.toString(), 'data');
  return true;
}

/**
 * Create variable
 * @param {string} variableId variable id
 * @param {string} value variable value
 * @param {string} description variable description
 * @param {VariableExpressionType} type variable type
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createVariable(
  variableId: string,
  value: string,
  description: string,
  type: VariableExpressionType = 'string'
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Creating variable ${variableId}...`
  );
  try {
    await _createVariable(variableId, value, description, type);
    stopProgressIndicator(
      spinnerId,
      `Created variable ${variableId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      error.response ? `Error creating variable ${variableId}` : error,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Update variable
 * @param {string} variableId variable id
 * @param {string} value optional variable value
 * @param {string} description optional variable description
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function updateVariable(
  variableId: string,
  value?: string,
  description?: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Updating variable ${variableId}...`
  );
  try {
    if (await _updateVariable(variableId, value, description)) {
      stopProgressIndicator(
        spinnerId,
        `Updated variable ${variableId}`,
        'success'
      );
    } else {
      stopProgressIndicator(
        spinnerId,
        `Variable ${variableId} not updated (value and description are already set to specified values)`,
        'warn'
      );
    }
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error updating variable ${variableId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete a variable
 * @param {string} variableId variable id
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteVariableById(variableId: string): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Deleting variable ${variableId}...`
  );
  try {
    await deleteVariable(variableId);
    stopProgressIndicator(
      spinnerId,
      `Deleted variable ${variableId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error deleting variable ${variableId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete all variables
 * @param {boolean} allowFailures true to report variables that could not be deleted but still succeed. Default: false
 * @param {KeepRule} [keep] why a variable is kept; each kept one is named and left
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteVariables(
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  let indicatorId: string;
  try {
    const variables = withoutKept(await readVariables(), 'variable', keep);
    indicatorId = createProgressIndicator(
      'determinate',
      variables.length,
      `Deleting variable...`
    );
    const run = new OperationRun({ unit: 'variable', allowFailures });
    for (const variable of variables) {
      if (
        refuseListedId({
          run,
          subject: 'Variable',
          listedId: variable._id,
          label: `variable ${printable(variable._id)}`,
        })
      ) {
        updateProgressIndicator(
          indicatorId,
          `Not deleted: ${printable(variable._id)}`
        );
        continue;
      }
      await run.run(variable._id, async () => {
        await deleteVariable(variable._id);
        updateProgressIndicator(
          indicatorId,
          `Deleted variable ${variable._id}`
        );
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some variables could not be deleted.`
        : keep !== undefined && variables.length === 0
          ? `No variables deleted`
          : `Variables deleted`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error deleting variables`);
    printError(error);
  }
  return false;
}

/**
 * Show which variables a delete would delete, deleting nothing: the variable
 * with the given id (an id that no variable has is an error), or all
 * variables. The result never depends on `--allow-failures`: a variable that
 * is not there fails the preview as it fails the delete.
 * @param {string} variableId variable id. If omitted, all variables are shown.
 * @param {KeepRule} [keep] why a variable is kept; each kept one is named and not shown as deleted
 * @returns {Promise<boolean>} false if the variables cannot be read or the named variable does not exist, true otherwise
 */
export async function previewVariableDelete(
  variableId?: string,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteVariables(variableId, true, false, keep);
}

/**
 * Describe a variable
 * @param {string} variableId variable id
 * @param {string} file optional export file
 * @param {boolean} usage true to describe usage, false otherwise. Default: false
 * @param {boolean} json output description as json. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeVariable(
  variableId: string,
  file?: string,
  usage = false,
  json = false
): Promise<boolean> {
  try {
    const variable = (await readVariable(variableId)) as VariableSkeleton & {
      locations: string[];
    };
    if (usage) {
      try {
        const fullExport = await getFullExportConfigForSearch(file);
        //Delete variables from full export so they aren't mistakenly used for determining usage
        delete fullExport.global.variable;
        variable.locations = getIdLocations(fullExport, variableId, true);
      } catch (error) {
        printError(error);
        return false;
      }
    }
    if (json) {
      printMessage(variable, 'data');
    } else {
      const table = createKeyValueTable();
      table.push([c.heading('Name'), variable._id]);
      table.push([
        c.heading('Value'),
        wordwrap(
          variable.valueBase64
            ? decodeBase64(variable.valueBase64)
            : variable.value,
          40
        ),
      ]);
      table.push([c.heading('Type'), variable.expressionType]);
      table.push([
        c.heading('Status'),
        variable.loaded ? c.positive('loaded') : c.negative('unloaded'),
      ]);
      table.push([
        c.heading('Description'),
        wordwrap(variable.description, 60),
      ]);
      table.push([
        c.heading('Modified'),
        new Date(variable.lastChangeDate).toLocaleString(),
      ]);
      let modifierName: string;
      try {
        modifierName = formatResolvedIdentity(
          await resolveIdentity(variable.lastChangedBy)
        );
      } catch {
        // ignore
      }
      if (modifierName && modifierName !== variable.lastChangedBy) {
        table.push([c.heading('Modifier'), modifierName]);
      }
      table.push([c.heading('Modifier UUID'), variable.lastChangedBy]);
      if (usage) {
        table.push([
          c.heading(`Usage Locations (${variable.locations.length} total)`),
          variable.locations.length > 0 ? variable.locations[0] : '',
        ]);
        for (let i = 1; i < variable.locations.length; i++) {
          table.push(['', variable.locations[i]]);
        }
      }
      printMessage(table.toString(), 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export a single variable to file
 * @param {String} variableId Variable id
 * @param {String} file Optional filename
 * @param {boolean} noDecode Do not decode variable value. Default: false
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportVariableToFile(
  variableId: string,
  file: string | null,
  noDecode: boolean = false,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  debugMessage(
    `Cli.VariablesOps.exportVariableToFile: start [variableId=${variableId}, file=${file}, noDecode=${noDecode}]`
  );
  let fileName = file;
  if (!fileName) {
    fileName = getTypedFilename(variableId, 'variable');
  }
  const filePath = getFilePath(fileName, true);
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'determinate',
      1,
      `Exporting variable ${variableId}`
    );
    const fileData = await exportVariable(variableId, noDecode);
    saveJsonToFile(
      fileData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    updateProgressIndicator(indicatorId, `Exported variable ${variableId}`);
    stopProgressIndicator(
      indicatorId,
      `Exported ${c.heading(variableId)} to ${c.heading(filePath)}.`
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting variable ${c.heading(variableId)} to ${c.heading(filePath)}`,
      'fail'
    );
    printError(error);
  }
  debugMessage(
    `Cli.VariablesOps.exportVariableToFile: end [variableId=${variableId}, file=${file}]`
  );
  return false;
}

/**
 * Export all variables to single file
 * @param {string} file Optional filename
 * @param {boolean} noDecode Do not decode variable values. Default: false
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportVariablesToFile(
  file: string | null,
  noDecode: boolean = false,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  debugMessage(
    `Cli.VariablesOps.exportVariablesToFile: start [file=${file}, noDecode=${noDecode}]`
  );
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting variables...`
  );
  if (!file) {
    file = getTypedFilename(`allVariables`, 'variable');
  }
  try {
    const variablesExport = await exportVariables(noDecode);
    saveJsonToFile(
      variablesExport,
      getFilePath(file, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      spinnerId,
      `Exported variables to ${file}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error exporting variables to ${c.heading(getFilePath(file))}`,
      'fail'
    );
    printError(error);
  }
  debugMessage(`Cli.VariablesOps.exportVariablesToFile: end [file=${file}]`);
  return false;
}

/**
 * Export all variables to separate files
 * Every variable is its own operation: a variable that cannot be exported or saved is printed and counted,
 * the others are still exported, and one summary names the ones that failed (record 0040). A failure to
 * read the variables fails the command whatever `--allow-failures` says.
 * @param {boolean} noDecode Do not decode variable values. Default: false
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} allowFailures true to report variables that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportVariablesToFiles(
  noDecode: boolean = false,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  allowFailures = false
): Promise<boolean> {
  let spinnerId: string;
  let variableList: VariableSkeleton[];
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Retrieving variables...`
    );
    variableList = await readVariables();
    stopProgressIndicator(
      spinnerId,
      `Successfully retrieved ${variableList.length} variables`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error retrieving variables`, 'fail');
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    variableList.length,
    'Exporting variables'
  );
  const run = new OperationRun({ unit: 'variable', allowFailures });
  for (const variable of variableList) {
    await run.run(variable._id, async () => {
      const fileName = getTypedFilename(variable._id, 'variable');
      const exportData: VariablesExportInterface = await exportVariable(
        variable._id,
        noDecode
      );
      saveJsonToFile(
        exportData,
        getFilePath(fileName, true),
        includeMeta,
        false,
        keepModifiedProperties
      );
      updateProgressIndicator(indicatorId, `Writing variable ${variable._id}`);
    });
  }
  stopProgressIndicator(
    indicatorId,
    run.hasFailures
      ? `Some variables could not be exported`
      : `${variableList.length} variables exported`,
    run.hasFailures ? 'fail' : 'success'
  );
  return run.finish();
}

/**
 * Import variable from file
 * @param {string} variableId variable id/name
 * @param {string} file file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importVariableFromFile(
  variableId: string,
  file: string
): Promise<boolean> {
  debugMessage(`cli.VariablesOps.importVariableFromFile: begin`);
  showSpinner(`Importing ${variableId ? variableId : 'first variable'}...`);
  try {
    const data = fs.readFileSync(getFilePath(file), 'utf8');
    const importData = JSON.parse(data);
    const variable = await importVariable(variableId, importData);
    if (variable) {
      succeedSpinner(`Imported ${variableId ? variableId : 'first variable'}.`);
    } else {
      warnSpinner(
        `Did not import ${variableId ? variableId : 'first variable'} since no changes were made.`
      );
    }
    debugMessage(`cli.VariablesOps.importVariableFromFile: end`);
    return true;
  } catch (error) {
    failSpinner(
      `Error importing ${variableId ? variableId : 'first variable'}`
    );
    printError(error);
  }
  return false;
}

/**
 * Import variables from file
 * Every variable of the file is one operation: the variables that cannot be imported are printed and named in one
 * summary, and the others are still imported (record 0040). A file that cannot be read or parsed fails the command
 * whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} allowFailures true to report variables that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importVariablesFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`cli.VariablesOps.importVariablesFromFile: begin`);
  const run = new OperationRun({ unit: 'variable', allowFailures });
  const filePath = getFilePath(file);
  showSpinner(`Importing ${filePath}...`);
  let fileData: VariablesExportInterface;
  try {
    fileData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    failSpinner(`Error importing ${filePath}`);
    printError(error);
    return false;
  }
  const { result: variables, error } = await recordImportOfFile({
    run,
    itemCount: countItems(fileData, 'variable'),
    fileName: filePath,
    importItems: () => importVariables(fileData),
  });
  if (error) {
    failSpinner(`Error importing ${filePath}`);
    printError(error);
  } else {
    (variables.length ? succeedSpinner : warnSpinner)(
      `Imported ${variables.length} variable(s) from ${filePath}.`
    );
  }
  debugMessage(`cli.VariablesOps.importVariablesFromFile: end`);
  return run.finish();
}

/**
 * Import variables from files
 * Every variable of every file is one operation, and a file that cannot be read or parsed is a failure that is
 * named too: the others are still imported and one summary names the failures (record 0040). A directory that
 * cannot be read fails the command whatever `--allow-failures` says.
 * @param {boolean} allowFailures true to report variables that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importVariablesFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'variable', allowFailures });
  let indicatorId: string;
  try {
    debugMessage(`cli.VariablesOps.importVariablesFromFiles: begin`);
    const names = fs.readdirSync(getWorkingDirectory());
    const files = names
      .filter((name) => name.toLowerCase().endsWith('.variable.json'))
      .map((name) => getFilePath(name));
    indicatorId = createProgressIndicator(
      'determinate',
      files.length,
      'Importing variables...'
    );
    let total = 0;
    for (const file of files) {
      let fileData: VariablesExportInterface;
      try {
        refuseImportLinkOut(file);
        fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        printError(error);
        run.recordFailure(file, error);
        updateProgressIndicator(
          indicatorId,
          `Error importing variables from ${file}`
        );
        continue;
      }
      const { result: variables, error } = await recordImportOfFile({
        run,
        itemCount: countItems(fileData, 'variable'),
        fileName: file,
        importItems: () => importVariables(fileData),
      });
      if (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing variables from ${file}`
        );
        printError(error);
      } else {
        total += variables.length;
        updateProgressIndicator(
          indicatorId,
          `Imported ${variables.length} variables from ${file}`
        );
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Finished importing ${total} variables from ${files.length} files; some could not be imported.`
        : `Finished importing ${total} variables from ${files.length} files.`,
      run.hasFailures ? 'fail' : total ? 'success' : 'warn'
    );
    debugMessage(`cli.VariablesOps.importVariablesFromFiles: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(indicatorId, `Error importing variables`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}
