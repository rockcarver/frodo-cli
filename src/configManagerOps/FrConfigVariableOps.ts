import fs from 'fs';
import {
  frodo,
  type FileSetReader,
  type PullResult,
  type PushOutcome,
  type VariableSkeleton,
} from '@rockcarver/frodo-lib';
import { pullIntoFolder, pushIntoFolder } from '../ops/FileSetRuns';
import { causeOf } from '../utils/advice/ErrorCause';
import {
  csvEscape,
  esvToEnv,
  friendlyTimestamp,
} from '../utils/configtree/FrConfig';
import { refuseListedId } from '../utils/ListedId';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';

const { getFilePath } = frodo.utils;
const {
  readVariables,
  deleteVariable,
  pullVariablesConfig,
  pushVariablesConfig,
} = frodo.cloud.variable;

/**
 * Format a variable as a shell assignment, `NAME='value'`, that can be sourced.
 * A single quote in the value is written as `'\''`, so a value such as `it's`
 * does not end the quoted string early. Values without a single quote come out
 * as they always did.
 * @param {string} name environment variable name
 * @param {unknown} value variable value
 * @returns {string} the assignment
 */
export function formatEnvAssignment(name: string, value: unknown): string {
  return `${name}='${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

/** The folder of the variables in the tree that `pull variables` writes and `push variables` reads. */
const VARIABLES_FOLDER = 'esvs/variables';

// The words of the library that the push reads: the library gives the outcome of a push a message and an id and no code, and the
// words are not a promise of the library (the functions are experimental), so a row of `ConfigManagerVariablesFakeTenant.test.js`
// that runs the real library pins them: a reworded message turns that row red.
/** The error of the outcome of a push that was given an id, found no file that holds it, and found no file that failed. */
const NO_FILE_HOLDS_THE_VARIABLE =
  'No file of the folder esvs/variables holds the variable that was selected.';

/**
 * The text of a variable file with the placeholders of its `_id` filled. An id can be made of a value of the environment
 * (`esv-${ENV}-url`), as the command has always read it, and the library refuses an id that is written with a placeholder, so
 * this one member is filled here, with the library's own fill; the library then checks the filled id as it checks any other.
 * A text that is not a JSON object whose `_id` holds a placeholder is given as it is.
 * @param {string} text the text of the file, as it is written
 * @returns {string} the text to hand to the library
 * @throws {FrodoError} if a placeholder of the `_id` has no value
 */
function withFilledId(text: string): string {
  let file: { _id?: unknown } | null;
  try {
    file = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof file?._id !== 'string' || !file._id.includes('${')) return text;
  const filled = frodo.utils.fillFileSetPlaceholders(
    JSON.stringify({ _id: file._id })
  );
  file._id = JSON.parse(filled)._id;
  return JSON.stringify(file);
}

/**
 * The reader of a push, with the files that the command has always taken for variable files: every name that ends with `.json`
 * in any letter case (the library takes the lower case only, so another spelling is listed under it), and a folder with such a
 * name, which the read then fails. The text of a file has the placeholders of its `_id` filled ({@link withFilledId}).
 * @param {FileSetReader} reader the reader of the file set
 * @returns {FileSetReader} the reader to hand to the library
 */
export function readerOfVariableFiles(reader: FileSetReader): FileSetReader {
  // the path of a file on disk, by the path under which it is listed, for a name that is listed under another one
  const onDisk = new Map<string, string>();
  return {
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      if (entries === undefined || setPath !== VARIABLES_FOLDER) return entries;
      const names = new Set(entries.map((entry) => entry.name));
      return entries.map((entry) => {
        if (!/\.json$/i.test(entry.name)) return entry;
        const lower = `${entry.name.slice(0, -'.json'.length)}.json`;
        if (lower === entry.name) return { ...entry, isDirectory: false };
        // two names that differ in the case of the ending only: neither hides the other
        const listed = names.has(lower) ? `${entry.name}.json` : lower;
        onDisk.set(`${setPath}/${listed}`, `${setPath}/${entry.name}`);
        return { name: listed, isDirectory: false };
      });
    },
    async readFile(setPath) {
      const content = await reader.readFile(onDisk.get(setPath) ?? setPath);
      return content === undefined
        ? undefined
        : withFilledId(content as string);
    },
  };
}

/**
 * Whether the pull of one variable found that the tenant has no variable with the id.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {string} id the id that was selected
 * @returns {boolean} true when the list of the tenant holds no variable with the id
 */
function isMissingFrom(pulled: PullResult, id: string): boolean {
  return (
    pulled.fileSet.files.length === 0 &&
    pulled.findings.some(
      (finding) => finding.kind === 'unreadable' && finding.id === id
    )
  );
}

/**
 * Export all variables to individual files in fr-config-manager format: the library's pull of the variables
 * (`pullVariablesConfig`), run through `pullIntoFolder` of `src/ops/FileSetRuns.ts` as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). A file holds a placeholder for the value of its variable and never the value;
 * the report and the dump, which print values, read them with `readVariables`.
 * Every variable is one operation of an {@link OperationRun}: a variable that cannot be written is printed and named in one
 * summary, and the others are still written. A failure to read the variables ends the command whatever `--allow-failures` says,
 * and so does the report, which is one operation.
 * @param {boolean} report true to report in csv format
 * @param {boolean} dump true to dump variable values to the console
 * @param {boolean} allowFailures true to report variables that could not be exported but still succeed. Default: false
 * @param {string} id optional id of the one variable to export, report or dump (the report and the dump hold that variable only). The id is looked for in the list of all variables that the export reads. An empty id selects nothing (the command refuses an empty value before it connects); an id that no variable has fails the command.
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportVariables(
  report?: boolean,
  dump?: boolean,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  let spinnerId: string;
  // the variables with their values, which only the report and the dump read
  let variableList: VariableSkeleton[] = [];
  let pulled: PullResult;
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Retrieving variables...`
    );
    let missing = false;
    if (report || dump) {
      variableList = await readVariables();
      if (id !== undefined) {
        variableList = variableList.filter((variable) => variable._id === id);
        missing = variableList.length === 0;
      }
    }
    if (!report && !missing) {
      pulled = await pullVariablesConfig(id === undefined ? undefined : { id });
      missing = id !== undefined && isMissingFrom(pulled, id);
    }
    if (missing) {
      stopProgressIndicator(spinnerId, `Variable '${id}' not found.`, 'fail');
      return false;
    }
    // the variables that the list held: the files of the pull and the variables that it could not put into one. A finding
    // that names no variable may stand for one entry or for several, so then no number is said
    const retrieved = report
      ? variableList.length
      : pulled.findings.some((finding) => finding.id === undefined)
        ? 'the'
        : pulled.fileSet.files.length + pulled.findings.length;
    stopProgressIndicator(
      spinnerId,
      `Successfully retrieved ${retrieved} variables`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error retrieving variables`, 'fail');
    printError(error);
    return false;
  }

  if (report) {
    printMessage('Name, Description, Type, Value, Last Changed', 'data');
    for (const variable of variableList) {
      printMessage(
        [
          variable._id,
          csvEscape(variable.description),
          variable.expressionType,
          csvEscape(variable.value),
          friendlyTimestamp(variable.lastChangeDate),
        ].join(','),
        'data'
      );
    }
    return true;
  }

  const run = new OperationRun({ unit: 'variable', allowFailures });
  // the summary and the dump name a variable by its id, not by the path of its file
  const idByPath = new Map<string, string>(
    pulled.fileSet.files.map((file) => [
      file.path,
      JSON.parse(file.content)._id,
    ])
  );
  const writtenIds = new Set<string>();
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Exporting variables'
  );
  const done = await pullIntoFolder(
    async () => pulled,
    'variables',
    run,
    { objectsOf: () => (path) => idByPath.get(path) },
    {
      onWritten: (paths) => {
        for (const path of paths) writtenIds.add(idByPath.get(path));
      },
    }
  );
  if (done === undefined) {
    stopProgressIndicator(indicatorId, `Error exporting variables`, 'fail');
    return false;
  }
  if (dump) {
    // only the variables whose file was written, in the order in which the tenant listed them
    for (const variable of variableList) {
      if (!writtenIds.has(variable._id)) continue;
      printMessage(
        formatEnvAssignment(esvToEnv(variable._id), variable.value),
        'data'
      );
    }
  }
  if (run.hasFailures) {
    stopProgressIndicator(
      indicatorId,
      'Some variables could not be exported.',
      'fail'
    );
  } else {
    stopProgressIndicator(
      indicatorId,
      `${pulled.fileSet.files.length} variables exported`
    );
  }
  return run.finish();
}

/**
 * Import variables to the tenant: the library's push of the variables (`pushVariablesConfig`), run through `pushIntoFolder` of
 * `src/ops/FileSetRuns.ts`. The library reads every `.json` file of the folder, fills its placeholders and writes each variable
 * (a variable is read first and written only when it differs), and a variable that names an ESV that the tenant does not hold
 * is refused unless `--allow-unresolved-esv` is given. A file that cannot be used and a variable that cannot be written are
 * printed and named in the one summary, and the others are still written; at the end the command says how many it pushed.
 * A missing folder, a folder without variable files and a named variable that no usable file holds end the command whatever
 * `--allow-failures` says.
 * @param { string } variableName id of the variable to import (the `_id` that its file holds, never the name of the file)
 * @param {boolean} allowFailures true to report variables that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportVariables(
  variableName?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Pushing variables...`
  );
  const noVariableFile = variableName
    ? `No matching variable found for ${variableName}`
    : 'No variables found to import';

  try {
    const variablesDir = getFilePath(VARIABLES_FOLDER);
    if (!fs.existsSync(variablesDir)) {
      stopProgressIndicator(
        indicatorId,
        `No variables directory found`,
        'fail'
      );
      return false;
    }
    const hasFiles = fs
      .readdirSync(variablesDir)
      .some((name) => name.toLowerCase().endsWith('.json'));
    if (!hasFiles) {
      stopProgressIndicator(indicatorId, noVariableFile, 'fail');
      return false;
    }

    const run = new OperationRun({ unit: 'variable', allowFailures });
    let outcomes: PushOutcome[] = [];
    // the variable that `-i` names is in no file that can be used
    let missing = false;
    const done = await pushIntoFolder(
      async (reader) => {
        const all = await pushVariablesConfig(
          readerOfVariableFiles(reader),
          variableName ? { id: variableName } : undefined
        );
        // a file that a selection leaves alone (the named variable is in another file) is not part of the run, and the
        // library's sentence for no file is said in the command's own words
        outcomes = all.filter(
          (outcome) =>
            outcome.skipped === undefined &&
            outcome.error?.message !== NO_FILE_HOLDS_THE_VARIABLE
        );
        missing =
          !!variableName &&
          !outcomes.some((outcome) => outcome.id === variableName);
        return outcomes;
      },
      'variables',
      run
    );
    if (done === undefined) {
      stopProgressIndicator(indicatorId, `Error importing variables`, 'fail');
      return false;
    }
    if (missing) {
      // the file that `-i` most likely meant has said why it cannot be used; say for any other that no variable was found
      const fileOfName =
        `${VARIABLES_FOLDER}/${variableName}.json`.toLowerCase();
      const said = outcomes.some(
        (outcome) => outcome.id.toLowerCase() === fileOfName
      );
      stopProgressIndicator(
        indicatorId,
        said ? `No variables pushed.` : noVariableFile,
        'fail'
      );
      return false;
    }
    const pushed = outcomes.filter((outcome) => !outcome.error).length;
    stopProgressIndicator(
      indicatorId,
      `${pushed} variables pushed.`,
      pushed ? 'success' : 'warn'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing variables`, 'fail');
    printError(error);
    return false;
  }
}

/**
 * Delete variables from the tenant: the one with the given id, or all of them.
 * The variables are read once and deleted one by one, so that a variable that
 * cannot be deleted is reported and does not hide the others.
 * @param {string} name Optional exact variable id (`esv-...`). If omitted (undefined), targets all variables; an empty name names no variable: it is not found, and it never means "all".
 * @param {boolean} dryRun Show which variables would be deleted without deleting them.
 * @param {boolean} allowFailures True to succeed although some variables could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if a named variable does not exist (an empty name is one that does not), the variables cannot be read, or a variable cannot be deleted (unless failures are allowed for a deletion). Nothing to delete is a success when no variable was named.
 */
export async function configManagerDeleteVariables(
  name?: string,
  dryRun = false,
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'variable', allowFailures });
  let variables: VariableSkeleton[];
  try {
    variables = await readVariables();
  } catch (error) {
    printError(error);
    return false;
  }
  const selectedVariables = variables.filter(
    (variable) => name === undefined || variable._id === name
  );
  if (selectedVariables.length === 0) {
    if (name !== undefined) {
      printMessage(`Variable '${name}' not found.`, 'error');
      return false;
    }
    printMessage('No variables found to delete.', 'warn');
    return true;
  }
  for (const variable of selectedVariables) {
    if (
      refuseListedId({
        run,
        subject: 'Variable',
        listedId: variable._id,
        label: `variable ${printable(variable._id)}`,
      })
    ) {
      continue;
    }
    if (dryRun) {
      printMessage(`Dry run: Deleting variable: ${variable._id}`);
      continue;
    }
    try {
      await deleteVariable(variable._id);
      printMessage(`Deleted variable: ${variable._id}`);
      run.recordSuccess();
    } catch (error) {
      // the library's error names the variable, so no message of our own
      printError(error);
      run.recordFailure(variable._id, causeOf(error));
    }
  }
  return run.finish();
}
