import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';

/**
 * `config import --all --file` of an old export, through the real frodo-lib (no tenant: the library
 * refuses a built-in internal role before it sends any request, so a file that holds nothing else
 * needs none). It proves, with the library that is installed, what test/unit/ConfigOpsBuiltInRoles.test.js
 * proves with errors built by hand: the command succeeds, says once that it skipped the roles, and
 * prints no error.
 */

const printError = jest.fn();
const printMessage = jest.fn();
// everything of the console as it is, except what the test listens to
const actualConsole = await import('../../src/utils/terminal/Console');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...actualConsole,
  cleanupProgressIndicators: jest.fn(),
  printError,
  printMessage,
}));

const { importEntityfromFile, importEverythingFromFile } = await import(
  '../../src/ops/ConfigOps'
);

const BUILT_IN = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

describe('config import of an old export through the real library', () => {
  let directory;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-config-'));
    frodo.state.setDeploymentType('cloud');
    printError.mockClear();
    printMessage.mockClear();
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('succeeds, says once that the built-in roles were skipped, and prints no error', async () => {
    const file = path.join(directory, 'old.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        global: {
          internalRole: Object.fromEntries(
            BUILT_IN.map((id) => [id, { _id: id, name: id, privileges: [] }])
          ),
        },
        realm: {},
      })
    );

    await expect(importEverythingFromFile(file)).resolves.toBe(true);

    expect(printError).not.toHaveBeenCalled();
    // the library (5.0.0-66) reports each refused role as an item of its own: still ONE note for all seven
    const notes = printMessage.mock.calls.filter(([message]) =>
      message.startsWith('Skipped the built-in internal roles')
    );
    expect(notes).toEqual([
      [
        `Skipped the built-in internal roles (7): they are not imported.\n  ${BUILT_IN.join(', ')}`,
        'warn',
      ],
    ]);
    const text = printMessage.mock.calls.map(([message]) => message).join('\n');
    expect(text).not.toContain('failed');
  });

  test('one entity file that holds built-in roles (config import -g -f) is not skipped: it fails with the refusal of the library', async () => {
    const file = path.join(directory, 'old.internalRole.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        internalRole: Object.fromEntries(
          BUILT_IN.slice(0, 2).map((id) => [
            id,
            { _id: id, name: id, privileges: [] },
          ])
        ),
      })
    );

    await expect(importEntityfromFile(file, true)).resolves.toBe(false);

    expect(printError).toHaveBeenCalled();
    const errors = printError.mock.calls
      .map(([error]) => error.getCombinedMessage())
      .join('\n');
    expect(errors).toContain("Internal role 'openidm-admin' is an internal system role.");
    const text = printMessage.mock.calls.map(([message]) => message).join('\n');
    expect(text).not.toContain('Skipped');
  });
});
