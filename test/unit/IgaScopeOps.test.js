import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { getTypedFilename as libTypedFilename } from '../utils/LibFilenames.js';

/**
 * The ops of the `frodo iga scope` commands (src/ops/cloud/iga/IgaScopeOps.ts):
 * what the terminal side does with what the library returns, with the library
 * and the console as spies. The library does the work and is tested there; here
 * are the decisions of the CLI: a run that could not do what was asked fails
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
 * and the ops function leaves the exit code to its caller
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md).
 *
 * The real import graph of the ops module pulls in all of frodo-lib, whose
 * bundled ESM cannot load under jest's ESM runtime, so the library is a stub
 * (the facade functions are spies) and the console is a set of spies. The run
 * tracker (OperationRun) is the real one.
 */

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = originalErrors;
  }
}

const scope = {
  importScopes: jest.fn(),
  readScope: jest.fn(),
  readScopeByName: jest.fn(),
  readScopes: jest.fn(),
  exportScope: jest.fn(),
  exportScopeByName: jest.fn(),
  exportScopes: jest.fn(),
  deleteScope: jest.fn(),
  deleteScopeByName: jest.fn(),
  deleteScopes: jest.fn(),
};
const utils = {
  getTypedFilename: jest.fn((name, type) => `${name}.${type}.json`),
  saveToFile: jest.fn(),
  saveJsonToFile: jest.fn(),
  getFilePath: jest.fn((file) => file),
  getWorkingDirectory: jest.fn(),
  readJsonFile: jest.fn(),
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { utils, cloud: { iga: { scope } } },
  FrodoError,
  state: {},
}));

const printMessage = jest.fn();
const printError = jest.fn();
/** The tables that the ops function made: each one holds the rows pushed to it. */
const tables = [];
const makeTable = () => {
  const table = { rows: [], push: (row) => table.rows.push(row) };
  table.toString = () => table.rows.map((row) => row.join(' | ')).join('\n');
  tables.push(table);
  return table;
};
const createProgressIndicator = jest.fn(() => 'indicator');
const stopProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  buildConditionFilterTreeOutput: jest.fn(),
  createKeyValueTable: jest.fn(makeTable),
  createProgressIndicator,
  createTable: jest.fn(makeTable),
  getTableRowsFromArray: jest.fn(),
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));

const ops = await import('../../src/ops/cloud/iga/IgaScopeOps.ts');

const A = { id: 'a-id', name: 'Alpha Scope' };
const B = { id: 'b-id', name: 'Beta Scope' };
const FILE = { scope: { [A.id]: A, [B.id]: B } };

/** The errors that were printed, as their messages. */
const printedErrors = () =>
  printError.mock.calls.map(([error]) => String(error?.message ?? error));
/** The last message of the progress indicator. */
const stopped = () => stopProgressIndicator.mock.calls.at(-1);
/** True if the run said it had imported something. */
const succeeded = () =>
  stopProgressIndicator.mock.calls.some(([, text]) =>
    String(text).startsWith('Successfully imported')
  );

let exitCodeBefore;
beforeEach(() => {
  jest.clearAllMocks();
  tables.length = 0;
  exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  utils.readJsonFile.mockReturnValue(FILE);
  scope.importScopes.mockResolvedValue([A]);
});
afterEach(() => {
  // the ops functions leave the exit code to the command
  // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md)
  expect(process.exitCode).toBeUndefined();
  process.exitCode = exitCodeBefore;
});

