import { frodo } from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { fileFilter } from '../../utils/configtree/FrConfig';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { withoutBuiltIns } from '../BuiltInConfig';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { findingsOfId, withoutMissing } from '../ListSelection';
import {
  nothingSeen,
  readerOfObjectFolders,
  textOf,
  withoutNotOfType,
} from '../ObjectFolderNarrowing';

const { readConfigEntitiesByType, deleteConfigEntity } = frodo.idm.config;
const { getFilePath } = frodo.utils;

/**
 * The custom endpoints: pull, push and delete.
 *
 * The pull and the push of the custom endpoints are the library's file-set functions (`pullEndpointsConfig`,
 * `pushEndpointsConfig`), run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the steps of
 * the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call. The library takes the endpoint that `-i` names, so the CLI only reads its answer (`src/ops/ListSelection.ts`).
 * It has no way to filter the scripts of a push by the name of their file, so `--filename-filter` narrows what the library
 * may read (`src/ops/ObjectFolderNarrowing.ts`). The file holds the delete too, which is not a file-set function and stays.
 */

/** The folder of the custom endpoints in the file set of the library. */
const ENDPOINTS_FOLDER = 'endpoints';

/** The id of the endpoint that a name stands for: `endpoint/zion-ping`. */
const idOfEndpoint = (name: string): string => `endpoint/${name}`;

/**
 * Export custom endpoints in fr-config-manager format.
 * Every endpoint is its own operation: one that cannot be exported is reported and does not stop the others,
 * and one summary names the ones that failed. Endpoints that cannot be read, or a named endpoint that does
 * not exist, fail the command whatever `allowFailures` says.
 * @param {string} name The custom endpoint name
 * @param {boolean} allowFailures True to succeed although some endpoints could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerExportEndpoints(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  let named = true;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = withoutNotOfType(
        await frodo.idm.config.pullEndpointsConfig(name ? { name } : undefined)
      );
      if (!name) return pulled;
      const mine = findingsOfId(pulled, idOfEndpoint(name));
      named = mine.fileSet.files.length + mine.findings.length > 0;
      return mine;
    },
    'custom endpoints',
    {
      unit: 'endpoint',
      allowFailures: allowFailures && !name,
      objectFolder: ENDPOINTS_FOLDER,
    }
  );
  if (!named) {
    printMessage(`Endpoint '${name}' not found.`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * Import endpoints in fr-config-manager format.
 * Every endpoint is its own operation: the endpoints that can be imported are imported, and one summary names
 * the ones that could not be. An endpoint folder that cannot be read is one of those. A missing endpoints folder, or a named endpoint that is not in it, fails the command
 * whatever `allowFailures` says.
 * @param {string} endpointName Optional name of the endpoint to import. If not provided, imports all endpoints.
 * @param {string} filenameFilter Optional filter to filter which scripts are imported.
 * @param {boolean} allowFailures True to succeed although some endpoints could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerImportEndpoints(
  endpointName?: string,
  filenameFilter?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({
    unit: 'endpoint',
    allowFailures: allowFailures && !endpointName,
  });
  try {
    // `.` and `..` name no endpoint: the words of a pull
    if (endpointName) nameInFolder(endpointName);
  } catch (error) {
    printError(error, 'Error importing custom endpoints');
    return false;
  }
  const seen = nothingSeen();
  let missing = false;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const result = withoutMissing(
        await frodo.idm.config.pushEndpointsConfig(
          readerOfObjectFolders(
            reader,
            ENDPOINTS_FOLDER,
            filenameFilter === undefined
              ? undefined
              : (endpoint) => ({
                  keep: fileFilter(textOf(endpoint.file), filenameFilter),
                  // the name that was given is found even when the filter leaves the endpoint out
                  found:
                    !!endpointName &&
                    endpoint._id === idOfEndpoint(endpointName),
                }),
            seen,
            pushSurroundings()
          ),
          endpointName ? { name: endpointName } : undefined
        )
      );
      missing = result.missing;
      return result.outcomes;
    },
    'custom endpoints',
    run
  );
  if (succeeded === undefined) return false;
  if (seen.folderMissing) {
    printMessage(
      `No endpoints to import: the folder '${getFilePath(ENDPOINTS_FOLDER)}' does not exist.`,
      'error'
    );
    return false;
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (missing && !seen.found && !run.hasFailures) {
    printMessage(`Endpoint '${endpointName}' not found.`, 'error');
    return false;
  }
  return run.finish();
}

/**
 * Delete endpoints in fr-config-manager format. The endpoints that run a script from a file, the ones whose context
 * starts with `util` and `endpoint/linkedView` are never selected, by name either. A delete of all also leaves the
 * other built-in ones, those of Identity Governance, and names each (`withoutBuiltIns`); one of them that is named is
 * deleted.
 * @param {string} endpointName Optional name of the endpoint to delete. If not provided, targets all eligible endpoints.
 * @param {boolean} dryRun Show matching endpoints without deleting them.
 * @param {boolean} allowFailures True to succeed although some endpoints could not be deleted (the failures are still summarised)
 * @param {KeepRule} [keep] for a delete of all endpoints, why one is kept (a preset): it is named and not deleted
 * @returns {Promise<boolean>} False if a named endpoint does not exist, the endpoints cannot be read, or an endpoint cannot be deleted (unless failures are allowed). Nothing to delete is a success when no endpoint was named.
 */
export async function configManagerDeleteEndpoints(
  endpointName?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  keep?: KeepRule
): Promise<boolean> {
  try {
    const endpoints = await readConfigEntitiesByType('endpoint');
    const filteredEndpoints = endpoints.filter(
      (endpoint) =>
        !endpoint.file &&
        (typeof endpoint.context !== 'string' ||
          !endpoint.context.startsWith('util')) &&
        endpoint._id !== 'endpoint/linkedView' &&
        // an id such as `endpointX` is listed by the query for the type and has
        // no name
        endpoint._id.startsWith('endpoint/')
    );
    const targets = endpointName
      ? filteredEndpoints.filter(
          (endpoint) => endpoint._id.split('/')[1] === endpointName
        )
      : withoutKept(
          withoutBuiltIns(filteredEndpoints, 'endpoint', 'endpoint/'),
          'endpoint',
          keep,
          (endpoint) => ({ id: endpoint._id.slice('endpoint/'.length) })
        );
    if (endpointName && targets.length === 0) {
      printMessage(`Warning: endpoint '${endpointName}' not found.`);
      return false;
    }
    if (targets.length === 0) {
      printMessage('No endpoints found to delete.');
      return true;
    }
    const run = new OperationRun({ unit: 'endpoint', allowFailures });
    for (const endpoint of targets) {
      const name = endpoint._id.split('/')[1];
      // the id after `endpoint/` is one name: `endpoint/a/b` would be read as `a` here and deleted as `a/b`
      if (
        refuseListedId({
          run,
          subject: 'Endpoint',
          listedId: endpoint._id,
          pathId: endpoint._id.slice('endpoint/'.length),
          label: `endpoint ${printable(endpoint._id.slice('endpoint/'.length))}`,
        })
      ) {
        continue;
      }
      if (dryRun) {
        printMessage(`Dry run: Deleting endpoint: ${name}`);
        continue;
      }
      try {
        await deleteConfigEntity(endpoint._id);
        run.recordSuccess();
        printMessage(`Deleting endpoint: ${name}`);
      } catch (error) {
        printError(error, `Failed to delete endpoint ${name}`);
        run.recordFailure(name, causeOf(error));
      }
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting config entity endpoints');
  }
  return false;
}
