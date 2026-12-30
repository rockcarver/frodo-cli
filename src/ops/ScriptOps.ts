import fs from 'fs';
import {
  frodo,
  FrodoError,
  state,
  type FullExportInterface,
  type ScriptExportInterface,
  type ScriptExportOptions,
  type ScriptImportOptions,
  type ScriptSkeleton,
} from '@rockcarver/frodo-lib';
import chokidar from 'chokidar';
import { causeOf } from '../utils/advice/ErrorCause';
import {
  extractDataToFile,
  getExtractedData,
  getFullExportConfigForSearch,
  getIdLocations,
} from '../utils/Config';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { refuseListedId } from '../utils/ListedId';
import { withoutKept, type KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import c from '../utils/terminal/ColorTheme';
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
} from '../utils/terminal/Console';
import { configManagerDeleteScripts } from './configManager/FrConfigScriptOps';
import { isEncryptedSecret, warnNotExtracted } from './ExportSecretsOps';
import {
  createScriptFilter,
  filterScriptExport,
  filterScripts,
  hasScriptFilters,
} from './utils/ScriptFilters';
import wordwrap from './utils/Wordwrap';

const {
  getTypedFilename,
  titleCase,
  isBase64Encoded,
  getFilePath,
  getWorkingDirectory,
  decodeBase64,
} = frodo.utils;
const {
  readScript,
  readScriptByName,
  readScripts,
  exportScript,
  exportScriptByName,
  exportScripts,
  importScripts,
  deleteScript,
  deleteScriptByName,
} = frodo.script;
const { readScriptBindings, readScriptTypes } = frodo.scriptType;

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

const langMap = { JAVASCRIPT: 'JavaScript', GROOVY: 'Groovy' };

export type ScriptFilters = {
  context?: string;
  evaluatorVersion?: string;
  language?: string;
};

type SeparatedScripts = {
  realm: Record<string, { script: Record<string, ScriptSkeleton> }>;
};

type ScriptLike = ScriptSkeleton & {
  _id: string;
  evaluatorVersion?: string;
};

/**
 * Pass filters through to newer frodo-lib versions when available.
 * Current frodo-lib releases ignore the extra argument, so callers still
 * apply local filtering as a compatibility fallback.
 */
function readScriptsWithFilterPassthrough(
  filters: ScriptFilters = {}
): Promise<ScriptLike[]> {
  const filter = createScriptFilter(filters);
  return (
    readScripts as unknown as (filter?: unknown) => Promise<ScriptLike[]>
  )(filter);
}

/**
 * Pass filters through to newer frodo-lib versions when available.
 * Current frodo-lib releases ignore the extra argument, so callers still
 * apply local filtering as a compatibility fallback.
 */
function exportScriptsWithFilterPassthrough(
  options: ScriptExportOptions,
  filters: ScriptFilters = {},
  resultCallback?: (error?: FrodoError, result?: ScriptSkeleton) => void
): Promise<ScriptExportInterface> {
  const filter = createScriptFilter(filters);
  const optionsWithFilter: ScriptExportOptions = filter
    ? { ...options, filter }
    : options;
  return exportScripts(optionsWithFilter, resultCallback);
}

async function readFilteredScripts(
  filters: ScriptFilters = {}
): Promise<ScriptLike[]> {
  return filterScripts(
    await readScriptsWithFilterPassthrough(filters),
    filters
  );
}

async function readFilteredNonDefaultScripts(
  filters: ScriptFilters = {}
): Promise<ScriptLike[]> {
  return (await readFilteredScripts(filters)).filter(
    (script) => !script.default
  );
}

function filterTypedScriptExport(
  scriptExport: ScriptExportInterface,
  filters: ScriptFilters = {},
  includeDependencies = false
): ScriptExportInterface {
  return filterScriptExport(
    scriptExport as unknown as {
      script: Record<string, ScriptLike>;
    },
    filters,
    includeDependencies
  ) as ScriptExportInterface;
}

/**
 * Get a one-line description of the script object
 * @param {ScriptSkeleton} scriptObj script object to describe
 * @returns {string} a one-line description
 */
export function getOneLineDescription(scriptObj: ScriptSkeleton): string {
  const description = `[${c.heading(scriptObj._id)}] ${scriptObj.context} - ${scriptObj.name}`;
  return description;
}

/**
 * Get markdown table header
 * @returns {string} markdown table header
 */
export function getTableHeaderMd(): string {
  let markdown = '';
  markdown += '| Name | Language | Type | Id |\n';
  markdown += '| ---- | -------- | ---- | ---|';
  return markdown;
}

/**
 * Get a one-line description of the script object in markdown
 * @param {TypesRaw.ScriptSkeleton} scriptObj script object to describe
 * @returns {string} markdown table row
 */