describe('import of one scope by id or name (-i, -n)', () => {
  test('succeeds when the file holds the scope', async () => {
    expect(await ops.importScopeFromFile('scopes.json', A.id)).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledWith(FILE, A.id, undefined);
    expect(stopped()).toEqual([
      'indicator',
      `Successfully imported scope ${A.id}.`,
      'success',
    ]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('succeeds when the tenant has the scope already: the library then skips it and returns nothing', async () => {
    scope.importScopes.mockResolvedValue([]);

    expect(await ops.importScopeFromFile('scopes.json', undefined, B.name)).toBe(
      true
    );

    expect(scope.importScopes).toHaveBeenCalledWith(FILE, undefined, B.name);
    expect(printError).not.toHaveBeenCalled();
    expect(succeeded()).toBe(true);
  });

  test('fails and names the id when the file holds no such scope, and imports nothing', async () => {
    expect(await ops.importScopeFromFile('scopes.json', 'a-missing-id')).toBe(
      false
    );

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toHaveLength(1);
    expect(printedErrors()[0]).toContain('No scope with the id a-missing-id');
    expect(printedErrors()[0]).toContain('scopes.json');
    expect(stopped()[2]).toBe('fail');
    expect(succeeded()).toBe(false);
  });

  test('fails and names the name when the file holds no such scope, and imports nothing', async () => {
    expect(
      await ops.importScopeFromFile('scopes.json', undefined, 'No Such Scope')
    ).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toHaveLength(1);
    expect(printedErrors()[0]).toContain('No scope named No Such Scope');
    expect(stopped()[2]).toBe('fail');
    expect(succeeded()).toBe(false);
  });

  test('refuses a name that the file holds twice, names it and the count, and imports nothing', async () => {
    const twin = { id: 'twin-id', name: A.name };
    utils.readJsonFile.mockReturnValue({
      scope: { [A.id]: A, [twin.id]: twin, [B.id]: B },
    });

    expect(await ops.importScopeFromFile('scopes.json', undefined, A.name)).toBe(
      false
    );

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toHaveLength(1);
    expect(printedErrors()[0]).toContain(`2 scopes named ${A.name}`);
    expect(printedErrors()[0]).toContain('scopes.json');
    // a name is told apart by the id, or all of them are imported
    expect(printedErrors()[0]).toContain('(-i)');
    expect(printedErrors()[0]).toContain('with -a');
    expect(printedErrors()[0]).not.toContain('fix the file');
    expect(stopped()[2]).toBe('fail');
    expect(succeeded()).toBe(false);
  });

  test('imports the one of two scopes of the same name that the id names', async () => {
    const twin = { id: 'twin-id', name: A.name };
    const data = { scope: { [A.id]: A, [twin.id]: twin } };
    utils.readJsonFile.mockReturnValue(data);

    expect(
      await ops.importScopeFromFile('scopes.json', twin.id, twin.name)
    ).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledWith(data, twin.id, twin.name);
  });

  test('refuses an id that the file holds twice', async () => {
    utils.readJsonFile.mockReturnValue({
      scope: { one: { ...A }, two: { ...A } },
    });

    expect(await ops.importScopeFromFile('scopes.json', A.id)).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()[0]).toContain(`2 scopes with the id ${A.id}`);
    // the remedy is to fix the file: -i is what was just given
    expect(printedErrors()[0]).toContain('fix the file');
    expect(printedErrors()[0]).not.toContain('(-i)');
    expect(printedErrors()[0]).not.toContain('with -a');
  });

  test('a name of another scope than the id names is no match', async () => {
    expect(await ops.importScopeFromFile('scopes.json', A.id, B.name)).toBe(
      false
    );

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()[0]).toContain(`with the id ${A.id}`);
  });

  test('fails when the library fails', async () => {
    scope.importScopes.mockRejectedValue(new FrodoError('Error importing'));

    expect(await ops.importScopeFromFile('scopes.json', A.id)).toBe(false);

    expect(printedErrors()).toEqual(['Error importing']);
    expect(stopped()[2]).toBe('fail');
  });
});

describe('import of the first scope of a file (-f alone)', () => {
  test('imports the first scope of the file', async () => {
    expect(await ops.importFirstScopeFromFile('scopes.json')).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledWith(FILE, A.id);
    expect(stopped()[2]).toBe('success');
    expect(stopped()[1]).toContain(A.name);
  });

  test('imports the scope by the id the entry holds when its key is another', async () => {
    const data = { scope: { 'another-key': A } };
    utils.readJsonFile.mockReturnValue(data);

    expect(await ops.importFirstScopeFromFile('scopes.json')).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledWith(data, A.id);
  });

  test('fails, and imports nothing, when the first scope has no id (the library would import all of them)', async () => {
    utils.readJsonFile.mockReturnValue({ scope: { x: { name: 'No Id' } } });

    expect(await ops.importFirstScopeFromFile('scopes.json')).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()[0]).toContain('has no id');
    expect(stopped()[2]).toBe('fail');
  });

  test('fails for a file without scopes, and imports nothing', async () => {
    utils.readJsonFile.mockReturnValue({ scope: {} });

    expect(await ops.importFirstScopeFromFile('scopes.json')).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['No scopes found in import data']);
  });
});

describe('delete of one scope (-i, -n)', () => {
  test('deletes by id with the id, and by name with the name', async () => {
    scope.deleteScope.mockResolvedValue(A);
    scope.deleteScopeByName.mockResolvedValue(B);

    expect(await ops.deleteScope(A.id)).toBe(true);
    expect(scope.deleteScope).toHaveBeenCalledWith(A.id);
    expect(scope.deleteScopeByName).not.toHaveBeenCalled();

    jest.clearAllMocks();
    expect(await ops.deleteScope(undefined, B.name)).toBe(true);
    expect(scope.deleteScopeByName).toHaveBeenCalledWith(B.name);
    expect(scope.deleteScope).not.toHaveBeenCalled();
  });

  test('fails and says why when the library cannot delete it', async () => {
    scope.deleteScope.mockRejectedValue(new FrodoError('Error deleting scope'));

    expect(await ops.deleteScope(A.id)).toBe(false);

    expect(printedErrors()).toEqual(['Error deleting scope']);
    expect(stopped()[2]).toBe('fail');
  });
});

