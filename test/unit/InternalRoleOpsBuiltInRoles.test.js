import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';

/**
 * `role import --all` and `role import --all-separate` with an old export (src/ops/InternalRoleOps.ts).
 *
 * An export made before frodo-lib kept the seven built-in internal roles apart holds them. The
 * library refuses each as a failed item. The command does not count them as failures: it says once
 * that it skipped them, imports the other roles, and exits as it would without them. A role that
 * is named on purpose (`-i`, `-n`, `-f`) is not skipped: that refusal is the answer.
 */

// the real error class of the installed library: the errors below are built as the library builds them
const { FrodoError } = await import('@rockcarver/frodo-lib');

let workingDirectory;
const importInternalRoles = jest.fn();
const importInternalRole = jest.fn();
const importInternalRoleByName = jest.fn();
const importFirstInternalRole = jest.fn();
const printMessage = jest.fn();
const printError = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  frodo: {
    utils: {
      getWorkingDirectory: () => workingDirectory,
      getFilePath: (file) => path.join(workingDirectory, file),
    },
    role: {
      importInternalRoles,
      importInternalRole,
      importInternalRoleByName,
      importFirstInternalRole,
    },
  },
}));

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  createProgressIndicator: jest.fn(),
  createTable: jest.fn(),
  debugMessage: jest.fn(),
  printError,
  printMessage,
  stopProgressIndicator: jest.fn(),
  updateProgressIndicator: jest.fn(),
}));

const {
  importFirstInternalRoleFromFile,
  importInternalRoleFromFile,
  importInternalRolesFromFile,
  importInternalRolesFromFiles,
} = await import('../../src/ops/InternalRoleOps');

const refusal = (id) =>
  `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`;

/** What the library reports for a built-in role. */
const refusedItem = (id) =>
  new FrodoError(`Error updating internal role ${id}`, new Error(refusal(id)));

/** What the library reports for a role that failed for another reason. */
const failedItem = (id) =>
  new FrodoError(
    `Error updating internal role ${id}`,
    new Error('Request failed with status code 502')
  );

const combined = (items) =>
  new FrodoError('Error importing internal roles', items);

const role = (id) => ({ _id: id, name: id, privileges: [] });
const exportOf = (...ids) => ({
  internalRole: Object.fromEntries(ids.map((id) => [id, role(id)])),
});

const printed = () => printMessage.mock.calls.map(([text]) => text).join('\n');

function write(name, data) {
  fs.writeFileSync(path.join(workingDirectory, name), JSON.stringify(data));
}

beforeEach(() => {
  workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-role-'));
  jest.resetAllMocks();
  importInternalRoles.mockResolvedValue([]);
});

afterEach(() => {
  fs.rmSync(workingDirectory, { recursive: true, force: true });
});

describe('importInternalRolesFromFile (role import --all --file)', () => {
  test('imports an old export, skips the built-in roles in one note, and succeeds', async () => {
    write('old.json', exportOf('openidm-admin', 'openidm-reg', 'role-a'));
    importInternalRoles.mockRejectedValue(
      combined([refusedItem('openidm-admin'), refusedItem('openidm-reg')])
    );

    await expect(importInternalRolesFromFile('old.json')).resolves.toBe(true);

    expect(importInternalRoles).toHaveBeenCalledTimes(1);
    expect(importInternalRoles).toHaveBeenCalledWith(
      exportOf('openidm-admin', 'openidm-reg', 'role-a')
    );
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      'Skipped the built-in internal roles (2): they are not imported.\n  openidm-admin, openidm-reg',
      'warn'
    );
  });

  test('says nothing about built-in roles when the file holds none', async () => {
    write('new.json', exportOf('role-a', 'role-b'));

    await expect(importInternalRolesFromFile('new.json')).resolves.toBe(true);

    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  test('fails for a role that really failed next to the built-in roles, and does not name the built-in roles in the failure', async () => {
    write(
      'old.json',
      exportOf('openidm-admin', 'role-a', 'role-b')
    );
    importInternalRoles.mockRejectedValue(
      combined([refusedItem('openidm-admin'), failedItem('role-a')])
    );

    await expect(importInternalRolesFromFile('old.json')).resolves.toBe(false);

    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).toBe(
      'Error importing internal roles\n  Error updating internal role role-a\n    Request failed with status code 502'
    );
    expect(printed()).toContain('Skipped the built-in internal roles (1)');
    expect(printed()).toContain('1 of 2 internal roles failed:');
    expect(printed()).not.toContain('internal system role');
  });

  test('--allow-failures keeps the exit code at 0 for the failure next to the skipped roles', async () => {
    write('old.json', exportOf('openidm-admin', 'role-a'));
    importInternalRoles.mockRejectedValue(
      combined([refusedItem('openidm-admin'), failedItem('role-a')])
    );

    await expect(importInternalRolesFromFile('old.json', true)).resolves.toBe(
      true
    );

    expect(printed()).toContain('1 of 1 internal role failed:');
    expect(printed()).toContain('The exit code stays 0');
  });

  test('a file that holds nothing but built-in roles succeeds and imports nothing', async () => {
    write('old.json', exportOf('openidm-admin'));
    importInternalRoles.mockRejectedValue(
      combined([refusedItem('openidm-admin')])
    );

    await expect(importInternalRolesFromFile('old.json')).resolves.toBe(true);

    expect(printed()).toContain('Skipped the built-in internal roles (1)');
  });
});

