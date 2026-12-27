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

/**
 * `config-manager pull connector-mappings` on a tenant that has no sync configuration at all.
 *
 * The mappings live in one configuration entity, `sync`. A tenant that never had a mapping does not
 * have it, and the server answers the read with 404. That is "no mappings", which the step already
 * says for an empty list, and it must not fail `pull all` (decision record 0041: nothing to do is
 * success; a named item that does not exist fails whatever the flag says). Every other error still
 * fails: a refused request or a server error is not "nothing there". A 404 from anything else than
 * the read of `sync` (the read of the application ownership of a tree that uses the application
 * layout) is not covered by this rule.
 *
 * The pull is the library's file-set function, which answers a tenant without a sync configuration
 * with a file set of no files (the library's own tests read the 404); the library is a stub here that
 * answers that way, and the run tracker (OperationRun), the writer of the files and the error helper
 * are real, in a temporary folder.
 */

const pullConnectorMappingsConfig = jest.fn();
const printError = jest.fn();
const printMessage = jest.fn();
const skipsOwnedObjects = jest.fn(() => false);
const loadAllRealms = jest.fn();

let tmp;

const realLib = await import('@rockcarver/frodo-lib');

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  frodo: {
    idm: {
      mapping: { pullConnectorMappingsConfig },
      config: {
        importConfigEntities: jest.fn(),
        importSubConfigEntity: jest.fn(),
      },
    },
    utils: {
      getFilePath: (file) => path.join(tmp, file),
      saveJsonToFile: jest.fn(),
      readJsonFile: jest.fn(),
      getWorkingDirectory: () => tmp,
      assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
    },
  },
  state: {},
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError,
  printMessage,
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractFrConfigDataToFile: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/ApplicationOwnedObjects', () => ({
  objectNameInFile: jest.fn(),
  ownedObjectMessage: jest.fn(),
  skipsOwnedObjects,
  OwnedObjects: class {
    loadAllRealms = loadAllRealms;
    ownersInAnyRealm = () => [];
  },
}));

const { configManagerExportMappings } =
  await import('../../src/ops/configManager/FrConfigConnectorMappingOps');

/** What the library throws for a read that the server answered with `status`. */
const readError = (status) =>
  Object.assign(new Error('Error reading sync mappings'), {
    name: 'FrodoError',
    httpStatus: status,
    originalErrors: [
      Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status },
      }),
    ],
  });

/** The file set of a pull that found no mapping: the tenant has no sync configuration, or an empty list. */
const noMapping = () => ({
  fileSet: { files: [], ownedFolders: ['sync/mappings'] },
  findings: [],
});

/** The file set of a pull that found these mappings. */
const mappings = (...names) => ({
  fileSet: {
    files: names.map((name) => ({
      path: `sync/mappings/${name}/${name}.json`,
      content: `${JSON.stringify({ name })}\n`,
    })),
    ownedFolders: ['sync/mappings'],
  },
  findings: [],
});

const messages = (level) =>
  printMessage.mock.calls
    .filter(([, type]) => type === level)
    .map(([text]) => text);

const filesWritten = () =>
  fs.existsSync(path.join(tmp, 'sync'))
    ? fs.readdirSync(path.join(tmp, 'sync/mappings')).sort()
    : [];

beforeEach(() => {
  jest.resetAllMocks();
  skipsOwnedObjects.mockReturnValue(false);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-no-sync-'));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('a tenant without a sync configuration (no file in the file set)', () => {
  beforeEach(() => {
    pullConnectorMappingsConfig.mockResolvedValue(noMapping());
  });

  test('has nothing to export, which is success', async () => {
    expect(await configManagerExportMappings()).toBe(true);

    expect(pullConnectorMappingsConfig).toHaveBeenCalledWith(true, undefined);
    expect(messages('info')).toEqual([
      'No connector mappings found to export.',
    ]);
    expect(printError).not.toHaveBeenCalled();
    expect(messages('error')).toEqual([]);
    expect(filesWritten()).toEqual([]);
  });

  test('is a success with --allow-failures too, and nothing is summarised', async () => {
    expect(await configManagerExportMappings(undefined, true)).toBe(true);

    expect(messages('warn')).toEqual([]);
    expect(messages('error')).toEqual([]);
  });

  test('a named mapping does not exist: an error, and the command fails whatever the flag says', async () => {
    expect(await configManagerExportMappings('zzz', true)).toBe(false);

    expect(messages('error')).toEqual(['Mapping zzz not found.']);
    expect(messages('info')).toEqual([]);
  });
});

describe('every other error still fails the step', () => {
  test.each([
    ['a refused request (403)', readError(403)],
    ['an expired login (401)', readError(401)],
    ['a server error (500)', readError(500)],
    ['a network error without a status', new Error('socket hang up')],
  ])('%s', async (_what, error) => {
    pullConnectorMappingsConfig.mockRejectedValue(error);

    expect(await configManagerExportMappings()).toBe(false);

    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0]).toBe(error);
    expect(messages('info')).toEqual([]);
  });

  test('also with --allow-failures: failing to read the sync configuration is not an item failure', async () => {
    pullConnectorMappingsConfig.mockRejectedValue(readError(500));

    expect(await configManagerExportMappings(undefined, true)).toBe(false);
  });

  test('a 404 while reading the ownership of the applications is not "no sync configuration"', async () => {
    skipsOwnedObjects.mockReturnValue(true);
    loadAllRealms.mockRejectedValue(readError(404));
    pullConnectorMappingsConfig.mockResolvedValue(mappings('a'));

    expect(await configManagerExportMappings()).toBe(false);

    expect(printError).toHaveBeenCalledTimes(1);
    expect(messages('info')).toEqual([]);
    expect(pullConnectorMappingsConfig).not.toHaveBeenCalled();
    expect(filesWritten()).toEqual([]);
  });
});

describe('a tenant with a sync configuration', () => {
  test('exports its mappings as before', async () => {
    pullConnectorMappingsConfig.mockResolvedValue(
      mappings('systemLdapAccounts', 'managedUser_b')
    );

    expect(await configManagerExportMappings()).toBe(true);

    expect(filesWritten()).toEqual(['managedUser_b', 'systemLdapAccounts']);
    expect(messages('info')).toEqual([]);
  });

  test('a named mapping that the library refuses is told as that mapping, not as missing, and nothing is written for it', async () => {
    const refused = {
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'refused',
          id: '..',
          message: 'the name is not one name of a file',
        },
      ],
    };
    pullConnectorMappingsConfig.mockResolvedValue(refused);

    expect(await configManagerExportMappings('..')).toBe(false);

    expect(messages('error').join('\n')).toContain('the name is not one name');
    expect(messages('error')).not.toContain('Mapping .. not found.');
    expect(filesWritten()).toEqual([]);
  });

  test('a finding about another mapping is not told on a named pull', async () => {
    pullConnectorMappingsConfig.mockResolvedValue({
      ...mappings('a'),
      findings: [
        {
          kind: 'refused',
          id: '..',
          message: 'the name is not one name of a file',
        },
      ],
    });

    expect(await configManagerExportMappings('a')).toBe(true);

    expect(messages('error')).toEqual([]);
    expect(filesWritten()).toEqual(['a']);
  });
});
