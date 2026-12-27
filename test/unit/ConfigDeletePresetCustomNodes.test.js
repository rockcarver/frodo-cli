import { beforeEach, describe, expect, jest, test } from '@jest/globals';

/**
 * A custom node is kept by a preset by its id or by its display name. The delete of all custom nodes, which the run and
 * the plan of `frodo config delete` use, asks with both.
 */
const readCustomNodes = jest.fn();
const deleteCustomNode = jest.fn();

/** A function that is a spy and, for any property read, another such function. */
function deepStub(own = {}) {
  const children = new Map(Object.entries(own));
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: deepStub({
    authn: deepStub({
      node: deepStub({ readCustomNodes, deleteCustomNode }),
    }),
  }),
  state: deepStub(),
  FrodoError: class extends Error {},
}));

// nothing is drawn: only the requests are looked at
jest.unstable_mockModule('../../src/utils/terminal/Console.ts', () =>
  Object.fromEntries(
    [
      'buildConditionFilterTreeOutput',
      'cleanupProgressIndicators',
      'createKeyValueTable',
      'createObjectTable',
      'createProgressIndicator',
      'createTable',
      'curlirizeMessage',
      'debugMessage',
      'documentWidth',
      'errorMessage',
      'failSpinner',
      'getTableRowsFromArray',
      'infoMessage',
      'printDocument',
      'printError',
      'printMessage',
      'setDebugScrub',
      'showSpinner',
      'stopProgressIndicator',
      'succeedSpinner',
      'successMessage',
      'updateProgressIndicator',
      'verboseMessage',
      'warnMessage',
      'warnSpinner',
    ].map((name) => [name, jest.fn()])
  )
);

const { deleteCustomNodes } = await import('../../src/ops/NodeOps.ts');

const keepByName = (id, name) =>
  name === 'Keep Me' ? 'kept by the preset' : undefined;

describe('a custom node kept by its display name', () => {
  beforeEach(() => {
    readCustomNodes.mockReset().mockResolvedValue([
      { _id: 'node-1', displayName: 'Keep Me' },
      { _id: 'node-2', displayName: 'Gone' },
    ]);
    deleteCustomNode.mockReset().mockResolvedValue({ displayName: 'Gone' });
  });

  test('stays, and the other one is deleted', async () => {
    await expect(deleteCustomNodes(false, keepByName)).resolves.toBe(true);
    expect(deleteCustomNode.mock.calls.map(([id]) => id)).toEqual(['node-2']);
  });

  test('without a keep both are deleted', async () => {
    await deleteCustomNodes(false);
    expect(deleteCustomNode.mock.calls.map(([id]) => id)).toEqual([
      'node-1',
      'node-2',
    ]);
  });
});
