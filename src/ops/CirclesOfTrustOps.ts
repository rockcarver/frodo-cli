import fs from 'fs';
import path from 'path';
import {
  frodo,
  state,
  type CircleOfTrustSkeleton,
  type CirclesOfTrustExportInterface,
} from '@rockcarver/frodo-lib';
import c from '../utils/ColorTheme';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { importItemsOfFile } from '../utils/ImportItems';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';

const {
  getRealmName,
  getTypedFilename,
  saveJsonToFile,
  titleCase,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;
const {
  readCirclesOfTrust,
  exportCircleOfTrust,
  exportCirclesOfTrust,
  importCircleOfTrust,
  importCirclesOfTrust,
  importFirstCircleOfTrust,
} = frodo.saml2.circlesOfTrust;

/**
 * Get a one-line description of the circle of trust object
 * @param {CircleOfTrustSkeleton} cotObj circle of trust object to describe
 * @returns {string} a one-line description
 */
export function getOneLineDescription(cotObj: CircleOfTrustSkeleton): string {
  const description = `[${c.heading(cotObj._id)}]`;
  return description;
}

/**
 * Get markdown table header
 * @returns {string} markdown table header
 */
export function getTableHeaderMd(): string {
  let markdown = '';
  markdown += '| Name/Id | Status | Trusted Providers |\n';
  markdown += '| ------- | ------ | ----------------- |';
  return markdown;
}

/**
 * Get a table-row of the circle of trust in markdown
 * @param {SocialIdpSkeleton} cotObj circle of trust object to describe
 * @returns {string} a table-row of the circle of trust in markdown
 */
export function getTableRowMd(cotObj: CircleOfTrustSkeleton): string {
  const row = `| ${cotObj._id} | ${
    cotObj.status === 'active'
      ? ':white_check_mark: `active`'
      : ':o: `inactive`'
  } | ${cotObj.trustedProviders
    .map((provider) => provider.split('|')[0])
    .join('<br>')} |`;
  return row;
}

/**
 * List entity providers
 * @param {String} long Long list format with details
 */
export async function listCirclesOfTrust(
  long: boolean = false
): Promise<boolean> {
  let cotList;
  try {
    cotList = await readCirclesOfTrust();
    cotList.sort((a, b) => a._id.localeCompare(b._id));
    if (!long) {
      cotList.forEach((cot) => {
        printMessage(`${cot._id}`, 'data');
      });
      return true;
    } else {
      const table = createTable([
        c.heading('Name'),
        c.heading('Description'),
        c.heading('Status'),
        c.heading('Trusted Providers'),
      ]);
      cotList.forEach((cot) => {
        table.push([
          cot._id,
          cot.description,
          cot.status,
          cot.trustedProviders
            .map((provider) => provider.split('|')[0])
            .join('\n'),
        ]);
      });
      printMessage(table.toString(), 'data');
      return true;
    }
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export a single circle of trust to file
 * @param {String} cotId circle of trust id/name
 * @param {String} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 */
export async function exportCircleOfTrustToFile(
  cotId: string,
  file: string = null,
  includeMeta: boolean = true
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCircleOfTrustToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting ${cotId}...`
  );
  try {
    let fileName = getTypedFilename(cotId, 'cot.saml');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportCircleOfTrust(cotId);
    saveJsonToFile(exportData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported ${cotId} to ${filePath}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error exporting ${cotId}`, 'fail');
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCircleOfTrustToFile: end`);
  return false;
}

/**
 * Export all circles of trust to one file
 * One operation: if reading or saving fails there is no file and the command fails (`--allow-failures` does not
 * apply to a file that does not exist).
 * @param {String} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 */
export async function exportCirclesOfTrustToFile(
  file: string = null,
  includeMeta: boolean = true
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting all circles of trust...`
  );
  try {
    let fileName = getTypedFilename(
      `all${titleCase(getRealmName(state.getRealm()))}CirclesOfTrust`,
      'cot.saml'
    );
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportCirclesOfTrust();
    saveJsonToFile(exportData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported all circles of trust to ${filePath}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting circles of trust`,
      'fail'
    );
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFile: end`);
  return false;
}

/**
 * Export all circles of trust to separate files
 * Every circle of trust is exported on its own: one that cannot be exported or saved does not stop the others, one
 * summary names the ones that could not be, and a failure to read the circles of trust ends the command whatever
 * `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report circles of trust that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportCirclesOfTrustToFiles(
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: begin`);
  let indicatorId: string;
  try {
    const cots: CircleOfTrustSkeleton[] = await readCirclesOfTrust();
    indicatorId = createProgressIndicator(
      'determinate',
      cots.length,
      'Exporting circles of trust...'
    );
    const run = new OperationRun({ unit: 'trust circle', allowFailures });
    for (const cot of cots) {
      await run.run(cot._id, async () => {
        try {
          const file = getTypedFilename(cot._id, 'cot.saml');
          const exportData: CirclesOfTrustExportInterface =
            await exportCircleOfTrust(cot._id);
          saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
          updateProgressIndicator(indicatorId, `Exported ${cot.name}.`);
        } catch (error) {
          updateProgressIndicator(indicatorId, `Error exporting ${cot.name}.`);
          throw error;
        }
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some circles of trust could not be exported.`
        : `Export complete.`,
      run.hasFailures ? 'fail' : 'success'
    );
    debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: end`);
    return run.finish();
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting circles of trust`,
      'fail'
    );
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: end`);
  return false;
}

/**
 * Import a SAML circle of trust by id/name from file
 * @param {String} cotId Circle of trust id/name
 * @param {String} file Import file name
 */
export async function importCircleOfTrustFromFile(
  cotId: string,
  file: string
): Promise<boolean> {
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing circle of trust ${cotId} from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importCircleOfTrust(cotId, fileData);
    stopProgressIndicator(
      indicatorId,
      `Imported circle of trust ${cotId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing circle of trust ${cotId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import first SAML circle of trust from file
 * @param {String} file Import file name
 */
export async function importFirstCircleOfTrustFromFile(
  file: string
): Promise<boolean> {
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing first circle of trust from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importFirstCircleOfTrust(fileData);
    stopProgressIndicator(
      indicatorId,
      `Imported first circle of trust`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first circle of trust`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import all SAML circles of trust from file
 * Every circle of trust in the file is tried: one that cannot be imported is printed and named in one
 * summary, and the others are still imported. A file that cannot be read or parsed ends the command
 * whatever `--allow-failures` says.
 * @param {String} file Import file name
 * @param {boolean} allowFailures true to report circles of trust that could not be imported but still succeed. Default: false
 */
export async function importCirclesOfTrustFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'trust circle', allowFailures });
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing circles of trust from ${filePath}...`
  );
  let fileData: CirclesOfTrustExportInterface;
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    fileData = JSON.parse(data);
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    stopProgressIndicator(
      indicatorId,
      `Error importing circles of trust`,
      'fail'
    );
    printError(error);
    return false;
  }
  // the library throws one error for the circles of trust that failed and
  // names none of them (frodo-lib issue: the nested errors are dropped)
  await importItemsOfFile(run, fileData, {
    count: (data) => Object.keys(data.saml.cot).length,
    importItems: (data) => importCirclesOfTrust(data),
    fallbackName: file,
  });
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome ? `Imported circles of trust` : `Error importing circles of trust`,
    outcome ? 'success' : 'fail'
  );
  return outcome;
}

/**
 * Import all SAML circles of trust from all *.cot.saml.json files in the current directory
 * Every file is tried: a file that cannot be read, or a circle of trust in it that cannot be
 * imported, is printed and named in one summary, and the others are still imported. A directory
 * that cannot be read ends the command whatever `--allow-failures` says.
 * @param {boolean} allowFailures true to report circles of trust that could not be imported but still succeed. Default: false
 */
export async function importCirclesOfTrustFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'trust circle', allowFailures });
  debugMessage(`cli.CirclesOfTrustOps.importCirclesOfTrustFromFiles: begin`);
  let files: string[];
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    files = names
      .filter((name) => name.toLowerCase().endsWith('.cot.saml.json'))
      .map((name) => getFilePath(name));
  } catch (error) {
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    files.length,
    'Importing circles of trust...'
  );
  for (const file of files) {
    let fileData: CirclesOfTrustExportInterface;
    try {
      fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      printError(error);
      run.recordFailure(path.basename(file), error);
      updateProgressIndicator(
        indicatorId,
        `Error importing circles of trust from ${file}`
      );
      continue;
    }
    await importItemsOfFile(run, fileData, {
      count: (data) => Object.keys(data.saml.cot).length,
      importItems: (data) => importCirclesOfTrust(data),
      fallbackName: path.basename(file),
    });
    updateProgressIndicator(
      indicatorId,
      `Imported circles of trust from ${file}`
    );
  }
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome
      ? `Finished importing circles of trust from ${files.length} file(s).`
      : `Error importing circles of trust from files.`,
    outcome ? 'success' : 'fail'
  );
  debugMessage(`cli.CirclesOfTrustOps.importCirclesOfTrustFromFiles: end`);
  return outcome;
}

/** A circle of trust as the library lists it. */
type CircleOfTrust = Awaited<ReturnType<typeof readCirclesOfTrust>>[number];

/**
 * Which circles of trust `deleteCirclesOfTrust` selects: the one with this id,
 * or all of them. The two are spelled out so that a value that was dropped on
 * the way never reads as "all".
 */
export type CircleOfTrustDeleteSelector = { all: true } | { cotId: string };

/** What a plan or a dry run says once when a circle that it shows lists providers. */
const PROVIDERS_NOTE =
  'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.';

/**
 * The providers that a circle of trust lists, as the entity ids a person knows
 * them by: the tenant lists each as `<entity id>|saml2`, and the ending that
 * says which protocol it is goes away for SAML 2.0 and stays for any other.
 * @param {CircleOfTrust} cot the circle of trust
 * @returns {string[]} the entity ids, as the tenant lists them, written so that none can change what a terminal shows
 */
function trustedProviderIds(cot: CircleOfTrust): string[] {
  return (cot.trustedProviders ?? []).map((provider) =>
    printable(provider.replace(/\|saml2$/, ''))
  );
}

/**
 * The line that says a circle of trust is, or would be, deleted: its id and the
 * providers it lists. The plan of the question, the dry run and the delete say
 * it with this one function, so that a preview describes what a delete does.
 * @param {CircleOfTrust} cot the circle of trust
 * @param {boolean} dryRun true for a line of the plan or of a dry run
 * @returns {string} the line
 */
function deleteLine(cot: CircleOfTrust, dryRun: boolean): string {
  const providers = trustedProviderIds(cot);
  return `${dryRun ? 'Dry run: ' : ''}Deleting circle of trust: ${printable(cot._id)}${
    providers.length > 0 ? ` (trusted providers: ${providers.join(', ')})` : ''
  }`;
}

/**
 * Delete circles of trust: the one with the given id, or all of them. One
 * function does the plan, the dry run and the delete (the dry run is the same
 * code with nothing sent), so what a preview shows is what a delete does.
 *
 * A circle of trust is deleted whatever providers it lists: the library does not
 * refuse it, and the providers themselves are not deleted. Each line says which
 * providers the circle lists, and a dry run says once what that means.
 *
 * The circles are read once and deleted one by one, each by the id the tenant
 * listed for it and never by the text that was typed, so that a circle that
 * cannot be deleted is reported by name and does not hide the others. Circles
 * that cannot be read fail the command and nothing is deleted, whatever
 * `allowFailures` says.
 * @param {CircleOfTrustDeleteSelector} selector all circles, or the one with this exact id
 * @param {boolean} dryRun true to show which circles would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some circles could not be deleted (the failures are still summarised). Default: false
 * @returns {Promise<boolean>} false, after printing why, if the id is empty or not found, the circles cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete and no circle was named
 */
export async function deleteCirclesOfTrust(
  selector: CircleOfTrustDeleteSelector,
  dryRun: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.deleteCirclesOfTrust: begin`);
  const typed = 'cotId' in selector ? selector.cotId : undefined;
  // an empty value must never select every circle
  if (typed !== undefined && typed.trim() === '') {
    printMessage(
      'The circle of trust id must not be empty. To delete all circles of trust, name none.',
      'error'
    );
    return false;
  }
  let circles: CircleOfTrust[];
  try {
    circles = [...(await frodo.saml2.circlesOfTrust.readCirclesOfTrust())];
  } catch (error) {
    printError(error, 'Error reading circles of trust');
    return false;
  }
  circles.sort((a, b) => a._id.localeCompare(b._id));
  const selected =
    typed === undefined ? circles : circles.filter((cot) => cot._id === typed);
  if (typed !== undefined && selected.length === 0) {
    printMessage(`Circle of trust '${printable(typed)}' not found.`, 'error');
    return false;
  }
  if (selected.length === 0) {
    printMessage('No circles of trust found to delete.');
    return true;
  }
  const run = new OperationRun({ unit: 'circle of trust', allowFailures });
  for (const cot of selected) {
    if (dryRun) {
      printMessage(deleteLine(cot, true));
      continue;
    }
    try {
      // the id the circle was listed with, never the text that was typed
      await frodo.saml2.circlesOfTrust.deleteCircleOfTrust(cot._id);
      printMessage(deleteLine(cot, false));
      run.recordSuccess();
    } catch (error) {
      // the error of the library names the id: the line names the circle
      printError(error, `Error deleting circle of trust ${printable(cot._id)}`);
      run.recordFailure(printable(cot._id), causeOf(error));
    }
  }
  debugMessage(`cli.CirclesOfTrustOps.deleteCirclesOfTrust: end`);
  if (dryRun) {
    if (selected.some((cot) => (cot.trustedProviders ?? []).length > 0)) {
      printMessage(PROVIDERS_NOTE);
    }
    return true;
  }
  return run.finish();
}
