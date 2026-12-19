import { jest } from '@jest/globals';

/**
 * `node delete -d` against a mocked facade (the fake tenant has no custom node
 * route): the dry run names the node that the real delete removes. The
 * library gives an id that does not end in `-1` that ending, for the read and
 * for the delete (`getCustomNodeId`), and the delete by display name reads the
 * list and deletes the node it finds; a preview that matched `_id` exactly
 * would call `-i ExampleNode` not found while the delete removes
 * `ExampleNode-1`. The mocked facade has that rule once, in the one function
 * that both the read and the delete use, so that the proof is that the preview
 * and the delete ask the facade the same question.
 */
const calls = [];
const nodes = [
  { _id: 'ExampleNode-1', displayName: 'Example Node' },
  { _id: 'OtherNode-1', displayName: 'Other Node' },
];
const idOf = (nodeId) =>
  !nodeId || nodeId.endsWith('-1') ? nodeId : `${nodeId}-1`;
const find = (nodeId, nodeName) => {
  const id = idOf(nodeId);
  const node = id
    ? nodes.find((n) => n._id === id)
    : nodes.find((n) => n.displayName === nodeName);
  if (!node) throw new Error(`Custom node '${nodeName || nodeId}' not found`);
  return node;
};
const asFunction = () => () => undefined;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class extends Error {},
  state: {},
  frodo: {
    utils: {
      constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' },
      getTypedFilename: asFunction(),
      saveToFile: asFunction(),
      saveJsonToFile: asFunction(),
      getFilePath: asFunction(),
      getWorkingDirectory: asFunction(),
      json: { stringify: asFunction() },
    },
    authn: {
      node: {
        readCustomNode: async (nodeId, nodeName) => {
          calls.push(`read ${nodeId ?? ''}|${nodeName ?? ''}`);
          return find(nodeId, nodeName);
        },
        readCustomNodes: async () => {
          calls.push('read all');
          return nodes;
        },
        deleteCustomNode: async (nodeId, nodeName) => {
          const node = find(nodeId, nodeName);
          calls.push(`delete ${node._id}`);
          return node;
        },
        deleteCustomNodes: async () => {
          for (const node of nodes) calls.push(`delete ${node._id}`);
          return nodes;
        },
      },
    },
  },
}));

const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
const realConsole = await import('../../src/utils/terminal/Console.ts');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...realConsole,
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({ msg: `${message ?? ''} ${error.message}`, type: 'error' }),
  verboseMessage: () => {},
  createProgressIndicator: () => 'indicator',
  updateProgressIndicator: () => {},
  stopProgressIndicator: () => {},
}));
jest.unstable_mockModule('../../src/ops/ScriptOps', () => ({
  isScriptExtracted: () => false,
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractDataToFile: asFunction(),
  getExtractedData: asFunction(),
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  csvEscape: (value) => value,
  fileFilter: asFunction(),
}));

const {
  previewCustomNodeDelete,
  printCustomNodesDeletePlan,
  deleteCustomNode,
} = await import('../../src/ops/NodeOps.ts');

beforeEach(() => {
  calls.length = 0;
  printed.length = 0;
});

const messages = () => printed.map((entry) => entry.msg).join('\n');
const deletes = () => calls.filter((call) => call.startsWith('delete '));

describe.each([
  ['an id without the ending', 'ExampleNode', undefined],
  ['an id with the ending', 'ExampleNode-1', undefined],
  ['a display name', undefined, 'Example Node'],
])('%s', (_name, nodeId, nodeName) => {
  it('is previewed as the node that the delete removes', async () => {
    expect(await previewCustomNodeDelete(nodeId, nodeName)).toBe(true);
    expect(messages()).toContain(
      'Dry run: Deleting node with displayName Example Node'
    );
    expect(messages()).not.toContain('Other Node');
    expect(deletes()).toEqual([]);

    calls.length = 0;
    expect(await deleteCustomNode(nodeId, nodeName)).toBe(true);
    expect(deletes()).toEqual(['delete ExampleNode-1']);
  });
});

describe('a node that is not there', () => {
  it.each([
    ['an id', 'Missing', undefined],
    ['a display name', undefined, 'Missing Node'],
  ])(
    'fails the preview for %s and deletes none',
    async (_name, nodeId, nodeName) => {
      expect(await previewCustomNodeDelete(nodeId, nodeName)).toBe(false);
      expect(messages()).toContain('not found');
      expect(deletes()).toEqual([]);
    }
  );
});

describe('printCustomNodesDeletePlan', () => {
  it('names every custom node, reads the list and deletes none', async () => {
    expect(await printCustomNodesDeletePlan()).toBe(true);
    expect(messages()).toContain('Example Node');
    expect(messages()).toContain('Other Node');
    expect(deletes()).toEqual([]);
  });
});
