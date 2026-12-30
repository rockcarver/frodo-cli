import { frodo, FrodoError, type ObjectSelector } from '@rockcarver/frodo-lib';
import { fileFilter } from '../../utils/configtree/FrConfig';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { findingsOfId, withoutMissing } from '../ListSelection';
import {
  nothingSeen,
  readerOfObjectFolders,
  textOf,
  withoutNotOfType,
} from '../ObjectFolderNarrowing';

const { getWorkingDirectory } = frodo.utils;
const { readCustomNode, readCustomNodes, deleteCustomNode, deleteCustomNodes } =
  frodo.authn.node;

/**
 * The custom nodes: pull, push and delete.
 *
 * The pull and the push of the custom nodes are the library's file-set functions (`pullCustomNodesConfig`,
 * `pushCustomNodesConfig`), run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the steps of
 * the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call. The library takes the custom node that `-i` or `-n` names, so the CLI only reads its answer
 * (`src/ops/ListSelection.ts`). It has no way to filter the scripts of a push by the name of their file, so
 * `--filename-filter` narrows what the library may read (`src/ops/ObjectFolderNarrowing.ts`). The file holds the delete too,
 * which is not a file-set function and stays.
 */

/** The folder of the custom nodes in the file set of the library. */
const NODES_FOLDER = 'custom-nodes/nodes';

/**
 * Export all custom nodes to 'custom-nodes/nodes' directory.
 * Each custom node will be exported as a JSON file with a reference to its script file.
 * The script content will be saved in a separate .js file.
 * Every custom node is its own operation: one that cannot be exported is reported and does not stop the
 * others, and one summary names the ones that failed. Custom nodes that cannot be read (or a named one that
 * does not exist) fail the command whatever `allowFailures` says.
 * @param {string} name Optional display name of a custom node to export. If not provided, all custom nodes will be exported.
 * @param {boolean} allowFailures True to succeed although some custom nodes could not be exported (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the custom node to export. The id is looked for in the list that an export of all custom nodes reads, so no other request is made. An empty id selects nothing (the command refuses an empty value before it connects); an id that no custom node has fails the command.
 * @returns {Promise<boolean>} True if export was successful
 */
export async function configManagerExportCustomNodes(
  name?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const select: ObjectSelector | undefined =
    id !== undefined ? { id } : name ? { name } : undefined;
  let named = true;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = withoutNotOfType(
        await frodo.authn.node.pullCustomNodesConfig(select)
      );
      if (!select) return pulled;
      // a node that is named by its display name shows no finding: it is "not found"
      const mine = findingsOfId(pulled, id);
      named = mine.fileSet.files.length + mine.findings.length > 0;
      return mine;
    },
    'custom nodes',
    {
      unit: 'custom node',
      allowFailures: allowFailures && !select,
      objectFolder: NODES_FOLDER,
    }
  );
  if (!named) {
    if (id !== undefined) {
      printMessage(`Custom node with id '${id}' not found.`, 'error');
    } else {
      printError(
        new FrodoError(
          `Error reading custom node ${name}`,
          new FrodoError(`Custom node '${name}' not found`)
        )
      );
    }
    return false;
  }
  return succeeded;
}

/**
 * Import all custom nodes to specified tenant.
 * Every custom node is its own operation: the custom nodes that can be imported are imported, and one summary
 * names the ones that could not be. A custom node folder that cannot be read is one of those. A missing custom nodes folder, or a named custom node that is not in it,
 * fails the command whatever `allowFailures` says.
 * @param {string} name Optional display name of a custom node to import. If not provided, all custom nodes will be imported.
 * @param {string} filenameFilter Optional filter to filter which scripts are imported.
 * @param {boolean} allowFailures True to succeed although some custom nodes could not be imported (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the custom node to import instead of a display name. An empty id selects nothing and fails the command (the command refuses an empty value before it connects); an id that no custom node folder has fails the command.
 * @returns {Promise<boolean>} True if import was successful
 */
