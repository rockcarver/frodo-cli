import fs from 'fs';
import path from 'path';
import {
  frodo,
  state,
  type FrodoError,
  type SoftwarePublisherSkeleton,
} from '@rockcarver/frodo-lib';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import type { KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import {
  createProgressIndicator,
  createTable,
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  stopProgressIndicator,
  succeedSpinner,
  updateProgressIndicator,
} from '../utils/terminal/Console';
import {
  configManagerDeleteSoftwarePublishers,
  showSoftwarePublisherDeletePlan,
} from './SoftwarePublisherConfigOps';
import { valueOf } from './utils/InheritedValue';
import { safeTypedFilename } from './utils/SafeFilename';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

const {
  getTypedFilename,
  titleCase,
  getFilePath,
  getRealmName,
  getWorkingDirectory,
} = frodo.utils;

/** The file type of an export of software publishers: `<id>.oauth2.publisher.json`. The key inside the file is the library's `softwarePublisher`. */
export const PUBLISHER_FILE_TYPE = 'oauth2.publisher';

/**
 * The file name endings `import -A` reads: the files of `oauth publisher export`, the files of the `softwarePublisher/`
 * folders of a full export (`config export -A`), and the files that `agent export -A` of an earlier version wrote for a
 * publisher.
 */
const PUBLISHER_IMPORT_SUFFIXES = [
  `.${PUBLISHER_FILE_TYPE}.json`,
  '.softwarepublisher.json',
  '.publisher.agent.json',
];

/** What an import reads: an export of software publishers, or an agent export that holds some. */
type ImportData = Parameters<
  typeof frodo.oauth2oidc.publisher.importSoftwarePublishers
>[0];

/**
 * "1 software publisher", "3 software publishers".
 * @param {number} count how many
 * @returns {string} the count with the noun
 */
function countPublishers(count: number): string {
  return `${count} software publisher${count === 1 ? '' : 's'}`;
}

/**
 * The cell for a setting of a publisher.
 * @param {SoftwarePublisherSkeleton} publisher the publisher, as the list of the tenant answered it
 * @param {string} setting the name of the setting
 * @returns {string} the value, or an empty cell when the setting is not set
 */
function cellOf(publisher: SoftwarePublisherSkeleton, setting: string): string {
  const value = valueOf<string | number>(
    (publisher as unknown as Record<string, unknown>)[setting]
  );
  return value === undefined || value === null ? '' : String(value);
}

/**
 * List software publishers. A realm that does not offer the type has none: the library answers with an empty list there,
 * which is nothing to list, not a failure (cli record 0041).
 * @param {boolean} long true for a table with the issuer, the signing algorithm and the JWKS URI
 * @param {boolean} asJson true to print the publishers as a JSON list, as the tenant listed them, without their secrets
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSoftwarePublishers(
  long: boolean = false,
  asJson: boolean = false
): Promise<boolean> {
  let publishers: SoftwarePublisherSkeleton[];
  try {
    publishers = await frodo.oauth2oidc.publisher.readSoftwarePublishers();
  } catch (error) {
    printError(error, 'Error listing software publishers');
    return false;
  }
  if (asJson) {
    // an object can hold a secret, such as a private key in its key set: a list did not ask for it
    printMessage(
      JSON.stringify(frodo.utils.secrets.maskSecrets(publishers), null, 2),
      'data'
    );
    return true;
  }
  if (!long) {
    for (const publisher of publishers) {
      printMessage(publisher._id, 'data');
    }
    return true;
  }
  const table = createTable(['Id', 'Issuer', 'Signing algorithm', 'JWKS URI']);
  for (const publisher of publishers) {
    table.push([
      publisher._id ?? '',
      cellOf(publisher, 'issuer'),
      cellOf(publisher, 'softwareStatementSigningAlgorithm'),
      cellOf(publisher, 'jwksUri'),
    ]);
  }
  printMessage(table.toString(), 'data');
  return true;
}

/**
 * Export a software publisher to a file. The library encrypts the secrets that it holds.
 * @param {string} publisherId id of the publisher. Undefined when the picker had nothing to offer
 * @param {string} file optional file name. Default: `<id>.oauth2.publisher.json`
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSoftwarePublisherToFile(
  publisherId: string | undefined,
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  if (!publisherId) {
    printMessage('There is no software publisher to choose from.', 'warn');
    return false;
  }
  showSpinner(`Exporting ${publisherId}...`);
  try {
    const fileName =
      file || safeTypedFilename(publisherId, PUBLISHER_FILE_TYPE);
    const filePath = getFilePath(fileName, true);
    const exportData =
      await frodo.oauth2oidc.publisher.exportSoftwarePublisher(publisherId);
    saveJsonToFile(exportData, filePath, includeMeta);
    succeedSpinner(`Exported ${publisherId} to ${filePath}.`);
    return true;
  } catch (error) {
    failSpinner(`Error exporting ${publisherId}`);
    printError(error);
  }
  return false;
}

/**
 * Export all software publishers to one file. A realm without publishers is written as a file with an empty section, as
 * the sibling commands do.
 * @param {string} file optional file name. Default: `all<Realm>Publishers.oauth2.publisher.json`
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSoftwarePublishersToFile(
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  showSpinner('Exporting all software publishers...');
  try {
    const realmName = getRealmName(state.getRealm());
    const fileName =
      file ||
      getTypedFilename(
        `all${realmName === '/' ? 'Root' : titleCase(realmName)}Publishers`,
        PUBLISHER_FILE_TYPE
      );
    const filePath = getFilePath(fileName, true);
    const exportData =
      await frodo.oauth2oidc.publisher.exportSoftwarePublishers();
    saveJsonToFile(exportData, filePath, includeMeta);
    succeedSpinner(
      `Exported ${countPublishers(Object.keys(exportData.softwarePublisher).length)} to ${filePath}.`
    );
    return true;
  } catch (error) {
    failSpinner('Error exporting all software publishers');
    printError(error);
  }
  return false;
}

/**
 * Export all software publishers to separate files. Every publisher is one operation of an {@link OperationRun}: one whose
 * file cannot be written is named in one summary and the others are still written. A failure to read the publishers ends
 * the command whatever `--allow-failures` says. Nothing to export is not a failure (cli record 0041).
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report publishers that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSoftwarePublishersToFiles(
  includeMeta: boolean = true,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'publisher', allowFailures });
  let indicatorId: string;
  try {
    const exportData =
      await frodo.oauth2oidc.publisher.exportSoftwarePublishers();
    const entries = Object.entries(exportData.softwarePublisher);
    if (entries.length === 0) {
      printMessage('Nothing to export.', 'info');
      return true;
    }
    indicatorId = createProgressIndicator(
      'determinate',
      entries.length,
      'Writing software publishers'
    );
    const taken = new Set<string>();
    for (const [id, publisher] of entries) {
      await run.run(id, () => {
        const fileData =
          frodo.oauth2oidc.publisher.createSoftwarePublisherExportTemplate();
        fileData.softwarePublisher[id] = publisher;
        updateProgressIndicator(indicatorId, `Exporting ${id}`);
        saveJsonToFile(
          fileData,
          getFilePath(safeTypedFilename(id, PUBLISHER_FILE_TYPE, taken), true),
          includeMeta
        );
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? 'Some software publishers could not be written.'
        : `${countPublishers(entries.length)} written.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the publishers could not be read
    stopProgressIndicator(indicatorId, `${error}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Read an import file. The data is handed to the library as it is: it takes the key `softwarePublisher`, and the
 * publishers of the `agent` section of the files of `agent export` and `config export` of earlier versions.
 * @param {string} filePath the path of the file
 * @returns {ImportData} the import data
 */
function readImportFile(filePath: string): ImportData {
  const text = fs.readFileSync(filePath, 'utf8');
  let importData: unknown;
  try {
    importData = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${filePath} is not valid JSON: ${(error as Error).message}`,
      { cause: error }
    );
  }
  if (
    typeof importData !== 'object' ||
    importData === null ||
    Array.isArray(importData)
  ) {
    throw new Error(`${filePath} is not an export file`);
  }
  return importData as ImportData;
}

/** The sections of an import file that can hold software publishers. */
type Sections = {
  softwarePublisher?: Record<string, unknown>;
  agent?: Record<string, { _type?: { _id?: string } }>;
};

/**
 * The ids of the publishers of a file: those of its `softwarePublisher` section, then those of its `agent` section.
 * @param {ImportData} importData the parsed file
 * @returns {string[]} the ids, each once
 */
function publisherIdsOf(importData: ImportData): string[] {
  const { softwarePublisher, agent } = importData as Sections;
  return [
    ...new Set([
      ...Object.keys(softwarePublisher ?? {}),
      ...Object.entries(agent ?? {})
        .filter(([, item]) => item?._type?._id === 'SoftwarePublisher')
        .map(([id]) => id),
    ]),
  ];
}

/**
 * Whether a file has the section of an export of software publishers, empty or not.
 * @param {ImportData} importData the parsed file
 * @returns {boolean} true if the section exists
 */
function hasPublisherSection(importData: ImportData): boolean {
  const section = (importData as Sections).softwarePublisher;
  return typeof section === 'object' && section !== null;
}

/**
 * The name of the publisher a failed library import is about. The library's error names it in its message
 * ("Error importing alpha realm software publisher b") and carries no field for it.
 * @param {FrodoError} error the error the library reported for one publisher
 * @returns {string | undefined} the publisher id, or undefined if the message has another shape
 */
function publisherNameOf(error: FrodoError): string | undefined {
  return error.message.match(/ software publisher (.+)$/)?.[1];
}

/**
 * Import the software publishers of one parsed file and record every one in the run. The library tries every publisher
 * and reports each to the result callback, so one failing publisher does not stop the others.
 * @param {OperationRun} run the run of the command
 * @param {ImportData} importData the parsed file
 * @param {string} source what to call the file in a failure that is not about one publisher
 * @returns {Promise<number>} how many publishers the library reported, 0 for a file without publishers
 */
async function importPublishersInto(
  run: OperationRun,
  importData: ImportData,
  source: string
): Promise<number> {
  const report = run.resultCallback<SoftwarePublisherSkeleton>(publisherNameOf);
  let reported = 0;
  try {
    await frodo.oauth2oidc.publisher.importSoftwarePublishers(
      importData,
      (error, result) => {
        reported++;
        report(error, result);
      }
    );
  } catch (error) {
    // not about one publisher: the data could not be read at all
    printError(error);
    run.recordFailure(source, error);
    return reported + 1;
  }
  return reported;
}

/**
 * Import one software publisher from a file.
 * @param {string} publisherId id of the publisher in the file
 * @param {string} file name of the import file
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSoftwarePublisherFromFile(
  publisherId: string,
  file: string
): Promise<boolean> {
  showSpinner(`Importing ${publisherId}...`);
  try {
    const filePath = getFilePath(file);
    await frodo.oauth2oidc.publisher.importSoftwarePublisher(
      publisherId,
      readImportFile(filePath)
    );
    succeedSpinner(`Imported ${publisherId} from ${filePath}.`);
    return true;
  } catch (error) {
    failSpinner(`Error importing ${publisherId}`);
    printError(error);
  }
  return false;
}

/**
 * Import the first software publisher of a file, and only that one.
 * @param {string} file name of the import file
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstSoftwarePublisherFromFile(
  file: string
): Promise<boolean> {
  showSpinner(`Importing the first software publisher of ${file}...`);
  try {
    const filePath = getFilePath(file);
    const importData = readImportFile(filePath);
    const [first] = publisherIdsOf(importData);
    if (first === undefined) {
      throw new Error(`No software publishers found in ${filePath}`);
    }
    await frodo.oauth2oidc.publisher.importSoftwarePublisher(first, importData);
    succeedSpinner(`Imported ${first} from ${filePath}.`);
    return true;
  } catch (error) {
    failSpinner(`Error importing the first software publisher of ${file}`);
    printError(error);
  }
  return false;
}

/**
 * Import all software publishers of one file. A file that cannot be read or parsed, or that holds no publishers at all,
 * ends the command whatever `--allow-failures` says. A file with an empty `softwarePublisher` section is an empty
 * import: it is said and succeeds (cli record 0041).
 * @param {string} file name of the import file
 * @param {boolean} allowFailures true to report publishers that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSoftwarePublishersFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'publisher', allowFailures });
  const filePath = getFilePath(file);
  showSpinner(`Importing ${filePath}...`);
  let importData: ImportData;
  try {
    importData = readImportFile(filePath);
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    failSpinner(`Error importing ${filePath}`);
    printError(error);
    return false;
  }
  const count = await importPublishersInto(run, importData, file);
  if (count === 0) {
    if (!hasPublisherSection(importData)) {
      failSpinner(`Error importing ${filePath}`);
      printError(new Error(`No software publishers found in ${filePath}`));
      return false;
    }
    succeedSpinner(`No software publishers to import in ${filePath}.`);
    return true;
  }
  const outcome = run.finish();
  if (outcome) succeedSpinner(`Imported ${filePath}.`);
  else failSpinner(`Error importing ${filePath}`);
  return outcome;
}

/**
 * Import all software publishers from the separate files of the working directory. A file that cannot be read, or that
 * holds no publishers, is a failed item named by its file, and the publishers of the other files are still imported. A
 * directory that cannot be read ends the command whatever `--allow-failures` says; no file at all is not a failure
 * (cli record 0041).
 * @param {boolean} allowFailures true to report files and publishers that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSoftwarePublishersFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'publisher', allowFailures });
  let files: string[];
  const directory = getWorkingDirectory();
  try {
    files = fs
      .readdirSync(directory)
      .filter((name) =>
        PUBLISHER_IMPORT_SUFFIXES.some((suffix) =>
          name.toLowerCase().endsWith(suffix)
        )
      )
      .sort();
  } catch (error) {
    printError(error);
    return false;
  }
  if (files.length === 0) {
    printMessage(
      `No software publisher files (*.${PUBLISHER_FILE_TYPE}.json) found in ${directory}!`,
      'warn'
    );
    return true;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    files.length,
    'Importing software publishers...'
  );
  for (const file of files) {
    let importData: ImportData;
    try {
      refuseImportLinkOut(path.join(directory, file));
      importData = readImportFile(path.join(directory, file));
    } catch (error) {
      printError(error);
      run.recordFailure(file, error);
      updateProgressIndicator(indicatorId, `Error importing ${file}`);
      continue;
    }
    const count = await importPublishersInto(run, importData, file);
    if (count === 0 && !hasPublisherSection(importData)) {
      const error = new Error(`No software publishers found in ${file}`);
      printError(error);
      run.recordFailure(file, error);
    }
    updateProgressIndicator(indicatorId, `Imported ${file}`);
  }
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome
      ? `Finished importing software publishers from ${files.length} file(s).`
      : 'Error importing software publishers.',
    outcome ? 'success' : 'fail'
  );
  return outcome;
}

/**
 * The one realm of the connection, which a delete of software publishers must
 * be given: the delete code of a realm that is not named looks at every realm
 * of the tenant, so a realm that is not set must never reach it.
 * @returns {string | undefined} the realm, or undefined after printing why there is none
 */
function realmOfConnection(): string | undefined {
  const realm = state.getRealm();
  if (!realm || realm === DEFAULT_REALM_KEY) {
    printMessage(
      'The realm of the software publisher delete is not set.',
      'error'
    );
    return undefined;
  }
  return realm;
}

/**
 * Delete the software publishers of the realm of the connection: the one with
 * the given id, or all of them. A software publisher is an agent of the type
 * `SoftwarePublisher`; agents of another type are never selected, and nothing in
 * any other realm is touched. The dry run is the same code with nothing sent.
 * The id is matched exactly, or ignoring case when that is one publisher.
 * @param {string} publisherId optional id of the publisher. If omitted, all publishers of the realm are selected.
 * @param {boolean} dryRun true to show which publishers would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some publishers could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the realm is not set, the id is empty or not found, the publishers cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteSoftwarePublishers(
  publisherId?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  const realm = realmOfConnection();
  if (!realm) return false;
  return configManagerDeleteSoftwarePublishers(
    publisherId,
    realm,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}

/**
 * Show which software publishers a delete would delete in the realm of the
 * connection, and what that does to the registrations they allow, deleting
 * nothing. It selects exactly as the delete does.
 * @param {string} publisherId optional id of the publisher. If omitted, the plan of the delete of all of them is shown.
 * @returns {Promise<boolean>} false, after printing why, if the realm is not set, the id is not found or the publishers cannot be read
 */
export async function showSoftwarePublisherPlan(
  publisherId?: string
): Promise<boolean> {
  const realm = realmOfConnection();
  if (!realm) return false;
  return showSoftwarePublisherDeletePlan(publisherId, realm);
}
