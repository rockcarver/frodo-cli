import fs from 'fs';
import path from 'path';
import {
  frodo,
  FrodoError,
  type MappingExportInterface,
  type MappingExportOptions,
  type MappingImportOptions,
  type MappingSkeleton,
  type SyncSkeleton,
} from '@rockcarver/frodo-lib';
import {
  exportedFilePath,
  extractDataToFile,
  extractedObjectFolder,
  getExtractedJsonData,
} from '../utils/Config';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { refuseLinksOutBelow } from '../utils/configtree/TreeLinks';
import { nameInStem } from '../utils/ConfigTreePath';
import { withoutKept, type KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import c from '../utils/terminal/ColorTheme';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/terminal/Console';
import {
  extractableScripts,
  getLastString,
  getObjectByPath,
  getObjectByPathExcludeLast,
  getTopString,
  resolveAllExtractedScriptsForImport,
} from './IdmOps';

const { getTypedFilename, getFilePath, getWorkingDirectory, readFiles } =
  frodo.utils;

const {
  createMapping,
  readMapping,
  importFirstMapping,
  readMappings,
  exportMapping,
  exportMappings,
  importMapping,
  importMappings,
  updateMapping,
  isLegacyMapping,
  createMappingExportTemplate,
} = frodo.idm.mapping;

/**
 * List mappings
 * @param {boolean} [long=false] detailed list
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listMappings(long: boolean = false): Promise<boolean> {
  try {
    const mappings = await readMappings();
    if (long) {
      const table = createTable([
        'Id',
        'Display Name',
        'Source',
        'Target',
        'Consent Required',
        'Is Legacy',
      ]);
      for (const mapping of mappings) {
        table.push([
          mapping._id,
          mapping.displayName,
          mapping.source,
          mapping.target,
          mapping.consentRequired ? c.positive('yes') : c.negative('no'),
          isLegacyMapping(mapping._id) ? c.positive('yes') : c.negative('no'),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      mappings.forEach((mapping) => {
        printMessage(`${mapping._id}`, 'data');
      });
    }
    return true;
  } catch (error) {
    printError(error, `Error listing mappings`);
  }
  return false;
}

/**
 * Export mapping to file
 * @param {string} mappingId mapping id/name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {MappingExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportMappingToFile(
  mappingId: string,
  file: string,
  includeMeta: boolean = true,
  extract: boolean = false,
  options: MappingExportOptions = {
    deps: true,
    useStringArrays: true,
  }
): Promise<boolean> {
  try {
    const exportData = await exportMapping(mappingId, options);
    const mappingName = getMappingNameFromId(mappingId);
    const mappingType = getMappingTypeFromId(mappingId);
    if (!extract) {
      const fileName = file || getTypedFilename(mappingName, mappingType);
      saveJsonToFile(exportData, getFilePath(fileName, true), includeMeta);
      return true;
    }
    writeMappingJsonToDirectory(
      mappingType === 'sync'
        ? exportData.sync.mappings[0]
        : exportData.mapping[mappingId],
      '.',
      includeMeta,
      extract
    );
    return true;
  } catch (error) {
    printError(error, `Error exporting mapping ${mappingId} to file`);
  }
  return false;
}

/**
 * Export all mappings to file
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {MappingExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportMappingsToFile(
  file: string,
  includeMeta: boolean = true,
  options: MappingExportOptions = {
    deps: true,
    useStringArrays: true,
  }
): Promise<boolean> {
  try {
    const exportData = await exportMappings(options);
    let fileName = getTypedFilename(`allMappings`, 'mapping');
    if (file) {
      fileName = file;
    }
    saveJsonToFile(exportData, getFilePath(fileName, true), includeMeta);
    return true;
  } catch (error) {
    printError(error, `Error exporting mappings to file`);
  }
  return false;
}

/**
 * Export all mappings to separate files
 * Every mapping, new and legacy, is one operation of an {@link OperationRun}: a mapping whose file
 * cannot be written (or whose scripts cannot be extracted) is printed and named in one summary, and
 * the others are still written. A failure to read the mappings ends the command whatever
 * `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract the mapping scripts into separate files, false otherwise
 * @param {MappingExportOptions} options export options
 * @param {boolean} allowFailures true to report mappings that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportMappingsToFiles(
  includeMeta: boolean = true,
  extract: boolean,
  options: MappingExportOptions = {
    deps: true,
    useStringArrays: true,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  try {
    const exportData = await exportMappings(options);
    for (const mapping of Object.values(exportData.mapping)) {
      await run.run(mapping._id ?? mapping.name, () =>
        writeMappingJsonToDirectory(mapping, 'mapping', includeMeta, extract)
      );
    }
    writeSyncJsonToDirectory(
      exportData.sync,
      'sync',
      includeMeta,
      extract,
      run
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the mappings could not be read
    printError(error, `Error exporting mappings to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import a mapping from file
 * @param {string} mappingId mapping id/name
 * @param {string} file import file name
 * @param {MappingImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importMappingFromFile(
  mappingId: string,
  file: string,
  options: MappingImportOptions = { deps: true }
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'determinate',
      1,
      'Importing mapping...'
    );
    const importData = getMappingImportDataFromFile(file);
    await importMapping(mappingId, importData, options);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported mapping ${mappingId}.`
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing mapping ${mappingId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * How many mappings an import holds: the new-style mappings and the legacy mappings of sync.json.
 * @param {MappingExportInterface} importData the data to import
 * @returns {number} the number of mappings
 */
function countMappings(importData: MappingExportInterface): number {
  return (
    Object.keys(importData.mapping ?? {}).length +
    (Array.isArray(importData.sync?.mappings)
      ? importData.sync.mappings.length
      : 0)
  );
}

/**
 * Hands the mappings to the library and records the outcome in the run. The library tries every
 * mapping and throws one combined error that carries one nested error per mapping it could not
 * import; the mappings without a nested error were imported.
 * @param {OperationRun} run the run of the command
 * @param {MappingExportInterface} importData the data to import
 * @param {MappingImportOptions} options import options
 * @param {string} errorMessage the message that heads the printed error
 */
async function importMappingsInto(
  run: OperationRun,
  importData: MappingExportInterface,
  options: MappingImportOptions,
  errorMessage: string
): Promise<void> {
  const total = countMappings(importData);
  try {
    await importMappings(importData, options);
    for (let i = 0; i < total; i++) run.recordSuccess();
  } catch (error) {
    printError(error, errorMessage);
    run.recordCombinedError(error, { total, fallbackName: 'mappings' });
  }
}

/**
 * Import mappings from file
 * Every mapping of the file is its own item: the ones that can be imported are imported, one summary
 * names the ones that could not be, and a file that cannot be read or parsed ends the command
 * whatever `--allow-failures` says.
 * @param {String} file file name
 * @param {MappingImportOptions} options import options
 * @param {boolean} allowFailures true to report mappings that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importMappingsFromFile(
  file: string,
  options: MappingImportOptions = { deps: true },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  try {
    debugMessage(`importMappingsFromFile: start`);
    debugMessage(`importMappingsFromFile: importing ${file}`);
    const importData = getMappingImportDataFromFile(file);
    await importMappingsInto(
      run,
      importData,
      options,
      `Error importing mappings from file`
    );
    debugMessage(`importMappingsFromFile: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read or parsed
    printError(error, `Error importing mappings from file`);
  }
  return false;
}

/**
 * Import all mappings from separate files
 * A file that cannot be read or parsed is a failed item, named in the summary, and the mappings of
 * the other files are still imported, as are the mappings of the library's one call. A directory
 * that cannot be read ends the command whatever `--allow-failures` says.
 * @param {MappingImportOptions} options import options
 * @param {boolean} allowFailures true to report mappings that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importMappingsFromFiles(
  options: MappingImportOptions = { deps: true },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  try {
    const workingDirectory = getWorkingDirectory();
    // every file below the directory is read: none through a link that leads out of it
    refuseLinksOutBelow(workingDirectory, workingDirectory);
    const allMappingFiles = (await readFiles(workingDirectory)).filter(
      (f) =>
        f.path.endsWith('mapping.json') ||
        f.path.endsWith('sync.json') ||
        f.path.endsWith('sync.idm.json') ||
        f.path.endsWith('mapping.idm.json')
    );
    const mappingEntries: [string, MappingSkeleton][] = [];
    for (const f of allMappingFiles.filter((f) =>
      f.path.endsWith('mapping.json')
    )) {
      // a file that cannot be parsed is one failed item; the mappings of a good file are counted when they are imported
      try {
        const parsed = parseAndResolveMappingFile(f);
        mappingEntries.push(...Object.entries(parsed));
      } catch (error) {
        printError(error);
        run.recordFailure(f.path, error);
      }
    }
    const mapping = Object.fromEntries(mappingEntries) as Record<
      string,
      MappingSkeleton
    >;
    let sync: SyncSkeleton | undefined;
    try {
      sync = getLegacyMappingsFromFiles(allMappingFiles);
    } catch (error) {
      printError(error);
      run.recordFailure('sync mappings', error);
    }
    await importMappingsInto(
      run,
      { mapping, sync } as MappingExportInterface,
      options,
      `Error importing mappings from files`
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    printError(error, `Error importing mappings from files`);
  }
  return false;
}

/**
 * Loads and resolves extracted scripts from a single mapping file.
 * @param file A file object with path and content (from readFiles)
 * @returns Record of mappings keyed by _id
 */
export function parseAndResolveMappingFile(file: {
  path: string;
  content: string;
}): Record<string, MappingSkeleton> {
  const baseDir = path.dirname(file.path);
  const parsed = JSON.parse(file.content);
  const mappings = Object.values(parsed.mapping || {}) as MappingSkeleton[];

  const mappingRecord: Record<string, MappingSkeleton> = {};
  for (const mapping of mappings) {
    resolveAllExtractedScriptsForImport(mapping, baseDir);
    mappingRecord[mapping._id] = mapping;
  }
  return mappingRecord;
}

/**
 * Import first mapping from file
 * @param {string} file import file name
 * @param {MappingImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstMappingFromFile(
  file: string,
  options: MappingImportOptions = { deps: true }
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'determinate',
      1,
      'Importing mapping...'
    );
    const importData = getMappingImportDataFromFile(file);
    updateProgressIndicator(
      indicatorId,
      `Importing first mapping from ${file}...`
    );
    await importFirstMapping(importData, options);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported first mapping from ${file}.`
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing mapping from ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete mapping
 * @param {string} mappingId mapping id/name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteMapping(mappingId: string): Promise<boolean> {
  try {
    await frodo.idm.mapping.deleteMapping(mappingId);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete mappings
 * The library reports every mapping to the result callback of an {@link OperationRun}, so the
 * mappings that can be deleted are deleted whatever happens to the others, one summary names the
 * ones that could not be, and a failure to read the mappings (which the library always throws)
 * ends the command whatever `--allow-failures` says.
 * @param {string} connectorId limit mappings to connector
 * @param {string} moType limit mappings to managed object type
 * @param {boolean} allowFailures true to report mappings that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteMappings(
  connectorId?: string,
  moType?: string,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  const report = run.resultCallback();
  let seen = 0;
  try {
    // the library deletes all mappings that it lists: when a preset keeps one, the others are deleted one by one
    if (keep) {
      const mappings = await frodo.idm.mapping.readMappings(
        connectorId,
        moType
      );
      const targets = withoutKept(mappings, 'mapping', keep, (mapping) => ({
        id: mapping.name,
      }));
      // nothing left to delete also when there was nothing: the delete of all would write the store again
      if (targets.length < mappings.length || targets.length === 0) {
        if (targets.length === 0) {
          printMessage('No mappings found to delete.');
        }
        for (const mapping of targets) {
          try {
            report(
              undefined,
              await frodo.idm.mapping.deleteMapping(mapping._id)
            );
          } catch (error) {
            report(error as FrodoError);
          }
        }
        return run.finish();
      }
    }
    await frodo.idm.mapping.deleteMappings(
      connectorId,
      moType,
      (error?: FrodoError, result?: MappingSkeleton) => {
        seen++;
        report(error, result);
      }
    );
    // nothing to delete is not a failure (record 0041)
    if (seen === 0) printMessage('No mappings found to delete.');
    return run.finish();
  } catch (error) {
    // not an item failure: the library could not even read the mappings
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Rename mapping
 * @param {string} mappingId mapping id/name
 * @param {boolean} [legacy=false] true to rename from new to legacy naming scheme, false otherwise. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function renameMapping(
  mappingId: string,
  legacy: boolean = false
): Promise<boolean> {
  const name = getMappingNameFromId(mappingId);
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Renaming mapping ${name}...`
  );
  try {
    const oldId = `${legacy ? 'mapping' : 'sync'}/${name}`;
    const newId = `${legacy ? 'sync' : 'mapping'}/${name}`;
    const oldMapping = await readMapping(oldId);
    oldMapping._id = newId;
    // Not possible to determine where mapping should go in order, so just delete the property so default ordering is used
    delete oldMapping.syncAfter;
    await createMapping(newId, oldMapping);
    await frodo.idm.mapping.deleteMapping(oldId);
    stopProgressIndicator(
      spinnerId,
      `Successfully renamed ${name} to ${
        legacy ? 'legacy' : 'new'
      } naming scheme.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      error.response ? `Error renaming mapping ${name}` : error,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Rename all mappings
 * Every mapping is one operation of an {@link OperationRun}: a mapping that cannot be renamed does not stop the others
 * from being renamed, and one summary names the ones that failed. A failure to read the mappings ends the command whatever
 * `--allow-failures` says.
 * @param {boolean} [legacy=false] true to rename from new to legacy naming scheme, false otherwise. Default: false
 * @param {boolean} [allowFailures=false] true to report mappings that could not be renamed but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function renameMappings(
  legacy: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  let mappings: MappingSkeleton[];
  try {
    mappings = await readMappings();
  } catch (error) {
    printError(error);
    return false;
  }
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  const spinnerId = createProgressIndicator(
    'determinate',
    mappings.length,
    `Renaming mappings...`
  );
  // Mappings should be ordered correctly by readMappings(), so we update the syncAfter properties to preserve order.
  const syncAfter = [];
  for (const mapping of mappings) {
    // slice() makes a copy of the array
    mapping.syncAfter = syncAfter.slice();
    syncAfter.push(mapping.name);
    const name = mapping.name;
    updateProgressIndicator(spinnerId, `Renaming mapping ${name}...`);
    const oldId = `${legacy ? 'mapping' : 'sync'}/${name}`;
    const newId = `${legacy ? 'sync' : 'mapping'}/${name}`;
    await run.run(name, async () => {
      // The list says which scheme a mapping is in. One that has the new id already just gets the new syncAfter property.
      if (mapping._id === newId) {
        await updateMapping(newId, mapping);
        return;
      }
      const oldMapping = await readMapping(oldId);
      oldMapping.syncAfter = mapping.syncAfter;
      await createMapping(newId, oldMapping);
      await frodo.idm.mapping.deleteMapping(oldId);
    });
  }
  stopProgressIndicator(
    spinnerId,
    run.hasFailures
      ? 'Some mappings could not be renamed.'
      : `Successfully renamed ${mappings.length} mappings to ${
          legacy ? 'legacy' : 'new'
        } naming scheme.`,
    run.hasFailures ? 'fail' : 'success'
  );
  return run.finish();
}

/**
 * Helper that extracts mapping scripts from a mapping object
 * @param {MappingSkeleton} mapping The mapping object
 * @param {string} directory The directory to extract scripts to within the base directory
 * @returns {boolean} true if at least one script got extracted, false otherwise
 */
export function extractMappingScriptsToDirectory(
  mapping: MappingSkeleton,
  directory: string = nameInStem(mapping.name, '')
): boolean {
  const scripts = extractableScripts(mapping, mapping.name);
  if (!scripts.length) return false;
  for (const script of scripts) {
    const objectSource = getObjectByPath(mapping, script.path);
    let fileName = script.path;
    if (getTopString(script.path) === 'policies') {
      const situation = getObjectByPathExcludeLast(
        mapping,
        script.path
      ).situation;
      fileName = `${situation}.${getLastString(script.path)}`;
    } else if (getTopString(script.path) === 'properties') {
      let source = getObjectByPathExcludeLast(mapping, script.path).source;
      if (!source) source = 'SOURCE';
      let target = getObjectByPathExcludeLast(mapping, script.path).target;
      if (!target) target = 'TARGET';
      fileName = `${source}.${target}.${getLastString(script.path)}`;
    }
    objectSource.source = extractDataToFile(
      script.source,
      `${nameInStem(fileName, `.${script.type}`)}.${script.type}`,
      directory
    );
  }
  return true;
}

/**
 * Helper that writes mappings in the sync IDM config entity to a directory
 * @param {SyncSkeleton} sync The sync IDM config entity
 * @param {string} directory The directory to save the entity to within the base directory
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {OperationRun} run Optional. When given, every legacy mapping and the file that lists them are one operation of the run: a failure is printed and recorded and the others are still written. Without it the first failure is thrown.
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 */
export function writeSyncJsonToDirectory(
  sync: SyncSkeleton,
  directory: string = 'sync',
  includeMeta: boolean = true,
  extract: boolean = false,
  run?: OperationRun,
  keepModifiedProperties: boolean = false
) {
  // one operation of the run, or just the operation when there is no run
  const attempt = (name: string, operation: () => void) => {
    try {
      operation();
      run?.recordSuccess();
    } catch (error) {
      if (!run) throw error;
      printError(error);
      run.recordFailure(name, error);
    }
  };
  const mappingPaths = [];
  for (const mapping of sync.mappings) {
    if (!mapping) {
      // Skip null/malformed entries in the tenant's sync.json mappings array.
      continue;
    }
    attempt(`sync/${mapping.name}`, () => {
      const fileName = getTypedFilename(mapping.name, 'sync');
      // the folder of the mapping, which the list refers to
      const folder = nameInStem(mapping.name, '');
      if (
        extract &&
        extractMappingScriptsToDirectory(mapping, `${directory}/${folder}`)
      ) {
        mappingPaths.push(
          extractDataToFile(
            mapping,
            `${folder}/${fileName}`,
            directory,
            keepModifiedProperties
          )
        );
      } else {
        mappingPaths.push(
          extractDataToFile(
            mapping,
            fileName,
            directory,
            keepModifiedProperties
          )
        );
      }
    });
  }
  sync.mappings = mappingPaths;
  attempt('sync.idm.json', () =>
    saveToFile(
      'idm',
      sync,
      '_id',
      getFilePath(`${directory}/sync.idm.json`, true),
      includeMeta,
      keepModifiedProperties
    )
  );
}

/**
 * Helper that writes a mapping IDM config entity to a directory
 * @param {MappingSkeleton} function The mapping IDM config entity
 * @param {string} directory The directory to save the entity to within the base directory
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 */
export function writeMappingJsonToDirectory(
  mapping: MappingSkeleton,
  directory: string = '.',
  includeMeta: boolean = true,
  extract: boolean = false,
  keepModifiedProperties: boolean = false
) {
  const mappingType = getMappingTypeFromId(mapping._id);
  const fileName = getTypedFilename(mapping.name, mappingType);
  const folder = `${directory}/${nameInStem(mapping.name, '')}`;
  let filePath;
  if (extract && extractMappingScriptsToDirectory(mapping, folder)) {
    filePath = exportedFilePath(`${folder}/${fileName}`);
  } else {
    filePath = getFilePath(`${directory}/${fileName}`, true);
  }
  saveToFile(
    mappingType,
    mapping,
    '_id',
    filePath,
    includeMeta,
    keepModifiedProperties
  );
}

/**
 * Helper that reads the sync IDM config entity from files
 * @param {{ path: string; content: string }[]} files the files to read the sync IDM config entity object from
 * @returns {SyncSkeleton} the sync IDM config entity
 */
export function getLegacyMappingsFromFiles(
  files: { path: string; content: string }[]
): SyncSkeleton {
  const syncFiles = files.filter((f) => f.path.endsWith('/sync.idm.json'));
  if (syncFiles.length > 1) {
    throw new FrodoError('Multiple sync.idm.json files found in idm directory');
  }
  const sync = {
    _id: 'sync',
    mappings: [],
  };
  if (syncFiles.length === 1) {
    const file = syncFiles[0];
    const jsonData = JSON.parse(file.content);
    const syncData = jsonData.sync ?? jsonData.idm?.sync;
    const syncJsonDir = path.dirname(file.path);
    if (syncData?.mappings) {
      for (const mapping of syncData.mappings) {
        let resolvedMapping: any;
        if (typeof mapping === 'string') {
          resolvedMapping = getExtractedJsonData(mapping, syncJsonDir);
        } else {
          resolvedMapping = mapping;
        }
        resolveAllExtractedScriptsForImport(
          resolvedMapping,
          extractedObjectFolder(syncJsonDir, mapping, resolvedMapping.name)
        );
        sync.mappings.push(resolvedMapping);
      }
    }
  }
  return sync;
}

/**
 * Helper that reads mapping (non-legacy) config entities from files
 * @param {{ path: string; content: string }[]} mappingFiles the files to read the mapping (non-legacy) config entities from
 * @returns {Record<string, MappingSkeleton>} the mapping (non-legacy) config entities
 */
export function getNewMappingsFromFiles(
  mappingFiles: { path: string; content: string }[]
): Record<string, MappingSkeleton> {
  const mappingEntries: [string, MappingSkeleton][] = [];
  for (const f of mappingFiles.filter((f) => f.path.endsWith('mapping.json'))) {
    const parsed = parseAndResolveMappingFile(f);
    mappingEntries.push(...Object.entries(parsed));
  }
  const mapping = Object.fromEntries(mappingEntries) as Record<
    string,
    MappingSkeleton
  >;
  return mapping;
}

/**
 * Helper that gets a mapping's type (either 'sync' or 'mapping') from it's id
 * @param {string} mappingId the mapping id
 * @returns {string} the mapping type
 */
export function getMappingTypeFromId(mappingId: string): string {
  return isLegacyMapping(mappingId) ? 'sync' : 'mapping';
}

/**
 * Helper that returns the mapping name given the mapping's id.
 * @param {string} mappingId the mapping id
 * @returns {string} the mapping name
 */
export function getMappingNameFromId(mappingId: string): string | undefined {
  if (!mappingId) {
    return undefined;
  }
  return mappingId.startsWith('mapping/') || mappingId.startsWith('sync/')
    ? mappingId.substring(mappingId.indexOf('/') + 1)
    : mappingId;
}

/**
 * Helper that returns mapping file data as import data
 *
 * @param {string} file the file path
 * @returns {MappingExportInterface} the import data
 */
function getMappingImportDataFromFile(file: string): MappingExportInterface {
  const filePath = getFilePath(file);
  const data = fs.readFileSync(filePath, 'utf8');
  let importData = JSON.parse(data);
  const baseDir = path.dirname(filePath);
  // If importing from file not in export format, put it into export format
  if (!importData.sync && !importData.mapping) {
    const mapping = importData;
    importData = createMappingExportTemplate();

    if (mapping.idm) {
      importData.sync = getLegacyMappingsFromFiles([
        {
          path: `${baseDir}/sync.idm.json`,
          content: data,
        },
      ]);
    } else if (isLegacyMapping(mapping._id)) {
      resolveAllExtractedScriptsForImport(mapping, baseDir);
      importData.sync.mappings.push(mapping);
    } else {
      resolveAllExtractedScriptsForImport(mapping, baseDir);
      importData.mapping[mapping._id] = mapping;
    }
  } else {
    if (importData.mapping) {
      Object.values(importData.mapping).forEach((m) => {
        resolveAllExtractedScriptsForImport(m, baseDir);
      });
    }
  }
  if (!importData.sync && importData.mapping) {
    importData.sync = { id: 'sync', mappings: [] };
  } else if (importData.sync && !importData.mapping) {
    importData.mapping = {};
  }
  return importData;
}