export function getTableRowMd(scriptObj: ScriptSkeleton): string {
  const description = `| ${scriptObj.name} | ${
    langMap[scriptObj.language]
  } | ${titleCase(scriptObj.context.split('_').join(' '))} | \`${
    scriptObj._id
  }\` |`;
  return description;
}

/**
 * List scripts
 * @param {boolean} long detail list
 * @param {boolean} usage display usage field
 * @param {String | null} file Optional filename to determine usage
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listScripts(
  long: boolean = false,
  usage: boolean = false,
  file: string | null = null,
  filters: ScriptFilters = {}
): Promise<boolean> {
  let spinnerId: string;
  let scripts: ScriptSkeleton[];
  debugMessage(`Cli.ScriptOps.listScripts: start`);
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Reading scripts...`
    );
    scripts = await readFilteredScripts(filters);
    scripts.sort((a, b) => a.name.localeCompare(b.name));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${scripts.length} scripts.`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error reading scripts`, 'fail');
    printError(error);
    return false;
  }
  if (!long && !usage) {
    scripts.forEach((script) => {
      printMessage(`${script.name}`, 'data');
    });
    debugMessage(`Cli.ScriptOps.listScripts: end`);
    return true;
  }
  let fullExport: FullExportInterface = null;
  let scriptExport: SeparatedScripts = null;
  const headers = long
    ? ['Name', 'UUID', 'Language', 'Context', 'Description']
    : ['Name'];
  if (usage) {
    try {
      fullExport = await getFullExportConfigForSearch(file);
    } catch (error) {
      printError(error);
      return false;
    }
    scriptExport = separateScriptsFromFullExport(fullExport);
    headers.push('Used');
  }
  const table = createTable(headers);
  scripts.forEach((script) => {
    const values = long
      ? [
          wordwrap(script.name, 25, '  '),
          script._id,
          langMap[script.language],
          wordwrap(titleCase(script.context.split('_').join(' ')), 25),
          wordwrap(script.description, 30),
        ]
      : [wordwrap(script.name, 25, '  ')];
    if (usage) {
      const locations = getIdLocations(fullExport, script._id, false).concat(
        getScriptLocations(scriptExport, script.name)
      );
      values.push(
        locations.length > 0
          ? `${c.positive('yes')} (${locations.length === 1 ? `at` : `${locations.length} uses, including:`} ${locations[0]})`
          : c.negative('no')
      );
    }
    table.push(values);
  });
  printMessage(table.toString(), 'data');
  debugMessage(`Cli.ScriptOps.listScripts: end`);
  return true;
}

/**
 * Describe a script
 * @param {string} scriptId script id
 * @param {string} scriptName script name
 * @param {string} file optional export file
 * @param {boolean} usage true to describe usage, false otherwise. Default: false
 * @param {boolean} json output description as json. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeScript(
  scriptId: string,
  scriptName: string,
  file?: string,
  usage = false,
  json = false
): Promise<boolean> {
  try {
    let script;
    if (scriptId) {
      script = (await readScript(scriptId)) as ScriptSkeleton & {
        locations: string[];
      };
    } else {
      script = (await readScriptByName(scriptName)) as ScriptSkeleton & {
        locations: string[];
      };
    }
    if (usage) {
      try {
        const fullExport = await getFullExportConfigForSearch(file);
        const scriptExport = separateScriptsFromFullExport(fullExport);
        script.locations = getIdLocations(fullExport, script._id, false).concat(
          getScriptLocations(scriptExport, script.name)
        );
      } catch (error) {
        printError(error);
        return false;
      }
    }
    if (json) {
      printMessage(script, 'data');
    } else {
      const table = createKeyValueTable();
      table.push([c.heading('Id'), script._id]);
      table.push([c.heading('Name'), script.name]);
      table.push([c.heading('Language'), langMap[script.language]]);
      table.push([
        c.heading('Context'),
        titleCase(script.context.split('_').join(' ')),
      ]);
      table.push([c.heading('Description'), script.description]);
      table.push([
        c.heading('Default'),
        script.default ? c.positive('true') : c.negative('false'),
      ]);
      table.push([c.heading('Evaluator Version'), script.evaluatorVersion]);
      const scriptWrapLength = 80;
      const wrapRegex = new RegExp(`.{1,${scriptWrapLength + 1}}`, 'g');
      const scriptParts = script.script.match(wrapRegex);
      table.push([c.heading('Script (Base 64)'), scriptParts[0]]);
      for (let i = 1; i < scriptParts.length; i++) {
        table.push(['', scriptParts[i]]);
      }
      if (usage) {
        table.push([
          c.heading(`Usage Locations (${script.locations.length} total)`),
          script.locations.length > 0 ? script.locations[0] : '',
        ]);
        for (let i = 1; i < script.locations.length; i++) {
          table.push(['', script.locations[i]]);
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
 * List every scripting context, i.e. the valid `-c/--context` values for
 * `script type describe` (the context's own `_id`, e.g.
 * `SCRIPTED_DECISION_NODE`). Name only by default, one per line; `long`
 * prints a Name/Languages/Hidden table instead. A context marked hidden
 * (e.g. `NODE_DESIGNER`) is an internal one the platform doesn't surface in
 * its own UI, not one `describe` refuses to read -- included either way.
 * @param {boolean} json true to print raw JSON instead of a table -- always the complete list, regardless of `long`
 * @param {boolean} long true to print a Name/Languages/Hidden table instead of just names
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listScriptTypes(
  json = false,
  long = false
): Promise<boolean> {
  try {
    const types = await readScriptTypes();
    const sorted = types.slice().sort((a, b) => a._id.localeCompare(b._id));
    if (json) {
      printMessage(JSON.stringify(sorted, null, 2), 'data');
      return true;
    }
    if (!long) {
      sorted.forEach((type) => printMessage(type._id, 'data'));
      return true;
    }
    const table = createTable(['Name', 'Languages', 'Hidden']);
    sorted.forEach((type) => {
      table.push([
        type._id,
        (type.languages || []).join(', '),
        type.isHidden ? 'yes' : 'no',
      ]);
    });
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Describe the bindings (available objects/APIs) exposed to scripts running
 * in a given scripting context, e.g. what httpClient/idRepository/logger
 * methods a SCRIPTED_DECISION_NODE script can call.
 * @param {string} context scripting context id, e.g. SCRIPTED_DECISION_NODE
 * @param {boolean} json output the full binding definitions as JSON instead of a summary table
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeScriptBindings(
  context: string,
  json = false
): Promise<boolean> {
  try {
    const bindings = await readScriptBindings(context);
    if (json) {
      printMessage(JSON.stringify(bindings, null, 2), 'data');
      return true;
    }
    const table = createTable(['Name', 'Java Class', 'Elements']);
    bindings
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((binding) => {
        table.push([
          binding.name,
          binding.javaClass,
          String(binding.elements?.length ?? 0),
        ]);
      });
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export script by id to file
 * @param {string} scriptId script uuid
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} extract Extracts the scripts from the exports into separate files if true
 * @param {ScriptExportOptions} options Export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScriptToFile(
  scriptId: string,
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  extract: boolean = false,
  options: ScriptExportOptions
): Promise<boolean> {
  debugMessage(`Cli.ScriptOps.exportScriptToFile: start`);
  try {
    const id = showSpinner(`Exporting script '${scriptId}'...`);
    let fileName = getTypedFilename(scriptId, 'script');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    updateProgressIndicator(
      id,
      `Exporting script '${scriptId}' to '${filePath}'...`
    );
    const scriptExport = await exportScript(scriptId, options);
    if (
      extract &&
      !extractScriptsToFiles(scriptExport, undefined, undefined, false)
    ) {
      // extractScriptsToFiles has printed its error
      failSpinner(`Error extracting script '${scriptId}'.`);
      return false;
    }
    saveJsonToFile(
      scriptExport,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    succeedSpinner(`Exported script '${scriptId}' to '${filePath}'.`);
    debugMessage(`Cli.ScriptOps.exportScriptToFile: end`);
    return true;
  } catch (error) {
    failSpinner(`Error exporting script '${scriptId}': ${error.message}`);
    printError(error);
  }
  return false;
}

/**
 * Export script by name to file
 * @param {string} name script name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} extract Extracts the scripts from the exports into separate files if true
 * @param {ScriptExportOptions} options Export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScriptByNameToFile(
  name: string,
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  extract: boolean = false,
  options: ScriptExportOptions
): Promise<boolean> {
  debugMessage(`Cli.ScriptOps.exportScriptByNameToFile: start`);
  try {
    const id = showSpinner(`Exporting script '${name}'...`);
    let fileName = getTypedFilename(name, 'script');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    updateProgressIndicator(
      id,
      `Exporting script '${name}' to '${filePath}'...`
    );
    const scriptExport = await exportScriptByName(name, options);
    if (extract && !extractScriptsToFiles(scriptExport)) {
      // extractScriptsToFiles has printed its error
      failSpinner(`Error extracting script '${name}'.`);
      return false;
    }
    saveJsonToFile(
      scriptExport,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    succeedSpinner(`Exported script '${name}' to '${filePath}'.`);
    debugMessage(`Cli.ScriptOps.exportScriptByNameToFile: end`);
    return true;
  } catch (error) {
    failSpinner(`Error exporting script '${name}': ${error.message}`);
    printError(error);
  }
  return false;
}

/**
 * Export all scripts to single file
 * The library reports every script to the result callback of an {@link OperationRun}: the scripts that can be
 * exported are written to the file, one summary names the ones that could not be, and a failure to read the
 * scripts or to write the file ends the command whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {ScriptExportOptions} options Export options
 * @param {ScriptFilters} filters Optional filters (language, context, evaluator version)
 * @param {boolean} allowFailures true to report scripts that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScriptsToFile(
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: ScriptExportOptions,
  filters: ScriptFilters = {},
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`Cli.ScriptOps.exportScriptsToFile: start`);
  const run = new OperationRun({ unit: 'script', allowFailures });
  try {
    let fileName = getTypedFilename(
      `all${titleCase(state.getRealm())}Scripts`,
      'script'
    );
    if (file) {
      fileName = file;
    }
    const scriptExport = filterTypedScriptExport(
      await exportScriptsWithFilterPassthrough(
        options,
        filters,
        run.resultCallback(scriptNameOf)
      ),
      filters,
      options.deps
    );
    saveJsonToFile(
      scriptExport,
      getFilePath(fileName, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    debugMessage(`Cli.ScriptOps.exportScriptsToFile: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the scripts could not be read or the file not written
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export all scripts to individual files
 * The library reports a script that cannot be exported to the result callback of an {@link OperationRun}; every
 * script that can be exported is saved to its own file, a script whose file cannot be written (or whose code
 * cannot be extracted) is a failed script too, and one summary names them all. A failure to read the scripts
 * ends the command whatever `--allow-failures` says.
 * @param {boolean} extract Extracts the scripts from the exports into separate files if true
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {ScriptExportOptions} options Export options
 * @param {ScriptFilters} filters Optional filters (language, context, evaluator version)
 * @param {boolean} allowFailures true to report scripts that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportScriptsToFiles(
  extract: boolean = false,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: ScriptExportOptions,
  filters: ScriptFilters = {},
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`Cli.ScriptOps.exportScriptsToFiles: start`);
  const run = new OperationRun({ unit: 'script', allowFailures });
  const report = run.resultCallback(scriptNameOf);
  let barId: string;
  try {
    // a script that was exported is counted when its file is saved below, so only the failures are counted here
    const scriptExport = filterTypedScriptExport(
      await exportScriptsWithFilterPassthrough(options, filters, (error) => {
        if (error) report(error);
      }),
      filters,
      options.deps
    );
    const scriptList = Object.values(scriptExport.script);
    barId = createProgressIndicator(
      'determinate',
      scriptList.length,
      'Exporting scripts to individual files...'
    );
    for (const script of scriptList) {
      const fileBarId = createProgressIndicator(
        'determinate',
        1,
        `Exporting script ${script.name}...`
      );
      const saved = await run.run(script.name, () => {
        const file = getFilePath(getTypedFilename(script.name, 'script'), true);
        // extractScriptsToFiles has printed its error when it returns false
        if (
          extract &&
          !extractScriptsToFiles({
            script: {
              [script._id]: script,
            },
          })
        ) {
          return false;
        }
        saveToFile(
          'script',
          script,
          '_id',
          file,
          includeMeta,
          keepModifiedProperties
        );
        updateProgressIndicator(fileBarId, `Saving ${script.name} to ${file}.`);
        stopProgressIndicator(fileBarId, `${script.name} saved to ${file}.`);
      });
      if (!saved) {
        stopProgressIndicator(
          fileBarId,
          `Error exporting ${script.name}`,
          'fail'
        );
      }
      updateProgressIndicator(barId, `Exported script ${script.name}`);
    }
    if (run.hasFailures) {
      stopProgressIndicator(
        barId,
        `Error exporting scripts to individual files.`,
        'fail'
      );
    } else {
      stopProgressIndicator(
        barId,
        `Exported ${scriptList.length} scripts to individual files.`
      );
    }
    debugMessage(`Cli.ScriptOps.exportScriptsToFiles: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the scripts could not be read
    if (barId) stopProgressIndicator(barId, `Error exporting scripts.`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Extracts scripts from a script export into separate files.
 * @param {ScriptExportInterface} scriptExport The script export
 * @param {string} scriptId The script id to extract a specific script. If undefined, will extract all scripts.
 * @param {string} directory The directory within the base directory to save the script files
 * @param {boolean} useScriptNamesForFiles True to name files using script names, false to use id's instead. Default: true
 * @returns {boolean} true if successful, false otherwise
 */
