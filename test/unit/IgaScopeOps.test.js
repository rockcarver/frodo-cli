import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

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
const createProgressIndicator = jest.fn(() => 'indicator');
const stopProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
jest.unstable_mockModule('../../src/utils/Console', () => ({
  buildConditionFilterTreeOutput: jest.fn(),
  createKeyValueTable: jest.fn(),
  createProgressIndicator,
  createTable: jest.fn(),
  getTableRowsFromArray: jest.fn(),
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
}));
jest.unstable_mockModule('../../src/utils/ColorTheme', () => ({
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
  exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  utils.readJsonFile.mockReturnValue(FILE);
  scope.importScopes.mockResolvedValue([A]);
});
afterEach(() => {
  // the ops functions leave the exit code to the command (record 0033)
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
  test('names each file after the id of its scope, so that scopes with the same name stay apart', async () => {
    const twin = { id: 'twin-id', name: A.name };
    scope.exportScopes.mockResolvedValue({
      scope: { [A.id]: A, [twin.id]: twin, [B.id]: B },
    });

    expect(await ops.exportScopesToFiles(true, false)).toBe(true);

    expect(utils.saveToFile.mock.calls.map(([, , , file]) => file)).toEqual([
      `${A.id}.scope.json`,
      `${twin.id}.scope.json`,
      `${B.id}.scope.json`,
    ]);
    expect(utils.getTypedFilename.mock.calls.map(([name]) => name)).toEqual([
      A.id,
      twin.id,
      B.id,
    ]);
    // the scope itself is what is saved, with its id as the identifier
    expect(utils.saveToFile.mock.calls[1].slice(0, 3)).toEqual([
      'scope',
      twin,
      'id',
    ]);
    expect(printError).not.toHaveBeenCalled();
  });
});
