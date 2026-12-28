import fs from 'fs';
import {
  frodo,
  FrodoError,
  state,
  type SecretStoreMappingSkeleton,
} from '@rockcarver/frodo-lib';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { refuseListedId } from '../utils/ListedId';
import {
  previewDeleteAll,
  previewDeleteOne,
} from '../utils/operation/DeletePreview';
import { withoutKept, type KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import c from '../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/terminal/Console';

const {
  readSecretStore,
  readSecretStores,
  exportSecretStore,
  exportSecretStores,
  importSecretStores,
  readSecretStoreSchema,
  readSecretStoreMappings,
  readSecretStoreMapping,
  canSecretStoreHaveMappings,
  updateSecretStoreMapping,
} = frodo.secretStore;

const {
  getTypedFilename,
  getFilePath,
  getWorkingDirectory,
  getRealmName,
  titleCase,
} = frodo.utils;

/**
 * List secret stores
 * @param {boolean} [long=false] detailed list
 * @param {boolean} global true to list global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSecretStores(
  long: boolean = false,
  global: boolean = false
): Promise<boolean> {
  try {
    const stores = await readSecretStores(global);
    if (long) {
      const table = createTable(['Id', 'Type', 'Mappings']);
      for (const store of stores) {
        let mappings;
        if (canSecretStoreHaveMappings(store._type._id)) {
          mappings = await readSecretStoreMappings(
            store._id,
            store._type._id,
            global
          );
        }
        table.push([
          store._id,
          store._type.name,
          mappings
            ? mappings.map((m) => m.secretId).join('\n')
            : c.negative('N/A'),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      stores.forEach((s) => printMessage(`${s._id}`, 'data'));
    }
    return true;
  } catch (error) {
    printError(error, `Error listing secret stores`);
  }
  return false;
}

/**
 * List secret store mappings
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} [long=false] detailed list including aliases
 * @param {boolean} global true to list from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSecretStoreMappings(
  secretStoreId: string,
  secretStoreTypeId?: string,
  long: boolean = false,
  global: boolean = false
): Promise<boolean> {
  try {
    const mappings = await readSecretStoreMappings(
      secretStoreId,
      secretStoreTypeId,
      global
    );
    if (long) {
      printMappingsTable(mappings);
    } else {
      mappings.forEach((m) => printMessage(`${m.secretId}`, 'data'));
    }
    return true;
  } catch (error) {
    printError(error, `Error listing secret store mappings`);
  }
  return false;
}

/**
 * List secret store mapping aliases
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {boolean} [long=false] detailed list with which aliases are active
 * @param {boolean} global true to list from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSecretStoreMappingAliases(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  long: boolean = false,
  global: boolean = false
): Promise<boolean> {
  try {
    const mapping = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    if (long) {
      const table = createTable(['Alias', 'Active']);
      let active = true;
      for (const alias of mapping.aliases) {
        table.push([
          alias,
          // The first one is always active
          active && !(active = false)
            ? c.positive('true')
            : c.negative('false'),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      mapping.aliases.forEach((a) => printMessage(a, 'data'));
    }
    return true;
  } catch (error) {
    printError(error, `Error listing mapping aliases`);
  }
  return false;
}

/**
 * Describe secret store
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} global true if global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeSecretStore(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  global: boolean = false
) {
  try {
    const secretStore = await readSecretStore(
      secretStoreId,
      secretStoreTypeId,
      global
    );
    secretStoreId = secretStore._id || secretStoreId;
    secretStoreTypeId = secretStore._type._id || secretStoreTypeId;
    const schema = await readSecretStoreSchema(secretStoreTypeId, global);
    const table = createKeyValueTable();
    table.push([c.heading('Id'), secretStoreId]);
    table.push([c.heading('Type'), secretStoreTypeId]);
    for (const [key, info] of Object.entries(schema.properties).sort(
      // This sorts the properties in ascending order (see https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/sort#parameters)
      (p1, p2) => p1[1].propertyOrder - p2[1].propertyOrder
    )) {
      table.push([c.heading(info.title) as any, secretStore[key]]);
    }
    printMessage(table.toString(), 'data');
    if (!canSecretStoreHaveMappings(secretStoreTypeId)) return true;
    const mappings = await readSecretStoreMappings(
      secretStoreId,
      secretStoreTypeId,
      global
    );
    printMessage(`\nMappings (${mappings.length}):\n`, 'data');
    printMappingsTable(mappings);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Create secret store mapping
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {string} aliases comma separated list of aliases
 * @param {boolean} global true to create as part of a global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createSecretStoreMapping(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  aliases: string,
  global: boolean = false
) {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Creating the mapping ${secretId} in the secret store ${secretStoreId}...`
  );
  try {
    const mapping: SecretStoreMappingSkeleton = {
      _id: secretId,
      secretId,
      aliases: aliases.split(','),
    };
    await frodo.secretStore.createSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      mapping,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Created the mapping ${secretId} in the secret store ${secretStoreId}.`,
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
 * Create secret store mapping alias
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {string} alias the alias to create
 * @param {boolean} isActive true to activate the alias on create, false to make it inactive on create. Default: false
 * @param {boolean} global true to create as part of a global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createSecretStoreMappingAlias(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  alias: string,
  isActive: boolean = false,
  global: boolean = false
) {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Creating the mapping alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}...`
  );
  try {
    const mapping = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    if (mapping.aliases.includes(alias)) {
      stopProgressIndicator(
        spinnerId,
        `Duplicate alias ${alias} found in the mapping ${secretId} in the secret store ${secretStoreId}.`,
        'fail'
      );
      return false;
    }
    delete mapping._rev;
    if (isActive) {
      mapping.aliases.unshift(alias);
    } else {
      mapping.aliases.push(alias);
    }
    await updateSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      mapping,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Created the mapping alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}.`,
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
 * Activate secret store mapping alias
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {string} alias the alias to activate
 * @param {boolean} global true to create as part of a global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function activateSecretStoreMappingAlias(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  alias: string,
  global: boolean = false
) {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Activating the mapping alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}...`
  );
  try {
    const mapping = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    delete mapping._rev;
    const aliasIndex = mapping.aliases.indexOf(alias);
    if (aliasIndex === -1) {
      stopProgressIndicator(
        spinnerId,
        `Could not find the alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}`,
        'fail'
      );
      return false;
    }
    mapping.aliases.unshift(mapping.aliases.splice(aliasIndex, 1)[0]);
    await updateSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      mapping,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Activated the mapping alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}.`,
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
 * Export secret store to file
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} file file name
 * @param {boolean} global true to export a global secret store, false otherwise
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretStoreToFile(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  file: string,
  global: boolean = false,
  includeMeta: boolean = true
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${secretStoreId}...`
  );
  try {
    const exportData = await exportSecretStore(
      secretStoreId,
      secretStoreTypeId,
      global
    );
    if (!file) {
      file = getTypedFilename(secretStoreId, 'secretstore');
    }
    const filePath = getFilePath(file, true);
    updateProgressIndicator(
      indicatorId,
      `Saving ${secretStoreId} to ${filePath}...`
    );
    saveJsonToFile(exportData, getFilePath(filePath, true), includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported secret store ${secretStoreId} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting secret store ${secretStoreId} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all secret stores to file
 * The library reports every secret store to the result callback of an {@link OperationRun}, so a secret
 * store that cannot be read completely is named in one summary and the file is still written with the
 * others (record 0040). A failure to read the secret stores fails the command whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} global true to export global secret stores, false otherwise
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report secret stores that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretStoresToFile(
  file: string,
  global: boolean = false,
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'secret store', allowFailures });
  try {
    const exportData = await exportSecretStores(global, run.resultCallback());
    if (!file) {
      file = getTypedFilename(
        `all${global ? 'Global' : titleCase(getRealmName(state.getRealm()))}SecretStores`,
        'secretstore'
      );
    }
    saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting secret stores to file`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export all secret stores to separate files
 * The library reports a secret store that cannot be read completely to the result callback of an
 * {@link OperationRun}, and every secret store is saved as its own operation: a secret store that cannot
 * be saved is printed and counted, the others are still saved, and one summary names the ones that failed
 * (record 0040). A failure to read the secret stores fails the command whatever `--allow-failures` says.
 * @param {boolean} global true to export global secret stores, false otherwise
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report secret stores that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretStoresToFiles(
  global: boolean = false,
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'secret store', allowFailures });
  // the saves count the secret stores that were exported, so the export only reports failures
  const report = run.resultCallback();
  try {
    const exportData = await exportSecretStores(
      global,
      (error?: FrodoError) => {
        if (error) report(error);
      }
    );
    for (const store of Object.values(exportData.secretstore)) {
      await run.run(store._id, () => {
        saveToFile(
          'secretstore',
          store,
          '_id',
          getFilePath(getTypedFilename(store._id, 'secretstore'), true),
          includeMeta
        );
      });
    }
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting secret stores to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

type SecretStoreImportData = Parameters<typeof importSecretStores>[0];

/**
 * The result callback for the library's secret store import, reporting to the run of the command. When a mapping
 * of a secret store cannot be imported, the library reports the error and then reports the secret store itself as
 * imported, so the store would count as failed and as succeeded. A store that is reported with fewer mappings than
 * the file has is that case, and is not counted again.
 * @param {OperationRun} run the run of the command
 * @param {SecretStoreImportData} importData the secret stores about to be imported
 * @returns the callback to hand to the library
 */
function secretStoreResultCallback(
  run: OperationRun,
  importData: SecretStoreImportData
): (error?: FrodoError, result?: { _id?: string }) => void {
  const report = run.resultCallback();
  // counted up front: the library replaces the mappings of a store while it imports them
  const mappingCounts = new Map<string, number>(
    Object.entries(importData.secretstore ?? {}).map(([id, store]) => [
      id,
      store.mappings?.length ?? 0,
    ])
  );
  return (error, result) => {
    if (!error && result) {
      const imported =
        (result as { mappings?: unknown[] }).mappings?.length ?? 0;
      if (imported < (mappingCounts.get(result._id) ?? 0)) return;
    }
    report(error, result);
  };
}

/**
 * Imports the secret stores of a parsed file through the library, one operation per secret store and per mapping
 * that cannot be imported (record 0040).
 * @param {OperationRun} run the run of the command
 * @param {SecretStoreImportData} importData the parsed file
 * @param {boolean} global true to import global secret stores, false otherwise
 * @returns {Promise<void>} resolves when every secret store was tried; rejects if the file is not a secret store export
 */
async function importParsedSecretStores(
  run: OperationRun,
  importData: SecretStoreImportData,
  global: boolean
): Promise<void> {
  await importSecretStores(
    importData,
    global,
    undefined,
    undefined,
    secretStoreResultCallback(run, importData)
  );
}

/**
 * Import secret store from file
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} file file name
 * @param {boolean} global true to import a global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretStoreFromFile(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  file: string,
  global: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  let failed = false;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Reading secret store...'
    );
    const importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    updateProgressIndicator(indicatorId, 'Importing secret store...');
    await importSecretStores(
      importData,
      global,
      secretStoreId,
      secretStoreTypeId,
      (error) => {
        if (error) {
          failed = true;
          printError(error);
        }
      }
    );
    if (failed) {
      stopProgressIndicator(
        indicatorId,
        `Error importing secret store ${secretStoreId}.`,
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `Successfully imported secret store ${secretStoreId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing secret store ${secretStoreId}.`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import secret stores from file
 * Every secret store of the file (and every mapping of it) that cannot be imported is printed and named in one
 * summary, and the others are still imported (record 0040). A file that cannot be read or parsed fails the command
 * whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} global true to import global secret stores, false otherwise
 * @param {boolean} allowFailures true to report secret stores that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretStoresFromFile(
  file: string,
  global: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'secret store', allowFailures });
  try {
    debugMessage(`importSecretStoresFromFile: start`);
    debugMessage(`importSecretStoresFromFile: importing ${file}`);
    const importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    await importParsedSecretStores(run, importData, global);
    debugMessage(`importSecretStoresFromFile: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read or is not a secret store export
    printError(error, `Error importing secret stores from file`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import secret stores from separate files
 * Every secret store of every file (and every mapping of it) that cannot be imported is printed and named in one
 * summary, and a file that cannot be read or parsed is a failure that is named too: the others are still imported
 * (record 0040). A directory that cannot be read fails the command whatever `--allow-failures` says.
 * @param {boolean} global true to import global secret stores, false otherwise
 * @param {boolean} allowFailures true to report secret stores that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretStoresFromFiles(
  global: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'secret store', allowFailures });
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    const storeFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.secretstore.json')
    );
    for (const file of storeFiles) {
      try {
        debugMessage(`importSecretStoresFromFiles: importing ${file}`);
        const importData = JSON.parse(
          fs.readFileSync(getFilePath(file), 'utf8')
        );
        await importParsedSecretStores(run, importData, global);
      } catch (error) {
        printError(error, `Error importing secret stores from ${file}`);
        run.recordFailure(file, error);
      }
    }
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    printError(error, `Error importing secret stores from files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import first secret store from file
 * @param {string} file file name
 * @param {boolean} global true to import a global secret store, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstSecretStoreFromFile(
  file: string,
  global: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  let failed = false;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Importing first secret store...'
    );
    const importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    // keep the first secret store only
    Object.keys(importData.secretstore)
      .slice(1)
      .forEach((k) => delete importData.secretstore[k]);
    await importSecretStores(
      importData,
      global,
      undefined,
      undefined,
      (error) => {
        if (error) {
          failed = true;
          printError(error);
        }
      }
    );
    if (failed) {
      stopProgressIndicator(
        indicatorId,
        `Error importing first secret store from ${file}`,
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `Imported first secret store from ${file}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first secret store from ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete secret store
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStore(
  secretStoreId: string,
  secretStoreTypeId?: string,
  global: boolean = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${secretStoreId}...`
  );
  try {
    await frodo.secretStore.deleteSecretStore(
      secretStoreId,
      secretStoreTypeId,
      global
    );
    stopProgressIndicator(spinnerId, `Deleted ${secretStoreId}.`, 'success');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Delete secret stores
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @param {boolean} allowFailures true to report secret stores that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStores(
  global: boolean = false,
  allowFailures = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting secret stores...`
  );
  const run = new OperationRun({ unit: 'secret store', allowFailures });
  try {
    await frodo.secretStore.deleteSecretStores(global, run.resultCallback());
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some secret stores could not be deleted.`
        : `Deleted all secret stores.`,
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
 * Preview the delete of all secret stores
 * @param {boolean} global true for the global secret stores
 * @param {boolean} allowFailures the value of `--allow-failures`. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewDeleteSecretStores(
  global: boolean = false,
  allowFailures = false
): Promise<boolean> {
  return previewDeleteAll({
    kind: 'secret store',
    plural: 'secret stores',
    read: () => readSecretStores(global),
    nameOf: (store) => store._id,
    allowFailures,
  });
}

/**
 * Preview the delete of one secret store
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} global true for a global secret store
 * @returns {Promise<boolean>} true if the store is there, false otherwise
 */
export async function previewDeleteSecretStore(
  secretStoreId: string,
  secretStoreTypeId?: string,
  global: boolean = false
): Promise<boolean> {
  return previewDeleteOne('secret store', secretStoreId, () =>
    readSecretStore(secretStoreId, secretStoreTypeId, global)
  );
}

/**
 * Delete secret store mapping
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStoreMapping(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  global: boolean = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${secretId} from secret store ${secretStoreId}...`
  );
  try {
    await frodo.secretStore.deleteSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Deleted ${secretId} from secret store ${secretStoreId}.`,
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
 * Refuse a listed secret store mapping whose id is not a plain name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md, an id selector is a plain name in every command), before any request is sent for
 * it: the id is put into the path of the delete as the tenant listed it, and the library does not look at it when it
 * deletes.
 * @param {OperationRun} run the run that counts the failed item
 * @param {SecretStoreMappingSkeleton} mapping the listed mapping
 * @param {string} secretStoreId the secret store the mapping was listed in
 * @returns {boolean} true when the mapping was refused (it is a failed item of the run and the caller skips it)
 */
function refuseListedMapping(
  run: OperationRun,
  mapping: SecretStoreMappingSkeleton,
  secretStoreId: string
): boolean {
  return refuseListedId({
    run,
    subject: 'Secret store mapping',
    listedId: mapping._id,
    label: `mapping ${printable(mapping.secretId ?? mapping._id)} (${printable(mapping._id)})`,
    where: ` in secret store '${printable(secretStoreId)}'`,
  });
}

/**
 * Delete secret store mappings. The mappings are read first and deleted one by one, as the library deletes all of
 * them: a mapping whose id is not a plain name is refused and no request is sent for it, a mapping that cannot be
 * deleted does not stop the others, and one summary names the ones that failed.
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @param {boolean} allowFailures true to report mappings that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStoreMappings(
  secretStoreId: string,
  secretStoreTypeId?: string,
  global: boolean = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting secret store mappings from the secret store ${secretStoreId}...`
  );
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  try {
    // the type is found once, as the library finds it once for all of the mappings
    const typeId =
      secretStoreTypeId ??
      (await readSecretStore(secretStoreId, undefined, global))._type._id;
    const report = run.resultCallback<SecretStoreMappingSkeleton>();
    for (const mapping of withoutKept(
      await readSecretStoreMappings(secretStoreId, typeId, global),
      'secret store mapping',
      keep
    )) {
      if (refuseListedMapping(run, mapping, secretStoreId)) continue;
      try {
        report(
          undefined,
          await frodo.secretStore.deleteSecretStoreMapping(
            secretStoreId,
            typeId,
            mapping._id,
            global
          )
        );
      } catch (error) {
        report(error as FrodoError);
      }
    }
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some mappings of the secret store ${secretStoreId} could not be deleted.`
        : `Deleted all mappings from the secret store ${secretStoreId}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the mappings could not even be read
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Show which secret store mappings a delete would delete, deleting nothing: the
 * mappings of one secret store, or the one mapping with the given label (a
 * label that the store does not have is an error). The mappings are read the
 * way the delete reads them, from the one secret store that was named.
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {boolean} global true if the secret store is global, false otherwise
 * @param {string} secretId the secret store mapping label. If omitted, all mappings of the store are shown.
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function printSecretStoreMappingDeletePlan(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  global: boolean = false,
  secretId?: string,
  keep?: KeepRule
): Promise<boolean> {
  try {
    const mappings = withoutKept(
      await readSecretStoreMappings(secretStoreId, secretStoreTypeId, global),
      'secret store mapping',
      keep
    );
    const selected =
      secretId === undefined
        ? mappings
        : mappings.filter((mapping) => mapping.secretId === secretId);
    if (selected.length === 0) {
      if (secretId !== undefined) {
        printMessage(
          `Secret store mapping '${secretId}' not found in secret store '${secretStoreId}'.`,
          'error'
        );
        return false;
      }
      printMessage(
        `No mappings found to delete in secret store '${secretStoreId}'.`
      );
      return true;
    }
    const run = new OperationRun({ unit: 'mapping' });
    let planned = 0;
    for (const mapping of selected) {
      // the one mapping that was named is deleted by the label that was typed, not by an id the tenant listed
      if (
        secretId === undefined &&
        refuseListedMapping(run, mapping, secretStoreId)
      ) {
        continue;
      }
      run.recordSuccess();
      planned++;
      printMessage(
        `Dry run: Deleting secret store mapping '${printable(mapping.secretId)}' from secret store '${secretStoreId}'`
      );
    }
    if (secretId === undefined) {
      // the mappings that the delete would send a request for: a refused one is a failed item, not a mapping to delete
      printMessage(
        `${planned} ${planned === 1 ? 'mapping' : 'mappings'} would be deleted.`
      );
    }
    return run.finish();
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Preview the delete of the aliases of a secret store mapping: the one that is
 * named, or every alias but the active one.
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {boolean} global true if the secret store is global
 * @param {string} alias the alias that is named; every alias but the active one without it
 * @returns {Promise<boolean>} true if the delete would succeed, false otherwise
 */
export async function previewDeleteSecretStoreMappingAliases(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  global: boolean = false,
  alias?: string
): Promise<boolean> {
  const where = `from secret store mapping '${printable(secretId)}' in secret store '${printable(secretStoreId)}'`;
  try {
    const { aliases } = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    if (alias !== undefined && !aliases.includes(alias)) {
      printMessage(
        `The alias '${printable(alias)}' was not found: nothing to delete ${where}.`,
        'error'
      );
      return false;
    }
    if (alias !== undefined && aliases.length === 1) {
      printMessage(
        `The alias '${printable(alias)}' is the last one: it cannot be deleted ${where}.`,
        'error'
      );
      return false;
    }
    const selected = alias === undefined ? aliases.slice(1) : [alias];
    if (selected.length === 0) {
      printMessage(`No aliases to delete ${where}.`);
    }
    for (const one of selected) {
      printMessage(`Dry run: Deleting alias '${printable(one)}' ${where}`);
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete secret store mapping alias
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {string} alias the alias to delete
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStoreMappingAlias(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  alias: string,
  global: boolean = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting the alias ${alias} from the mapping ${secretId} in the secret store ${secretStoreId}...`
  );
  try {
    const mapping = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    delete mapping._rev;
    const index = mapping.aliases.indexOf(alias);
    if (index === -1) {
      stopProgressIndicator(
        spinnerId,
        `Could not find the alias ${alias} in the mapping ${secretId} in the secret store ${secretStoreId}`,
        'fail'
      );
      return false;
    }
    if (mapping.aliases.length === 1) {
      stopProgressIndicator(
        spinnerId,
        `Cannot delete alias ${alias} since it is the last remaining alias in the mapping ${secretId} in the secret store ${secretStoreId}`,
        'fail'
      );
      return false;
    }
    mapping.aliases.splice(index, 1);
    await updateSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      mapping,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Deleted the alias ${alias} from the mapping ${secretId} in the secret store ${secretStoreId}.`,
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
 * Delete secret store mapping aliases expect for the active one
 * @param {string} secretStoreId the secret store id
 * @param {string | undefined} secretStoreTypeId the secret store type id (optional)
 * @param {string} secretId the secret store mapping label
 * @param {boolean} global true to delete from global secret stores, false otherwise
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecretStoreMappingAliases(
  secretStoreId: string,
  secretStoreTypeId: string | undefined,
  secretId: string,
  global: boolean = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting all aliases from the mapping ${secretId} in the secret store ${secretStoreId}...`
  );
  try {
    const mapping = await readSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      secretId,
      global
    );
    delete mapping._rev;
    mapping.aliases = [mapping.aliases[0]];
    await updateSecretStoreMapping(
      secretStoreId,
      secretStoreTypeId,
      mapping,
      global
    );
    stopProgressIndicator(
      spinnerId,
      `Deleted all aliases from the mapping ${secretId} in the secret store ${secretStoreId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

function printMappingsTable(mappings: SecretStoreMappingSkeleton[]) {
  const table = createTable(['Secret Label', 'Active Alias', 'Other Aliases']);
  for (const mapping of mappings) {
    table.push([
      mapping.secretId,
      mapping.aliases[0],
      mapping.aliases.slice(1).join('\n'),
    ]);
  }
  printMessage(table.toString(), 'data');
}
