import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

/**
 * The label of an orphaned node that `frodo journey prune` could not delete (the library returns those nodes, and the
 * summary of the failed items names each one): the node id and the id of its type are written out, as every other name in
 * a message is. A zero width joiner is part of a plain name, so such an id is deleted and, when the tenant refuses it,
 * named; a text direction control is no part of an id, but the type id is what the tenant lists and is shown as it comes. A
 * raw character of either of them would reorder or hide what the terminal shows. The test file of the command itself
 * (`JourneyDescribePruneFailures.test.js`) holds the other rules of the command.
 *
 * The real import graph of the ops module pulls in all of frodo-lib, whose bundled ESM cannot load under jest's ESM runtime,
 * so the library is a deep stub and every relative import of the module under test is a set of spies (OperationRun and the
 * modules it needs stay real).
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = originalErrors;
  }
}
const frodo = deepStub();
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state: deepStub(),
  FrodoError,
}));

const FILE = 'src/ops/JourneyOps.ts';

// every relative import of the module under test becomes spies, except the run tracker, the module that reads causes and the
// rule of a plain name that refuses an id
const mocked = new Map();
{
  const source = fs.readFileSync(path.resolve(root, FILE), 'utf8');
  const importer = path.dirname(path.resolve(root, FILE));
  for (const [, clause, from] of source.matchAll(
    /^import (?!type )([^;]*?) from '(\.[^']+)';/gms
  )) {
    const target = path.resolve(importer, from).replace(/\.(js|ts)$/, '');
    if (
      target.endsWith('/utils/OperationRun') ||
      target.endsWith('/utils/operation/DeletePreview') ||
      target.endsWith('/utils/advice/ErrorCause') ||
      target.endsWith('/utils/ListedId') ||
      target.endsWith('/utils/PlainName')
    )
      continue;
    const names = mocked.get(target) ?? new Set();
    const named = clause.match(/\{([^}]*)\}/s)?.[1] ?? '';
    for (const part of named.split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0];
      if (name && !part.trim().startsWith('type ')) names.add(name);
    }
    if (/^[A-Za-z_$][\w$]*\s*(,|$)/.test(clause.trim())) names.add('default');
    mocked.set(target, names);
  }
}
// the real OperationRun prints through these
const consoleTarget = path.resolve(root, 'src/utils/terminal/Console');
mocked.set(
  consoleTarget,
  new Set([...(mocked.get(consoleTarget) ?? []), 'printError', 'printMessage'])
);
const spies = new Map();
for (const [target, names] of mocked) {
  const exports = {};
  for (const name of names) exports[name] = jest.fn();
  spies.set(target, exports);
  jest.unstable_mockModule(target, () => exports);
}
const { printMessage } = spies.get(consoleTarget);

const { pruneOrphanedNodes } = await import(path.resolve(root, FILE));
const { findOrphanedNodes, removeOrphanedNodes } = frodo.authn.node;

const summary = () => printMessage.mock.calls.map(([text]) => text).join('\n');
const node = (id, type = 'ScriptedDecisionNode') => ({
  _id: id,
  _type: { _id: type },
});

describe('the label of a node that journey prune could not delete', () => {
  const ask = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    ask.mockReset().mockResolvedValue(true);
  });

  test('writes out a joiner of the node id and a text direction control of the type id', async () => {
    const joined = node('a‍b', 'Type‮name');
    findOrphanedNodes.mockReset().mockResolvedValue([joined, node('n2')]);
    removeOrphanedNodes.mockReset().mockResolvedValue([joined]);

    expect(await pruneOrphanedNodes(ask)).toBe(false);

    expect(summary()).toContain('1 of 2 nodes failed:');
    expect(summary()).toContain(
      '  - orphaned node a\\u200db (Type\\u202ename)'
    );
    expect(summary()).not.toMatch(/[‍‮]/);
  });

  test('a plain id is named as it is', async () => {
    const plain = node('n1');
    findOrphanedNodes.mockReset().mockResolvedValue([plain, node('n2')]);
    removeOrphanedNodes.mockReset().mockResolvedValue([plain]);

    expect(await pruneOrphanedNodes(ask)).toBe(false);

    expect(summary()).toContain('  - orphaned node n1 (ScriptedDecisionNode)');
  });
});