export function extractScriptsToFiles(
  scriptExport: ScriptExportInterface,
  scriptId?: string,
  directory?: string,
  useScriptNamesForFiles: boolean = true
): boolean {
  try {
    const scripts = scriptId
      ? [scriptExport.script[scriptId]]
      : Object.values(scriptExport.script);
    const encrypted: string[] = [];
    for (const script of scripts) {
      // a file of an encrypted source would be the source in the clear, or a file that no import reads
      if (isEncryptedSecret(script.script)) {
        encrypted.push(script.name);
        continue;
      }
      const fileExtension = script.language === 'JAVASCRIPT' ? 'js' : 'groovy';
      const scriptFileName = getTypedFilename(
        useScriptNamesForFiles ? script.name : script._id,
        'script',
        fileExtension
      );
      const scriptText = Array.isArray(script.script)
        ? script.script.join('\n')
        : script.script;
      script.script = extractDataToFile(scriptText, scriptFileName, directory);
    }
    warnNotExtracted(encrypted);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

export function isScriptExtracted(script: string | string[]): boolean {
  debugMessage(`Cli.ScriptOps.isScriptExtracted: start`);
  let extracted = false;
  if (Array.isArray(script)) {
    debugMessage(`Cli.ScriptOps.isScriptExtracted: script is string array`);
    extracted = false;
  } else if (typeof script === 'string' && script.startsWith('file://')) {
    // not tested as a URL: a name in the reference may hold `%XX`, which no host of a URL does
    debugMessage(`Cli.ScriptOps.isScriptExtracted: script is extracted`);
    extracted = true;
  } else if (isBase64Encoded(script)) {
    debugMessage(`Cli.ScriptOps.isScriptExtracted: script is base64-encoded`);
    extracted = false;
  }
  debugMessage(`Cli.ScriptOps.isScriptExtracted: end [extracted=${extracted}]`);
  return extracted;
}

/**
 * Import script(s) from file
 * The library reports every script to the result callback of an {@link OperationRun}: the scripts that can be
 * imported are imported, one summary names the ones that could not be. A file that cannot be read ends the command
 * whatever `--allow-failures` says.
 * @param {string} id Optional id of script. If supplied, only the script of that id is imported. Takes priority over the name if both are provided.
 * @param {string} name Optional name of script. If supplied, only the script of that name is imported
 * @param {string} file file name
 * @param {ScriptImportOptions} options Script import options
 * @param {boolean} allowFailures true to report scripts that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importScriptsFromFile(
  id: string = '',
  name: string = '',
  file: string,
  options: ScriptImportOptions = {
    deps: true,
    reUuid: false,
    includeDefault: false,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const filePath = getFilePath(file);
  debugMessage(`Cli.ScriptOps.importScriptsFromFile: start`);
  // a script that is asked for is not forgiven, nor a library script that it needs
  const run = new OperationRun({
    unit: 'script',
    allowFailures: allowFailures && !id && !name,
  });
  try {
    await handleScriptFileImport(id, name, filePath, options, false, run);
    debugMessage(`Cli.ScriptOps.importScriptsFromFile: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read or imported as a whole
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import extracted scripts.
 * Without `watch`, every script file in the working directory is imported, a file that cannot be read or imported is
 * a failed file and the others are still imported, and the function resolves when all of them are done, with one
 * summary of the scripts and files that failed ({@link OperationRun}). With `watch` it resolves when the watcher
 * is set up and the process keeps running; a failure on a change is printed and does not end the watcher.
 *
 * @param {boolean} watch whether or not to watch for file changes
 * @param {ScriptImportOptions} options Script import options
 * @param {boolean} validateScripts If true, validates Javascript scripts to ensure no errors exist in them. Default: false
 * @param {boolean} allowFailures true to report scripts that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importScriptsFromFiles(
  watch: boolean,
  options: ScriptImportOptions,
  validateScripts: boolean,
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`Cli.ScriptOps.importScriptsFromFiles: start`);

  // If watch is true, it doesn't make sense to reUuid.
  options.reUuid = watch ? false : options.reUuid;

  const run = new OperationRun({ unit: 'script', allowFailures });
  let initialImport = true;
  // Generate mappings while importing to identify script files with their script ids and json files for use in watching.
  const scriptPathToJsonMapping = {};
  const scriptPathToIdMapping = {};
  // the imports of the initial run, to wait for them
  const pending: Promise<void>[] = [];

  /**
   * Run on file change detection, as well as on initial run.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async function onChange(path: string, _stats?: fs.Stats): Promise<void> {
    debugMessage(
      `Cli.ScriptOps.importScriptsFromFiles.onChange: start [initialImport=${initialImport}, path=${path}]`
    );
    try {
      // the script file that is about to be read: a link out of the folder is not
      const file = initialImport ? path : scriptPathToJsonMapping[path];
      if (file?.endsWith('.script.json')) refuseImportLinkOut(file);
      if (initialImport && path.endsWith('.script.json')) {
        debugMessage(
          `Cli.ScriptOps.importScriptsFromFiles.onChange: initial import of ${path}`
        );
        if (watch) {
          scriptPathToJsonMapping[path] = path;
          for (const extracted of getExtractedPathsAndNames(path)) {
            scriptPathToJsonMapping[extracted.path] = path;
            scriptPathToIdMapping[extracted.path] = extracted.id;
          }
        } else {
          await handleScriptFileImport(
            '',
            '',
            path,
            options,
            validateScripts,
            run
          );
        }
      } else if (!initialImport) {
        await handleScriptFileImport(
          scriptPathToIdMapping[path],
          '',
          scriptPathToJsonMapping[path],
          options,
          validateScripts
        );
      }
    } catch (error) {
      printError(error, `${path}`);
      // a failure of the initial import is a failed file
      if (initialImport && !watch) run.recordFailure(path, error);
    }
    debugMessage(`Cli.ScriptOps.importScriptsFromFiles.onChange: end`);
  }

  // We watch json files and script files.
  const watcher = chokidar.watch(getWorkingDirectory(), {
    // ignored: (path, stats) =>
    //   watch
    //     ? // in watch mode, ignore everything but raw scripts
    //       stats?.isFile() &&
    //       !path?.endsWith('.script.js') &&
    //       !path?.endsWith('.script.groovy')
    //     : // in regular mode, ignore everything but frodo script exports
    //       stats?.isFile() && !path?.endsWith('.script.json'),
    ignored: (path, stats) =>
      stats?.isFile() &&
      !path?.endsWith('.script.json') &&
      !path?.endsWith('.script.js') &&
      !path?.endsWith('.script.groovy'),
    persistent: watch,
    ignoreInitial: false,
  });

  return new Promise<boolean>((resolve) => {
    const onEvent = (path: string, stats?: fs.Stats) => {
      const done = onChange(path, stats);
      if (initialImport) pending.push(done);
      return done;
    };
    watcher
      .on('add', onEvent)
      .on('change', onEvent)
      .on('error', (error) => {
        printError(error as Error, `Watcher error`);
        watcher.close();
        // a watcher that fails while the initial import runs ends the command
        if (!watch) resolve(false);
      })
      .on('ready', async () => {
        debugMessage(
          `Cli.ScriptOps.importScriptsFromFiles: Watcher ready: ${JSON.stringify(watcher.getWatched())}`
        );
        if (watch) {
          initialImport = false;
          printMessage('Watching for changes...');
          debugMessage(`Cli.ScriptOps.importScriptsFromFiles: end`);
          resolve(true);
        } else {
          await watcher.close();
          // wait for the imports the watcher started: they are not awaited by it
          await Promise.all(pending);
          debugMessage(`Cli.ScriptOps.importScriptsFromFiles: end`);
          resolve(run.finish());
        }
      });
  });
}

/**
 * Handle a script file import.
 * @param {string} id Optional id of script. If supplied, only the script of that id is imported. Takes priority over the name if both are provided.
 * @param {string} name Optional name of script. If supplied, only the script of that name is imported
 * @param {string} file The script json file
 * @param {ScriptImportOptions} options Script import options
 * @param {boolean} validateScripts If true, validates Javascript scripts to ensure no errors exist in them. Default: false
 * @param {OperationRun} run Optional. The run the library reports every script to. Without it, a failed script is printed.
 * @throws {Error} if the file cannot be read, or the library fails to import it as a whole
 */
async function handleScriptFileImport(
  id: string = '',
  name: string = '',
  file: string,
  options: ScriptImportOptions,
  validateScripts: boolean,
  run?: OperationRun
) {
  debugMessage(`Cli.ScriptOps.handleScriptFileImport: start`);
  const script = getScriptExportByScriptFile(file);
  const indicatorId = createProgressIndicator('determinate', 1, `${file}`);
  // without a run (a change seen by the watcher) a failed script is printed
  const resultCallback = run
    ? run.resultCallback()
    : (error?: FrodoError) => {
        if (error) printError(error);
      };
  try {
    const scripts = await importScripts(
      id,
      name,
      script,
      options,
      validateScripts,
      resultCallback
    );
    let message;
    if (id || name) {
      message =
        scripts.length > 0
          ? `${file}: Imported ${id || name}.`
          : `${file}: Did not import ${id || name} since no changes were made.`;
    } else {
      message = `${file}: Imported ${scripts.length} scripts.`;
    }
    updateProgressIndicator(indicatorId, message);
    stopProgressIndicator(
      indicatorId,
      message,
      scripts.length ? 'success' : 'warn'
    );
  } catch (error) {
    stopProgressIndicator(indicatorId, `${file}: ${error}`, 'fail');
    throw error;
  }
  debugMessage(`Cli.ScriptOps.handleScriptFileImport: end`);
}

/**
 * Get a script export from a script file.
 *
 * @param scriptFile The path to the script file
 * @returns The script export
 */
export function getScriptExportByScriptFile(
  scriptFile: string
): ScriptExportInterface {
  const scriptExport = getScriptExport(scriptFile);
  for (const script of Object.values(scriptExport.script)) {
    if (!isScriptExtracted(script.script)) {
      continue;
    }
    const scriptRaw = getExtractedData(
      script.script as string,
      scriptFile.substring(0, scriptFile.lastIndexOf('/'))
    );
    script.script = scriptRaw.split('\n');
  }
  return scriptExport;
}

/**
 * Get a script export from a file.
 *
 * @param file The path to a script export file
 * @returns The script export
 */
function getScriptExport(file: string): ScriptExportInterface {
  const scriptExportRaw = fs.readFileSync(file, 'utf8');
  return JSON.parse(scriptExportRaw) as ScriptExportInterface;
}

/**
 * Gets extracted file paths and script ids from json file
 *
 * @param file the json file
 * @returns The extracted file paths and script ids
 */
function getExtractedPathsAndNames(
  file: string
): { path: string; id: string }[] {
  const extractedFileNames = [];
  const scriptExport = getScriptExport(file);
  const directory =
    file.lastIndexOf('/') === -1
      ? ''
      : file.substring(0, file.lastIndexOf('/')) + '/';
  for (const script of Object.values(scriptExport.script)) {
    if (!isScriptExtracted(script.script)) {
      continue;
    }
    extractedFileNames.push({
      path: `${directory}${(script.script as string).replace('file://', '')}`,
      id: script._id,
    });
  }
  return extractedFileNames;
}

/**
 * Delete script by id
 * @param {String} id script id
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteScriptId(id: string): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${id}...`
  );
  try {
    await deleteScript(id);
    stopProgressIndicator(spinnerId, `Deleted ${id}.`, 'success');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Delete script by name
 * @param {String} name script name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteScriptName(name: string): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${name}...`
  );
  try {
    await deleteScriptByName(name);
    stopProgressIndicator(spinnerId, `Deleted ${name}.`, 'success');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * The library names the script that could not be deleted only in the message of
 * its error ("Error deleting <realm> realm script <name>").
 * @param {FrodoError} error the error the library reported for one script
 * @returns {string | undefined} the script name, or undefined if the message has another shape
 */
function scriptNameOf(error: FrodoError): string | undefined {
  return error.message.match(/ script (.+)$/)?.[1];
}

/**
 * Refuse a listed script whose id is not a plain name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md, an id selector is a plain name in every command), before any request is sent for it: the id is
 * put into the path of the delete as the tenant listed it, and the library does not look at it when it deletes.
 * @param {OperationRun} run the run that counts the failed item
 * @param {ScriptLike} script the listed script
 * @returns {boolean} true when the script was refused (it is a failed item of the run and the caller skips it)
 */
function refuseListedScript(run: OperationRun, script: ScriptLike): boolean {
  return refuseListedId({
    run,
    subject: 'Script',
    listedId: script._id,
    label: `script ${printable(script.name)} (${printable(script._id)})`,
    where: ` in realm '${printable(state.getRealm())}'`,
  });
}

/**
 * Delete all non-default scripts, or the ones that match the filters and the prefixes. The scripts are read first and
 * deleted one by one, as the library deletes all of them: a script whose id is not a plain name is refused and no
 * request is sent for it, a script that cannot be deleted does not stop the others, and one summary names the scripts
 * that failed.
 * @param {ScriptFilters} filters Optional filters (language, context, evaluator version)
 * @param {boolean} allowFailures True to succeed although some scripts could not be deleted (the failures are still summarised)
 * @param {string[]} prefixes Optional name prefixes: only the scripts whose name starts with one of them are deleted
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteAllScripts(
  filters: ScriptFilters = {},
  allowFailures: boolean = false,
  prefixes: string[] = [],
  keep?: KeepRule
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting all non-default scripts...`
  );
  const run = new OperationRun({ unit: 'script', allowFailures });
  try {
    const filtered = hasScriptFilters(filters) || prefixes.length > 0;
    const scripts = withoutKept(
      withPrefix(await readFilteredNonDefaultScripts(filters), prefixes),
      'script',
      keep,
      (script) => ({ id: script._id, name: script.name }),
      ` in realm '${state.getRealm()}'`
    );
    let deleted = 0;
    for (const script of scripts) {
      if (refuseListedScript(run, script)) continue;
      try {
        await deleteScript(script._id);
        deleted++;
        run.recordSuccess();
      } catch (error) {
        printError(error);
        run.recordFailure(printable(script.name), causeOf(error));
      }
    }
    if (filtered) {
      stopProgressIndicator(
        spinnerId,
        run.hasFailures
          ? `Deleted ${deleted} of ${scripts.length} matching non-default script${scripts.length === 1 ? '' : 's'}.`
          : `Deleted ${scripts.length} matching non-default script${scripts.length === 1 ? '' : 's'}.`,
        run.hasFailures ? 'fail' : 'success'
      );
    } else {
      stopProgressIndicator(
        spinnerId,
        run.hasFailures
          ? `Deleted ${deleted} non-default scripts.`
          : `Deleted all non-default scripts.`,
        run.hasFailures ? 'fail' : 'success'
      );
    }
    return run.finish();
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * The scripts whose name starts with one of the prefixes; all of them without a prefix.
 * @param {ScriptLike[]} scripts the scripts
 * @param {string[]} prefixes the name prefixes
 * @returns {ScriptLike[]} the scripts that match
 */
function withPrefix(scripts: ScriptLike[], prefixes: string[]): ScriptLike[] {
  return prefixes.length === 0
    ? scripts
    : scripts.filter((script) =>
        prefixes.some((prefix) => script.name.startsWith(prefix))
      );
}

/**
 * Show the scripts that deleting all non-default scripts would delete, deleting
 * nothing: every script that matches the filters and the prefixes, in any
 * language, and how many there are of each context. A realm without a matching
 * script is not an error. A script whose id is not a plain name is named as the
 * delete names it (it is not deleted and no request is sent for it) and fails the plan.
 * @param {ScriptFilters} filters Optional filters (language, context, evaluator version)
 * @param {string[]} prefixes Optional name prefixes
 * @returns {Promise<boolean>} false if the scripts cannot be read or a listed id is refused, true otherwise
 */
export async function printScriptDeletePlan(
  filters: ScriptFilters = {},
  prefixes: string[] = [],
  keep?: KeepRule
): Promise<boolean> {
  try {
    const scripts = withoutKept(
      withPrefix(await readFilteredNonDefaultScripts(filters), prefixes),
      'script',
      keep,
      (script) => ({ id: script._id, name: script.name }),
      ` in realm '${state.getRealm()}'`
    );
    if (scripts.length === 0) {
      printMessage('No scripts found to delete.');
      return true;
    }
    const run = new OperationRun({ unit: 'script' });
    const countsByContext = new Map<string, number>();
    for (const script of [...scripts].sort((a, b) =>
      a.context.localeCompare(b.context)
    )) {
      if (refuseListedScript(run, script)) continue;
      run.recordSuccess();
      printMessage(
        `Dry run: Deleting script ${printable(script.name)} (${script._id}) in realm ${state.getRealm()}`
      );
      countsByContext.set(
        script.context,
        (countsByContext.get(script.context) ?? 0) + 1
      );
    }
    if (countsByContext.size > 0) {
      let summary = '--- Scripts Deletion Summary by Type ---';
      for (const [context, count] of countsByContext) {
        summary += `\n- ${context}: ${count}`;
      }
      printMessage(summary);
    }
    return run.finish();
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Show which script a delete would delete, deleting nothing: the script with
 * the given id or name in the realm of the connection (a script that is not
 * there, one that is a default script and a name that several scripts have are
 * errors). The result never depends on `--allow-failures`.
 * @param {string} scriptName script name
 * @param {string} scriptId script id. Takes priority over the name if both are given.
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewScriptDelete(
  scriptName?: string,
  scriptId?: string
): Promise<boolean> {
  const realm = state.getRealm();
  if (!realm || realm === DEFAULT_REALM_KEY || (!scriptName && !scriptId)) {
    // a realm or a script that is not named would make the delete code look at
    // every realm or every script
    printMessage(
      'The realm and the script of the delete are not set.',
      'error'
    );
    return false;
  }
  return configManagerDeleteScripts(
    [],
    realm,
    scriptName,
    true,
    false,
    scriptId
  );
}

/**
 * Helper that takes a full export and separates the scripts from it into their own export
 * @param {FullExportInterface} fullExport The full export
 * @returns {SeparatedScripts} The scripts separated from the fullExport
 */
function separateScriptsFromFullExport(
  fullExport: FullExportInterface
): SeparatedScripts {
  const scripts = { realm: {} };
  // Some live exports can omit realm content; treat that as no script usage data.
  if (!fullExport?.realm || typeof fullExport.realm !== 'object') {
    return scripts;
  }
  for (const [realm, realmExport] of Object.entries(fullExport.realm)) {
    if (!scripts.realm[realm]) {
      scripts.realm[realm] = {};
    }
    // Normalize missing per-realm script sections to an empty object to avoid traversal errors.
    scripts.realm[realm].script = realmExport?.script ?? {};
    if (realmExport && typeof realmExport === 'object') {
      delete realmExport.script;
    }
  }
  return scripts;
}

/**
 * Helper that finds all locations where a script is being used as a library in another script
 * @param {SeparatedScripts} configuration The scripts to search
 * @param {string} scriptName The name of the script being searched for
 */
function getScriptLocations(
  configuration: SeparatedScripts,
  scriptName: string
): string[] {
  const locations = [];
  const regex = new RegExp(`require\\(['|"]${scriptName}['|"]\\)`);
  // Guard against partially populated exports where realm or script objects are missing.
  for (const [realm, realmExport] of Object.entries(
    configuration?.realm ?? {}
  )) {
    for (const scriptData of Object.values(realmExport?.script ?? {})) {
      let scriptString = scriptData.script as string;
      if (Array.isArray(scriptData.script)) {
        scriptString = scriptData.script.join('\n');
      } else if (isBase64Encoded(scriptData.script)) {
        scriptString = decodeBase64(scriptData.script);
      }
      if (regex.test(scriptString)) {
        locations.push(
          `realm.${realm}.script.${scriptData._id}(name: '${scriptData.name}').script`
        );
      }
    }
  }
  return locations;
}