describe('the preview of a delete (-d)', () => {
  test('prints every scope that a delete of all of them would remove, and deletes nothing', async () => {
    scope.readScopes.mockResolvedValue([A, B]);

    expect(await ops.printScopePlan()).toBe(true);

    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'The following scopes would be deleted:',
      `  ${A.id}  ${A.name}`,
      `  ${B.id}  ${B.name}`,
    ]);
    expect(scope.deleteScope).not.toHaveBeenCalled();
    expect(scope.deleteScopes).not.toHaveBeenCalled();
  });

  test('says so when there are no scopes, and succeeds', async () => {
    scope.readScopes.mockResolvedValue([]);

    expect(await ops.printScopePlan()).toBe(true);

    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'No scopes found.',
    ]);
  });

  test('fails when the scopes cannot be read', async () => {
    scope.readScopes.mockRejectedValue(new FrodoError('read failed'));

    expect(await ops.printScopePlan()).toBe(false);

    expect(printedErrors()).toEqual(['read failed']);
  });

  test('deleteScopes with the dry run prints the plan and never deletes', async () => {
    scope.readScopes.mockResolvedValue([A, B]);

    expect(await ops.deleteScopes(false, true)).toBe(true);

    expect(scope.readScopes).toHaveBeenCalledTimes(1);
    expect(scope.deleteScopes).not.toHaveBeenCalled();
    expect(printMessage.mock.calls[0][0]).toBe(
      'The following scopes would be deleted:'
    );
  });

  test('previews one scope by id or by name, reading it and deleting nothing', async () => {
    scope.readScope.mockResolvedValue(A);
    scope.readScopeByName.mockResolvedValue(B);

    expect(await ops.previewScopeDelete(A.id)).toBe(true);
    expect(await ops.previewScopeDelete(undefined, B.name)).toBe(true);

    expect(scope.readScope).toHaveBeenCalledWith(A.id);
    expect(scope.readScopeByName).toHaveBeenCalledWith(B.name);
    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'The following scope would be deleted:',
      `  ${A.id}  ${A.name}`,
      'The following scope would be deleted:',
      `  ${B.id}  ${B.name}`,
    ]);
    expect(scope.deleteScope).not.toHaveBeenCalled();
    expect(scope.deleteScopeByName).not.toHaveBeenCalled();
  });

  test('a scope that is not there fails the preview, as it fails the delete', async () => {
    scope.readScope.mockRejectedValue(new FrodoError('Scope not found'));

    expect(await ops.previewScopeDelete('nope')).toBe(false);

    expect(printedErrors()).toEqual(['Scope not found']);
    expect(printMessage).not.toHaveBeenCalled();
  });
});

