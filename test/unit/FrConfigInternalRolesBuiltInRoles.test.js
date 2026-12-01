import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';

/**
 * `config push internal-roles` with a built-in role in its folder (src/configManagerOps/FrConfigInternalRolesOps.ts).
 *
 * The bulk imports of an old export skip the built-in roles (see InternalRoleOpsBuiltInRoles.test.js). This
 * push does not: a file in the folder `internal-roles` is something that someone put there on purpose, so a
 * file that holds a built-in role is a failed item, as the library reports it, and nothing is said about
 * skipping. The other file of the folder is still pushed.
 */

// the real error class of the installed library: the errors below are built as the library builds them
const { FrodoError } = await import('@rockcarver/frodo-lib');

let workingDirectory;
const importInternalRoles = jest.fn();
const printMessage = jest.fn();
const printError = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  frodo: {
    utils: {
      getWorkingDirectory: () => workingDirectory,
      getFilePath: (file) => path.join(workingDirectory, file),
      saveJsonToFile: jest.fn(),
      readJsonFile: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
    },
    role: {
      importInternalRoles,
      readInternalRoleByName: jest.fn(),
      readInternalRoles: jest.fn(),
    },
  },
}));

jest.unstable_mockModule('../../src/utils/Console', () => ({
  printError,
  printMessage,
}));

const { configManagerImportInternalRoles } = await import(
  '../../src/configManagerOps/FrConfigInternalRolesOps'
);

const refusedItem = (id) =>
  new FrodoError(
    `Error updating internal role ${id}`,
    new Error(
      `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`
    )
  );

const printed = () => printMessage.mock.calls.map(([text]) => text).join('\n');

function writeRole(id, name = id) {
  const folder = path.join(workingDirectory, 'internal-roles');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, `${name}.json`),
    JSON.stringify({ _id: id, name, privileges: [] })
  );
}

beforeEach(() => {
  workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-push-'));
  jest.resetAllMocks();
  importInternalRoles.mockResolvedValue([]);
});

afterEach(() => {
  fs.rmSync(workingDirectory, { recursive: true, force: true });
});

describe('configManagerImportInternalRoles (config push internal-roles)', () => {
  test('a file that holds a built-in role is a failed item, named in the summary, and nothing is said about skipping', async () => {
    writeRole('openidm-admin');
    writeRole('role-a');
    importInternalRoles.mockRejectedValue(
      new FrodoError('Error importing internal roles', [
        refusedItem('openidm-admin'),
      ])
    );

    await expect(configManagerImportInternalRoles()).resolves.toBe(false);

    // the library got both files: the other role is pushed
    expect(importInternalRoles).toHaveBeenCalledTimes(1);
    expect(Object.keys(importInternalRoles.mock.calls[0][0].internalRole)).toEqual(
      ['openidm-admin', 'role-a']
    );
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).toContain(
      "Internal role 'openidm-admin' is an internal system role."
    );
    expect(printed()).toContain('1 of 2 internal roles failed:');
    expect(printed()).not.toContain('Skipped');
  });

  test('a folder without a built-in role pushes as before', async () => {
    writeRole('role-a');
    writeRole('role-b');

    await expect(configManagerImportInternalRoles()).resolves.toBe(true);

    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
  });
});
