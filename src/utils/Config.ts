import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  frodo,
  state,
  type ExportMetaData,
  type FullExportInterface,
  type FullGlobalExportInterface,
  type FullRealmExportInterface,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import { readServersFromFiles } from '../ops/classic/ServerOps';
import { getWorkflowExportFromFile } from '../ops/cloud/iga/IgaWorkflowOps';
import {
  getManagedObjectsFromFiles,
  resolveAllExtractedScriptsForImport,
} from '../ops/IdmOps';
import {
  getLegacyMappingsFromFiles,
  getNewMappingsFromFiles,
} from '../ops/MappingOps';
import { getCustomNodeExportFromFile } from '../ops/NodeOps';
import { getScriptExportByScriptFile } from '../ops/ScriptOps';
import { getThemeExportFromFile } from '../ops/ThemeOps';
import { errorHandler } from '../ops/utils/OpsUtils';
import { isThere, refuseBrokenLinksBelow } from './configtree/TreeLinks';
import {
  assertInside,
  nameInStem,
  pulledFilePath,
  referencedFilePath,
  shownInMessage,
  type PulledPaths,
} from './ConfigTreePath';
import { printMessage } from './terminal/Console';
import { readWithoutEncryptionNotice } from './terminal/ExportNotice';

const {
  getFilePath,
  getWorkingDirectory,
  readFiles,
  saveTextToFile,
  saveJsonToFile,
} = frodo.utils;

const { exportFullConfiguration } = frodo.config;

const { getDefaultNoiseFilter } = frodo.cloud.log;

export const FRODO_CONFIG_PATH_KEY = 'FRODO_CONFIG_PATH';
export const FRODO_LOG_NOISEFILTER_FILENAME = 'LoggingNoiseFilter.json';

export function getConfigPath(): string {
  return process.env[FRODO_CONFIG_PATH_KEY] || `${os.homedir()}/.frodo`;
}

function getCustomNoiseFilters(): Array<string> {
  const filename = `${getConfigPath()}/${FRODO_LOG_NOISEFILTER_FILENAME}`;
  let noiseFilter = [];
  try {
    const data = fs.readFileSync(filename, 'utf8');
    noiseFilter = JSON.parse(data);
  } catch (e) {
    printMessage(`Error reading ${filename} (${e.message})`, 'error');
  }
  return noiseFilter;
}

export function getNoiseFilters(defaults: boolean): Array<string> {
  const filename = `${getConfigPath()}/${FRODO_LOG_NOISEFILTER_FILENAME}`;
  if (defaults) {
    printMessage(`Using default logging noise filters.`, 'info');
    return getDefaultNoiseFilter();
  }
  let noiseFilter = getCustomNoiseFilters();
  if (noiseFilter.length == 0) {
    printMessage(`No custom noise filters defined. Using defaults.`, 'info');
    noiseFilter = getDefaultNoiseFilter();
    try {
      fs.writeFileSync(filename, JSON.stringify(noiseFilter, null, 2));
      printMessage(
        `The default filters were saved in ${filename}. You can change the filters as needed.`,
        'info'
      );
    } catch {
      printMessage(
        `Error creating noise filter configuration with default values.`,
        'error'
      );
    }
  }
  return noiseFilter;
}

/**
 * Gets the full export config from one of three locations:
 * 1. The file passed into the function if one is provided.
 * 2. The working directory if it exists (provided by the user)
 * 3. From deployment (e.g. cloud) if the exports are not locally provided
 * @param file The optional file path
 * @returns The full export config
 */
export async function getFullExportConfig(
  file: string | null = null
): Promise<FullExportInterface> {
  // Get export from file if it exists
  if (file) {
    return JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
  }
  // If working directory doesn't exist, export from the cloud
  const workingDirectory = state.getDirectory();
  if (!workingDirectory) {
    return await exportFullConfiguration(
      {
        useStringArrays: true,
        noDecode: false,
        coords: true,
        includeDefault: true,
        includeActiveValues: false,
        target: '',
        includeReadOnly: true,
        onlyCustom: false,
        onlyRealm: false,
        onlyGlobal: false,
      },
      errorHandler
    );
  }
  // Go through files in the working directory and reconstruct the full export
  return await getFullExportConfigFromDirectory(workingDirectory);
}

/**
 * The full export that a "where used" search reads: the encrypted secrets are opened in memory, so that what stands in
 * an encrypted script or value is found too. Nothing of it is written. Where they cannot be opened, the rest is searched
 * and the person is told.
 * @param {string} [file] the export file to search, else the `-D` directory, else the tenant
 * @returns {Promise<FullExportInterface>} the export
 */
