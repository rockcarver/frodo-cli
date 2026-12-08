import fs from 'fs';
import {
  frodo,
  FrodoError,
  type CustomNodeExportInterface,
  type CustomNodeExportOptions,
  type CustomNodeImportOptions,
  type CustomNodeSkeleton,
  type CustomNodeUsage,
  type InnerNodeRefSkeletonInterface,
  type NodeRefSkeletonInterface,
  type NodeSkeleton,
} from '@rockcarver/frodo-lib';
import { configManagerDeleteCustomNodes } from '../configManagerOps/FrConfigCustomNodesOps';
import c from '../utils/ColorTheme';
import { extractDataToFile, getExtractedData } from '../utils/Config';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  debugMessage,
  getTableRowsFromArray,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { refuseListedId } from '../utils/ListedId';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import { isScriptExtracted } from './ScriptOps';
import wordwrap from './utils/Wordwrap';

const {
  readCustomNode,
  readCustomNodes,
  getCustomNodeUsage,
  exportCustomNode,
  exportCustomNodes,
  importCustomNodes,
  deleteCustomNode: _deleteCustomNode,
  readNodeTypes,
  readNodeSchema,
} = frodo.authn.node;
const {
  getTypedFilename,
  saveToFile,
  saveJsonToFile,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;

const { stringify } = frodo.utils.json;

/**
 * Get a one-line description of the node
 * @param {NodeSkeleton} nodeObj node object to describe
 * @param {NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface} nodeRef node reference object
 * @returns {string} a one-line description
 */
export function getOneLineDescription(
  nodeObj: NodeSkeleton,
  nodeRef?: NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface
): string {
  const description = `[${c.heading(nodeObj._id)}] ${nodeObj._type._id}${
    nodeRef ? ' - ' + nodeRef?.displayName : ''
  }`;
  return description;
}

/**
 * Get a one-line description of the node in markdown
 * @param {NodeSkeleton} nodeObj node object to describe
 * @param {NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface} nodeRef node reference object
 * @returns {string} a one-line description in markdown
 */
export function getOneLineDescriptionMd(
  nodeObj: NodeSkeleton,
  nodeRef?: NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface
): string {
  const description = `${nodeObj._id} ${nodeObj._type._id}${
    nodeRef ? ' - ' + nodeRef?.displayName : ''
  }`;
  return description;
}

/**
 * Get markdown table header
 * @returns {string} markdown table header
 */
export function getTableHeaderMd(): string {
  let markdown = '';
  markdown += '| Display Name | Type | Id |\n';
  markdown += '| ------------ | ---- | -- |';
  return markdown;
}

/**
 * Get a table-row of the node in markdown
 * @param {NodeSkeleton} nodeObj node object to describe
 * @param {NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface} nodeRef node reference object
 * @returns {string} a table-row of the node in markdown
 */
export function getTableRowMd(
  nodeObj: NodeSkeleton,
  nodeRef?: NodeRefSkeletonInterface | InnerNodeRefSkeletonInterface
): string {
  const row = `| ${nodeRef ? nodeRef.displayName : ''} | ${
    nodeObj._type._id
  } | \`${nodeObj._id}\` |`;
  return row;
}

/**
 * List custom nodes
 * @param {boolean} [long=false] detailed list
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listCustomNodes(long: boolean = false): Promise<boolean> {
  try {
    const nodes = await readCustomNodes();
    if (long) {
      const table = createTable([
        'Display Name',
        'Id (<Service Name>-1)',
        'Journeys',
        'Instances',
        'Error Outcome',
        'Description',
      ]);
      for (const node of nodes) {
        const usage = await getCustomNodeUsage(node._id);
        let numJourneys = 0;
        let numInstances = 0;
        for (const realmJourneys of Object.values(usage)) {
          for (const journeyInstances of Object.values(realmJourneys)) {
            numJourneys += 1;
            numInstances += journeyInstances.length;
          }
        }
        table.push([
          wordwrap(node.displayName, 25, '  '),
          node._id,
          numJourneys ? c.positive(String(numJourneys)) : c.negative('0'),
          numInstances ? c.positive(String(numInstances)) : c.negative('0'),
          node.errorOutcome ? c.positive('enabled') : c.negative('disabled'),
          wordwrap(node.description, 30),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      nodes.forEach((node) => {
        printMessage(`${node.displayName}`, 'data');
      });
    }
    return true;
  } catch (error) {
    printError(error, `Error listing custom nodes`);
  }
  return false;
}

/**
 * Describe a custom node
 * @param {string} nodeId custom node id
 * @param {string} nodeName custom node name
 * @param {boolean} json output description as json. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeCustomNode(
  nodeId: string,
  nodeName: string,
  json = false
): Promise<boolean> {
  try {
    const node = (await readCustomNode(
      nodeId,
      nodeName
    )) as CustomNodeSkeleton & {
      locations: CustomNodeUsage;
    };
    node.locations = await getCustomNodeUsage(node._id);
    if (json) {
      printMessage(node, 'data');
      return true;
    }
    const nodeTable = createKeyValueTable();
    nodeTable.push([c.heading('Id'), node._id]);
    nodeTable.push([c.heading('Service Name'), node.serviceName]);
    nodeTable.push([c.heading('Display Name'), node.displayName]);
    nodeTable.push([c.heading('Description'), node.description]);
    getTableRowsFromArray(nodeTable, 'Inputs', node.inputs);
    getTableRowsFromArray(nodeTable, 'Outputs', node.outputs);
    const outcomes = node.outcomes;
    if (node.errorOutcome) outcomes.push('Script Error');
    getTableRowsFromArray(nodeTable, 'Outcomes', outcomes);
    getTableRowsFromArray(nodeTable, 'Tags', node.tags);
    getTableRowsFromArray(
      nodeTable,
      'Locations',
      buildTreeOutput(node.locations)
    );
    printMessage(nodeTable.toString(), 'data');
    printMessage('\nProperties', 'data');
    for (const [name, prop] of Object.entries(node.properties)) {
      const propTable = createKeyValueTable();
      propTable.push([c.heading('Name'), name]);
      propTable.push([c.heading('Title'), prop.title]);
      propTable.push([c.heading('Description'), prop.description]);
      propTable.push([
        c.heading('Required'),
        prop.required ? c.positive('true') : c.negative('false'),
      ]);
      propTable.push([c.heading('Type'), prop.type]);
      propTable.push([
        c.heading('Multivalued'),
        prop.multivalued ? c.positive('true') : c.negative('false'),
      ]);
      if (prop.defaultValue) {
        getTableRowsFromArray(
          propTable,
          'Default Value',
          stringify(prop.defaultValue).split('\n')
        );
      }
      if (prop.options) {
        getTableRowsFromArray(
          propTable,
          'Options',
          Object.entries(prop.options).map(([k, v]) => `${k} (${v})`)
        );
      }
      printMessage('\n' + propTable.toString(), 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * List available node types
 * @param {boolean} [long=false] include versions/tags/help for each type
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listNodeTypes(long: boolean = false): Promise<boolean> {
  try {
    const types = await readNodeTypes();
    if (long) {
      const table = createTable(['Name', 'Versions', 'Tags']);
      for (const type of types) {
        table.push([
          type.name,
          (type.versions || []).join(', '),
          (type.tags || type.metadata?.tags || []).join(', '),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      types.forEach((type) => {
        printMessage(type.name, 'data');
      });
    }
    return true;
  } catch (error) {
    printError(error, `Error listing node types`);
  }
  return false;
}

/**
 * Describe a node type's configurable-property schema — either a standard
 * node type (by nodeType) or a custom node (by nodeId or nodeName, resolved
 * the same way describeCustomNode resolves them). Exactly one of nodeType
 * or nodeId/nodeName must be provided.
 * @param {string} nodeType standard node type, e.g. PasswordCollectorNode
 * @param {string} nodeTypeVersion standard node type version
 * @param {string} nodeId custom node id or service name
 * @param {string} nodeName custom node display name
 * @param {boolean} json true to print the raw schema as JSON, false for a summary table
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeNodeType(
  nodeType: string,
  nodeTypeVersion: string,
  nodeId: string,
  nodeName: string,
  json = false
): Promise<boolean> {
  try {
    let properties: Record<string, any>;
    let label: string;
    if (nodeType) {
      const schema = await readNodeSchema(nodeType, nodeTypeVersion);
      properties = (schema as { properties?: Record<string, any> }).properties;
      label = nodeType;
    } else {
      const node = await readCustomNode(nodeId, nodeName);
      properties = node.properties;
      label = node.serviceName || node.displayName || node._id;
    }
    if (json) {
      printMessage({ properties }, 'data');
      return true;
    }
    printMessage(`\nSchema for node type ${label}`, 'data');
    if (!properties || Object.keys(properties).length === 0) {
      printMessage('This node type has no configurable properties.', 'data');
      return true;
    }
    for (const [name, prop] of Object.entries(properties)) {
      const propTable = createKeyValueTable();
      propTable.push([c.heading('Name'), name]);
      if (prop.title) propTable.push([c.heading('Title'), prop.title]);
      if (prop.description)
        propTable.push([c.heading('Description'), prop.description]);
      if (prop.type) propTable.push([c.heading('Type'), prop.type]);
      if (prop.required !== undefined)
        propTable.push([
          c.heading('Required'),
          prop.required ? c.positive('true') : c.negative('false'),
        ]);
      if (prop.multivalued !== undefined)
        propTable.push([
          c.heading('Multivalued'),
          prop.multivalued ? c.positive('true') : c.negative('false'),
        ]);
      if (prop.defaultValue !== undefined)
        getTableRowsFromArray(
          propTable,
          'Default Value',
          stringify(prop.defaultValue).split('\n')
        );
      if (prop.options) {
        getTableRowsFromArray(
          propTable,
          'Options',
          Object.entries(prop.options).map(([k, v]) => `${k} (${v})`)
        );
      }
      printMessage('\n' + propTable.toString(), 'data');
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export custom node to file
 * @param {string} nodeId custom node id
 * @param {string} nodeName custom node name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract extracts the scripts from the exports into separate files if true. Default: false
 * @param {CustomNodeExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportCustomNodeToFile(
  nodeId: string,
  nodeName: string,
  file: string,
  includeMeta: boolean = true,
  extract: boolean = false,
  options: CustomNodeExportOptions = {
    useStringArrays: true,
  }
): Promise<boolean> {
  const name = nodeName ? nodeName : nodeId;
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${name}...`
  );
  try {
    const exportData = await exportCustomNode(nodeId, nodeName, options);
    if (!file) {
      file = getTypedFilename(nodeName ? nodeName : nodeId, 'nodeTypes');
    }
    const filePath = getFilePath(file, true);
    if (
      extract &&
      !extractCustomNodeScriptsToFiles(
        exportData,
        undefined,
        undefined,
        !!nodeName
      )
    ) {
      // extractCustomNodeScriptsToFiles has printed its error
      stopProgressIndicator(
        indicatorId,
        `Error extracting the scripts of custom node ${name}`,
        'fail'
      );
      return false;
    }
    updateProgressIndicator(indicatorId, `Saving ${name} to ${filePath}...`);
    saveJsonToFile(exportData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported custom node ${name} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting custom node ${name} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all custom nodes to file
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {CustomNodeExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportCustomNodesToFile(
  file: string,
  includeMeta: boolean = true,
  options: CustomNodeExportOptions = {
    useStringArrays: true,
  }
): Promise<boolean> {
  try {
    const exportData = await exportCustomNodes(options);
    if (!file) {
      file = getTypedFilename(`allCustomNodes`, 'nodeTypes');
    }
    saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
    return true;
  } catch (error) {
    printError(error, `Error exporting custom nodes to file`);
  }
  return false;
}

/**
 * Export all custom nodes to separate files
 * Every custom node is exported to its own file even after another failed; one summary names the custom nodes
 * that could not be exported. A failure to read the custom nodes ends the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} extract extracts the scripts from the exports into separate files if true. Default: false
 * @param {CustomNodeExportOptions} options export options
 * @param {boolean} allowFailures true to report custom nodes that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportCustomNodesToFiles(
  includeMeta: boolean = true,
  extract: boolean = false,
  options: CustomNodeExportOptions = {
    useStringArrays: true,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'custom node', allowFailures });
  try {
    const exportData = await exportCustomNodes(options);
    for (const [nodeId, customNode] of Object.entries(exportData.nodeTypes)) {
      await run.run(customNode.displayName, () => {
        // extractCustomNodeScriptsToFiles has printed its error when it returns false
        if (extract && !extractCustomNodeScriptsToFiles(exportData, nodeId)) {
          return false;
        }
        saveToFile(
          'nodeTypes',
          customNode,
          '_id',
          getFilePath(
            getTypedFilename(customNode.displayName, 'nodeTypes'),
            true
          ),
          includeMeta
        );
      });
    }
    return run.finish();
  } catch (error) {
    // not an item failure: the custom nodes could not be read
    printError(error, `Error exporting custom nodes to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Imports the custom nodes of an import data set that match the id or name, printing every failure the library
 * reports. For the imports of one custom node: it is not multi-op, so a failure is returned, not summarised.
 * @param {string} nodeId custom node id
 * @param {string} nodeName custom node name
 * @param {CustomNodeExportInterface} importData the import data
 * @param {CustomNodeImportOptions} options import options
 * @returns {Promise<{ imported: number; failed: boolean }>} how many custom nodes were imported and whether one failed
 */
async function importMatchingCustomNodes(
  nodeId: string,
  nodeName: string,
  importData: CustomNodeExportInterface,
  options: CustomNodeImportOptions
): Promise<{ imported: number; failed: boolean }> {
  let failed = false;
  const imported = await importCustomNodes(
    nodeId,
    nodeName,
    importData,
    options,
    (error?: FrodoError) => {
      if (!error) return;
      failed = true;
      printError(error);
    }
  );
  return { imported: imported.length, failed };
}

/**
 * Import a custom node from file
 * @param {string} nodeId custom node id
 * @param {string} nodeName custom node name
 * @param {string} file import file name
 * @param {CustomNodeImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importCustomNodeFromFile(
  nodeId: string,
  nodeName: string,
  file: string,
  options: CustomNodeImportOptions = {
    reUuid: false,
    wait: false,
  }
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Reading custom node...'
    );
    const importData = getCustomNodeExportFromFile(getFilePath(file));
    updateProgressIndicator(indicatorId, 'Importing custom node...');
    const { imported, failed } = await importMatchingCustomNodes(
      nodeId,
      nodeName,
      importData,
      options
    );
    if (!failed && imported === 0) {
      // nothing in the file matched: that is not an import
      stopProgressIndicator(
        indicatorId,
        `Custom node ${nodeName ? nodeName : nodeId} not found in ${file}.`,
        'fail'
      );
      return false;
    }
    if (failed) {
      stopProgressIndicator(
        indicatorId,
        `Error importing custom node ${nodeName ? nodeName : nodeId}`,
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `Successfully imported custom node ${nodeName ? nodeName : nodeId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing custom node ${nodeName ? nodeName : nodeId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import custom nodes from file
 * The library reports every custom node to the result callback of an {@link OperationRun}: the custom nodes that can
 * be imported are imported, one summary names the ones that could not be. A file that cannot be read ends the command
 * whatever `--allow-failures` says.
 * @param {String} file file name
 * @param {CustomNodeImportOptions} options import options
 * @param {boolean} allowFailures true to report custom nodes that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importCustomNodesFromFile(
  file: string,
  options: CustomNodeImportOptions = {
    reUuid: false,
    wait: false,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'custom node', allowFailures });
  try {
    debugMessage(`importCustomNodesFromFile: start`);
    debugMessage(`importCustomNodesFromFile: importing ${file}`);
    const importData = getCustomNodeExportFromFile(getFilePath(file));
    await importCustomNodes(
      undefined,
      undefined,
      importData,
      options,
      run.resultCallback()
    );
    debugMessage(`importCustomNodesFromFile: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the file could not be read
    printError(error, `Error importing custom nodes from file`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import all custom nodes from separate files
 * A file that cannot be read is a failed file and the others are still imported. The library reports every custom
 * node to the result callback of one {@link OperationRun}; one summary names the files and custom nodes that failed.
 * No custom node file at all is not a failure.
 * @param {CustomNodeImportOptions} options import options
 * @param {boolean} allowFailures true to report custom nodes that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importCustomNodesFromFiles(
  options: CustomNodeImportOptions = {
    reUuid: false,
    wait: false,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'custom node', allowFailures });
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    const customNodeFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.nodetypes.json')
    );
    for (const file of customNodeFiles) {
      try {
        const importData = getCustomNodeExportFromFile(getFilePath(file));
        await importCustomNodes(
          undefined,
          undefined,
          importData,
          options,
          run.resultCallback()
        );
      } catch (error) {
        printError(error, `Error importing custom nodes from ${file}`);
        run.recordFailure(file, error);
      }
    }
    return run.finish();
  } catch (error) {
    // not an item failure: the working directory could not be read
    printError(error, `Error importing custom nodes from files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import first custom node from file
 * @param {string} file import file name
 * @param {CustomNodeImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstCustomNodeFromFile(
  file: string,
  options: CustomNodeImportOptions = {
    reUuid: false,
    wait: false,
  }
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Importing custom node...'
    );
    const importData = getCustomNodeExportFromFile(getFilePath(file));
    const ids = Object.keys(importData.nodeTypes);
    if (ids.length === 0)
      throw new FrodoError(`No custom nodes found in import data`);
    const firstNode = importData.nodeTypes[ids[0]];
    const { failed } = await importMatchingCustomNodes(
      firstNode._id,
      firstNode.displayName,
      importData,
      options
    );
    if (failed) {
      stopProgressIndicator(
        indicatorId,
        `Error importing custom node from ${file}`,
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `Imported custom node from ${file}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing custom node from ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Refuse a listed custom node whose id is not a plain name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md, an id selector is a plain name in every command),
 * before any request is sent for it: the id is put into the path of the delete as the tenant listed it.
 * @param {OperationRun} run the run that counts the failed item
 * @param {CustomNodeSkeleton} node the listed custom node
 * @returns {boolean} true when the node was refused (it is a failed item of the run and the caller skips it)
 */
function refuseListedNode(
  run: OperationRun,
  node: CustomNodeSkeleton
): boolean {
  return refuseListedId({
    run,
    subject: 'Custom node',
    listedId: node._id,
    label: `custom node ${printable(node.displayName)} (${printable(node._id)})`,
  });
}

/**
 * Delete custom node. A node that is named by its display name is looked up in the list of the custom nodes, as the library
 * does it, and deleted by the id that the tenant lists for it: that id is put into the path of the delete, so it is refused,
 * and no request is sent for it, when it is not a plain name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command). An id that was typed is checked before the command runs.
 * @param {string} nodeId custom node id
 * @param {string} nodeName custom node name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteCustomNode(
  nodeId: string,
  nodeName: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${nodeName ? nodeName : nodeId}...`
  );
  try {
    let id = nodeId;
    if (!id && nodeName) {
      let node: CustomNodeSkeleton;
      try {
        node = await readCustomNode(undefined, nodeName);
      } catch (error) {
        // the library words a lookup that fails as one step of the delete, and so does this
        throw new FrodoError(`Error deleting custom node ${nodeName}`, error);
      }
      const run = new OperationRun({ unit: 'custom node' });
      if (refuseListedNode(run, node)) {
        stopProgressIndicator(
          spinnerId,
          `Not deleted: ${printable(nodeName)}.`,
          'fail'
        );
        run.finish();
        return false;
      }
      id = node._id;
    }
    await _deleteCustomNode(id, nodeName);
    stopProgressIndicator(
      spinnerId,
      `Deleted ${nodeName ? nodeName : nodeId}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Delete custom nodes. The custom nodes are read first and deleted one by one, as the library deletes all of them: a
 * custom node whose id is not a plain name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md, an id selector is a plain name in every command) is refused and no request is sent for it, one that cannot
 * be deleted does not stop the others, and one summary names the ones that failed.
 * @param {boolean} allowFailures true to report custom nodes that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteCustomNodes(
  allowFailures = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting custom nodes...`
  );
  const run = new OperationRun({ unit: 'custom node', allowFailures });
  try {
    const report = run.resultCallback<CustomNodeSkeleton>();
    for (const node of await readCustomNodes()) {
      if (refuseListedNode(run, node)) continue;
      try {
        // the id decides which node is deleted; the name only goes into the message of the library's error, so it is
        // given with its control and format characters written out
        report(
          undefined,
          await _deleteCustomNode(node._id, printable(node.displayName))
        );
      } catch (error) {
        // as the library names the failed item of its own delete of all of them
        report(
          new FrodoError(
            `Error deleting custom node ${printable(node.displayName)}`,
            error
          )
        );
      }
    }
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some custom nodes could not be deleted.`
        : `Deleted custom nodes.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the custom nodes could not even be read
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Show which custom node a delete would delete, deleting nothing. The node is
 * read the way the delete reads it, so that the id gets the same rule (an id
 * that does not end in `-1` gets it) and a display name is matched the same
 * way: the preview names the node that the delete removes.
 * @param {string} nodeId custom node id or service name. Takes priority over the display name if both are given.
 * @param {string} nodeName custom node display name
 * @returns {Promise<boolean>} true if the node exists, false otherwise
 */
export async function previewCustomNodeDelete(
  nodeId: string,
  nodeName: string
): Promise<boolean> {
  try {
    const node = await readCustomNode(nodeId, nodeName);
    // a node that was looked up by its display name is deleted by the id that the tenant lists, so the plan refuses it
    // as the delete does
    if (!nodeId) {
      const run = new OperationRun({ unit: 'custom node' });
      if (refuseListedNode(run, node)) {
        run.finish();
        return false;
      }
    }
    printMessage(
      `Dry run: Deleting node with displayName ${printable(node.displayName)}`
    );
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Show the custom nodes that deleting all of them would delete, before the
 * question is asked, or as the dry run of the delete of all of them. Nothing is
 * deleted.
 * @returns {Promise<boolean>} false if the custom nodes cannot be read, true otherwise
 */
export async function printCustomNodesDeletePlan(): Promise<boolean> {
  return configManagerDeleteCustomNodes(undefined, true, false);
}

/**
 * Get a custom node export from json file.
 *
 * @param file The path to the custom node export file
 * @returns The custom node export
 */
export function getCustomNodeExportFromFile(
  file: string
): CustomNodeExportInterface {
  const exportData = JSON.parse(
    fs.readFileSync(file, 'utf8')
  ) as CustomNodeExportInterface;
  for (const node of Object.values(exportData.nodeTypes)) {
    if (!isScriptExtracted(node.script)) {
      continue;
    }
    const scriptRaw = getExtractedData(
      node.script as string,
      file.substring(0, file.lastIndexOf('/'))
    );
    node.script = scriptRaw.split('\n');
  }
  return exportData;
}

/**
 * Extracts scripts from a custom node export into separate files.
 * @param {CustomNodeExportInterface} exportData The script export
 * @param {string} nodeId The custom node id to extract a specific script from. If undefined, will extract scripts from all custom nodes.
 * @param {string} directory The directory within the base directory to save the script files
 * @param {boolean} useNameForFiles True to name files using custom node display names, false to use id's instead. Default: true
 * @returns {boolean} true if successful, false otherwise
 */
export function extractCustomNodeScriptsToFiles(
  exportData: CustomNodeExportInterface,
  nodeId?: string,
  directory?: string,
  useNameForFiles: boolean = true
): boolean {
  try {
    const nodes = nodeId
      ? [exportData.nodeTypes[nodeId]]
      : Object.values(exportData.nodeTypes);
    for (const node of nodes) {
      const scriptFileName = getTypedFilename(
        useNameForFiles ? node.displayName : node.serviceName,
        'nodeTypes',
        'js'
      );
      const scriptText = Array.isArray(node.script)
        ? node.script.join('\n')
        : node.script;
      node.script = extractDataToFile(scriptText, scriptFileName, directory);
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Helper that builds an array of lines to print a tree to the console
 */
function buildTreeOutput(
  data: string | object,
  prefix = '',
  isFirst = true
): string[] {
  if (typeof data !== 'object' || data === null) return [prefix + String(data)];
  if (
    Array.isArray(data) &&
    data.every((v) => typeof v !== 'object' || v === null)
  ) {
    return Object.values(data).map((v, i, arr) => {
      const isLast = i === arr.length - 1;
      return prefix + (isLast ? '└── ' : '├── ') + String(v);
    });
  }
  return Object.entries(data).flatMap(([k, v], i, arr) => {
    const isLast = i === arr.length - 1;
    return [
      ...[isFirst ? k : prefix + (isLast ? '└── ' : '├── ') + k],
      ...buildTreeOutput(
        v,
        isFirst ? '' : prefix + (isLast ? '    ' : '│   '),
        false
      ),
    ];
  });
}
