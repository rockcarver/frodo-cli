import fs from 'fs';
import path from 'path';
import {
  frodo,
  FrodoError,
  type ConfigEntityExportInterface,
  type IdObjectSkeletonInterface,
  type ManagedObjectSchema,
  type MappingSkeleton,
  type PropertyContainer,
  type ManagedObjectSchemaRelationshipPropertyFields as RelationshipPropertyFields,
  type ManagedObjectSchemaRelationshipReverseFields as RelationshipReverseCreateFields,
  type ManagedObjectSchemaPropertyFields as SchemaPropertyFields,
  type SyncSkeleton,
} from '@rockcarver/frodo-lib';
import { confirmChange } from '../utils/BulkDeleteGuard';
import {
  exportedFilePath,
  extractDataToFile,
  extractedObjectFolder,
  getExtractedData,
  getExtractedJsonData,
} from '../utils/Config';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { idPath, nameInStem } from '../utils/ConfigTreePath';
import { canPrompt } from '../utils/interactive/PromptGateState';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import c from '../utils/terminal/ColorTheme';
import {
  createObjectTable,
  createProgressIndicator,
  createTable,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';
import {
  createFileEncrypter,
  getWithOpenedSecrets,
  isEncryptedSecret,
  warnNotExtracted,
} from './ExportSecretsOps';
import {
  configWritesOf,
  guardOfConfigWrites,
  sayWouldImport,
  type ImportGate,
  type ReplacementSource,
} from './IdmReplacementGuard';
import {
  getLegacyMappingsFromFiles,
  writeMappingJsonToDirectory,
  writeSyncJsonToDirectory,
} from './MappingOps';
import type { ReplacementGuard } from './ReplacementGuard';

const {
  buildManagedObjectSchemaRelationshipPropertyPayload:
    buildRelationshipPropertyPayload,
  buildManagedObjectSchemaPropertyPayload: buildSchemaPropertyPayload,
  extractManagedObjectSchemaRelationshipPropertyFields:
    extractRelationshipFields,
  extractManagedObjectSchemaPropertyFields: extractSchemaPropertyFields,
  inferManagedObjectSchemaRelationshipReverseIdentity: inferReverseIdentity,
  navigatePropertyPath,
  navigateToPropertyContainer,
  parseSubPropertyPath,
  setSchemaProperty,
  toManagedObjectSchemaRelationshipReverseFields: toReverseDescriptorFields,
} = frodo.idm.managed.schema;

const { getFilePath, getTypedFilename, readFiles, getWorkingDirectory } =
  frodo.utils;

const {
  readConfigEntities,
  exportConfigEntity,
  exportConfigEntities,
  deleteConfigEntity,
  importConfigEntities,
  readSubConfigEntity,
  importSubConfigEntity,
} = frodo.idm.config;
const { countManagedObjects: countManagedObjectsOfType } = frodo.idm.managed;
const {
  readManagedObjectSchema,
  updateManagedObjectSchemaProperty,
  createManagedObjectSchemaFlatProperty,
  updateManagedObjectSchemaFlatProperty,
  removeManagedObjectSchemaFlatProperty,
  createManagedObjectSchemaRelationshipProperty: createRelationshipPropertyLib,
  updateManagedObjectSchemaRelationshipProperty: updateRelationshipPropertyLib,
  removeManagedObjectSchemaRelationshipProperty: removeRelationshipPropertyLib,
  readManagedObjectSchemaRelationshipPropertyOrNull:
    tryReadRelationshipProperty,
} = frodo.idm.managed.schema;
const { testConnectorServers } = frodo.idm.system;

type MatchResult = { path: string; source: string; type: string };

/**
 * Warn about and list offline remote connector servers
 * @return {Promise<boolean>} a promise that resolves to true if a warning was printed, false otherwise
 */
export async function warnAboutOfflineConnectorServers(): Promise<boolean> {
  try {
    const all = await testConnectorServers();
    const offline = all
      .filter((status) => !status.ok)
      .map((status) => status.name);
    if (offline.length > 0) {
      printMessage(
        `\nThe following connector server(s) are offline and their connectors and configuration unavailable:\n${offline.join(
          '\n'
        )}`,
        'warn'
      );
      return true;
    }
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * List all IDM configuration objects
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function listAllConfigEntities(): Promise<boolean> {
  try {
    const configurations = await readConfigEntities();
    for (const configEntity of configurations) {
      printMessage(`${configEntity._id}`, 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

type ObjectSkeleton = IdObjectSkeletonInterface & {
  name: string;
};

export type ManagedSkeleton = IdObjectSkeletonInterface & {
  objects: ObjectSkeleton[];
};

type ManagedObjectTypeConfig = ObjectSkeleton & {
  schema?: ManagedObjectSchema;
};

/**
 * Export an IDM configuration object.
 * @param {string} id the desired configuration object
 * @param {string} file optional export file name (or directory name if exporting mappings separately)
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportConfigEntityToFile(
  id: string,
  file?: string,
  includeMeta: boolean = true,
  extract: boolean = false,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  try {
    const exportData = await exportConfigEntity(id);
    if (!extract) {
      const fileName = file || getTypedFilename(`${id}`, 'idm');
      saveJsonToFile(
        exportData,
        getFilePath(fileName, true),
        includeMeta,
        false,
        keepModifiedProperties
      );
      return true;
    }
    if (id === 'sync') {
      writeSyncJsonToDirectory(
        exportData.idm[id] as SyncSkeleton,
        'sync',
        includeMeta,
        extract,
        undefined,
        keepModifiedProperties
      );
      return true;
    }
    if (id === 'managed') {
      writeManagedJsonToDirectory(
        exportData.idm[id] as ManagedSkeleton,
        'managed',
        includeMeta,
        extract,
        undefined,
        keepModifiedProperties
      );
      return true;
    }
    writeIdmObjectToDirectory(
      exportData.idm[id],
      '.',
      includeMeta,
      extract,
      keepModifiedProperties
    );
    return true;
  } catch (error) {
    printError(error, `Error exporting config entity ${id}`);
  }
  return false;
}

/**
 * Name of the file that holds the raw configuration object of an IDM config entity: the id with
 * the characters a file name cannot hold replaced by a dash, and `.json`, which is how the conf
 * directory of IDM names its files (`provisioner.openicf-<name>.json` holds
 * `provisioner.openicf/<name>`). It never ends in `.idm.json`, so a raw file is not taken for a
 * Frodo export when a directory is imported with -A.
 * @param {string} entityId the config entity id/name
 * @return {string} the file name
 */
export function getRawConfigEntityFilename(entityId: string): string {
  return `${entityId.replace(/[\\/:*?"<>|]+/g, '-')}.json`;
}

/**
 * Whether parsed JSON has the `idm` wrapper of a Frodo export of IDM configuration objects.
 * @param {unknown} parsed the parsed file
 * @return {boolean} true if the wrapper is there
 */
function hasIdmExportWrapper(parsed: unknown): boolean {
  const idm = (parsed as { idm?: unknown } | null)?.idm;
  return typeof idm === 'object' && idm !== null && !Array.isArray(idm);
}

/**
 * Whether parsed JSON is a Frodo export of IDM configuration objects, as opposed to a raw
 * configuration object: the wrapper is there and holds nothing but configuration objects (every
 * member is an object with an `_id`).
 * @param {unknown} parsed the parsed file
 * @return {boolean} true if it is an export
 */
function isIdmExport(parsed: unknown): boolean {
  if (!hasIdmExportWrapper(parsed)) return false;
  const members = Object.values((parsed as { idm: object }).idm);
  return (
    members.length > 0 &&
    members.every(
      (member) =>
        typeof member === 'object' &&
        member !== null &&
        typeof (member as IdObjectSkeletonInterface)._id === 'string'
    )
  );
}

/**
 * Make sure that a file that is imported as a Frodo export has the `idm` wrapper, and say what to
 * do when it has not. Without this the library fails with "Cannot convert undefined or null to
 * object", and for `sync` and `managed` the unwrapped file was read as a configuration object
 * without mappings or managed objects and imported as that, which replaced the configuration of
 * the tenant with an empty one.
 * For `sync` and `managed` the file must also hold that entity: the wrapped one, or the one at the
 * top level that the files of the versions before 3.0 have.
 * @param {unknown} parsed the parsed file
 * @param {string} filePath the path of the file, for the message
 * @param {string} entityId the entity that is imported, when it is named
 * @param {'single' | 'all' | 'directory'} form how the file is imported (-i or -f, -a -f, -A), which decides what the message says to do instead: --raw cannot be combined with -a or -A
 * @throws {FrodoError} if the file has no wrapper, or does not hold the `sync` or `managed` entity
 */
function assertIdmExport(
  parsed: unknown,
  filePath: string,
  entityId?: string,
  form: 'single' | 'all' | 'directory' = 'single'
): void {
  const legacy = entityId
    ? (parsed as Record<string, unknown> | null)?.[entityId]
    : undefined;
  const wrapped = entityId
    ? (parsed as { idm?: Record<string, unknown> } | null)?.idm?.[entityId]
    : undefined;
  if (entityId === 'sync' || entityId === 'managed') {
    if (typeof wrapped === 'object' && wrapped !== null) return;
    if (typeof legacy === 'object' && legacy !== null) return;
    if (hasIdmExportWrapper(parsed)) {
      throw new FrodoError(
        `${filePath} holds no "${entityId}" configuration object: nothing was imported`
      );
    }
  } else if (hasIdmExportWrapper(parsed)) {
    return;
  }
  const instead = {
    single:
      'If it holds a configuration object as IDM serves it, import it with --raw.',
    all: 'If it holds one configuration object as IDM serves it, import it with --raw and without -a.',
    directory:
      'A directory import reads Frodo exports only. If it holds a configuration object as IDM serves it, import that file on its own with -i <id> --raw -f <file>.',
  }[form];
  throw new FrodoError(
    `${filePath} is not a Frodo IDM export: it has no "idm" wrapper. ${instead}`
  );
}

/**
 * Export an IDM configuration object as IDM serves it: only the configuration object, without the
 * `idm` wrapper, without metadata, revision and modified properties (this export has no option to
 * keep them) and with the scripts inline (nothing is extracted). Import it with
 * `importRawConfigEntityFromFile`.
 * @param {string} id the desired configuration object
 * @param {string} file optional export file name. Default: `<id>.json`, see {@link getRawConfigEntityFilename}
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportRawConfigEntityToFile(
  id: string,
  file?: string
): Promise<boolean> {
  try {
    const exportData = await exportConfigEntity(id);
    // the library keys the entity by its own _id
    const entity = exportData.idm[id] ?? Object.values(exportData.idm)[0];
    if (!entity) {
      throw new FrodoError(`Config entity ${id} has no content`);
    }
    saveJsonToFile(
      entity,
      getFilePath(file || getRawConfigEntityFilename(id), true),
      false
    );
    return true;
  } catch (error) {
    printError(error, `Error exporting config entity ${id}`);
  }
  return false;
}

/**
 * Export an IDM configuration managed object.
 * @param {string} name the desired configuration object
 * @param {string} file optional export file name
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportManagedObjectToFile(
  name: string,
  file?: string,
  extract: boolean = false
): Promise<boolean> {
  try {
    const encrypter = createFileEncrypter();
    // a read, not an export of the library: its secrets are encrypted here, before anything of it is written
    const exportData = encrypter.encrypt(
      (await readSubConfigEntity('managed', name)) as ObjectSkeleton
    );
    if (extract) {
      // the folder of the object, which its references are relative to
      const folder = nameInStem(name, '');
      if (extractManagedObjectScriptsToDirectory(exportData, folder)) {
        const fileName = getTypedFilename(name, 'managed');
        saveJsonToFile(
          exportData,
          exportedFilePath(`${folder}/${fileName}`),
          false
        );
        encrypter.report();
        return true;
      }
    }
    const fileName = file || getTypedFilename(name, 'managed');
    saveJsonToFile(exportData, getFilePath(fileName, true), false);
    encrypter.report();
    return true;
  } catch (error) {
    printError(error, `Error exporting config managed object ${name}`);
  }
  return false;
}

/**
 * Export every IDM managed object type to its own file
 * Every managed object type is one operation of an {@link OperationRun}: a type that cannot be
 * written (or whose scripts cannot be extracted) is printed and named in one summary, and the
 * others are still written, as is the file that lists them. A failure to read the managed object
 * configuration ends the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report types that could not be exported but still succeed. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportManagedObjectsToFiles(
  includeMeta: boolean = true,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'managed object', allowFailures });
  try {
    const exportData = await exportConfigEntity('managed');
    writeManagedJsonToDirectory(
      exportData.idm['managed'] as ManagedSkeleton,
      'managed',
      includeMeta,
      true,
      run
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the managed object configuration could not be read
    printError(error, `Error exporting managed objects`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export all IDM configuration objects
 * The library reports every configuration object it could or could not export to the result callback
 * of an {@link OperationRun}, so the objects that can be exported are written to the file and one
 * summary names the ones that could not be.
 * @param {string} file file to export to
 * @param {string} entitiesFile JSON file that specifies the config entities to export/import
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report objects that could not be exported but still succeed. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportAllConfigEntitiesToFile(
  file?: string,
  entitiesFile?: string,
  includeMeta: boolean = true,
  allowFailures: boolean = false,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'config entity', allowFailures });
  try {
    const options = getIdmImportExportOptions(entitiesFile);
    const exportData = await exportConfigEntities(
      {
        entitiesToExport: options.entitiesToExportOrImport,
      },
      run.resultCallback()
    );
    let fileName = getTypedFilename(`all`, `idm`);
    if (file) {
      fileName = file;
    }
    // the file is one more operation: when it cannot be written, that is named too
    await run.run(fileName, () =>
      saveJsonToFile(
        exportData,
        getFilePath(fileName, true),
        includeMeta,
        false,
        keepModifiedProperties
      )
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the library could not even list the configuration objects
    printError(error, `Error exporting idm config to file`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export all IDM configuration objects to separate files
 * The library reports every configuration object it could not export to the result callback of an
 * {@link OperationRun}; every object it could export is written to its own file, a file that
 * cannot be written is a failure of that object only, and one summary names the failed objects.
 * @param {string} entitiesFile JSON file that specifies the config entities to export/import
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {boolean} allowFailures true to report objects that could not be exported but still succeed. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportAllConfigEntitiesToFiles(
  entitiesFile?: string,
  includeMeta: boolean = true,
  extract: boolean = false,
  allowFailures: boolean = false,
  keepModifiedProperties: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'config entity', allowFailures });
  try {
    const options = getIdmImportExportOptions(entitiesFile);
    // an object is counted once, when it is written: the library's successes are not counted here
    const reportFailure = run.resultCallback();
    const exportData = await exportConfigEntities(
      {
        entitiesToExport: options.entitiesToExportOrImport,
      },
      (error, result) => {
        if (error) reportFailure(error, result);
      }
    );
    for (const [id, obj] of Object.entries(exportData.idm)) {
      if (!obj) continue;
      await run.run(id, () => {
        if (!extract) {
          saveToFile(
            'idm',
            obj,
            '_id',
            exportedFilePath(`${idPath(id, '.idm.json')}.idm.json`),
            includeMeta,
            keepModifiedProperties
          );
          return;
        }
        if (id === 'sync') {
          writeSyncJsonToDirectory(
            obj as SyncSkeleton,
            'sync',
            includeMeta,
            extract,
            undefined,
            keepModifiedProperties
          );
          return;
        }
        if (id === 'managed') {
          writeManagedJsonToDirectory(
            obj as ManagedSkeleton,
            'managed',
            includeMeta,
            extract,
            undefined,
            keepModifiedProperties
          );
          return;
        }
        if (id.startsWith('mapping/')) {
          writeMappingJsonToDirectory(
            obj as MappingSkeleton,
            'mapping',
            includeMeta,
            extract,
            keepModifiedProperties
          );
          return;
        }
        writeIdmObjectToDirectory(
          obj,
          '.',
          includeMeta,
          extract,
          keepModifiedProperties
        );
      });
    }
    return run.finish();
  } catch (error) {
    // not an item failure: the library could not even list the configuration objects
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Result callback for the imports of one config entity: the library reports the entity (or the
 * error that names it) to it. A failure is printed and remembered, so that the function can
 * answer with the outcome and leave the exit code to its caller (cli record 0033).
 * @returns {{callback: Function, failed: () => boolean}} the callback for the library and the answer to "did it fail"
 */
function singleImportCallback(): {
  callback: (error?: FrodoError) => void;
  failed: () => boolean;
} {
  let failed = false;
  return {
    callback: (error?: FrodoError) => {
      if (!error) return;
      printError(error);
      failed = true;
    },
    failed: () => failed,
  };
}

/** Where the data of an import of one file comes from, in the words of a question. */
function fileSource(filePath: string): ReplacementSource {
  return { source: `file ${printable(filePath)}`, inSource: 'in the file' };
}

/**
 * The configuration objects that an import of many writes: those that the entities file names, or all of them.
 * @param {Record<string, unknown>} entities the objects, by id
 * @param {string[]} wanted the ids of the entities file; empty for all
 * @returns {Record<string, unknown>} the objects that are written
 */
function selectedEntities(
  entities: Record<string, unknown>,
  wanted: string[]
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entities ?? {}).filter(
      ([id]) => id !== 'meta' && (!wanted?.length || wanted.includes(id))
    )
  );
}

/**
 * The gate of `idm schema object import`: it asks before the import deletes a managed object type or a connector mapping
 * (`guardOfConfigWrites`), and then, as it always did, before it changes the schema of a type. A run that will be refused for
 * the schema anyway, because nobody can be asked, reads nothing: its refusal names `-y`, what `-y` also agrees to, and
 * `--dry-run`. A dry run shows the plan and names the types whose schema the file defines, and asks nothing.
 * @param {ReplacementGuard} guard what the command line said
 * @returns {ImportGate} the gate
 */
export function schemaImportGate(guard: ReplacementGuard): ImportGate {
  return async (entities, from) => {
    const managed = entities.managed as
      { objects?: { name: string; schema?: unknown }[] } | undefined;
    const schemaTypes = getSchemaBearingObjectNames(managed?.objects || []);
    warnSchemaChanges(schemaTypes);
    const askSchema = schemaTypes.length > 0 && !guard.dryRun;
    const refusedForSchema = askSchema && !guard.yes && !canPrompt();
    if (!refusedForSchema) {
      const outcome = await guardOfConfigWrites(
        configWritesOf(entities, from),
        guard
      );
      if (outcome !== 'go' || !askSchema) return outcome;
    }
    if (!(await confirmSchemaChange(guard.yes === true, true))) {
      printMessage('Import aborted.', 'warn');
      return 'refused';
    }
    return 'go';
  };
}

/**
 * Says which managed object types an import defines the schema of.
 * @param {string[]} names the types; nothing is said when there is none
 */
export function warnSchemaChanges(names: string[]): void {
  if (names.length === 0) return;
  printMessage(
    '\nThis import defines the schema of the following managed object type(s), not just their configuration:',
    'warn'
  );
  for (const name of names) {
    printMessage(`  - ${name}`, 'warn');
  }
}

/**
 * The question about a change of the schema of a managed object type.
 * @param {boolean} yes true if `-y` was given
 * @param {boolean} replaces true if the import writes the whole configuration, so that `-y` also agrees to deletions, which the refusal says
 * @returns {Promise<boolean>} true if the import may go on; a refusal has been printed otherwise
 */
export function confirmSchemaChange(
  yes: boolean,
  replaces = false
): Promise<boolean> {
  return confirmChange({
    question:
      '\nSchema changes affect every existing and future record of that managed object type. Continue?',
    yes,
    hint: `Pass -y/--yes to proceed with this schema change non-interactively.${replaces ? ' It also agrees to the deletion of the managed object types that the import lacks: --dry-run shows them.' : ''}`,
  });
}

/**
 * Import an IDM configuration object by id from file.
 * @param {string} entityId the configuration object to import
 * @param {string} file optional file to import
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {ImportGate} gate optional: what is asked before anything is sent (`deletionGate`). Default: nothing
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importConfigEntityByIdFromFile(
  entityId: string,
  file?: string,
  validate: boolean = false,
  gate?: ImportGate
): Promise<boolean> {
  try {
    if (!file) {
      file = getTypedFilename(entityId, 'idm');
    }
    const filePath = getFilePath(file);

    const fileData = fs.readFileSync(
      path.resolve(process.cwd(), filePath),
      'utf8'
    );

    const parsed = JSON.parse(fileData);
    assertIdmExport(parsed, filePath, entityId);

    let importData;
    if (entityId === 'sync') {
      const syncData = getLegacyMappingsFromFiles([
        {
          content: fileData,
          path: `${path.dirname(filePath)}/sync.idm.json`,
        },
      ]);
      importData = { idm: { sync: syncData } };
    } else if (entityId === 'managed') {
      const managedData = getManagedObjectsFromFiles([
        {
          content: fileData,
          path: `${path.dirname(filePath)}/managed.idm.json`,
        },
      ]);
      importData = { idm: { managed: managedData } };
    } else {
      importData = parsed;
      const entity = importData.idm?.[entityId];
      if (entity) {
        const baseDir = path.dirname(filePath);
        resolveAllExtractedScriptsForImport(entity, baseDir);
        importData.idm[entityId] = entity;
      }
    }

    if (gate) {
      const written = Object.fromEntries(
        Object.entries(importData.idm ?? {}).filter(([id]) => id === entityId)
      );
      const outcome = await gate(written, fileSource(filePath));
      if (outcome === 'refused') return false;
      if (outcome === 'preview') {
        sayWouldImport(Object.keys(written));
        return true;
      }
    }

    const imported = singleImportCallback();
    await importConfigEntities(
      importData,
      entityId,
      {
        entitiesToImport: undefined,
        validate,
      },
      imported.callback
    );
    return !imported.failed();
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Import the raw configuration object of an IDM config entity, as `exportRawConfigEntityToFile`
 * writes it and as IDM serves it: no `idm` wrapper, no metadata, the scripts inline. A file that
 * has the wrapper of a Frodo export is refused, because importing it as the object would replace
 * the configuration with the wrapper.
 * @param {string} entityId the config entity id/name. When it is not given, the file has to say
 * which entity it is with its `_id`. When both are given, they must agree.
 * @param {string} file the file to import. Default: `<id>.json`, see {@link getRawConfigEntityFilename}
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {ImportGate} gate optional: what is asked before anything is sent (`deletionGate`). Default: nothing
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importRawConfigEntityFromFile(
  entityId?: string,
  file?: string,
  validate: boolean = false,
  gate?: ImportGate
): Promise<boolean> {
  let filePath: string;
  let indicatorId: string;
  try {
    if (!entityId && !file) {
      throw new FrodoError(
        'Raw import needs the id of the config entity (-i) or a file (-f) that holds it'
      );
    }
    filePath = getFilePath(file || getRawConfigEntityFilename(entityId));
    const parsed = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), filePath), 'utf8')
    );
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new FrodoError(
        `${filePath} does not hold a configuration object: --raw needs one JSON object`
      );
    }
    if (isIdmExport(parsed)) {
      throw new FrodoError(
        `${filePath} is a Frodo IDM export: it has an "idm" wrapper around the configuration objects. Import it without --raw.`
      );
    }
    if (parsed._id !== undefined && typeof parsed._id !== 'string') {
      throw new FrodoError(`${filePath} has an _id that is not a string`);
    }
    const fileId: string | undefined = parsed._id;
    if (entityId && fileId && fileId !== entityId) {
      throw new FrodoError(
        `${filePath} holds the configuration object "${fileId}", not "${entityId}": nothing was imported`
      );
    }
    const id: string = entityId || fileId;
    if (!id) {
      throw new FrodoError(
        `${filePath} has no _id, so it does not say which configuration object it holds: name it with -i/--entity-id`
      );
    }
    const entity = { ...parsed, _id: id } as IdObjectSkeletonInterface;

    if (gate) {
      const outcome = await gate({ [id]: entity }, fileSource(filePath));
      if (outcome === 'refused') return false;
      if (outcome === 'preview') {
        sayWouldImport([id]);
        return true;
      }
    }

    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing ${filePath}...`
    );
    const imported = singleImportCallback();
    await importConfigEntities(
      { idm: { [id]: entity } } as ConfigEntityExportInterface,
      id,
      {
        entitiesToImport: undefined,
        validate,
      },
      imported.callback
    );
    stopProgressIndicator(
      indicatorId,
      imported.failed()
        ? `Error importing ${id} from ${filePath}.`
        : `Imported ${id} from ${filePath}.`,
      imported.failed() ? 'fail' : 'success'
    );
    return !imported.failed();
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error importing ${filePath}.`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Delete IDM config Entity by id
 * @param {String} id saml entityId
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteConfigEntityById(
  entityId: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${entityId}...`
  );
  try {
    await deleteConfigEntity(entityId);
    stopProgressIndicator(spinnerId, `Deleted ${entityId}.`, 'success');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Import first IDM configuration object from file.
 * @param {string} file optional file to import
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {ImportGate} gate optional: what is asked before anything is sent (`deletionGate`). Default: nothing
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importFirstConfigEntityFromFile(
  file: string,
  validate: boolean = false,
  gate?: ImportGate
): Promise<boolean> {
  const filePath = getFilePath(file);
  let indicatorId: string;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      `Importing ${filePath}...`
    );
  };
  try {
    const fileData = fs.readFileSync(
      path.resolve(process.cwd(), filePath),
      'utf8'
    );

    const parsed = JSON.parse(fileData);
    assertIdmExport(parsed, filePath);
    const allEntities = Object.entries(parsed.idm)
      .filter(([id]) => id !== 'meta')
      .map(([, val]) => val) as IdObjectSkeletonInterface[];

    if (allEntities.length === 0) {
      startIndicator();
      stopProgressIndicator(indicatorId, `No items to import.`, 'success');
      return true;
    }

    const entity = allEntities[0];
    const entityId = entity._id;

    const baseDir = path.dirname(filePath);
    resolveAllExtractedScriptsForImport(entity, baseDir);

    const importData: ConfigEntityExportInterface = {
      idm: { [entityId]: entity },
    };

    if (entityId === 'sync') {
      importData.idm.sync = getLegacyMappingsFromFiles([
        {
          content: fileData,
          path: `${baseDir}/sync.idm.json`,
        },
      ]);
    }

    if (entityId === 'managed') {
      importData.idm.managed = getManagedObjectsFromFiles([
        {
          content: fileData,
          path: `${baseDir}/managed.idm.json`,
        },
      ]);
    }

    if (gate) {
      const outcome = await gate(importData.idm, fileSource(filePath));
      if (outcome === 'refused') return false;
      if (outcome === 'preview') {
        sayWouldImport(Object.keys(importData.idm));
        return true;
      }
    }

    startIndicator();
    const imported = singleImportCallback();
    await importConfigEntities(
      importData,
      entityId,
      {
        entitiesToImport: undefined,
        validate,
      },
      imported.callback
    );
    stopProgressIndicator(
      indicatorId,
      imported.failed()
        ? `Error importing ${entityId} from ${filePath}.`
        : `Imported ${entityId} from ${filePath}.`,
      imported.failed() ? 'fail' : 'success'
    );
    return !imported.failed();
  } catch (error) {
    startIndicator();
    stopProgressIndicator(indicatorId, `Error importing ${filePath}.`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Import all IDM configuration objects from a single file
 * The library reports every config entity to the result callback of an {@link OperationRun}: the
 * entities that can be imported are imported, one summary names the ones that could not be, and
 * a file that cannot be read or parsed ends the command whatever `--allow-failures` says.
 * @param {string} file the file with the configuration objects
 * @param {string} entitiesFile JSON file that specifies the config entities to export/import
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {boolean} allowFailures true to report entities that could not be imported but still succeed. Default: false
 * @param {ImportGate} gate optional: what is asked before anything is sent (`deletionGate`). Default: nothing
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importAllConfigEntitiesFromFile(
  file: string,
  entitiesFile?: string,
  validate: boolean = false,
  allowFailures: boolean = false,
  gate?: ImportGate
): Promise<boolean> {
  const run = new OperationRun({ unit: 'config entity', allowFailures });
  let indicatorId: string;
  let filePath;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      `Importing config entities from ${filePath}...`
    );
  };
  try {
    filePath = getFilePath(file);
    const baseDir = path.dirname(filePath);
    const importData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assertIdmExport(importData, filePath, undefined, 'all');
    resolveAllExtractedScriptsForImport(importData, baseDir);
    const options = getIdmImportExportOptions(entitiesFile);
    if (gate) {
      const written = selectedEntities(
        importData.idm,
        options.entitiesToExportOrImport
      );
      const outcome = await gate(written, fileSource(filePath));
      if (outcome === 'refused') return false;
      if (outcome === 'preview') {
        sayWouldImport(Object.keys(written));
        return run.finish();
      }
    }
    startIndicator();
    await importConfigEntities(
      importData as ConfigEntityExportInterface,
      undefined,
      {
        entitiesToImport: options.entitiesToExportOrImport,
        validate,
      },
      run.resultCallback()
    );
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some config entities could not be imported from ${filePath}.`
        : `Imported config entities`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read or the import could not start
    startIndicator();
    stopProgressIndicator(
      indicatorId,
      `Error importing config entities from ${filePath}.`,
      'fail'
    );
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Identifies which incoming managed-object type entries carry a schema
 * definition, to gate schema-bearing 'frodo idm schema object import'
 * calls behind an explicit confirmation before writing. Managed-object
 * CONFIGURATION (this command) is a superset of managed-object SCHEMA
 * (each object entry's own .schema key) — most configuration edits
 * (notifications, meta, etc.) don't touch schema at all, so this only
 * flags the subset of incoming objects that carry a schema.
 *
 * Deliberately does not compare against the live tenant's current schema
 * (which would need an extra read per type): a type carrying a schema key
 * is flagged whether or not that schema would actually change anything,
 * trading a small amount of false-positive friction for not depending on
 * an extra live read succeeding to make the correct safety call. Does not
 * read or write anything itself; pure/synchronous over the parsed import
 * data already in hand.
 * @param {{name: string; schema?: unknown}[]} objects incoming managed-object type entries about to be imported
 * @returns {string[]} the object type names that carry a schema definition
 */
export function getSchemaBearingObjectNames(
  objects: { name: string; schema?: unknown }[]
): string[] {
  return objects.filter((object) => object.schema).map((object) => object.name);
}

/**
 * Import an individual managed object from a file
 * @param {string} file the file containing the managed object
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {boolean} dryRun True to send nothing and say what would be imported. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importManagedObjectFromFile(
  file: string,
  validate: boolean = false,
  dryRun: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  let filePath: string;
  try {
    filePath = getFilePath(file);
    const fileData = fs.readFileSync(filePath, 'utf8');
    const importData = JSON.parse(fileData);
    const baseDir = path.dirname(filePath);
    resolveAllExtractedScriptsForImport(importData, baseDir);
    if (dryRun) {
      printMessage(
        `Dry run: nothing was sent. The import would merge the managed object type ${printable(importData.name)} into the managed configuration; no type is deleted.`,
        'info'
      );
      return true;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing config managed object from ${filePath}...`
    );
    const options = getIdmImportExportOptions(undefined);
    await importSubConfigEntity('managed', importData, {
      entitiesToImport: options.entitiesToExportOrImport,
      validate,
    });

    stopProgressIndicator(
      indicatorId,
      `Imported config managed object`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing config managed object from ${filePath}.`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/** The members of the definition of a property that give it a value. */
const DEFINITION_VALUE_MEMBERS = new Set(['default', 'defaultValue']);

/**
 * The definition of a property as a question shows it: no secret of it is printed. The mask of the library hides what a
 * member holds by its name and what is a secret by its shape. A property that is called like a secret may also give it
 * a value in its definition, which the names inside do not tell, so there the values of the definition are hidden too.
 * @param {string} propertyName the name of the property
 * @param {unknown} definition the definition; it is not changed
 * @returns {unknown} what may be printed
 */
function shownDefinition(propertyName: string, definition: unknown): unknown {
  const { maskSecrets } = frodo.utils.secrets;
  // the mask hides a member of such a name whole, which would leave nothing to compare
  const namedLikeSecret =
    typeof (
      maskSecrets({ [propertyName]: definition }) as Record<string, unknown>
    )?.[propertyName] === 'string';
  return maskSecrets(
    namedLikeSecret
      ? JSON.parse(
          JSON.stringify(definition, (member, value) =>
            DEFINITION_VALUE_MEMBERS.has(member) ? '<redacted>' : value
          )
        )
      : definition
  );
}

/** One row of a property table: `path` is the property's dot-path (just its own name, when not nested under --recursive). */
type PropertyTableRow = {
  path: string;
  type: string;
  title: string;
  nullable: 'yes' | 'no';
  required: 'yes' | 'no';
  searchable: 'yes' | 'no';
  userEditable: 'yes' | 'no';
  viewable: 'yes' | 'no';
  target: string;
  isRelationship: boolean;
};

/**
 * Renders a property's own JSON-Schema `type` as a table-friendly label,
 * applying the format substitution (date/time/datetime/duration). IDM
 * represents a nullable scalar as `type: [x, "null"]` rather than a plain
 * string; the nullability itself is surfaced separately via the NUL column
 * (see {@link isNullableProperty}) so this only ever returns the non-null
 * type name(s) -- joined with ` | ` in the unlikely case of more than one.
 */
function describeCoreType(core: Record<string, unknown>): string {
  if (Array.isArray(core.type)) {
    const nonNull = core.type.filter((t) => t !== 'null').map(String);
    return nonNull.length > 0 ? nonNull.join(' | ') : 'null';
  }
  return core?.type === 'string' && typeof core.format === 'string'
    ? core.format
    : String(core?.type);
}

/** The property (or, for an array property, its item), unwrapped once so callers can inspect its own `type`/`resourceCollection`/etc. */
function corePropertyDefinition(
  property: Record<string, unknown>
): Record<string, unknown> {
  return (property.type === 'array' ? property.items : property) as Record<
    string,
    unknown
  >;
}

/** True if the property (or its item type, for an array property) is a relationship. */
function isRelationshipProperty(property: Record<string, unknown>): boolean {
  return corePropertyDefinition(property)?.type === 'relationship';
}

/**
 * Renders a relationship property's cardinality as `<this>:<other>`, e.g.
 * `1:n` for a single-valued relationship whose reverse side is an array, or
 * `n:-` for an array-valued relationship with no reverse configured. Both
 * sides come straight from the property's own definition -- no extra read
 * of the target type's schema is needed, since IDM embeds the reverse
 * side's own shape directly at `resourceCollection[0].reverseProperty`.
 */
function relationshipCardinality(property: Record<string, unknown>): string {
  const core = corePropertyDefinition(property);
  const thisSide = property.type === 'array' ? 'n' : '1';
  if (!core.reverseRelationship) {
    return `${thisSide}:-`;
  }
  const resourceCollection = core.resourceCollection as
    Array<{ reverseProperty?: { type?: string } }> | undefined;
  const reverseType = resourceCollection?.[0]?.reverseProperty?.type;
  const otherSide =
    reverseType === 'array' ? 'n' : reverseType === 'relationship' ? '1' : '-';
  return `${thisSide}:${otherSide}`;
}

/** Renders a property's Type-column value: a cardinality notation (e.g. `1:n`) for a relationship, its scalar type (e.g. `string`, `object[]`) otherwise. */
function describePropertyType(property: Record<string, unknown>): string {
  if (isRelationshipProperty(property)) {
    return relationshipCardinality(property);
  }
  const array = property.type === 'array';
  const baseType = describeCoreType(corePropertyDefinition(property));
  return array ? `${baseType}[]` : baseType;
}

/** True if the property's own JSON-Schema `type` is IDM's nullable-scalar array form, `type: [x, "null"]`. */
function isNullableProperty(property: Record<string, unknown>): boolean {
  const core = corePropertyDefinition(property);
  return Array.isArray(core?.type) && core.type.includes('null');
}

/** The target managed-object type of a relationship property, or '' if the property isn't a relationship. */
function relationshipTarget(property: Record<string, unknown>): string {
  const core = corePropertyDefinition(property);
  if (core?.type !== 'relationship') {
    return '';
  }
  const resourceCollection = core.resourceCollection as
    Array<{ path?: string }> | undefined;
  return resourceCollection?.[0]?.path?.replace(/^managed\//, '') || '';
}

/**
 * Flattens a property container into table rows, sorted by name. With
 * `recursive`, nested `type: object` properties are expanded inline
 * underneath their parent, using DOT-PATH names (e.g. `address.street`)
 * rather than indentation -- so a row's `path` is always a valid
 * `--sub-property` value.
 */
function collectPropertyRows(
  properties: Record<string, Record<string, unknown>>,
  required: Set<string>,
  recursive: boolean,
  prefix = ''
): PropertyTableRow[] {
  const rows: PropertyTableRow[] = [];
  Object.entries(properties || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([name, property]) => {
      const path = prefix ? `${prefix}.${name}` : name;
      rows.push({
        path,
        type: describePropertyType(property),
        title: (property.title as string) || '',
        nullable: isNullableProperty(property) ? 'yes' : 'no',
        required: required.has(name) ? 'yes' : 'no',
        searchable: property.searchable ? 'yes' : 'no',
        userEditable: property.userEditable ? 'yes' : 'no',
        viewable: property.viewable === false ? 'no' : 'yes',
        target: relationshipTarget(property),
        isRelationship: isRelationshipProperty(property),
      });
      const array = property.type === 'array';
      const core = (array ? property.items : property) as Record<
        string,
        unknown
      >;
      if (recursive && core?.type === 'object' && core.properties) {
        rows.push(
          ...collectPropertyRows(
            core.properties as Record<string, Record<string, unknown>>,
            new Set((core.required as string[]) || []),
            recursive,
            path
          )
        );
      }
    });
  return rows;
}

/**
 * Refines each relationship row's cardinality using IDM's dedicated v2
 * relationship-schema API, which embeds the reverse side's own shape at
 * `resourceCollection[0].reverseProperty` -- unlike the whole-type schema
 * read {@link collectPropertyRows} normally works from, which only knows a
 * reverse relationship exists (`reverseRelationship: true`), not its
 * cardinality. One extra read per top-level relationship row (parallelized,
 * skipped for a nested --sub-property row -- and for a nested relationship
 * row, if one somehow exists -- since the v2 API only addresses top-level
 * properties); a failed read (e.g. IDM too old for the v2 API) or a nested
 * row keeps that row's original, less-precise cardinality rather than
 * failing the whole describe.
 */
async function resolveRelationshipCardinalities(
  type: string,
  rows: PropertyTableRow[]
): Promise<PropertyTableRow[]> {
  return Promise.all(
    rows.map(async (row) => {
      if (!row.isRelationship || row.path.includes('.')) {
        return row;
      }
      try {
        const property = await tryReadRelationshipProperty(type, row.path);
        return property
          ? { ...row, type: relationshipCardinality(property) }
          : row;
      } catch {
        return row;
      }
    })
  );
}

/** Column headers for a {@link PropertyTableRow} table -- the flag columns are abbreviated to keep the table narrow; see {@link PROPERTY_TABLE_KEY} for what they mean. */
const PROPERTY_TABLE_COLUMNS = [
  'Name',
  'Title',
  'Target',
  'Type',
  'NUL',
  'REQ',
  'SRH',
  'UED',
  'VIW',
];

/**
 * {@link PROPERTY_TABLE_COLUMNS} without the Target column -- for `object
 * describe`'s Properties table (relationships get their own Relationships
 * table) and for `property describe`, which never shows Target even when
 * describing a relationship-typed property: Target is relationship-specific
 * and `relationship describe` is the dedicated command for that.
 */
const PROPERTY_ONLY_TABLE_COLUMNS = PROPERTY_TABLE_COLUMNS.filter(
  (column) => column !== 'Target'
);

/** Printed once below a {@link PROPERTY_TABLE_COLUMNS} table, spelling out its abbreviated flag columns. */
const PROPERTY_TABLE_KEY =
  'NUL=Nullable, REQ=Required, SRH=Searchable, UED=User Editable, VIW=Viewable';

/** Pushes {@link PropertyTableRow}s onto a table already headed with {@link PROPERTY_TABLE_COLUMNS} (from {@link createTable}); pass `includeTarget: false` for a table headed with {@link PROPERTY_ONLY_TABLE_COLUMNS} instead. */
function flag(value: 'yes' | 'no'): string {
  return value === 'yes' ? c.positive(value) : c.negative(value);
}

function pushPropertyTableRows(
  table: ReturnType<typeof createTable>,
  rows: PropertyTableRow[],
  includeTarget: boolean = true
): void {
  rows.forEach((row) => {
    const cells = [row.path, row.title];
    if (includeTarget) {
      cells.push(row.target);
    }
    cells.push(
      row.type,
      flag(row.nullable),
      flag(row.required),
      flag(row.searchable),
      flag(row.userEditable),
      flag(row.viewable)
    );
    table.push(cells);
  });
}

/**
 * List the schema properties of a managed object type -- or, if
 * `subProperty` is given (a dot-path, e.g. `"profile.address"`), the
 * immediate children of that nested `type: object` property instead. Name
 * only by default, one per line; `long` prints the full property table
 * instead (same columns/abbreviations as `property describe`).
 * @param {string} type managed object type, e.g. alpha_user
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete definitions, regardless of `long`
 * @param {boolean} long true to print the full property table instead of just names
 * @param {string} [subProperty] dot-path to a nested object property whose own children to list, instead of the type's top-level properties
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function listManagedObjectSchemaProperties(
  type: string,
  json: boolean = false,
  long: boolean = false,
  subProperty?: string
): Promise<boolean> {
  try {
    const schema = await readManagedObjectSchema(type);
    const container = subProperty
      ? navigateToPropertyContainer(
          schema as unknown as PropertyContainer,
          parseSubPropertyPath(subProperty)
        )
      : (schema as unknown as PropertyContainer);
    if (json) {
      printMessage(JSON.stringify(container.properties, null, 2), 'data');
      return true;
    }
    if (!long) {
      Object.keys(container.properties || {})
        .sort()
        .forEach((name) => printMessage(name, 'data'));
      return true;
    }
    const rows = await resolveRelationshipCardinalities(
      type,
      collectPropertyRows(
        container.properties || {},
        new Set(container.required || []),
        false
      )
    );
    const table = createTable(PROPERTY_ONLY_TABLE_COLUMNS);
    pushPropertyTableRows(table, rows, false);
    printMessage(`${table.toString()}\n\n${PROPERTY_TABLE_KEY}`, 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Describe a single schema property of a managed object type -- or, with
 * `subProperty`, a nested property reached via that dot-path. Prints the
 * property's own fields first; then, if it's a `type: object` property with
 * any children, the same dot-path-rowed properties table `object describe`
 * uses (always, not gated behind a flag -- a `type: object` property's
 * children are exactly the useful part of describing it); then, if it's a
 * virtual property with an `onRetrieve`/`onStore` script, the script's
 * source printed verbatim rather than mangled into the generic field table
 * one line per row.
 *
 * Reads via the raw `managed` config entity (like `create`/`update`), not
 * the dedicated per-type schema endpoint `object describe`/`property list`
 * use -- confirmed live that the latter silently omits a virtual
 * property's `onRetrieve`/`onStore` script, so this is the one describe
 * path that can actually show it.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete definition
 * @param {string} [subProperty] dot-path to a nested property beneath propertyName, e.g. "address.street"
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function describeManagedObjectSchemaProperty(
  type: string,
  propertyName: string,
  json: boolean = false,
  subProperty?: string
): Promise<boolean> {
  try {
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const path = [propertyName, ...parseSubPropertyPath(subProperty)];
    const { container, propertyName: leafName } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    const property = container.properties?.[leafName];
    if (!property) {
      printError(
        new FrodoError(
          `Property "${path.join('.')}" not found on managed object type "${type}".`
        )
      );
      return false;
    }
    if (json) {
      printMessage(JSON.stringify(property, null, 2), 'data');
      return true;
    }
    const nameLabel = path.join('.');
    const header = c.heading(
      property.title ? `${property.title} (${nameLabel})` : nameLabel
    );
    const isObjectContainer = property.type === 'object' && property.properties;
    const scriptKeys = ['onRetrieve', 'onStore'].filter((key) => property[key]);
    const omit = [
      'title',
      ...scriptKeys,
      ...(isObjectContainer ? ['properties', 'order', 'required'] : []),
    ];
    const displayFields = Object.fromEntries(
      Object.entries(property).filter(([key]) => !omit.includes(key))
    );
    const sections = [
      `${header}\n\n${createObjectTable(displayFields).toString()}`,
    ];
    if (isObjectContainer) {
      const childRows = await resolveRelationshipCardinalities(
        type,
        collectPropertyRows(
          property.properties as Record<string, Record<string, unknown>>,
          new Set((property.required as string[]) || []),
          true,
          nameLabel
        )
      );
      if (childRows.length > 0) {
        const table = createTable(PROPERTY_ONLY_TABLE_COLUMNS);
        pushPropertyTableRows(table, childRows, false);
        sections.push(
          `${c.heading('Properties')}\n\n${table.toString()}\n\n${PROPERTY_TABLE_KEY}`
        );
      }
    }
    if (scriptKeys.length > 0) {
      const scriptSections = scriptKeys.map((key) => {
        const script = property[key] as
          { type?: string; source?: string } | undefined;
        return `${c.heading(key)} (${script?.type || 'text/javascript'}):\n\n${(script?.source || '').trimEnd()}`;
      });
      sections.push(
        `${c.heading('Scripts')}\n\n${scriptSections.join('\n\n')}`
      );
    }
    printMessage(sections.join('\n\n'), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Create a new schema property on a managed object type -- or, with
 * `subProperty`, a nested property inside an existing `type: object`
 * property reached via that dot-path. Refuses if a property with that name
 * already exists at the target location (use update instead). Applies to
 * any deployment type — this reads and rewrites the whole type definition,
 * the same mechanism `frodo idm schema object export/import` already use.
 * These flags only cover a flat property definition; giving a new object
 * property its own nested sub-properties in one shot still needs the
 * file-based `property export`/`import` round trip.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {SchemaPropertyFields} fields the property's field values
 * @param {string} [subProperty] dot-path to nest the new property under an existing object property beneath propertyName, e.g. "address.street"
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function createManagedObjectSchemaProperty(
  type: string,
  propertyName: string,
  fields: SchemaPropertyFields,
  subProperty?: string
): Promise<boolean> {
  let indicatorId: string;
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Creating property "${path.join('.')}" on "${type}"...`
    );
    await createManagedObjectSchemaFlatProperty(
      type,
      propertyName,
      fields,
      subProperty
    );
    stopProgressIndicator(
      indicatorId,
      `Created property "${path.join('.')}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error creating property "${path.join('.')}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Update an existing schema property on a managed object type -- or, with
 * `subProperty`, a nested property reached via that dot-path. Refuses if
 * the property doesn't exist (use create instead). Only the fields whose
 * flags are passed change; everything else keeps its current value. Prints
 * a Current/Proposed diff and prompts for confirmation unless
 * skipConfirmation is set.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {Partial<SchemaPropertyFields>} changedFields only the explicitly-passed field overrides
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {string} [subProperty] dot-path to a nested property beneath propertyName, e.g. "address.street"
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function updateManagedObjectSchemaPropertyCli(
  type: string,
  propertyName: string,
  changedFields: Partial<SchemaPropertyFields>,
  skipConfirmation: boolean = false,
  subProperty?: string
): Promise<boolean> {
  let indicatorId: string;
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  try {
    // A confirm-before-write diff needs the current/proposed definitions up
    // front, before frodo-lib's own read-modify-write runs -- so this reads
    // the type once here purely to build that preview (discarded after),
    // then lets updateManagedObjectSchemaFlatProperty do its own independent
    // read-modify-write for the actual change.
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const { container, propertyName: leafName } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    const current = container.properties?.[leafName];
    if (!current) {
      printError(
        new FrodoError(
          `Property "${path.join('.')}" not found on managed object type "${type}". Use create instead.`
        )
      );
      return false;
    }
    const overrides = pruneUndefined(changedFields);
    const mergedFields = {
      ...extractSchemaPropertyFields(current),
      ...overrides,
    };
    const propertyData = buildSchemaPropertyPayload(leafName, mergedFields);
    const warning = `Current:\n${JSON.stringify(shownDefinition(leafName, current), null, 2)}\nProposed:\n${JSON.stringify(shownDefinition(leafName, propertyData), null, 2)}`;
    if (
      !(await confirmChange({
        warning,
        question: `Update property "${path.join('.')}" on managed object type "${type}"? This affects every instance of that type. Continue? (y|n):`,
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Update aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Updating property "${path.join('.')}" on "${type}"...`
    );
    await updateManagedObjectSchemaFlatProperty(
      type,
      propertyName,
      changedFields,
      subProperty
    );
    stopProgressIndicator(
      indicatorId,
      `Updated property "${path.join('.')}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error updating property "${path.join('.')}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Write the definition of a property, read from the tenant, to a file. It is a read and not an export of the library, so
 * its secrets are encrypted here. The rules of secrets read a definition as one under `properties`, where the managed
 * object holds it, and it is looked at there.
 * @param {string} propertyName the name of the property
 * @param {unknown} property the definition
 * @param {string} filePath the file to write
 */
function savePropertyDefinition(
  propertyName: string,
  property: unknown,
  filePath: string
): void {
  const encrypter = createFileEncrypter();
  saveJsonToFile(
    encrypter.encrypt({ properties: { [propertyName]: property } }).properties[
      propertyName
    ] as object,
    filePath,
    false
  );
  encrypter.report();
}

/**
 * Export a single schema property definition to a local file. Available on
 * any deployment type -- reads the whole type definition (via the raw
 * `managed` config entity, not the dedicated per-type schema endpoint,
 * which silently omits a virtual property's `onRetrieve`/`onStore` script)
 * and extracts the one property, the same mechanism `property
 * describe`/`create`/`update` already use.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {string} [file] export file; defaults to a generated filename
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportManagedObjectSchemaPropertyToFile(
  type: string,
  propertyName: string,
  file?: string
): Promise<boolean> {
  try {
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    const property = typeConfig.schema?.properties?.[propertyName];
    if (!property) {
      printError(
        new FrodoError(
          `Property "${propertyName}" not found on managed object type "${type}".`
        )
      );
      return false;
    }
    const fileName =
      file || getTypedFilename(`${type}-${propertyName}`, 'managed.property');
    savePropertyDefinition(propertyName, property, getFilePath(fileName, true));
    return true;
  } catch (error) {
    printError(
      error,
      `Error exporting property "${propertyName}" on "${type}"`
    );
  }
  return false;
}

/**
 * Import a single schema property definition from a local file, creating it
 * if it doesn't already exist or overwriting it (with confirmation, unless
 * skipConfirmation is set) if it does. The file's content is written
 * verbatim, unlike `create`/`update`, which build the definition from flags
 * -- this is the escape hatch for property shapes those flags can't express
 * (e.g. a `type: object` property with nested sub-properties).
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {string} file file containing the property definition to import
 * @param {boolean} skipConfirmation true to skip the confirmation prompt when overwriting an existing property
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importManagedObjectSchemaPropertyFromFile(
  type: string,
  propertyName: string,
  file: string,
  skipConfirmation: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  let filePath: string;
  try {
    filePath = getFilePath(file);
    const propertyData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const current = typeConfig.schema.properties?.[propertyName];
    if (current) {
      const warning = `Current:\n${JSON.stringify(shownDefinition(propertyName, current), null, 2)}\nProposed:\n${JSON.stringify(shownDefinition(propertyName, propertyData), null, 2)}`;
      if (
        !(await confirmChange({
          warning,
          question: `Import property "${propertyName}" on managed object type "${type}", overwriting its current definition? This affects every instance of that type. Continue? (y|n):`,
          yes: skipConfirmation,
        }))
      ) {
        printMessage('Import aborted.', 'warn');
        return false;
      }
    }
    // the definition is merged into the type and written with it, so its encrypted secrets are opened here, where the file
    // is: the library opens one only where an export wrote it, and an export wrote it under `properties`. After the
    // question, so that nothing is opened for what is only shown
    setSchemaProperty(
      typeConfig.schema as unknown as PropertyContainer,
      propertyName,
      getWithOpenedSecrets({ properties: { [propertyName]: propertyData } })
        .properties[propertyName]
    );
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing property "${propertyName}" on "${type}" from ${filePath}...`
    );
    await importSubConfigEntity('managed', typeConfig, { validate: false });
    stopProgressIndicator(
      indicatorId,
      `Imported property "${propertyName}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error importing property "${propertyName}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Delete a schema property from a managed object type -- or, with
 * `subProperty`, a nested property reached via that dot-path. Prompts for
 * confirmation unless skipConfirmation is set.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {string} [subProperty] dot-path to a nested property beneath propertyName, e.g. "address.street"
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function deleteManagedObjectSchemaPropertyCli(
  type: string,
  propertyName: string,
  skipConfirmation: boolean = false,
  subProperty?: string
): Promise<boolean> {
  let indicatorId: string;
  const path = [propertyName, ...parseSubPropertyPath(subProperty)];
  try {
    // See updateManagedObjectSchemaPropertyCli's comment: this read is only
    // to confirm the property exists before prompting, and is discarded --
    // removeManagedObjectSchemaFlatProperty does its own read-modify-write.
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      throw new FrodoError(
        `Managed object type "${type}" has no schema definition.`
      );
    }
    const { container, propertyName: leafName } = navigatePropertyPath(
      typeConfig.schema as unknown as PropertyContainer,
      path
    );
    if (!container.properties?.[leafName]) {
      printError(
        new FrodoError(
          `Property "${path.join('.')}" not found on managed object type "${type}"`
        )
      );
      return false;
    }
    const warning = `This permanently deletes property "${path.join('.')}" from managed object type "${type}".`;
    if (
      !(await confirmChange({
        warning,
        question: `Delete property "${path.join('.')}" from managed object type "${type}"? This affects every instance of that type. Continue? (y|n):`,
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Delete aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Deleting property "${path.join('.')}" from "${type}"...`
    );
    await removeManagedObjectSchemaFlatProperty(
      type,
      propertyName,
      subProperty
    );
    stopProgressIndicator(
      indicatorId,
      `Deleted property "${path.join('.')}" from "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error deleting property "${path.join('.')}" from "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/** Drops keys whose value is `undefined`, so a partial CLI-flag object only overrides what was actually passed. */
function pruneUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Partial<T> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      (result as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

/**
 * Describe a single relationship schema property of a managed object type,
 * via the dedicated v2 API (requires IDM 7.5+; Cloud always qualifies). `withReverse` also reads and displays
 * the reverse side, inferred from the forward property's own definition.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {boolean} json true to print raw JSON instead of a table
 * @param {boolean} withReverse true to also read and display the reverse side
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function describeManagedObjectSchemaRelationshipProperty(
  type: string,
  propertyName: string,
  json: boolean = false,
  withReverse: boolean = false
): Promise<boolean> {
  try {
    const property = await tryReadRelationshipProperty(type, propertyName);
    if (!property) {
      printError(
        new FrodoError(
          `Relationship "${propertyName}" not found on managed object type "${type}".`
        )
      );
      return false;
    }
    let reverse:
      | {
          type: string;
          propertyName: string;
          property: Record<string, unknown>;
        }
      | undefined;
    if (withReverse) {
      const identity = inferReverseIdentity(property);
      if (!identity) {
        printError(
          new FrodoError(
            `Relationship "${propertyName}" on managed object type "${type}" has no reverse relationship configured.`
          )
        );
        return false;
      }
      const reverseProperty = await tryReadRelationshipProperty(
        identity.type,
        identity.propertyName
      );
      if (!reverseProperty) {
        printError(
          new FrodoError(
            `Reverse relationship "${identity.propertyName}" not found on managed object type "${identity.type}".`
          )
        );
        return false;
      }
      reverse = { ...identity, property: reverseProperty };
    }
    if (json) {
      printMessage(
        JSON.stringify(
          reverse
            ? {
                [type]: { [propertyName]: property },
                [reverse.type]: { [reverse.propertyName]: reverse.property },
              }
            : property,
          null,
          2
        ),
        'data'
      );
      return true;
    }
    const describeRelationship = (
      name: string,
      relationshipProperty: Record<string, unknown>,
      suffix?: string
    ): string => {
      const title = relationshipProperty.title as string | undefined;
      const label =
        (title ? `${title} (${name})` : name) + (suffix ? ` ${suffix}` : '');
      const fields = Object.fromEntries(
        Object.entries(relationshipProperty).filter(([key]) => key !== 'title')
      );
      return `${c.heading(label)}\n\n${createObjectTable(fields).toString()}`;
    };
    const sections = [
      describeRelationship(`${type}.${propertyName}`, property),
    ];
    if (reverse) {
      sections.push(
        describeRelationship(
          `${reverse.type}.${reverse.propertyName}`,
          reverse.property,
          '(reverse)'
        )
      );
    }
    printMessage(sections.join('\n\n'), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Create a new relationship schema property, via IDM's dedicated v2 schema
 * API (requires IDM 7.5+; Cloud always qualifies). Refuses if a
 * property with that name already exists (use update
 * instead). When `reverse` is given, the reverse side on
 * `fields.targetObject` is auto-created by the server in the same write --
 * see {@link buildReversePropertyDescriptor} -- rather than through a
 * separate CLI-side write; live-confirmed to work for all four single/many
 * combinations on both sides. Note the server does not honor a custom
 * reverse title/description (it always uses the raw property name for
 * both), even though `--reverse-title`/`--reverse-description` are threaded
 * through in case that changes.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {RelationshipPropertyFields} fields the forward side's field values
 * @param {RelationshipReverseCreateFields} [reverse] the reverse side's field values, if creating both sides
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function createManagedObjectSchemaRelationshipProperty(
  type: string,
  propertyName: string,
  fields: RelationshipPropertyFields,
  reverse?: RelationshipReverseCreateFields
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      reverse
        ? `Creating relationship "${propertyName}" on "${type}", with reverse relationship "${reverse.propertyName}" on "${fields.targetObject}"...`
        : `Creating relationship "${propertyName}" on "${type}"...`
    );
    await createRelationshipPropertyLib(type, propertyName, fields, reverse);
    stopProgressIndicator(
      indicatorId,
      reverse
        ? `Created relationship "${propertyName}" on "${type}", with reverse relationship "${reverse.propertyName}" auto-created on "${fields.targetObject}".`
        : `Created relationship "${propertyName}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error creating relationship "${propertyName}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Update an existing relationship schema property, via IDM's dedicated v2
 * schema API (requires IDM 7.5+; Cloud always qualifies). Refuses
 * if the property doesn't exist (use create
 * instead). Only the fields present in `changedFields` change; everything
 * else keeps its current value. `withReverse` infers the reverse side from
 * the forward property's own current definition (no separate identity
 * flags needed) and applies the same explicit overrides to it too; no
 * automatic rollback if the reverse write fails after the forward side
 * already succeeded.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {Partial<RelationshipPropertyFields>} changedFields only the explicitly-passed field overrides
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {boolean} withReverse true to also update the inferred reverse side
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function updateManagedObjectSchemaRelationshipPropertyCli(
  type: string,
  propertyName: string,
  changedFields: Partial<RelationshipPropertyFields>,
  skipConfirmation: boolean = false,
  withReverse: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  try {
    // A confirm-before-write diff needs the current/proposed definition(s)
    // up front, before frodo-lib's own read-modify-write runs -- so this
    // preview is built here (and discarded), then
    // updateManagedObjectSchemaRelationshipProperty does its own
    // independent read-modify-write for the actual change (see the
    // analogous comment on updateManagedObjectSchemaPropertyCli).
    const current = await tryReadRelationshipProperty(type, propertyName);
    if (!current) {
      printError(
        new FrodoError(
          `Relationship "${propertyName}" not found on managed object type "${type}". Use create instead.`
        )
      );
      return false;
    }
    // A configured reverse side's descriptor must be re-supplied on every
    // write, not just when --with-reverse asks to also change its fields --
    // see toReverseDescriptorFields. So the reverse side is fetched whenever
    // one exists, regardless of --with-reverse.
    const reverseIdentity = inferReverseIdentity(current);
    if (withReverse && !reverseIdentity) {
      printError(
        new FrodoError(
          `Relationship "${propertyName}" on managed object type "${type}" has no reverse relationship configured; --with-reverse cannot be used.`
        )
      );
      return false;
    }
    let reverseCurrent: Record<string, unknown> | null = null;
    if (reverseIdentity) {
      reverseCurrent = await tryReadRelationshipProperty(
        reverseIdentity.type,
        reverseIdentity.propertyName
      );
      if (!reverseCurrent) {
        printError(
          new FrodoError(
            `Reverse relationship "${reverseIdentity.propertyName}" not found on managed object type "${reverseIdentity.type}".`
          )
        );
        return false;
      }
    }
    const overrides = pruneUndefined(changedFields);
    const mergedForwardFields = {
      ...extractRelationshipFields(current),
      ...overrides,
    };
    const mergedReverseFields =
      reverseCurrent && reverseIdentity
        ? withReverse
          ? { ...extractRelationshipFields(reverseCurrent), ...overrides }
          : extractRelationshipFields(reverseCurrent)
        : undefined;
    const forwardPayload = buildRelationshipPropertyPayload(
      propertyName,
      mergedForwardFields,
      mergedReverseFields && reverseIdentity
        ? toReverseDescriptorFields(
            reverseIdentity.propertyName,
            mergedReverseFields
          )
        : undefined
    );
    let warning = `Current (${type}.${propertyName}):\n${JSON.stringify(current, null, 2)}\nProposed:\n${JSON.stringify(forwardPayload, null, 2)}`;
    if (withReverse && mergedReverseFields && reverseIdentity) {
      const reversePayload = buildRelationshipPropertyPayload(
        reverseIdentity.propertyName,
        mergedReverseFields,
        toReverseDescriptorFields(propertyName, mergedForwardFields)
      );
      warning += `\nCurrent (${reverseIdentity.type}.${reverseIdentity.propertyName}, reverse):\n${JSON.stringify(reverseCurrent, null, 2)}\nProposed:\n${JSON.stringify(reversePayload, null, 2)}`;
    }
    if (
      !(await confirmChange({
        warning,
        question: `Update relationship "${propertyName}" on managed object type "${type}"${withReverse ? ' and its reverse side' : ''}? This affects every instance of that type. Continue? (y|n):`,
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Update aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      withReverse
        ? `Updating relationship "${propertyName}" on "${type}" and its reverse side...`
        : `Updating relationship "${propertyName}" on "${type}"...`
    );
    await updateRelationshipPropertyLib(
      type,
      propertyName,
      changedFields,
      withReverse
    );
    stopProgressIndicator(
      indicatorId,
      `Updated relationship "${propertyName}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error updating relationship "${propertyName}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Export a single relationship schema property definition to a local file,
 * via IDM's dedicated v2 schema API (requires IDM 7.5+; Cloud always
 * qualifies). Exports the named side only -- the reverse side, if any, is
 * exported separately by naming it directly.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {string} [file] export file; defaults to a generated filename
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function exportManagedObjectSchemaRelationshipPropertyToFile(
  type: string,
  propertyName: string,
  file?: string
): Promise<boolean> {
  try {
    const property = await tryReadRelationshipProperty(type, propertyName);
    if (!property) {
      printError(
        new FrodoError(
          `Relationship "${propertyName}" not found on managed object type "${type}".`
        )
      );
      return false;
    }
    const fileName =
      file ||
      getTypedFilename(`${type}-${propertyName}`, 'managed.relationship');
    savePropertyDefinition(propertyName, property, getFilePath(fileName, true));
    return true;
  } catch (error) {
    printError(
      error,
      `Error exporting relationship "${propertyName}" on "${type}"`
    );
  }
  return false;
}

/**
 * Import a single relationship schema property definition from a local
 * file, via IDM's dedicated v2 schema API (requires IDM 7.5+; Cloud always
 * qualifies), creating it if it doesn't already exist or overwriting it
 * (with confirmation, unless skipConfirmation is set) if it does. The
 * file's content is written verbatim, unlike `create`/`update`, which build
 * the definition from flags -- this is the escape hatch for relationship
 * shapes those flags can't express. Imports the named side only; the
 * reverse side, if any, needs its own separate import.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {string} file file containing the relationship property definition to import
 * @param {boolean} skipConfirmation true to skip the confirmation prompt when overwriting an existing relationship
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importManagedObjectSchemaRelationshipPropertyFromFile(
  type: string,
  propertyName: string,
  file: string,
  skipConfirmation: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  let filePath: string;
  try {
    filePath = getFilePath(file);
    const propertyData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const current = await tryReadRelationshipProperty(type, propertyName);
    if (current) {
      const warning = `Current:\n${JSON.stringify(shownDefinition(propertyName, current), null, 2)}\nProposed:\n${JSON.stringify(shownDefinition(propertyName, propertyData), null, 2)}`;
      if (
        !(await confirmChange({
          warning,
          question: `Import relationship "${propertyName}" on managed object type "${type}", overwriting its current definition? This affects every instance of that type. Continue? (y|n):`,
          yes: skipConfirmation,
        }))
      ) {
        printMessage('Import aborted.', 'warn');
        return false;
      }
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing relationship "${propertyName}" on "${type}" from ${filePath}...`
    );
    await updateManagedObjectSchemaProperty(
      type,
      propertyName,
      getWithOpenedSecrets({ properties: { [propertyName]: propertyData } })
        .properties[propertyName]
    );
    stopProgressIndicator(
      indicatorId,
      `Imported relationship "${propertyName}" on "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error importing relationship "${propertyName}" on "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Delete a relationship schema property, via IDM's dedicated v2 schema API
 * (requires IDM 7.5+; Cloud always qualifies). `withReverse`
 * infers the reverse side from the forward property's
 * own current definition (no separate identity flags needed) and deletes
 * it first, then the forward side, so a failed second delete leaves the
 * explicitly-named side as the one still consistently present.
 * @param {string} type managed object type, e.g. alpha_aiagentprivilege
 * @param {string} propertyName relationship property name, e.g. agent
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {boolean} withReverse true to also delete the inferred reverse side
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function deleteManagedObjectSchemaRelationshipPropertyCli(
  type: string,
  propertyName: string,
  skipConfirmation: boolean = false,
  withReverse: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  try {
    // See updateManagedObjectSchemaRelationshipPropertyCli's comment: this
    // preview is only to build the confirm warning, and is discarded --
    // removeManagedObjectSchemaRelationshipProperty does its own
    // independent read(s)/delete(s).
    const current = await tryReadRelationshipProperty(type, propertyName);
    if (!current) {
      printError(
        new FrodoError(
          `Relationship "${propertyName}" not found on managed object type "${type}"`
        )
      );
      return false;
    }
    let reverseIdentity: { type: string; propertyName: string } | null = null;
    let reverseCurrent: Record<string, unknown> | null = null;
    if (withReverse) {
      reverseIdentity = inferReverseIdentity(current);
      if (!reverseIdentity) {
        printError(
          new FrodoError(
            `Relationship "${propertyName}" on managed object type "${type}" has no reverse relationship configured; --with-reverse cannot be used.`
          )
        );
        return false;
      }
      reverseCurrent = await tryReadRelationshipProperty(
        reverseIdentity.type,
        reverseIdentity.propertyName
      );
      if (!reverseCurrent) {
        printError(
          new FrodoError(
            `Reverse relationship "${reverseIdentity.propertyName}" not found on managed object type "${reverseIdentity.type}".`
          )
        );
        return false;
      }
    }
    let warning = `This permanently removes the relationship "${propertyName}" from managed object type "${type}":\n${JSON.stringify(current, null, 2)}`;
    if (withReverse && reverseCurrent && reverseIdentity) {
      warning += `\n...and its reverse relationship, from managed object type "${reverseIdentity.type}":\n${JSON.stringify(reverseCurrent, null, 2)}`;
    }
    warning += `\nThis removes the relationship definition only.`;
    if (
      !(await confirmChange({
        warning,
        question: `Delete relationship "${propertyName}" from managed object type "${type}"${withReverse ? ' and its reverse side' : ''}? This affects every instance of that type. Continue? (y|n):`,
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Delete aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      withReverse
        ? `Deleting relationship "${propertyName}" from "${type}" and its reverse side...`
        : `Deleting relationship "${propertyName}" from "${type}"...`
    );
    await removeRelationshipPropertyLib(type, propertyName, withReverse);
    stopProgressIndicator(
      indicatorId,
      `Deleted relationship "${propertyName}" from "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error deleting relationship "${propertyName}" from "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Create a new managed object type. Refuses if a type with that name
 * already exists (use update instead). Prompts for confirmation, reusing
 * the same schema-change gate `frodo idm schema object import` already
 * uses, unless skipConfirmation is set.
 * @param {string} type managed object type, e.g. alpha_widget
 * @param {string} title display title for the new type
 * @param {string} [icon] display icon; defaults to a generic icon if not passed
 * @param {string} [description] display description; omitted from the definition if not passed
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function createManagedObjectType(
  type: string,
  title: string,
  icon: string | undefined,
  description: string | undefined,
  skipConfirmation: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  try {
    if (
      !(await confirmChange({
        warning: `This creates the new managed object type "${type}".`,
        question:
          'Schema changes affect every instance of this managed object type. Continue? (y|n):',
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Create aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Creating managed object type "${type}"...`
    );
    await frodo.idm.managed.schema.createManagedObjectType(type, {
      title,
      icon,
      description,
    });
    stopProgressIndicator(
      indicatorId,
      `Created managed object type "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error creating managed object type "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Update an existing managed object type. Refuses if the type doesn't
 * exist (use create instead). Only the fields whose flags are passed
 * change; everything else keeps its current value. Prints a
 * current/proposed preview and prompts for confirmation, unless
 * skipConfirmation is set.
 * @param {string} type managed object type, e.g. alpha_widget
 * @param {{title?: string, icon?: string, description?: string}} changedFields only the explicitly-passed field overrides
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function updateManagedObjectTypeCli(
  type: string,
  changedFields: { title?: string; icon?: string; description?: string },
  skipConfirmation: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  try {
    // A confirm-before-write diff needs the current/proposed metadata up
    // front, before frodo-lib's own read-modify-write runs -- so this reads
    // the type once here purely to build that preview (discarded after),
    // then lets updateManagedObjectType do its own independent
    // read-modify-write for the actual change (see the analogous comment on
    // updateManagedObjectSchemaPropertyCli).
    const typeConfig = (await readSubConfigEntity(
      'managed',
      type
    )) as ManagedObjectTypeConfig;
    if (!typeConfig.schema) {
      printError(
        new FrodoError(
          `Managed object type "${type}" not found. Use create instead.`
        )
      );
      return false;
    }
    const schemaRecord = typeConfig.schema as unknown as Record<
      string,
      unknown
    >;
    const current = {
      title: typeConfig.schema.title,
      icon: schemaRecord['mat-icon'] as string | undefined,
      description: schemaRecord.description as string | undefined,
    };
    const proposed = {
      title: changedFields.title ?? current.title,
      icon: changedFields.icon ?? current.icon,
      description: changedFields.description ?? current.description,
    };
    const warning = `This updates the managed object type "${type}".\nCurrent:\n${JSON.stringify(current, null, 2)}\nProposed:\n${JSON.stringify(proposed, null, 2)}`;
    if (
      !(await confirmChange({
        warning,
        question:
          'Schema changes affect every instance of this managed object type. Continue? (y|n):',
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Update aborted.', 'warn');
      return false;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Updating managed object type "${type}"...`
    );
    await frodo.idm.managed.schema.updateManagedObjectType(type, changedFields);
    stopProgressIndicator(
      indicatorId,
      `Updated managed object type "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error updating managed object type "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Describe a single managed object type: its own metadata (name/title/icon)
 * plus a Properties table and, if the type has any, a Relationships table
 * (which -- unlike Properties -- keeps the Target column). Flat by default
 * -- one row per top-level property; with `recursive`, nested `type: object`
 * properties expand inline, named by dot-path (e.g. `address.street`),
 * matching exactly what `--sub-property` on the property commands accepts.
 * @param {string} type managed object type, e.g. alpha_user or user
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete definition, regardless of `recursive`
 * @param {boolean} recursive true to expand nested object properties inline in the table
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function describeManagedObjectType(
  type: string,
  json: boolean = false,
  recursive: boolean = false
): Promise<boolean> {
  try {
    const schema = await readManagedObjectSchema(type);
    if (json) {
      printMessage(JSON.stringify(schema, null, 2), 'data');
      return true;
    }
    const rows = await resolveRelationshipCardinalities(
      type,
      collectPropertyRows(
        (schema.properties || {}) as unknown as Record<
          string,
          Record<string, unknown>
        >,
        new Set(schema.required || []),
        recursive
      )
    );
    const propertyRows = rows.filter((row) => !row.isRelationship);
    const relationshipRows = rows.filter((row) => row.isRelationship);
    const matIcon = (schema as unknown as Record<string, unknown>)[
      'mat-icon'
    ] as string | undefined;
    const sections = [
      c.heading(schema.title ? `${schema.title} (${type})` : type),
      matIcon ? `icon: ${matIcon}` : undefined,
    ].filter(Boolean);
    if (propertyRows.length > 0) {
      const propertiesTable = createTable(PROPERTY_ONLY_TABLE_COLUMNS);
      pushPropertyTableRows(propertiesTable, propertyRows, false);
      sections.push(
        `${c.heading('Properties')}\n\n${propertiesTable.toString()}`
      );
    }
    if (relationshipRows.length > 0) {
      const relationshipsTable = createTable(PROPERTY_TABLE_COLUMNS);
      pushPropertyTableRows(relationshipsTable, relationshipRows);
      sections.push(
        `${c.heading('Relationships')}\n\n${relationshipsTable.toString()}`
      );
    }
    sections.push(PROPERTY_TABLE_KEY);
    printMessage(sections.join('\n\n'), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * List every managed object type defined on the tenant. A single read of
 * the whole `managed` config entity already contains every type's
 * `{name, schema}`, so no per-type follow-up read is needed -- Properties
 * and Relationships (each shown as `total/required`) are both counted from
 * that same local schema, no extra reads. Name only by default, one per
 * line; `long` prints a table (Name/Title/Icon/Properties/Relationships)
 * instead. Unlike `frodo idm count`, this never reflects actual record
 * counts.
 *
 * Known gap, accepted for staying on a single free read rather than one
 * read per type: the bulk `managed` config entity doesn't include IDM's
 * auto-injected `_meta`/`_notifications` relationship properties, which
 * only appear via the dedicated per-type schema read `object
 * describe`/`relationship list` use -- so a type's Properties/Relationships
 * counts here can undercount by up to 2 relative to those commands.
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete list, regardless of `long`
 * @param {boolean} long true to print the full table instead of just names
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function listManagedObjectTypes(
  json: boolean = false,
  long: boolean = false
): Promise<boolean> {
  try {
    const managedConfig = (await frodo.idm.config.readConfigEntity(
      'managed'
    )) as IdObjectSkeletonInterface & { objects?: ManagedObjectTypeConfig[] };
    const objects = managedConfig.objects || [];
    if (json) {
      printMessage(
        JSON.stringify(
          objects.map((object) => object.name),
          null,
          2
        ),
        'data'
      );
      return true;
    }
    const sorted = objects.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (!long) {
      sorted.forEach((object) => printMessage(object.name, 'data'));
      return true;
    }
    const counts = sorted.map((object) => {
      const required = new Set(object.schema?.required || []);
      let propertyCount = 0;
      let requiredPropertyCount = 0;
      let relationshipCount = 0;
      let requiredRelationshipCount = 0;
      Object.entries(object.schema?.properties || {}).forEach(
        ([name, property]) => {
          if (
            isRelationshipProperty(
              property as unknown as Record<string, unknown>
            )
          ) {
            relationshipCount++;
            if (required.has(name)) {
              requiredRelationshipCount++;
            }
          } else {
            propertyCount++;
            if (required.has(name)) {
              requiredPropertyCount++;
            }
          }
        }
      );
      return {
        object,
        propertyCount,
        requiredPropertyCount,
        relationshipCount,
        requiredRelationshipCount,
      };
    });
    // Right-align just the numerator to the widest one in its column, so the "/" lines up across rows -- a plain right-aligned cell wouldn't, since it pads the whole "total/required" string as one block.
    const propertyWidth = Math.max(
      ...counts.map((c) => String(c.propertyCount).length)
    );
    const relationshipWidth = Math.max(
      ...counts.map((c) => String(c.relationshipCount).length)
    );
    const table = createTable([
      'Name',
      'Title',
      'Icon',
      'Properties',
      'Relationships',
    ]);
    counts.forEach(
      ({
        object,
        propertyCount,
        requiredPropertyCount,
        relationshipCount,
        requiredRelationshipCount,
      }) => {
        table.push([
          object.name,
          object.schema?.title || '',
          ((object.schema as unknown as Record<string, unknown>)?.[
            'mat-icon'
          ] as string) || '',
          `${String(propertyCount).padStart(propertyWidth)}/${requiredPropertyCount}`,
          `${String(relationshipCount).padStart(relationshipWidth)}/${requiredRelationshipCount}`,
        ]);
      }
    );
    printMessage(
      `${table.toString()}\n\nProperties/Relationships shown as total/required.`,
      'data'
    );
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * List the relationship schema properties of a managed object type --
 * fills the gap noted when the dedicated v2 relationship-schema API was
 * first exposed via `frodo idm schema relationship`: that API is
 * single-property GET/PUT/DELETE only, no bulk listing, so this falls back
 * to the same whole-type schema read `property list` already uses,
 * filtered to relationship-typed properties. Name only by default, one per
 * line; `long` prints the full relationship table instead (same
 * columns/abbreviations, including cardinality, as `object describe`'s
 * Relationships table).
 * @param {string} type managed object type, e.g. alpha_user
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete definitions, regardless of `long`
 * @param {boolean} long true to print the full relationship table instead of just names
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function listManagedObjectSchemaRelationshipProperties(
  type: string,
  json: boolean = false,
  long: boolean = false
): Promise<boolean> {
  try {
    const schema = await readManagedObjectSchema(type);
    const entries = Object.entries(schema.properties || {}).filter(
      ([, property]) =>
        isRelationshipProperty(property as unknown as Record<string, unknown>)
    );
    if (json) {
      printMessage(
        JSON.stringify(Object.fromEntries(entries), null, 2),
        'data'
      );
      return true;
    }
    if (!long) {
      entries
        .map(([name]) => name)
        .sort()
        .forEach((name) => printMessage(name, 'data'));
      return true;
    }
    const rows = await resolveRelationshipCardinalities(
      type,
      collectPropertyRows(
        Object.fromEntries(entries) as unknown as Record<
          string,
          Record<string, unknown>
        >,
        new Set(schema.required || []),
        false
      )
    );
    const table = createTable(PROPERTY_TABLE_COLUMNS);
    pushPropertyTableRows(table, rows);
    printMessage(`${table.toString()}\n\n${PROPERTY_TABLE_KEY}`, 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Counts the records of a managed object type. A 404 from the query
 * endpoint reliably means the type's collection was never provisioned —
 * i.e. confirmed zero records, not an unknown failure — so it resolves to
 * 0 rather than propagating. Any other failure (permission, timeout, etc.)
 * propagates, since that genuinely is an unknown count and must not be
 * silently treated as "safe to proceed" (the exact not-found-misclassification
 * anti-pattern the tracker flagged elsewhere).
 * @param {string} type managed object type
 * @return {Promise<number>} a promise that resolves to the record count
 */
async function countManagedObjectRecords(type: string): Promise<number> {
  try {
    return await countManagedObjectsOfType(type);
  } catch (error) {
    if ((error as FrodoError).httpStatus === 404) {
      return 0;
    }
    throw error;
  }
}

/**
 * Delete a managed object type entirely (schema included). Refuses if the
 * type has existing records, or if the record count couldn't be confirmed,
 * unless force is set — every existing record of that type becomes
 * orphaned by this operation, so an -F/--force override is required in
 * addition to skipConfirmation (matching `frodo iga workflow delete -F`'s
 * existing pattern in this codebase: a distinct override for a safety
 * check, not a bigger confirmation prompt). Otherwise prompts for
 * confirmation unless skipConfirmation is set.
 * @param {string} type managed object type to delete, e.g. alpha_customType
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {boolean} force true to proceed even if records exist or the record count is unknown
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function deleteManagedObjectTypeCli(
  type: string,
  skipConfirmation: boolean = false,
  force: boolean = false
): Promise<boolean> {
  let indicatorId: string;
  try {
    let recordCount: number | undefined;
    try {
      recordCount = await countManagedObjectRecords(type);
    } catch {
      // count stays undefined; handled as "unknown" below
    }
    if (recordCount === undefined && !force) {
      printError(
        new FrodoError(
          `Unable to confirm number of existing "${type}" instances. Use -F/--force to delete.`
        )
      );
      return false;
    }
    if (recordCount !== undefined && recordCount > 0 && !force) {
      printError(
        new FrodoError(
          `${recordCount} existing "${type}" instance(s). Use -F/--force to delete.`
        )
      );
      return false;
    }
    if (
      !(await confirmChange({
        warning: `This permanently deletes managed object type "${type}".`,
        question: `Delete managed object type "${type}"? This cannot be undone. Continue? (y|n):`,
        yes: skipConfirmation,
      }))
    ) {
      printMessage('Delete aborted.', 'warn');
      return false;
    }
    // No separate existence pre-check: removeManagedObjectType does its own
    // single read of the whole 'managed' config entity and throws its own
    // not-found error if the type is missing, so a second read here would
    // be a redundant round-trip.
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Deleting managed object type "${type}"...`
    );
    await frodo.idm.managed.schema.removeManagedObjectType(type);
    stopProgressIndicator(
      indicatorId,
      `Deleted managed object type "${type}".`,
      'success'
    );
    return true;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        `Error deleting managed object type "${type}".`,
        'fail'
      );
    }
    printError(error);
  }
  return false;
}

/**
 * Import all IDM configuration objects from working directory
 * The library reports every config entity to the result callback of an {@link OperationRun}: the
 * entities that can be imported are imported, one summary names the ones that could not be, and
 * a directory that cannot be read or holds a file that cannot be parsed ends the command whatever
 * `--allow-failures` says.
 * @param {string} entitiesFile JSON file that specifies the config entities to export/import
 * @param {boolean} validate True to validate script hooks. Default: false
 * @param {boolean} allowFailures true to report entities that could not be imported but still succeed. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function importAllConfigEntitiesFromFiles(
  entitiesFile?: string,
  validate: boolean = false,
  allowFailures: boolean = false,
  gate?: ImportGate
): Promise<boolean> {
  const run = new OperationRun({ unit: 'config entity', allowFailures });
  let indicatorId: string;
  const baseDirectory = getWorkingDirectory();
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    indicatorId ??= createProgressIndicator(
      'indeterminate',
      0,
      `Importing config entities from ${baseDirectory}...`
    );
  };
  try {
    const importData = await getIdmImportDataFromIdmDirectory(
      baseDirectory,
      run
    );
    const options = getIdmImportExportOptions(entitiesFile);
    if (gate) {
      const written = selectedEntities(
        importData.idm,
        options.entitiesToExportOrImport
      );
      const outcome = await gate(written, {
        source: `directory ${printable(baseDirectory)}`,
        inSource: 'in the directory',
      });
      if (outcome === 'preview') {
        sayWouldImport(Object.keys(written));
        return run.finish();
      }
      if (outcome === 'refused') {
        if (run.hasFailures) run.finish();
        return false;
      }
    }
    startIndicator();
    await importConfigEntities(
      importData as ConfigEntityExportInterface,
      undefined,
      {
        entitiesToImport: options.entitiesToExportOrImport,
        validate,
      },
      run.resultCallback()
    );
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some config entities could not be imported from ${baseDirectory}.`
        : `Imported config entities`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read or the import could not start
    startIndicator();
    stopProgressIndicator(
      indicatorId,
      `Error importing config entities from ${baseDirectory}.`,
      'fail'
    );
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Count number of managed objects of a given type
 * @param {String} type managed object type, e.g. alpha_user
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function countManagedObjects(type: string): Promise<boolean> {
  try {
    const result = await countManagedObjectsOfType(type);
    printMessage(`${type}: ${result}`, 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Helper that reads all the idm config entity data from a directory
 * @param directory The directory of the idm config entities
 * @param {OperationRun} run Optional. When given, a file that cannot be read or parsed is printed and recorded as a failed item and the other files are still read; without it the first such file throws.
 */
export async function getIdmImportDataFromIdmDirectory(
  directory: string,
  run?: OperationRun
): Promise<ConfigEntityExportInterface> {
  const importData = { idm: {} } as ConfigEntityExportInterface;
  const idmConfigFiles = await readFiles(directory);
  idmConfigFiles.forEach((f) => (f.path = f.path.replace(/\/$/, '')));
  // a file that cannot be read is one failed item (the entities of a good file are counted when they are imported)
  const attempt = (name: string, read: () => void) => {
    if (!run) {
      read();
      return;
    }
    try {
      read();
    } catch (error) {
      printError(error);
      run.recordFailure(name, error);
    }
  };
  // Process sync mapping file(s)
  attempt('sync.idm.json', () => {
    const sync = getLegacyMappingsFromFiles(idmConfigFiles);
    if (sync.mappings && sync.mappings.length > 0) {
      importData.idm.sync = sync;
    }
  });
  attempt('managed.idm.json', () => {
    const managed = getManagedObjectsFromFiles(idmConfigFiles);
    if (managed.objects && managed.objects.length > 0) {
      importData.idm.managed = managed;
    }
  });
  // Process other files
  for (const f of idmConfigFiles.filter(
    (f) =>
      !f.path.endsWith('sync.idm.json') &&
      !f.path.endsWith('managed.idm.json') &&
      f.path.endsWith('.idm.json')
  )) {
    attempt(f.path, () => {
      const baseDirOfThisJson = path.dirname(f.path);
      const parsed = JSON.parse(f.content);
      assertIdmExport(parsed, f.path, undefined, 'directory');
      const entities = Object.values(
        parsed.idm
      ) as unknown as IdObjectSkeletonInterface[];
      for (const entity of entities) {
        resolveAllExtractedScriptsForImport(entity, baseDirOfThisJson);
        importData.idm[entity._id] = entity;
      }
    });
  }
  return importData;
}

/**
 * Recursive helper that reads in extracted scripts from IDM exports
 * @param {any} obj The object to read scripts in for
 * @param {string} baseDir The base directory where the extracted files are stored relative to
 * @param {WeakSet} visited The visited objects
 */
export function resolveAllExtractedScriptsForImport(
  obj: any,
  baseDir: string,
  visited = new WeakSet()
) {
  if (obj === null || typeof obj !== 'object') {
    return;
  }
  if (visited.has(obj)) return;
  visited.add(obj);
  if (Array.isArray(obj)) {
    for (const item of obj) {
      resolveAllExtractedScriptsForImport(item, baseDir, visited);
    }
    return;
  }
  if (typeof obj.source === 'string' && obj.source.startsWith('file://')) {
    const fileContent = getExtractedData(obj.source, baseDir);
    if (fileContent !== null) {
      obj.source = fileContent;
    }
  }
  for (const key of Object.keys(obj)) {
    resolveAllExtractedScriptsForImport(obj[key], baseDir, visited);
  }
}

/**
 * Helper that returns options for exporting/importing IDM config entities
 * @param {string} entitiesFile JSON file that specifies the config entities to export/import
 * @return {ConfigEntityExportOptions} the config export options
 */
export function getIdmImportExportOptions(entitiesFile?: string): {
  entitiesToExportOrImport: string[];
} {
  // read list of entities to export/import
  let entitiesToExportOrImport: string[] = [];
  if (entitiesFile) {
    const data = fs.readFileSync(entitiesFile, 'utf8');
    const entriesData = JSON.parse(data);
    entitiesToExportOrImport = entriesData.idm;
  }
  return {
    entitiesToExportOrImport,
  };
}

/**
 * Helper that writes objects in the managed IDM config entity to a directory
 * @param {ManagedSkeleton} managed The managed IDM config entity
 * @param {string} directory The directory to save the entity to within the base directory
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {OperationRun} run Optional. When given, every managed object type and the file that lists them are one operation of the run: a failure is printed and recorded and the others are still written. Without it the first failure is thrown.
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 */
export function writeManagedJsonToDirectory(
  managed: ManagedSkeleton,
  directory: string = 'managed',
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
  const objectPaths = [];
  for (const object of managed.objects) {
    if (!object) {
      // Skip null/malformed entries in the tenant's managed.json objects array.
      continue;
    }
    attempt(object.name, () => {
      const fileName = getTypedFilename(object.name, 'managed');
      // the folder of the object, which the list refers to
      const folder = nameInStem(object.name, '');
      if (
        extract &&
        extractManagedObjectScriptsToDirectory(object, `${directory}/${folder}`)
      ) {
        objectPaths.push(
          extractDataToFile(
            object,
            `${folder}/${fileName}`,
            directory,
            keepModifiedProperties
          )
        );
      } else {
        objectPaths.push(
          extractDataToFile(object, fileName, directory, keepModifiedProperties)
        );
      }
    });
  }
  managed.objects = objectPaths;
  attempt('managed.idm.json', () =>
    saveToFile(
      'idm',
      managed,
      '_id',
      getFilePath(`${directory}/managed.idm.json`, true),
      includeMeta,
      keepModifiedProperties
    )
  );
}

/**
 * Helper that extracts scripts from a managed object
 * @param {ObjectSkeleton} object The managed object
 * @param {string} directory The directory to extract scripts to within the base directory
 * @returns {boolean} true if at least one script got extracted, false otherwise
 */
export function extractManagedObjectScriptsToDirectory(
  object: ObjectSkeleton,
  directory: string = nameInStem(object.name, '')
): boolean {
  const scripts = extractableScripts(object, object.name);
  if (!scripts.length) return false;
  for (const script of scripts) {
    const managedObjectPath = script.path
      .replace('schema.', '')
      .replaceAll('properties.', '');
    const sourceObj = getObjectByPath(object, script.path);
    const objectFileName = `${nameInStem(managedObjectPath, `.${script.type}`)}.${script.type}`;
    sourceObj.source = extractDataToFile(
      script.source,
      objectFileName,
      directory
    );
  }
  return true;
}

/**
 * Helper that writes an IDM config entity to a directory
 * @param {IdObjectSkeletonInterface} object The IDM config entity
 * @param {string} directory The directory to save the entity to within the base directory
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract true to extract idm scripts, false otherwise. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 */
export function writeIdmObjectToDirectory(
  object: IdObjectSkeletonInterface,
  directory: string = '.',
  includeMeta: boolean = true,
  extract: boolean = false,
  keepModifiedProperties: boolean = false
) {
  let filePath;
  if (extract && extractIdmScriptsToDirectory(object, directory)) {
    filePath = exportedFilePath(
      `${directory}/${idPath(object._id, '')}/${getTypedFilename(object._id.split('/').pop(), 'idm')}`
    );
  } else {
    filePath = exportedFilePath(
      `${directory}/${idPath(object._id, '.idm.json')}.idm.json`
    );
  }
  const directoryPath = path.dirname(filePath);
  if (!fs.existsSync(directoryPath))
    fs.mkdirSync(directoryPath, { recursive: true });
  saveToFile(
    'idm',
    object,
    '_id',
    filePath,
    includeMeta,
    keepModifiedProperties
  );
}

/**
 * Helper that extracts scripts from an IDM entity
 * @param {ObjectSkeleton} object The IDM entity
 * @param {string} directory The directory to extract scripts to within the base directory
 * @returns {boolean} true if at least one script got extracted, false otherwise
 */
export function extractIdmScriptsToDirectory(
  object: IdObjectSkeletonInterface,
  directory: string
): boolean {
  const scripts = extractableScripts(object, object._id);
  if (!scripts.length) return false;
  for (const script of scripts) {
    let sourceObject;
    const stem = script.path || object._id.split('/').pop();
    const objectFileName = `${nameInStem(stem, `.${script.type}`)}.${script.type}`;
    if (!script.path) {
      sourceObject = object;
    } else {
      sourceObject = getObjectByPath(object, script.path);
    }
    sourceObject.source = extractDataToFile(
      script.source,
      objectFileName,
      `${directory}/${idPath(object._id, '')}`
    );
  }
  return true;
}

/**
 * Helper that reads the managed IDM config entity from files
 * @param {{ path: string; content: string }[]} files the files to read the managed IDM config entity object from
 * @returns {ManagedSkeleton} the managed IDM config entity
 */
export function getManagedObjectsFromFiles(
  files: { path: string; content: string }[]
): ManagedSkeleton {
  const managedFiles = files.filter((f) =>
    f.path.endsWith('/managed.idm.json')
  );
  if (managedFiles.length > 1) {
    throw new FrodoError(
      'Multiple managed.idm.json files found in idm directory'
    );
  }
  const managed: ManagedSkeleton = {
    _id: 'managed',
    objects: [],
  };
  if (managedFiles.length === 1) {
    const jsonData = JSON.parse(managedFiles[0].content);
    const managedData = jsonData.managed ?? jsonData.idm?.managed;
    const managedJsonDir = path.dirname(managedFiles[0].path);
    if (managedData?.objects) {
      for (const object of managedData.objects) {
        let resolvedObject: any;
        if (typeof object === 'string') {
          resolvedObject = getExtractedJsonData(object, managedJsonDir);
        } else {
          resolvedObject = object;
        }
        resolveAllExtractedScriptsForImport(
          resolvedObject,
          extractedObjectFolder(managedJsonDir, object, resolvedObject.name)
        );
        managed.objects.push(resolvedObject);
      }
    }
  }
  return managed;
}

/**
 * Helper that returns the first object name in a path
 * @param {string} path The object path
 * @returns {string} The first name in the path
 */
export function getTopString(path: string): string {
  return path.split('.')[0];
}

/**
 * Helper that returns the first object in a path
 * @param {string} path The object path
 * @param {any} obj The parent object
 * @returns {any} The first object in the path
 */
export function getTopObject(path: string, obj: any): any {
  return obj[getTopString(path)];
}

/**
 * Helper that returns the last object name in a path
 * @param {string} path The object path
 * @returns {string} The last name in the path
 */
export function getLastString(path: string) {
  const parts = path.split('.');
  return parts[parts.length - 1];
}

/**
 * Helper that returns the object at the specified path
 * @param {string} path The object path
 * @param {any} obj The parent object
 * @returns {any} The object at the path
 */
export function getObjectByPath(obj: any, path: string): any {
  return path.split('.').reduce((acc, key) => {
    const realKey = /^\d+$/.test(key) ? Number(key) : key;
    return acc?.[realKey];
  }, obj);
}

/**
 * Helper that returns the object at the second to last of the specified path
 * @param {string} path The object path
 * @param {any} obj The parent object
 * @returns {any} The object at the second to last of the path
 */
export function getObjectByPathExcludeLast(obj: any, path: string): any {
  const keys = path.split('.');
  keys.pop();
  return getObjectByPath(obj, keys.join('.'));
}

/**
 * The scripts of an object that can have a file of their own. A script that is encrypted stays in the file of its
 * object: a file of it would be the source in the clear, or a file that no import reads.
 * @param {any} object The object
 * @param {string} name What the object is called, for the message
 * @returns {MatchResult[]} the scripts to extract
 */
export function extractableScripts(object: any, name: string): MatchResult[] {
  const scripts = findIdmScripts(object);
  warnNotExtracted(
    scripts
      .filter((script) => isEncryptedSecret(script.source))
      .map((script) => (script.path ? `${name} (${script.path})` : name))
  );
  return scripts.filter((script) => !isEncryptedSecret(script.source));
}

/**
 * Recursive helper that finds all IDM scripts within an object
 * @param {any} obj The object
 * @param {string} currentPath The current path to the object
 * @param {MatchResult[]} result the found IDM scripts so far
 * @returns {MatchResult[]} the found IDM scripts
 */
export function findIdmScripts(
  obj: any,
  currentPath: string = '',
  result: MatchResult[] = []
): MatchResult[] {
  if (typeof obj !== 'object' || obj === null) return result;
  if ('source' in obj && 'type' in obj) {
    const normalizedSource = Array.isArray(obj.source)
      ? obj.source.join('\n')
      : obj.source;
    const scriptType =
      obj.type === 'text/javascript'
        ? 'js'
        : obj.type === 'groovy'
          ? 'groovy'
          : 'unknown';
    result.push({
      path: currentPath,
      source: normalizedSource,
      type: scriptType,
    });
  }

  for (const key of Object.keys(obj)) {
    const newPath = currentPath ? `${currentPath}.${key}` : key;
    findIdmScripts(obj[key], newPath, result);
  }

  return result;
}