export async function getFullExportConfigForSearch(
  file: string | null = null
): Promise<FullExportInterface> {
  const data = await readWithoutEncryptionNotice(() =>
    getFullExportConfig(file)
  );
  try {
    return frodo.utils.secrets.decryptSecrets(data);
  } catch (error) {
    printMessage(
      `The search does not look into the encrypted secrets of the export, so a use inside one of them is not listed: ${error.message}. Set FRODO_EXPORT_KEY to the key that the export was encrypted with.`,
      'warn'
    );
    return data;
  }
}

/**
 * Reconstructs the full export config from files in the given directory
 * @param directory The directory
 * @return The full export config
 */
export async function getFullExportConfigFromDirectory(
  directory: string
): Promise<FullExportInterface> {
  const realmDir = directory + '/realm';
  const realms = isThere(realmDir) ? fs.readdirSync(realmDir) : [];
  const fullExportConfig: FullExportInterface = {
    meta: {} as ExportMetaData,
    global: {} as unknown as FullGlobalExportInterface,
    realm: Object.fromEntries(
      realms.map((r) => [r, {} as FullRealmExportInterface])
    ),
  } as FullExportInterface;
  // Get global
  await getConfig(fullExportConfig.global, undefined, directory + '/global');
  // Get realms
  for (const realm of realms) {
    await getConfig(
      fullExportConfig.realm[realm],
      undefined,
      `${realmDir}/${realm}`
    );
  }
  return fullExportConfig;
}

/**
 * Helper method that gets all the config from a directory or file.
 * @param exportConfig The export object to store the config in
 * @param file The file to get config from
 * @param directory The directory to get config from
 */