describe('export of all scopes to separate files (-A)', () => {
  test('names each file after the name of its scope (scope names are unique)', async () => {
    scope.exportScopes.mockResolvedValue({
      scope: { [A.id]: A, [B.id]: B },
    });

    expect(await ops.exportScopesToFiles(true, false)).toBe(true);

    expect(utils.saveToFile.mock.calls.map(([, , , file]) => file)).toEqual([
      `${A.name}.scope.json`,
      `${B.name}.scope.json`,
    ]);
    expect(utils.getTypedFilename.mock.calls.map(([name]) => name)).toEqual([
      A.name,
      B.name,
    ]);
    // the scope itself is what is saved, with its id as the identifier
    expect(utils.saveToFile.mock.calls[1].slice(0, 3)).toEqual([
      'scope',
      B,
      'id',
    ]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('a file that cannot be written is named in one summary, the other files are still saved, and it fails', async () => {
    scope.exportScopes.mockResolvedValue(FILE);
    utils.saveToFile.mockImplementationOnce(() => {
      throw new FrodoError('Cannot write the file');
    });

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    // both scopes were attempted, the second one was saved
    expect(utils.saveToFile).toHaveBeenCalledTimes(2);
    expect(printError).toHaveBeenCalledTimes(1);
    expect(summary()).toBe(
      `1 of 2 scopes failed:\n  - ${A.name}: Cannot write the file`
    );
    expect(printMessage.mock.calls[0][1]).toBe('error');
  });

  test('--allow-failures keeps it successful when a file cannot be written', async () => {
    scope.exportScopes.mockResolvedValue(FILE);
    utils.saveToFile.mockImplementationOnce(() => {
      throw new FrodoError('Cannot write the file');
    });

    expect(await ops.exportScopesToFiles(true, true)).toBe(true);

    expect(utils.saveToFile).toHaveBeenCalledTimes(2);
    expect(printMessage.mock.calls[0][1]).toBe('warn');
    expect(summary()).toContain('1 of 2 scopes failed');
  });

  test('fails whatever --allow-failures says when the scopes cannot be read', async () => {
    scope.exportScopes.mockRejectedValue(new FrodoError('Cannot read'));

    expect(await ops.exportScopesToFiles(true, true)).toBe(false);

    expect(utils.saveToFile).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['Cannot read']);
  });
});

/** A failed item, as the library reports it to the result callback. */
const failure = (message, cause) =>
  new FrodoError(message, [new Error(cause)]);
/** The summary of the failed items, which is the one message printed. */
const summary = () => printMessage.mock.calls.map(([text]) => text).join('\n');

describe('export -A of two scopes whose names give one file name', () => {
  // the file name is what the library makes of the name (it drops `/` and `\`, turns a blank into `-`),
  // so two different names can be one file
  const named = (...names) => ({
    scope: Object.fromEntries(
      names.map((name, i) => [`id-${i + 1}`, { id: `id-${i + 1}`, name }])
    ),
  });
  const written = () =>
    utils.saveToFile.mock.calls.map(([, item, , file]) => [item.name, file]);

  beforeEach(() => {
    utils.getTypedFilename.mockImplementation(libTypedFilename);
  });
  afterEach(() => {
    utils.getTypedFilename.mockImplementation(
      (name, type) => `${name}.${type}.json`
    );
  });

  test('the later scope is not written, fails and names both, the others are written, and the run fails', async () => {
    scope.exportScopes.mockResolvedValue(
      named(
        '../../evil',
        'a/b',
        '..\\..\\x',
        'Zion Operators',
        'Zion-Operators'
      )
    );

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    // four files, none outside the folder, and the second `Zion-Operators.scope.json` is never written
    expect(written()).toEqual([
      ['../../evil', '....evil.scope.json'],
      ['a/b', 'ab.scope.json'],
      ['..\\..\\x', '....x.scope.json'],
      ['Zion Operators', 'Zion-Operators.scope.json'],
    ]);
    const message =
      'not exported: its file Zion-Operators.scope.json is already taken by the scope Zion Operators';
    expect(summary()).toBe(
      `Scope Zion-Operators ${message}\n` +
        `1 of 5 scopes failed:\n  - Zion-Operators: ${message}`
    );
    expect(printMessage.mock.calls.map(([, level]) => level)).toEqual([
      'error',
      'error',
    ]);
  });

  test('two names that differ only in case are one file on a file system that ignores case: the later one fails and says so', async () => {
    scope.exportScopes.mockResolvedValue(named('Test', 'Other', 'test'));

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    expect(written()).toEqual([
      ['Test', 'Test.scope.json'],
      ['Other', 'Other.scope.json'],
    ]);
    expect(summary()).toContain(
      '1 of 3 scopes failed:\n  - test: not exported: its file test.scope.json is already taken by the scope Test (Test.scope.json, the same file on a file system that ignores case)'
    );
  });

  test('every later scope of one file names the one that was written, not the one before it', async () => {
    scope.exportScopes.mockResolvedValue(named('X y', 'X-y', 'x-y'));

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    expect(written()).toEqual([['X y', 'X-y.scope.json']]);
    expect(summary()).toContain(
      '2 of 3 scopes failed:\n' +
        '  - X-y: not exported: its file X-y.scope.json is already taken by the scope X y\n' +
        '  - x-y: not exported: its file x-y.scope.json is already taken by the scope X y (X-y.scope.json, the same file on a file system that ignores case)'
    );
  });

  test('names that give different files change nothing: every scope is written, nothing is printed and it succeeds', async () => {
    scope.exportScopes.mockResolvedValue(
      named('Zion Operators', 'Zion Operator', '../x', 'Alpha')
    );

    expect(await ops.exportScopesToFiles(true, false)).toBe(true);

    expect(written()).toEqual([
      ['Zion Operators', 'Zion-Operators.scope.json'],
      ['Zion Operator', 'Zion-Operator.scope.json'],
      ['../x', '..x.scope.json'],
      ['Alpha', 'Alpha.scope.json'],
    ]);
    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  test('--allow-failures keeps its meaning: the later scope is still not written, the summary warns and the run succeeds', async () => {
    scope.exportScopes.mockResolvedValue(
      named('Zion Operators', 'Zion-Operators')
    );

    expect(await ops.exportScopesToFiles(true, true)).toBe(true);

    expect(written()).toEqual([
      ['Zion Operators', 'Zion-Operators.scope.json'],
    ]);
    expect(printMessage.mock.calls.map(([, level]) => level)).toEqual([
      'error',
      'warn',
    ]);
    expect(summary()).toContain('1 of 2 scopes failed');
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('a scope whose file could not be written does not take the file name: a later scope of it is written', async () => {
    scope.exportScopes.mockResolvedValue(
      named('Zion Operators', 'Zion-Operators')
    );
    utils.saveToFile.mockImplementationOnce(() => {
      throw new FrodoError('Cannot write the file');
    });

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    expect(written()).toEqual([
      ['Zion Operators', 'Zion-Operators.scope.json'],
      ['Zion-Operators', 'Zion-Operators.scope.json'],
    ]);
    expect(summary()).toBe(
      '1 of 2 scopes failed:\n  - Zion Operators: Cannot write the file'
    );
  });

  test('the scope that is written does not depend on the order in which the tenant lists the scopes: they are taken by id', async () => {
    // the ids and the names are in opposite orders for the two pairs that clash, so that the order of the ids
    // and the order of the names would not write the same scope
    const tenant = [
      { id: 'id-4', name: 'Test' },
      { id: 'id-2', name: 'Zion Operators' },
      { id: 'id-5', name: 'Alpha' },
      { id: 'id-1', name: 'Zion-Operators' },
      { id: 'id-3', name: 'test' },
    ];
    const listed = (order) => ({
      scope: Object.fromEntries(order.map((item) => [item.id, item])),
    });
    const run = async (order) => {
      jest.clearAllMocks();
      scope.exportScopes.mockResolvedValue(listed(order));
      const ok = await ops.exportScopesToFiles(true, false);
      return { ok, files: written(), text: summary() };
    };

    const asListed = await run(tenant);
    const reversed = await run([...tenant].reverse());
    const sorted = await run(
      [...tenant].sort((a, b) => a.id.localeCompare(b.id))
    );

    // the scope with the lower id keeps the file name, and the later one fails and names it
    expect(asListed.ok).toBe(false);
    expect(asListed.files).toEqual([
      ['Zion-Operators', 'Zion-Operators.scope.json'],
      ['test', 'test.scope.json'],
      ['Alpha', 'Alpha.scope.json'],
    ]);
    expect(asListed.text).toContain(
      '2 of 5 scopes failed:\n' +
        '  - Zion Operators: not exported: its file Zion-Operators.scope.json is already taken by the scope Zion-Operators\n' +
        '  - Test: not exported: its file Test.scope.json is already taken by the scope test (test.scope.json, the same file on a file system that ignores case)'
    );
    // the same files and the same failed items for every order of the listing
    expect(reversed).toEqual(asListed);
    expect(sorted).toEqual(asListed);
  });

  test('a control character, a newline or an ANSI escape in a scope name is written out in the message and in the summary, not sent to the terminal', async () => {
    // the file name drops the escape and the bracket, the newline becomes a dash, the override of the text direction goes
    scope.exportScopes.mockResolvedValue(
      named(
        'a2Jb',
        'a\u001b[2Jb',
        'Zion-Operators',
        'Zion\nOperators',
        'Testname',
        'Test\u202ename'
      )
    );

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    expect(written().map(([name]) => name)).toEqual([
      'a2Jb',
      'Zion-Operators',
      'Testname',
    ]);
    const lines = summary().split('\n');
    // nothing that moves the cursor or changes the text direction is left in what is printed, and one scope is one line
    expect(summary()).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f\u202e]/);
    expect(lines).toEqual([
      'Scope a\\u001b[2Jb not exported: its file a2Jb.scope.json is already taken by the scope a2Jb',
      'Scope Zion\\u000aOperators not exported: its file Zion-Operators.scope.json is already taken by the scope Zion-Operators',
      'Scope Test\\u202ename not exported: its file Testname.scope.json is already taken by the scope Testname',
      '3 of 6 scopes failed:',
      '  - a\\u001b[2Jb: not exported: its file a2Jb.scope.json is already taken by the scope a2Jb',
      '  - Zion\\u000aOperators: not exported: its file Zion-Operators.scope.json is already taken by the scope Zion-Operators',
      '  - Test\\u202ename: not exported: its file Testname.scope.json is already taken by the scope Testname',
    ]);
  });

  test('the name of the scope that keeps the file is written out too, when it holds an escape', async () => {
    scope.exportScopes.mockResolvedValue(named('a\u001b[2Jb', 'a2Jb'));

    expect(await ops.exportScopesToFiles(true, false)).toBe(false);

    expect(summary()).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
    expect(summary()).toBe(
      'Scope a2Jb not exported: its file a2Jb.scope.json is already taken by the scope a\\u001b[2Jb\n' +
        '1 of 2 scopes failed:\n' +
        '  - a2Jb: not exported: its file a2Jb.scope.json is already taken by the scope a\\u001b[2Jb'
    );
  });
});

describe('import of all scopes of one file (-a)', () => {
  test('reports every scope to the run, succeeds when none failed and prints no summary', async () => {
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      callback(undefined, A);
      callback(undefined, B);
      return [A, B];
    });

    expect(await ops.importScopesFromFile('scopes.json')).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledWith(
      FILE,
      undefined,
      undefined,
      expect.any(Function)
    );
    expect(stopped()).toEqual([
      'indicator',
      'Successfully imported scopes from file scopes.json.',
      'success',
    ]);
    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  test('names the scope that failed in one summary and fails, the others are still imported', async () => {
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      callback(undefined, A);
      callback(failure('Error importing scope Beta Scope', 'could not put b'));
      return [A];
    });

    expect(await ops.importScopesFromFile('scopes.json')).toBe(false);

    expect(printError).toHaveBeenCalledTimes(1);
    expect(summary()).toBe(
      '1 of 2 scopes failed:\n  - Error importing scope Beta Scope: could not put b'
    );
    expect(printMessage.mock.calls[0][1]).toBe('error');
    expect(stopped()[2]).toBe('fail');
  });

  test('--allow-failures keeps it successful and still names the scope that failed', async () => {
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      callback(undefined, A);
      callback(failure('Error importing scope Beta Scope', 'could not put b'));
      return [A];
    });

    expect(await ops.importScopesFromFile('scopes.json', true)).toBe(true);

    expect(printMessage.mock.calls[0][1]).toBe('warn');
    expect(summary()).toContain('1 of 2 scopes failed');
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('fails whatever --allow-failures says when the file cannot be read', async () => {
    utils.readJsonFile.mockImplementation(() => {
      throw new FrodoError('Cannot read the file');
    });

    expect(await ops.importScopesFromFile('scopes.json', true)).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['Cannot read the file']);
  });
});

describe('import of all scopes of the files of a directory (-A)', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-scope-ops-'));
    for (const [name, content] of [
      ['a.scope.json', { scope: { [A.id]: A } }],
      ['b.scope.json', { scope: { [B.id]: B } }],
      ['c.scope.json', { scope: { c: { id: 'c', name: 'Gamma' } } }],
      ['notes.txt', 'not a scope file'],
      // a JSON file that is an export of scopes, but not named *.scope.json: only the files that
      // the help names are read, as `iga workflow import -A` reads *.workflow.json
      ['notes.json', { scope: { n: { id: 'n', name: 'Notes' } } }],
      ['scopes.json', { scope: { s: { id: 's', name: 'Scopes' } } }],
    ]) {
      fs.writeFileSync(
        path.join(directory, name),
        typeof content === 'string' ? content : JSON.stringify(content)
      );
    }
    utils.getWorkingDirectory.mockReturnValue(directory);
    utils.getFilePath.mockImplementation((file) => path.join(directory, file));
    utils.readJsonFile.mockImplementation((file) =>
      JSON.parse(fs.readFileSync(file, 'utf8'))
    );
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    utils.getFilePath.mockImplementation((file) => file);
  });

  test('reads the files whose name ends in .scope.json whatever the case, as the sibling workflow import does', async () => {
    fs.writeFileSync(
      path.join(directory, 'd.SCOPE.JSON'),
      JSON.stringify({ scope: { d: { id: 'd', name: 'Delta' } } })
    );
    scope.importScopes.mockResolvedValue([]);

    expect(await ops.importScopesFromFiles()).toBe(true);

    expect(
      scope.importScopes.mock.calls.map(([data]) => Object.keys(data.scope)[0]).sort()
    ).toEqual([A.id, B.id, 'c', 'd'].sort());
  });

  test('imports the *.scope.json files and only those', async () => {
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      for (const one of Object.values(data.scope)) callback(undefined, one);
      return Object.values(data.scope);
    });

    expect(await ops.importScopesFromFiles()).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledTimes(3);
    expect(
      scope.importScopes.mock.calls.map(([data]) => Object.keys(data.scope)[0])
    ).toEqual([A.id, B.id, 'c']);
    expect(printMessage).not.toHaveBeenCalled();
    expect(stopped()[2]).toBe('success');
  });

  test('a file that fails is named in one summary, the other files are still imported, and it fails', async () => {
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      if (data.scope[B.id]) throw new FrodoError('Error importing b');
      for (const one of Object.values(data.scope)) callback(undefined, one);
      return [];
    });

    expect(await ops.importScopesFromFiles()).toBe(false);

    expect(scope.importScopes).toHaveBeenCalledTimes(3);
    expect(summary()).toContain('b.scope.json');
    expect(summary()).toContain('failed');
    expect(stopped()[2]).toBe('fail');
  });

  test('a file that is not an export of scopes is named in the summary, the others are still imported, and it fails', async () => {
    fs.writeFileSync(path.join(directory, 'b.scope.json'), '{}');
    scope.importScopes.mockImplementation(async (data, id, name, callback) => {
      for (const one of Object.values(data.scope)) callback(undefined, one);
      return Object.values(data.scope);
    });

    expect(await ops.importScopesFromFiles()).toBe(false);

    // a.scope.json and c.scope.json were imported, b.scope.json was refused before any request
    expect(scope.importScopes).toHaveBeenCalledTimes(2);
    expect(summary()).toContain('b.scope.json');
    expect(summary()).toContain('holds no scopes');
    expect(summary()).toContain('1 of 3 scopes failed');
  });

  test('--allow-failures keeps it successful when a file failed', async () => {
    scope.importScopes.mockImplementation(async (data) => {
      if (data.scope[B.id]) throw new FrodoError('Error importing b');
      return [];
    });

    expect(await ops.importScopesFromFiles(true)).toBe(true);

    expect(summary()).toContain('b.scope.json');
    expect(summary()).toContain('--allow-failures');
  });

  test('fails when the directory cannot be read', async () => {
    utils.getWorkingDirectory.mockReturnValue(path.join(directory, 'missing'));

    expect(await ops.importScopesFromFiles(true)).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printError).toHaveBeenCalled();
  });
});