export async function configManagerImportCustomNodes(
  nodeName?: string,
  filenameFilter?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const run = new OperationRun({
    unit: 'custom node',
    allowFailures: allowFailures && id === undefined && !nodeName,
  });
  try {
    // `.` and `..` name no custom node: the words of a pull
    if (nodeName) nameInFolder(nodeName);
  } catch (error) {
    printError(error, 'Error importing custom nodes');
    return false;
  }
  const select: ObjectSelector | undefined =
    id !== undefined ? { id } : nodeName ? { name: nodeName } : undefined;
  const seen = nothingSeen();
  let missing = false;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const result = withoutMissing(
        await frodo.authn.node.pushCustomNodesConfig(
          readerOfObjectFolders(
            reader,
            NODES_FOLDER,
            filenameFilter === undefined
              ? undefined
              : (node) => ({
                  keep: fileFilter(
                    textOf(
                      (node.script as { file?: unknown } | undefined)?.file
                    ),
                    filenameFilter
                  ),
                  // a named node that the filter leaves out is not found
                  found: false,
                }),
            seen,
            pushSurroundings()
          ),
          select
        )
      );
      missing = result.missing;
      return result.outcomes;
    },
    'custom nodes',
    run
  );
  if (succeeded === undefined) return false;
  if (seen.folderMissing) {
    printMessage(
      `No custom nodes to import: the folder '${getWorkingDirectory()}/${NODES_FOLDER}' does not exist.`,
      'error'
    );
    return false;
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (missing && !run.hasFailures) {
    printError(
      new FrodoError(
        id !== undefined
          ? `Custom node with id '${id}' not found`
          : `Custom node not found: ${nodeName}`
      )
    );
    return false;
  }
  return run.finish();
}

/**
 * The library names the node that could not be deleted only in the message of
 * its error ("Error deleting custom node <name>").
 * @param {FrodoError} error the error the library reported for one node
 * @returns {string | undefined} the node name, or undefined if the message has another shape
 */
function nodeNameOf(error: FrodoError): string | undefined {
  const prefix = 'Error deleting custom node ';
  return error.message.startsWith(prefix)
    ? error.message.slice(prefix.length)
    : undefined;
}

/**
 * Delete custom nodes from the configured tenant. A node that cannot be deleted
 * does not stop the others; one summary names the nodes that failed.
 * @param {string} name Optional display name. If omitted, all custom nodes are targeted.
 * @param {boolean} dryRun Show matching nodes without deleting them.
 * @param {boolean} allowFailures True to succeed although some nodes could not be deleted (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the one custom node to delete instead of a display name. The id is looked for in the list of custom nodes that a delete of all reads, so no other request is made, and it must match exactly. An empty id selects nothing, so it is not found (the command refuses an empty value before it connects); an id that no custom node has fails the command whatever `allowFailures` says.
 * @returns {Promise<boolean>} False if the nodes cannot be read or a node cannot be deleted (unless failures are allowed).
 */
export async function configManagerDeleteCustomNodes(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  id?: string,
  keep?: KeepRule
): Promise<boolean> {
  const run = new OperationRun({ unit: 'custom node', allowFailures });
  try {
    if (id !== undefined) {
      const node = (await readCustomNodes()).find((n) => n._id === id);
      if (!node) {
        printMessage(`Custom node with id '${id}' not found.`, 'error');
        return false;
      }
      if (dryRun) {
        printMessage(
          `Dry run: Deleting node with displayName ${printable(node.displayName)}`
        );
      } else {
        await run.run(id, async () => {
          await deleteCustomNode(node._id);
          printMessage(`Deleting node with id: ${id}`);
        });
      }
    } else if (dryRun) {
      const nodes = name
        ? [await readCustomNode(undefined, name)]
        : withoutKept(await readCustomNodes(), 'custom node', keep, (node) => ({
            id: node._id,
            name: node.displayName,
          }));
      for (const node of nodes) {
        // all of them: the ids are the ones the tenant lists, and the delete refuses what is not a plain name
        if (
          !name &&
          refuseListedId({
            run,
            subject: 'Custom node',
            listedId: node._id,
            label: `custom node ${printable(node.displayName)} (${printable(node._id)})`,
          })
        ) {
          continue;
        }
        run.recordSuccess();
        printMessage(
          `Dry run: Deleting node with displayName ${printable(node.displayName)}`
        );
      }
    } else if (name) {
      await run.run(name, async () => {
        await deleteCustomNode(undefined, name);
        printMessage(`Deleting node with displayName: ${name}`);
      });
    } else {
      // No command reaches this branch: the delete of all custom nodes is `deleteCustomNodes` of ops/NodeOps.ts, which
      // reads the list and refuses an id that is not a plain name before it sends a request, and the plan of that
      // command is the dry run above. The library deletes every listed id as it is, so a caller that wants a real
      // delete of all of them here has to read the list and refuse such an id first, as NodeOps does.
      const deletedNodes = await deleteCustomNodes(
        run.resultCallback(nodeNameOf)
      );
      printMessage(`Deleted ${deletedNodes.length} custom nodes.`);
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting custom nodes');
    // what failed before the error that ended the run is still summarised
    run.finish();
    return false;
  }
}