export async function getConfig(
  exportConfig: FullGlobalExportInterface | FullRealmExportInterface,
  file?: string,
  directory?: string
): Promise<void> {
  if (!file && !directory) {
    return;
  }
  if (!directory && file) {
    directory = file.substring(0, file.lastIndexOf('/'));
  }
  if (!isThere(directory)) return;
  // a link that cannot be followed is named as that: the read below would say that there is no such file
  refuseBrokenLinksBelow(directory);
  const fileName = file ? file.substring(file.lastIndexOf('/') + 1) : undefined;
  const files = (await readFiles(directory)).filter(
    (f) => !fileName || f.path.endsWith(fileName)
  );
  const jsonFiles = files.filter((f) => f.path.endsWith('.json'));
  const samlFiles = jsonFiles.filter((f) => f.path.endsWith('.saml.json'));
  const scriptFiles = jsonFiles.filter((f) => f.path.endsWith('.script.json'));
  const mappingFiles = jsonFiles.filter((f) =>
    f.path.endsWith('.mapping.json')
  );
  const customNodefiles = jsonFiles.filter((f) =>
    f.path.endsWith('.nodeTypes.json')
  );
  const themeFiles = jsonFiles.filter((f) => f.path.endsWith('.theme.json'));
  const workflowFiles = jsonFiles.filter((f) =>
    f.path.endsWith('.workflow.json')
  );
  const serverFiles = jsonFiles.filter(
    (f) =>
      f.path.endsWith('.server.json') &&
      !f.path.endsWith('.properties.server.json')
  );
  const idmFiles = jsonFiles.filter(
    (f) =>
      f.path.endsWith('idm.json') &&
      !f.path.endsWith('/sync.idm.json') &&
      !f.path.endsWith('sync.json') &&
      !f.path.endsWith('/managed.idm.json') &&
      !f.path.endsWith('managed.json') &&
      !f.path.endsWith('mapping.idm.json')
  );

  const allOtherFiles = jsonFiles.filter(
    (f) =>
      !f.path.endsWith('.saml.json') &&
      !f.path.endsWith('.script.json') &&
      !f.path.endsWith('.nodeTypes.json') &&
      !f.path.endsWith('.server.json') &&
      !f.path.endsWith('/sync.idm.json') &&
      !f.path.endsWith('sync.json') &&
      !f.path.endsWith('/managed.idm.json') &&
      !f.path.endsWith('managed.json') &&
      !f.path.endsWith('idm.json')
  );
  // Handle all other json files
  for (const f of allOtherFiles) {
    for (const [id, value] of Object.entries(
      JSON.parse(f.content) as Record<string, Record<string, object>>
    )) {
      if (id === 'meta') {
        continue;
      }
      if (!exportConfig[id]) {
        exportConfig[id] = value;
      } else {
        Object.entries(value).forEach(([key, val]) => {
          exportConfig[id][key] = val;
        });
      }
    }
  }
  for (const f of idmFiles) {
    const baseDirOfThisJson = path.dirname(f.path);
    const parsed = JSON.parse(f.content);
    if (!parsed.idm) continue;
    const entities = Object.values(
      parsed.idm
    ) as unknown as IdObjectSkeletonInterface[];
    for (const entity of entities) {
      resolveAllExtractedScriptsForImport(entity, baseDirOfThisJson);
      if (!(exportConfig as FullGlobalExportInterface).idm) {
        (exportConfig as FullGlobalExportInterface).idm = {};
      }
      (exportConfig as FullGlobalExportInterface).idm[entity._id] = entity;
    }
  }
  // Handle sync files
  const sync = await getLegacyMappingsFromFiles(jsonFiles);
  if (sync.mappings.length > 0) {
    (exportConfig as FullGlobalExportInterface).sync = sync;
  }
  if (mappingFiles.length > 0) {
    const mapping = await getNewMappingsFromFiles(mappingFiles);
    (exportConfig as FullGlobalExportInterface).mapping = mapping;
  }
  const managed = await getManagedObjectsFromFiles(jsonFiles);
  if (managed.objects.length > 0) {
    (exportConfig as FullGlobalExportInterface).idm.managed = managed;
  }
  // Handle saml files
  if (
    samlFiles.length > 0 &&
    !(exportConfig as FullRealmExportInterface).saml
  ) {
    (exportConfig as FullRealmExportInterface).saml = {
      hosted: {},
      remote: {},
      metadata: {},
      cot: {},
    };
  }
  for (const f of samlFiles) {
    let content = JSON.parse(f.content);
    content = content.saml;
    if (!(exportConfig as FullRealmExportInterface).saml) {
      (exportConfig as FullRealmExportInterface).saml = {
        hosted: {},
        remote: {},
        metadata: {},
        cot: {},
      };
    }
    for (const [id, value] of Object.entries(
      content as Record<string, object>
    )) {
      if (!(exportConfig as FullRealmExportInterface).saml[id]) {
        (exportConfig as FullRealmExportInterface).saml[id] = value;
      } else {
        Object.entries(value).forEach(
          ([key, val]) =>
            ((exportConfig as FullRealmExportInterface).saml[id][key] = val)
        );
      }
    }
  }
  // Handle server files
  (exportConfig as FullGlobalExportInterface).server =
    readServersFromFiles(serverFiles);
  // Handle extracted scripts
  if (
    scriptFiles.length > 0 &&
    !(exportConfig as FullRealmExportInterface).script
  ) {
    (exportConfig as FullRealmExportInterface).script = {};
  }
  for (const f of scriptFiles) {
    const scriptExport = getScriptExportByScriptFile(f.path);
    Object.entries(scriptExport.script).forEach(([id, script]) => {
      (exportConfig as FullRealmExportInterface).script[id] = script;
    });
  }
  // Handle extracted custom node scripts
  if (
    customNodefiles.length > 0 &&
    !(exportConfig as FullGlobalExportInterface).nodeTypes
  ) {
    (exportConfig as FullGlobalExportInterface).nodeTypes = {};
  }
  for (const f of customNodefiles) {
    const nodeExport = getCustomNodeExportFromFile(f.path);
    Object.entries(nodeExport.nodeTypes).forEach(([id, node]) => {
      (exportConfig as FullGlobalExportInterface).nodeTypes[id] = node;
    });
  }
  // Handle extracted theme HTML
  if (
    themeFiles.length > 0 &&
    !(exportConfig as FullRealmExportInterface).theme
  ) {
    (exportConfig as FullRealmExportInterface).theme = {};
  }
  for (const f of themeFiles) {
    const themeExport = getThemeExportFromFile(f.path);
    Object.entries(themeExport.theme).forEach(([id, theme]) => {
      (exportConfig as FullRealmExportInterface).theme[id] = theme;
    });
  }
  // Handle extracted workflow scripts
  if (
    workflowFiles.length > 0 &&
    !(exportConfig as FullGlobalExportInterface).workflow
  ) {
    (exportConfig as FullGlobalExportInterface).workflow = {};
  }
  for (const f of workflowFiles) {
    const workflowExport = getWorkflowExportFromFile(f.path);
    Object.entries(workflowExport.workflow).forEach(([id, workflow]) => {
      (exportConfig as FullGlobalExportInterface).workflow[id] = workflow;
    });
  }
}