describe('export to a file (-i, -n, -a)', () => {
  const exported = { scope: { [A.id]: A } };

  test('a scope by id goes to <id>.scope.json, -N leaves the metadata out, and -M includes modified properties', async () => {
    scope.exportScope.mockResolvedValue(exported);

    expect(await ops.exportScopeToFile(A.id, undefined, undefined, true, true)).toBe(
      true
    );
    expect(await ops.exportScopeToFile(A.id, undefined, undefined, false, false)).toBe(
      true
    );

    expect(scope.exportScope).toHaveBeenCalledWith(A.id);
    expect(utils.saveJsonToFile.mock.calls).toEqual([
      [exported, `${A.id}.scope.json`, true, false, true],
      [exported, `${A.id}.scope.json`, false, false, false],
    ]);
  });

  test('a scope by name is exported by name, to the file that was named', async () => {
    scope.exportScopeByName.mockResolvedValue(exported);

    expect(
      await ops.exportScopeToFile(undefined, A.name, 'mine.json', true, true)
    ).toBe(true);

    expect(scope.exportScopeByName).toHaveBeenCalledWith(A.name);
    expect(scope.exportScope).not.toHaveBeenCalled();
    expect(utils.saveJsonToFile).toHaveBeenCalledWith(
      exported,
      'mine.json',
      true,
      false,
      true
    );
  });

  test('the default file name is made of the id or the name exactly as given, case included', async () => {
    scope.exportScope.mockResolvedValue(exported);
    scope.exportScopeByName.mockResolvedValue(exported);

    expect(
      await ops.exportScopeToFile('Mixed-Case-ID', undefined, undefined, true)
    ).toBe(true);
    expect(
      await ops.exportScopeToFile(undefined, 'Zion Operators', undefined, true)
    ).toBe(true);

    expect(utils.getTypedFilename.mock.calls).toEqual([
      ['Mixed-Case-ID', 'scope'],
      ['Zion Operators', 'scope'],
    ]);
    expect(utils.saveJsonToFile.mock.calls.map(([, name]) => name)).toEqual([
      'Mixed-Case-ID.scope.json',
      'Zion Operators.scope.json',
    ]);
  });

  test.each([[true], [''], [undefined]])(
    'a bare -f (%j) gives the default file name, as the help says',
    async (file) => {
      scope.exportScope.mockResolvedValue(exported);
      scope.exportScopeByName.mockResolvedValue(exported);
      scope.exportScopes.mockResolvedValue(FILE);

      expect(await ops.exportScopeToFile(A.id, undefined, file, true)).toBe(
        true
      );
      expect(await ops.exportScopeToFile(undefined, A.name, file, true)).toBe(
        true
      );
      expect(await ops.exportScopesToFile(file, true)).toBe(true);

      expect(utils.saveJsonToFile.mock.calls.map(([, name]) => name)).toEqual([
        `${A.id}.scope.json`,
        `${A.name}.scope.json`,
        'allScopes.scope.json',
      ]);
      expect(printError).not.toHaveBeenCalled();
    }
  );

  test('a scope that cannot be exported fails and says why', async () => {
    scope.exportScope.mockRejectedValue(new FrodoError('Scope not found'));

    expect(await ops.exportScopeToFile('nope')).toBe(false);

    expect(utils.saveJsonToFile).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['Scope not found']);
    expect(stopped()[2]).toBe('fail');
  });

  test('all scopes go to one file, allScopes.scope.json unless -f says otherwise, -N leaves the metadata out, and -M includes modified properties', async () => {
    scope.exportScopes.mockResolvedValue(FILE);

    expect(await ops.exportScopesToFile(undefined, true, true)).toBe(true);
    expect(await ops.exportScopesToFile('all.json', false, false)).toBe(true);

    expect(utils.saveJsonToFile.mock.calls).toEqual([
      [FILE, 'allScopes.scope.json', true, false, true],
      [FILE, 'all.json', false, false, false],
    ]);
  });

  test('fails when the scopes cannot be exported', async () => {
    scope.exportScopes.mockRejectedValue(new FrodoError('Cannot read'));

    expect(await ops.exportScopesToFile(undefined, true)).toBe(false);

    expect(utils.saveJsonToFile).not.toHaveBeenCalled();
    expect(printError).toHaveBeenCalledTimes(1);
  });
});

