import fs from 'fs';
import { frodo } from '@rockcarver/frodo-lib';
import { saveJsonToFile } from '../../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../../utils/configtree/TreeLinks';
import {
  countItems,
  recordImportOfFile,
} from '../../utils/operation/ImportItems';
import { OperationRun } from '../../utils/OperationRun';
import c from '../../utils/terminal/ColorTheme';
import {
  createProgressIndicator,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../utils/terminal/Console';

const {
  readAdminFederationProviders,
  exportAdminFederationProvider,
  exportAdminFederationProviders,
  importAdminFederationProvider,
  importAdminFederationProviders,
  importFirstAdminFederationProvider,
} = frodo.cloud.adminFed;

const { getTypedFilename, getFilePath, getWorkingDirectory } = frodo.utils;

/**
 * The export interface isn't exported from frodo-lib's root; derive it from the
 * import function instead of importing an unexported name.
 */
type AdminFederationExportInterface = Parameters<
  typeof importAdminFederationProviders
>[0];

/**
 * List providers
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listAdminFederationProviders(): Promise<boolean> {
  let outcome = false;
  try {
    const providers = await readAdminFederationProviders();
    providers.sort((a, b) => a._id.localeCompare(b._id));
    providers.forEach((socialIdentityProvider) => {
      printMessage(`${socialIdentityProvider._id}`, 'data');
    });
    outcome = true;
  } catch (err) {
    printError(err);
  }
  return outcome;
}

/**
 * Export provider by id
 * @param {string} providerId provider id/name
 * @param {string} file optional export file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportAdminFederationProviderToFile(
  providerId: string,
  file = '',
  includeMeta = true
): Promise<boolean> {
  let outcome = false;
  let fileName = file;
  if (!fileName) {
    fileName = getTypedFilename(providerId, 'admin.federation');
  }
  const filePath = getFilePath(fileName, true);
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${providerId}`
  );
  try {
    updateProgressIndicator(indicatorId, `Writing file ${filePath}`);
    const fileData = await exportAdminFederationProvider(providerId);
    saveJsonToFile(fileData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported ${c.heading(providerId)} to ${c.heading(filePath)}.`
    );
    outcome = true;
  } catch (err) {
    stopProgressIndicator(indicatorId, `${err}`);
    printError(err);
  }
  return outcome;
}

/**
 * Export all providers
 * @param {string} file optional export file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportAdminFederationProvidersToFile(
  file = '',
  includeMeta = true
): Promise<boolean> {
  let outcome = false;
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting all providers...`
  );
  try {
    let fileName = file;
    if (!fileName) {
      fileName = getTypedFilename(`allProviders`, 'admin.federation');
    }
    const filePath = getFilePath(fileName, true);
    const fileData = await exportAdminFederationProviders();
    saveJsonToFile(fileData, filePath, includeMeta);
    stopProgressIndicator(
      spinnerId,
      `Exported all providers to ${filePath}`,
      'success'
    );
    outcome = true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error exporting all providers.`, 'fail');
    printError(error);
  }
  return outcome;
}

/**
 * Export all providers to individual files
 * Every provider is its own operation: a provider that cannot be exported or saved is printed and counted,
 * the others are still exported, and one summary names the ones that failed (record 0040). A failure to
 * read the providers fails the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report providers that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportAdminFederationProvidersToFiles(
  includeMeta = true,
  allowFailures = false
): Promise<boolean> {
  let allIdpsData: Awaited<ReturnType<typeof readAdminFederationProviders>>;
  try {
    allIdpsData = await readAdminFederationProviders();
  } catch (error) {
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    allIdpsData.length,
    'Exporting providers'
  );
  const run = new OperationRun({ unit: 'provider', allowFailures });
  for (const idpData of allIdpsData) {
    await run.run(idpData._id, async () => {
      updateProgressIndicator(indicatorId, `Writing provider ${idpData._id}`);
      const fileName = getTypedFilename(idpData._id, 'admin.federation');
      const fileData = await exportAdminFederationProvider(idpData._id);
      saveJsonToFile(fileData, getFilePath(fileName, true), includeMeta);
    });
  }
  stopProgressIndicator(
    indicatorId,
    run.hasFailures
      ? `Error exporting providers.`
      : `${allIdpsData.length} providers exported.`,
    run.hasFailures ? 'fail' : 'success'
  );
  return run.finish();
}

/**
 * Import provider by id/name
 * @param {string} providerId provider id/name
 * @param {string} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importAdminFederationProviderFromFile(
  providerId: string,
  file: string
): Promise<boolean> {
  let outcome = false;
  const filePath = getFilePath(file);
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing provider ${providerId} from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importAdminFederationProvider(providerId, fileData);
    stopProgressIndicator(
      spinnerId,
      `Successfully imported provider ${providerId} from ${filePath}.`,
      'success'
    );
    outcome = true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error importing provider ${providerId} from ${filePath}.`,
      'fail'
    );
    printError(error);
  }
  return outcome;
}

/**
 * Import first provider from file
 * @param {String} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstAdminFederationProviderFromFile(
  file: string
): Promise<boolean> {
  let outcome = false;
  debugMessage(
    `cli.AdminFederationOps.importFirstAdminFederationProviderFromFile: begin`
  );
  const filePath = getFilePath(file);
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing first provider from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importFirstAdminFederationProvider(fileData);
    stopProgressIndicator(
      spinnerId,
      `Successfully imported first provider from ${filePath}.`,
      'success'
    );
    outcome = true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error importing first provider from ${filePath}.`,
      'fail'
    );
    printError(error);
  }
  debugMessage(
    `cli.AdminFederationOps.importFirstAdminFederationProviderFromFile: end`
  );
  return outcome;
}

/**
 * Import all providers from file
 * Every provider of the file is one operation: the providers that cannot be imported are printed and named in one
 * summary, and the others are still imported (record 0040). A file that cannot be read or parsed fails the command
 * whatever `--allow-failures` says.
 * @param {string} file import file name
 * @param {boolean} allowFailures true to report providers that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importAdminFederationProvidersFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(
    `cli.AdminFederationOps.importAdminFederationProvidersFromFile: begin`
  );
  const run = new OperationRun({ unit: 'provider', allowFailures });
  const filePath = getFilePath(file);
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing providers from ${filePath}...`
  );
  let fileData: AdminFederationExportInterface;
  try {
    fileData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error importing ${filePath}.`, 'fail');
    printError(error);
    return false;
  }
  const { error } = await recordImportOfFile({
    run,
    itemCount: countItems(fileData, 'idp'),
    fileName: filePath,
    importItems: () => importAdminFederationProviders(fileData),
  });
  if (error) {
    stopProgressIndicator(spinnerId, `Error importing ${filePath}.`, 'fail');
    printError(error);
  } else {
    stopProgressIndicator(
      spinnerId,
      `Imported providers from ${filePath}.`,
      'success'
    );
  }
  debugMessage(
    `cli.AdminFederationOps.importAdminFederationProvidersFromFile: end`
  );
  return run.finish();
}

/**
 * Import providers from *.admin.federation.json files in current working directory
 * Every provider of every file is one operation, and a file that cannot be read or parsed is a failure that is
 * named too: the others are still imported and one summary names the failures (record 0040). A directory that
 * cannot be read fails the command whatever `--allow-failures` says.
 * @param {boolean} allowFailures true to report providers that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importAdminFederationProvidersFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'provider', allowFailures });
  let indicatorId: string;
  try {
    debugMessage(
      `cli.AdminFederationOps.importAdminFederationProvidersFromFiles: begin`
    );
    const names = fs.readdirSync(getWorkingDirectory());
    const files = names
      .filter((name) => name.toLowerCase().endsWith('.admin.federation.json'))
      .map((name) => getFilePath(name));
    indicatorId = createProgressIndicator(
      'determinate',
      files.length,
      'Importing providers...'
    );
    let total = 0;
    for (const file of files) {
      let fileData: AdminFederationExportInterface;
      try {
        refuseImportLinkOut(file);
        fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        printError(error);
        run.recordFailure(file, error);
        updateProgressIndicator(
          indicatorId,
          `Error importing provider(s) from ${file}`
        );
        continue;
      }
      const count = countItems(fileData, 'idp');
      const { error } = await recordImportOfFile({
        run,
        itemCount: count,
        fileName: file,
        importItems: () => importAdminFederationProviders(fileData),
      });
      if (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing provider(s) from ${file}`
        );
        printError(error);
      } else {
        total += count;
        updateProgressIndicator(
          indicatorId,
          `Imported ${count} provider(s) from ${file}`
        );
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Finished importing ${total} provider(s) from ${files.length} file(s); some could not be imported.`
        : `Finished importing ${total} provider(s) from ${files.length} file(s).`,
      run.hasFailures ? 'fail' : 'success'
    );
    debugMessage(
      `cli.AdminFederationOps.importAdminFederationProvidersFromFiles: end`
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(
      indicatorId,
      `Error importing provider(s) from file(s).`,
      'fail'
    );
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}