/**
 * Refuses a path whose folders or file are there already as a link that leads out of the folder.
 * @param {string} folder the folder that nothing is written outside of
 * @param {string} relative a path inside it, through the gate of a pull
 * @throws {Error} if a part of the path is such a link
 */
function assertNoLinkOut(folder: string, relative: string): void {
  if (!fs.existsSync(folder)) return;
  const root = fs.realpathSync(folder);
  let current = root;
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    const next = path.join(current, part);
    const entry = fs.lstatSync(next, { throwIfNoEntry: false });
    // what is not there yet is made below a folder that was looked at
    if (!entry) return;
    if (!entry.isSymbolicLink()) {
      current = next;
      continue;
    }
    try {
      current = fs.realpathSync(next);
      if (current !== root) assertInside(root, current);
    } catch {
      throw new Error(
        `The path '${shownInMessage(relative)}' is not written: '${shownInMessage(part)}' is a link that leads out of the export folder.`
      );
    }
  }
}

/**
 * The path of a file of an export of the commands of the first generation, for a path that holds names
 * that the tenant gave. The file is inside the working directory (`-D`), by its text and by the links
 * that are there, and its folders are made.
 * @param {string} relative the path of the file, relative to the working directory
 * @returns {string} the path of the file
 * @throws {Error} if the file would not be inside the working directory
 */
export function exportedFilePath(relative: string): string {
  const checked = pulledFilePath(relative);
  assertNoLinkOut(getWorkingDirectory(false), checked);
  return getFilePath(checked, true);
}

/**
 * Extracts data to a file
 * @param {any} data The data to extract
 * @param {string} file The relative file path to the directory
 * @param {string} directory The directory within the base directory to start. If not provided, defaults to base directory.
 * @param {boolean} keepModifiedProperties true to keep modified properties in the export. Default: false
 * @returns the extracted file path
 * @throws {Error} if the file would not be inside the base directory
 */
export function extractDataToFile(
  data: any,
  file: string,
  directory?: string,
  keepModifiedProperties: boolean = false
): string {
  const filePath = exportedFilePath((directory ? `${directory}/` : '') + file);
  if (typeof data === 'object') {
    saveJsonToFile(data, filePath, false, false, keepModifiedProperties);
  } else {
    saveTextToFile(String(data), filePath);
  }
  return `file://${file}`;
}

/**
 * Extracts data to a file of a configuration tree in the format of config-manager. The path of the
 * file passes the gate of a pull, so that it is inside the config folder.
 * @param {any} data The data to extract
 * @param {string} file The relative file path to the directory
 * @param {string} directory The directory within the base directory to start. If not provided, defaults to base directory.
 * @param {PulledPaths} pulledPaths Optional. The files of this pull, to refuse a file that another one of the pull replaces on a file system that ignores case
 * @returns {{ file: string }} the reference to the extracted file, as it is written into the file that refers to it
 * @throws {Error} if the path is not inside the config folder
 */
export function extractFrConfigDataToFile(
  data: any,
  file: string,
  directory?: string,
  pulledPaths?: PulledPaths
): { file: string } {
  const filePath = getFilePath(
    pulledFilePath((directory ? `${directory}/` : '') + file, pulledPaths),
    true
  );
  if (typeof data === 'object') {
    saveJsonToFile(data, filePath, false);
  } else {
    saveTextToFile(String(data), filePath);
  }
  return {
    file,
  };
}

/**
 * The path of the file that a `file://` reference of an imported file names. A reference names a file of
 * the folder of the file that holds it, or of a folder below it, also after the links of the file system
 * are followed.
 * @param {string} reference The reference, `file://<path>`
 * @param {string} directory The folder of the file that holds the reference. Default: the current directory
 * @returns {string} The path of the file
 * @throws {Error} if the reference does not name a file inside that folder
 */
function extractedDataPath(reference: string, directory?: string): string {
  const folder = directory || '.';
  const refused = () =>
    new Error(
      `The file reference '${shownInMessage(reference)}' must stay inside the folder of the file that holds it.`
    );
  let filePath: string;
  try {
    filePath = referencedFilePath(folder, reference.replace('file://', ''));
  } catch {
    throw refused();
  }
  // a file that is not there is left for the read to say; a link that cannot be followed is said here
  if (!isThere(filePath)) return filePath;
  try {
    assertInside(fs.realpathSync(folder), fs.realpathSync(filePath));
  } catch {
    throw refused();
  }
  return filePath;
}