describe('importInternalRolesFromFiles (role import --all-separate)', () => {
  test('says once that the built-in roles of an old export were skipped, for every file, and succeeds', async () => {
    const ids = ['openidm-admin', 'openidm-cert', 'platform-provisioning'];
    for (const id of ids) write(`${id}.internalRole.json`, exportOf(id));
    write('role-a.internalRole.json', exportOf('role-a'));
    importInternalRoles.mockImplementation(async (data) => {
      const id = Object.keys(data.internalRole)[0];
      if (ids.includes(id)) throw combined([refusedItem(id)]);
      return [];
    });

    await expect(importInternalRolesFromFiles()).resolves.toBe(true);

    expect(importInternalRoles).toHaveBeenCalledTimes(4);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      `Skipped the built-in internal roles (3): they are not imported.\n  ${ids.join(', ')}`,
      'warn'
    );
  });

  test('names a built-in role once, and counts it once, when two files hold it', async () => {
    write('a.internalRole.json', exportOf('openidm-admin'));
    write('b.internalRole.json', exportOf('openidm-admin'));
    write('c.internalRole.json', exportOf('openidm-reg'));
    importInternalRoles.mockImplementation(async (data) => {
      throw combined([refusedItem(Object.keys(data.internalRole)[0])]);
    });

    await expect(importInternalRolesFromFiles()).resolves.toBe(true);

    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      'Skipped the built-in internal roles (2): they are not imported.\n  openidm-admin, openidm-reg',
      'warn'
    );
  });

  test('a role of another file that really failed still fails the command', async () => {
    write('a-old.internalRole.json', exportOf('openidm-admin'));
    write('b-new.internalRole.json', exportOf('role-b'));
    importInternalRoles.mockImplementation(async (data) => {
      const id = Object.keys(data.internalRole)[0];
      throw combined([id === 'openidm-admin' ? refusedItem(id) : failedItem(id)]);
    });

    await expect(importInternalRolesFromFiles()).resolves.toBe(false);

    expect(printed()).toContain('Skipped the built-in internal roles (1)');
    expect(printed()).toContain('1 of 1 internal role failed:');
  });
});

describe('a role that is named on purpose is not skipped', () => {
  const library = (id, message = 'Error importing internal role') =>
    new FrodoError(message, refusedItem(id));

  test('importing a built-in role by its id (role import -i) fails with the refusal of the library', async () => {
    write('old.json', exportOf('openidm-admin'));
    importInternalRole.mockRejectedValue(library('openidm-admin'));

    await expect(
      importInternalRoleFromFile('openidm-admin', undefined, 'old.json')
    ).resolves.toBe(false);

    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).toContain(
      refusal('openidm-admin')
    );
    expect(printed()).not.toContain('Skipped');
  });

  test('importing a built-in role by its name (role import -n) fails with the refusal of the library', async () => {
    write('old.json', exportOf('openidm-admin'));
    importInternalRoleByName.mockRejectedValue(library('openidm-admin'));

    await expect(
      importInternalRoleFromFile(undefined, 'openidm-admin', 'old.json')
    ).resolves.toBe(false);

    expect(importInternalRole).not.toHaveBeenCalled();
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).toContain(
      refusal('openidm-admin')
    );
    expect(printed()).not.toContain('Skipped');
  });

  test('importing the first role of a file that is a built-in role (role import -f) fails with the refusal of the library', async () => {
    write('old.json', exportOf('openidm-admin', 'role-a'));
    importFirstInternalRole.mockRejectedValue(
      library('openidm-admin', 'Error importing first internal role')
    );

    await expect(importFirstInternalRoleFromFile('old.json')).resolves.toBe(
      false
    );

    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).toContain(
      refusal('openidm-admin')
    );
    expect(printed()).not.toContain('Skipped');
  });
});
