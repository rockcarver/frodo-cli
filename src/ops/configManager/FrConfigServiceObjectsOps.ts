import { frodo, type ServiceObjectsSelection } from '@rockcarver/frodo-lib';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { OperationRun } from '../../utils/OperationRun';
import { printError, printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushFromFolder,
} from '../FileSetRuns';

/**
 * Pull and push of the service objects: the file-set functions of the library (`frodo.idm.managed`), run through
 * `src/ops/FileSetRuns.ts`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). A service object is a managed object that a search finds: it is data
 * and not configuration. The CLI reads the config file that says which objects, and the library does the rest.
 */

const { getFilePath, getWorkingDirectory, readJsonFile } = frodo.utils;
const { pullServiceObjectsConfig, pushServiceObjectsConfig } =
  frodo.idm.managed;

/** What one service object is called in the messages and the summaries of a pull and a push. */
const WHAT = 'service object';

/**
 * Export the service objects that a config file lists: the library's pull makes one search for each entry and one file for
 * each object, `service-objects/<managed object type>/<search value>.json`. Every object is one operation: an entry, or
 * the searches of a type, that cannot be pulled or written are reported and do not stop the others, and one summary names
 * the ones that failed. A config file that cannot be read, or that is refused as a whole, fails the command whatever
 * `allowFailures` says.
 * @param {string} file file with the service objects to export
 * @param {boolean} allowFailures true to succeed although some service objects could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if the file cannot be used or a service object could not be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportServiceObjectsFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    const select = readJsonFile(file, false) as ServiceObjectsSelection;
    const run = new OperationRun({ unit: WHAT, allowFailures });
    // a finding without an id refuses the config file as a whole: there is nothing for --allow-failures to allow
    let fileRefused = false;
    const succeeded = await pullIntoFolder(
      async () => {
        const pulled = await pullServiceObjectsConfig(select);
        fileRefused = pulled.findings.some(
          (finding) => finding.id === undefined
        );
        return pulled;
      },
      WHAT,
      run
    );
    return succeeded !== undefined && !fileRefused && run.finish();
  } catch (err) {
    printError(err, `Error exporting service-objects`);
  }
  return false;
}

/**
 * Import service objects: the library's push writes every `.json` file of each folder `service-objects/<managed object
 * type>` under the `_id` that the file holds. Every file is one operation: one that cannot be read or imported is reported
 * and does not stop the others, and one summary names the ones that failed. A folder of a type that is a link that cannot
 * be followed is a failure, and a missing service-objects folder fails the command whatever `allowFailures` says.
 * @param {boolean} allowFailures true to succeed although some service objects could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} false if the service objects cannot be found or one could not be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportServiceObjects(
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    // The library reports a missing folder as one failed object, which --allow-failures would allow. It is asked for
    // as the library asks for it, so that a folder that is spelled in another case is missing here too.
    const folders = await fsFileSetReader(getWorkingDirectory()).listDirectory(
      'service-objects'
    );
    if (folders === undefined) {
      printMessage(
        `No service objects to import: the folder '${getFilePath('service-objects/')}' does not exist.`,
        'error'
      );
      return false;
    }
    return await pushFromFolder(
      (reader) =>
        pushServiceObjectsConfig(
          namingLinkedFolders(reader, 'service-objects')
        ),
      WHAT,
      { unit: WHAT, allowFailures }
    );
  } catch (err) {
    printError(err, `Error importing service objects`);
  }
  return false;
}