/**
 * The folder that the references inside one object of a list (`managed.idm.json`, `sync.idm.json`) are
 * relative to: the folder of the file of the object when the list refers to one in a folder of its own,
 * else the folder named after the object, next to the list.
 * @param {string} listFolder The folder of the list
 * @param {unknown} entry The entry of the list: the object, or the reference to its file
 * @param {unknown} name The name of the object
 * @returns {string} The folder, which is the folder of the list or one below it
 * @throws {Error} if the reference leaves the folder of the list, or the name is `.` or `..`
 */
export function extractedObjectFolder(
  listFolder: string,
  entry: unknown,
  name: unknown
): string {
  if (typeof entry === 'string' && entry.startsWith('file://')) {
    const folder = path.dirname(extractedDataPath(entry, listFolder));
    if (path.relative(listFolder, folder) !== '') return folder;
  }
  return name ? `${listFolder}/${nameInStem(String(name), '')}` : listFolder;
}

/**
 * Gets extracted data from a file as a string
 * @param extractedPath The file path where data was extracted
 * @param directory The directory where the extractedPath is located
 * @returns The extracted data as a string
 * @throws {Error} if the file path is not inside the directory
 */
export function getExtractedData(
  extractedPath: string,
  directory?: string
): string {
  if (
    typeof extractedPath === 'string' &&
    extractedPath.startsWith('file://')
  ) {
    return fs.readFileSync(extractedDataPath(extractedPath, directory), 'utf8');
  }
  return null;
}

/**
 * Gets extracted data from a file as a JSON object
 * @param extractedPath The file path where data was extracted
 * @param directory The directory where the extractedPath is located
 * @returns The extracted data as a JSON object
 */
export function getExtractedJsonData(
  extractedPath: string,
  directory: string
): object {
  return JSON.parse(getExtractedData(extractedPath, directory));
}

/**
 * Determines all locations where a string id is being used anywhere within the given configuration object
 * @param {object} configuration The configuration object
 * @param {string} id The id being searched for
 * @param {boolean} isEsv Whether the id corresponds to an ESV or not
 * @returns {string[]} an array of locations where the id is being used
 */
export function getIdLocations(
  configuration: object,
  id: string,
  isEsv: boolean
): string[] {
  return getIdLocationsRecurse(
    configuration,
    isEsv
      ? // For ESV ids, they contain either letters, numbers, dashes, or underscores. The dashes get replaced with periods (escaped with a \ for the regex)
        // since anywhere they are being used they will be used with periods, not dashes. Note that the (?:[^a-z0-9._]|$) expressions at the beginning and
        // end are meant to ensure that the id found is not a substring of some other id (i.e. the id found must either be at the beginning or end of the
        // string, or if in the middle of a string, is not preceded or followed by a character that would be part of another id).
        new RegExp(
          `(?:[^a-z0-9._]|^)${id.replaceAll('-', '\\.')}(?:[^a-z0-9._]|$)`
        )
      : // For normal ids, they contain only letters, numbers, or dashes.
        new RegExp(`(?:[^a-z0-9-]|^)${id}(?:[^a-z0-9-]|$)`)
  );
}

/**
 * Recursive helper for getIdLocations that finds locations of any strings contained in the configuration that pass the regex
 * @param {any} configuration The configuration (could be anything)
 * @param {RegExp} regex The regex test
 * @returns {string[]} an array of locations where the id is found
 */
function getIdLocationsRecurse(configuration: any, regex: RegExp): string[] {
  let locations = [];
  const type = typeof configuration;
  if (type === 'object' && configuration !== null) {
    for (const [id, value] of Object.entries(
      configuration as Record<string, any>
    )) {
      const usedLocations = getIdLocationsRecurse(value, regex);
      // Updates the relative locations of each place the id is used
      const updatedLocations = usedLocations.map(
        (loc) =>
          id +
          (value.name ? `(name: '${value.name}')` : '') +
          (loc === '' ? '' : '.') +
          loc
      );
      locations = locations.concat(updatedLocations);
    }
  }
  // This if statement determines whether or not the id is used in this configuration. If it is, return an empty string for its relative location.
  else if (type === 'string' && regex.test(configuration)) {
    locations.push('');
  }
  return locations;
}