describe('describe and list', () => {
  test('describe by id reads the scope by id, by name reads it by name', async () => {
    scope.readScope.mockResolvedValue({ ...A, status: 'active' });
    scope.readScopeByName.mockResolvedValue({ ...B, status: 'active' });

    expect(await ops.describeScope(A.id)).toBe(true);
    expect(scope.readScope).toHaveBeenCalledWith(A.id);
    expect(scope.readScopeByName).not.toHaveBeenCalled();

    expect(await ops.describeScope(undefined, B.name)).toBe(true);
    expect(scope.readScopeByName).toHaveBeenCalledWith(B.name);
    expect(scope.readScope).toHaveBeenCalledTimes(1);
  });

  test('describe of a scope that cannot be read fails and says why', async () => {
    scope.readScope.mockRejectedValue(new FrodoError('Scope not found'));

    expect(await ops.describeScope('nope')).toBe(false);

    expect(printedErrors()).toEqual(['Scope not found']);
  });

  test('list -l counts the permissions that are true', async () => {
    scope.readScopes.mockResolvedValue([
      {
        ...A,
        status: 'active',
        permissions: { viewGrants: true, createUser: false, createRole: true },
        targetCondition: { user: {}, role: {} },
      },
    ]);

    expect(await ops.listScopes(true)).toBe(true);

    expect(tables[0].rows[0].slice(0, 2)).toEqual([A.id, A.name]);
    // the count of the permissions that are true, and the sorts of access the scope gives
    expect(tables[0].rows[0].slice(4)).toEqual([2, 'user, role']);
  });

  test('list -l copes with a scope that has no target condition or no permissions', async () => {
    scope.readScopes.mockResolvedValue([
      { ...A, status: 'active' },
      { ...B, status: 'inactive', permissions: {}, targetCondition: {} },
    ]);

    expect(await ops.listScopes(true)).toBe(true);

    expect(tables[0].rows.map((row) => row.slice(4))).toEqual([
      [0, ''],
      [0, ''],
    ]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('list prints the names only, in the order of the tenant, and fails when it cannot read', async () => {
    scope.readScopes.mockResolvedValue([B, A]);

    expect(await ops.listScopes()).toBe(true);
    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      B.name,
      A.name,
    ]);

    scope.readScopes.mockRejectedValue(new FrodoError('Cannot read'));
    expect(await ops.listScopes(true)).toBe(false);
    expect(printedErrors()).toEqual(['Cannot read']);
  });
});

describe('an import file that is not an export of scopes', () => {
  const NOT_EXPORTS = [
    ['{}', {}],
    ['null', null],
    ['a list', []],
    ['a text', 'scopes'],
    ['a scope section that is null', { scope: null }],
    ['a scope section that is a list', { scope: [] }],
    ['a scope section that is a text', { scope: 'x' }],
  ];

  test.each(NOT_EXPORTS)(
    '%s: every import names the file, imports nothing and fails',
    async (name, content) => {
      utils.readJsonFile.mockReturnValue(content);

      expect(await ops.importScopeFromFile('f.json', A.id)).toBe(false);
      expect(await ops.importScopeFromFile('f.json', undefined, A.name)).toBe(
        false
      );
      expect(await ops.importFirstScopeFromFile('f.json')).toBe(false);
      expect(await ops.importScopesFromFile('f.json')).toBe(false);

      expect(scope.importScopes).not.toHaveBeenCalled();
      expect(printedErrors()).toHaveLength(4);
      for (const message of printedErrors()) {
        // a sentence about the file, not a message of the JavaScript engine
        expect(message).toContain('The file f.json holds no scopes');
        expect(message).not.toMatch(/Cannot (convert|read)|undefined/);
      }
    }
  );

  test('a valid export is read as before', async () => {
    utils.readJsonFile.mockReturnValue({ scope: {} });

    expect(await ops.importFirstScopeFromFile('f.json')).toBe(false);

    // the file is an export, it only holds no scope
    expect(printedErrors()).toEqual(['No scopes found in import data']);
  });
});

describe('what the success messages say when there was nothing to do', () => {
  const said = () =>
    stopProgressIndicator.mock.calls.map(([, text]) => String(text));

  test('delete of all scopes on a tenant without scopes says so, deletes nothing and succeeds', async () => {
    scope.deleteScopes.mockImplementation(async () => []);

    expect(await ops.deleteScopes()).toBe(true);

    expect(said()).toEqual(['No scopes found to delete.']);
    expect(stopped()[2]).toBe('success');
    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  test('delete of all scopes says how many it deleted', async () => {
    scope.deleteScopes.mockImplementation(async (callback) => {
      callback(undefined, A);
      callback(undefined, B);
      return [A, B];
    });

    expect(await ops.deleteScopes()).toBe(true);

    expect(said()).toEqual(['Deleted 2 scopes.']);
  });

  test('delete of all scopes says "scope" for one', async () => {
    scope.deleteScopes.mockImplementation(async (callback) => {
      callback(undefined, A);
      return [A];
    });

    expect(await ops.deleteScopes()).toBe(true);

    expect(said()).toEqual(['Deleted 1 scope.']);
  });

  test('import of all scopes of a file that holds none says so, imports nothing and succeeds', async () => {
    utils.readJsonFile.mockReturnValue({ scope: {} });

    expect(await ops.importScopesFromFile('f.json')).toBe(true);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printMessage.mock.calls).toEqual([
      ['The file f.json holds no scopes: nothing was imported.', 'info'],
    ]);
    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(succeeded()).toBe(false);
  });

  test.each([[false], [true]])(
    'import of all scopes of a directory without scope files warns, names the directory and the pattern, imports nothing and succeeds (--allow-failures %j)',
    async (allowFailures) => {
      const directory = fs.mkdtempSync(
        path.join(os.tmpdir(), 'frodo-scope-ops-')
      );
      try {
        fs.writeFileSync(path.join(directory, 'notes.json'), '{}');
        utils.getWorkingDirectory.mockReturnValue(directory);

        expect(await ops.importScopesFromFiles(allowFailures)).toBe(true);

        expect(scope.importScopes).not.toHaveBeenCalled();
        expect(printMessage.mock.calls).toEqual([
          [
            `No scope files (*.scope.json) found in ${directory}: nothing was imported.`,
            'warn',
          ],
        ]);
        expect(printError).not.toHaveBeenCalled();
        expect(createProgressIndicator).not.toHaveBeenCalled();
        expect(succeeded()).toBe(false);
        expect(
          stopProgressIndicator.mock.calls.some(([, text]) =>
            String(text).startsWith('Successfully')
          )
        ).toBe(false);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  );

  test('without -D the directory is the current one, and the message says so', async () => {
    // the library gives '.' when no directory was asked for; the working directory of this
    // test holds no scope files (it is the root of the repository)
    utils.getWorkingDirectory.mockReturnValue('.');
    const names = fs.readdirSync('.');
    expect(names.some((name) => name.toLowerCase().endsWith('.scope.json'))).toBe(
      false
    );

    expect(await ops.importScopesFromFiles()).toBe(true);

    expect(printMessage.mock.calls).toEqual([
      [
        'No scope files (*.scope.json) found in the current directory: nothing was imported.',
        'warn',
      ],
    ]);
  });
});

describe('a scope that is not there, named by -i or -n, fails every command that names one', () => {
  const missing = new FrodoError('Scope not found', [new Error('Not Found')]);

  test.each([
    ['describe -i', () => ops.describeScope('nope'), 'readScope'],
    ['describe -n', () => ops.describeScope(undefined, 'Nope'), 'readScopeByName'],
    ['export -i', () => ops.exportScopeToFile('nope'), 'exportScope'],
    ['export -n', () => ops.exportScopeToFile(undefined, 'Nope'), 'exportScopeByName'],
    ['delete -i', () => ops.deleteScope('nope'), 'deleteScope'],
    ['delete -n', () => ops.deleteScope(undefined, 'Nope'), 'deleteScopeByName'],
    ['delete -i -d', () => ops.previewScopeDelete('nope'), 'readScope'],
    ['delete -n -d', () => ops.previewScopeDelete(undefined, 'Nope'), 'readScopeByName'],
  ])(
    '%s returns false after printing why, and writes nothing',
    async (name, run, facade) => {
      scope[facade].mockRejectedValue(missing);

      expect(await run()).toBe(false);

      expect(scope[facade]).toHaveBeenCalledTimes(1);
      expect(printedErrors()).toEqual(['Scope not found']);
      expect(utils.saveJsonToFile).not.toHaveBeenCalled();
    }
  );

  test.each([
    ['import -i', () => ops.importScopeFromFile('f.json', 'nope')],
    ['import -n', () => ops.importScopeFromFile('f.json', undefined, 'Nope')],
  ])('%s returns false when the file does not hold it, and sends nothing', async (name, run) => {
    expect(await run()).toBe(false);

    expect(scope.importScopes).not.toHaveBeenCalled();
    expect(printedErrors()).toHaveLength(1);
    expect(printedErrors()[0]).toContain('f.json');
  });

  test('import -f alone imports the first scope of the file, as the other import commands do', async () => {
    expect(await ops.importFirstScopeFromFile('f.json')).toBe(true);

    expect(scope.importScopes).toHaveBeenCalledTimes(1);
    expect(scope.importScopes).toHaveBeenCalledWith(FILE, A.id);
  });
});
