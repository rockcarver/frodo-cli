import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';

/**
 * `config import --all` and `config import --all-separate` with an old export (src/ops/ConfigOps.ts).
 *
 * The full import of frodo-lib reports the section of the internal roles of an old export as one
 * failed item, with one nested error for each built-in role that it refused. The command does not
 * count the built-in roles as failures: it prints one note and counts the section as imported
 * when they were all that failed in it. Whatever else failed still fails the command.
 */

// the real error class of the installed library: the errors below are built as the library builds them
const { FrodoError } = await import('@rockcarver/frodo-lib');

const importFullConfiguration = jest.fn();
const getFullExportConfig = jest.fn();
const getFullExportConfigFromDirectory = jest.fn();
const printError = jest.fn();
const printMessage = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  frodo: {
    utils: {
      getTypedFilename: jest.fn(),
      saveJsonToFile: jest.fn(),
      getFilePath: (file) => file,
      getWorkingDirectory: () => '/tmp',
      getRealmsForExport: jest.fn(),
      getRealmUsingExportFormat: (realm) => realm,
    },
    config: {
      exportFullConfiguration: jest.fn(),
      importFullConfiguration,
    },
  },
  state: { getRealm: () => 'alpha' },
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  getConfig: jest.fn(),
  getFullExportConfig,
  getFullExportConfigFromDirectory,
}));
jest.unstable_mockModule('../../src/utils/Console', () => ({
  cleanupProgressIndicators: jest.fn(),
  printError,
  printMessage,
}));
jest.unstable_mockModule('../../src/ops/classic/ServerOps', () => ({
  saveServersToFiles: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/cloud/iga/IgaWorkflowOps', () => ({
  extractWorkflowScriptsToFiles: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/IdmOps', () => ({
  writeIdmObjectToDirectory: jest.fn(),
  writeManagedJsonToDirectory: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/MappingOps', () => ({
  writeMappingJsonToDirectory: jest.fn(),
  writeSyncJsonToDirectory: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/NodeOps', () => ({
  extractCustomNodeScriptsToFiles: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/ScriptOps', () => ({
  extractScriptsToFiles: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/ThemeOps', () => ({
  extractThemeHTMLToFiles: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/utils/OpsUtils', () => ({
  errorHandler: jest.fn(),
}));

const { importEverythingFromFile, importEverythingFromFiles } = await import(
  '../../src/ops/ConfigOps'
);

const refusedItem = (id) =>
  new FrodoError(
    `Error updating internal role ${id}`,
    new Error(
      `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`
    )
  );
const failedItem = (id) =>
  new FrodoError(
    `Error updating internal role ${id}`,
    new Error('Request failed with status code 502')
  );
/** The error that the full import reports for the section of the internal roles. */
const section = (items) =>
  new FrodoError(
    'Error Importing Internal Roles',
    new FrodoError('Error importing internal roles', items)
  );
const otherSection = () =>
  new FrodoError(
    'Error Importing Scripts',
    new Error('Request failed with status code 500')
  );

/** The full import: what it reports to the callback of the command, in the order of a real run. */
function reports(...errors) {
  importFullConfiguration.mockImplementation(
    async (_data, _options, callback) => {
      callback(undefined, { fine: true });
      for (const error of errors) callback(error);
      callback(undefined, { fine: true });
      return [{}];
    }
  );
}

const printed = () => printMessage.mock.calls.map(([text]) => text).join('\n');

beforeEach(() => {
  jest.resetAllMocks();
  getFullExportConfig.mockResolvedValue({});
  getFullExportConfigFromDirectory.mockResolvedValue({});
});

describe.each([
  ['importEverythingFromFile (config import --all --file)', () => importEverythingFromFile('old.json')],
  ['importEverythingFromFiles (config import --all-separate)', () => importEverythingFromFiles()],
])('%s', (_name, run) => {
  test('imports an old export, prints one note for the built-in roles, and succeeds', async () => {
    reports(
      section([
        refusedItem('openidm-admin'),
        refusedItem('openidm-authorized'),
        refusedItem('platform-provisioning'),
      ])
    );

    await expect(run()).resolves.toBe(true);

    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      'Skipped the built-in internal roles (3): they are not imported.\n  openidm-admin, openidm-authorized, platform-provisioning',
      'warn'
    );
  });

  test('says nothing when nothing was refused', async () => {
    reports();

    await expect(run()).resolves.toBe(true);

    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  test('fails for a role that really failed next to the built-in roles, and does not name the built-in roles in the failure', async () => {
    reports(section([refusedItem('openidm-cert'), failedItem('role-a')]));

    await expect(run()).resolves.toBe(false);

    expect(printed()).toContain('Skipped the built-in internal roles (1)');
    expect(printed()).toContain(
      '1 of 3 items failed:\n  - Error Importing Internal Roles: Request failed with status code 502'
    );
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).not.toContain(
      'openidm-cert'
    );
  });

  test('a part of the configuration that failed for another reason still fails the command', async () => {
    reports(section([refusedItem('openidm-cert')]), otherSection());

    await expect(run()).resolves.toBe(false);

    expect(printed()).toContain('Skipped the built-in internal roles (1)');
    expect(printed()).toContain('1 of 4 items failed:\n  - Error Importing Scripts');
  });
});
