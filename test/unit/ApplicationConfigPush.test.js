import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * `frodo config push apps`: what the command line decides about a push, which the library does
 * (`pushApplicationsConfig`): which realm, when a selection fails the command whatever `--allow-failures` says, and the words
 * for it. What is pushed is pinned against a fake tenant in `ConfigManagerApplicationsFakeTenant.test.js`.
 *
 * The library is a fake, the files are real, in a temporary folder.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const src = (file) => path.resolve(root, 'src', file);

const realLib = await import('@rockcarver/frodo-lib');
const { FrodoError } = realLib;
const push = jest.fn();
let tmp;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  ...realLib,
  state: { getDeploymentType: () => 'cloud' },
  frodo: {
    utils: {
      constants: realLib.frodo.utils.constants,
      assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
      getWorkingDirectory: () => tmp,
    },
    realm: { readRealms: jest.fn() },
    app: { pushApplicationsConfig: push },
  },
}));

const console_ = {
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
};
jest.unstable_mockModule(src('utils/terminal/Console'), () => console_);

const { configManagerImportApplications } = await import(
  src('ops/ApplicationConfigOps.ts')
);

const messages = () =>
  console_.printMessage.mock.calls.map(([text]) => String(text)).join('\n');
const put = (rel) => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), '{}');
};
/** An outcome as the library gives it: the reason wrapped in the words about the object. */
const failed = (id, reason) => ({
  id,
  error: new FrodoError(`Error processing ${id}`, new FrodoError(reason)),
});

beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-apps-push-'));
  push.mockResolvedValue([{ id: 'alpha/One' }]);
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('which realm and which application', () => {
  test('every realm of the tree, in the order of the folder names', async () => {
    put('realms/alpha/applications/One/application.json');

    expect(await configManagerImportApplications()).toBe(true);

    expect(push).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      undefined,
      'folder-name'
    );
  });

  test('what the library tells of an application that it wrote is a warning, and no failure', async () => {
    put('realms/alpha/applications/One/application.json');
    push.mockResolvedValue([
      {
        id: 'alpha/One',
        notices: ['no secret store of the realm maps the secret label zion'],
      },
    ]);

    expect(await configManagerImportApplications()).toBe(true);

    expect(console_.printMessage).toHaveBeenCalledWith(
      "application 'alpha/One': no secret store of the realm maps the secret label zion",
      'warn'
    );
  });

  test('a named application of the one realm folder that holds applications, the folder root read as the realm /', async () => {
    put('realms/root/applications/One/application.json');

    expect(await configManagerImportApplications('One')).toBe(true);

    expect(push).toHaveBeenCalledWith(
      expect.anything(),
      '/',
      { name: 'One' },
      'folder-name'
    );
  });

  test('a named application needs a single realm', async () => {
    put('realms/alpha/applications/One/application.json');
    put('realms/bravo/applications/One/application.json');

    expect(await configManagerImportApplications('One')).toBe(false);

    expect(messages()).toMatch(/specify a single realm/);
    expect(push).not.toHaveBeenCalled();
  });

  test('an empty id selects nothing and is not found: it never means all applications', async () => {
    put('realms/alpha/applications/One/application.json');

    expect(
      await configManagerImportApplications(undefined, 'alpha', true, '')
    ).toBe(false);

    expect(messages()).toMatch(/Application with id '' not found/);
    expect(push).not.toHaveBeenCalled();
  });

  test('a tree without a realms folder fails in plain words, whatever the realm and --allow-failures say', async () => {
    expect(
      await configManagerImportApplications(undefined, 'alpha', true)
    ).toBe(false);

    expect(messages()).toMatch(/There is no 'realms' folder/);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('what fails the command whatever --allow-failures says', () => {
  const run = async (outcomes, name = 'One') => {
    put('realms/alpha/applications/One/application.json');
    push.mockResolvedValue(outcomes);
    return configManagerImportApplications(name, 'alpha', true);
  };

  test('the named application is in no folder', async () => {
    expect(
      await run([
        failed(
          'alpha/One',
          'No folder of the realm holds the application that was selected.'
        ),
      ])
    ).toBe(false);
    expect(messages()).toMatch(
      /Application 'One' has no folder in realm alpha/
    );
  });

  test('its name is that of two applications of the tenant', async () => {
    expect(
      await run([
        failed(
          'alpha/One',
          'More than one application of the realm has this name, so it is not known which of them the folder is: nothing was written for it.'
        ),
      ])
    ).toBe(false);
  });

  test('the realm cannot be read, which is not an application that no folder holds', async () => {
    expect(
      await run([
        failed('realms/alpha/applications', 'the folder could not be listed'),
      ])
    ).toBe(false);
    expect(messages()).not.toMatch(/has no folder/);
  });

  test('only folders that cannot be used are answered for the name', async () => {
    expect(
      await run([failed('realms/alpha/applications/A/application.json', 'x')])
    ).toBe(false);
    expect(messages()).toMatch(
      /Application 'One' has no folder in realm alpha/
    );
  });

  // the library reads the list for a name inside the work of the application, so the outcome is named by the application
  test.each([
    'Error reading alpha realm applications',
    'Error reading the applications: the answer of the tenant holds no list',
  ])(
    'the list of the applications cannot be read, so whether it exists is not known: %s',
    async (words) => {
      expect(
        await run([
          {
            id: 'alpha/One',
            error: new FrodoError(
              'Error processing alpha/One',
              new FrodoError(words, new Error('boom'))
            ),
          },
        ])
      ).toBe(false);
      expect(console_.printError).toHaveBeenCalledTimes(1);
      expect(messages()).not.toMatch(/The exit code stays 0/);
    }
  );

  test('any other failure of the named application is not forgiven by the option either', async () => {
    expect(await run([failed('alpha/One', 'the connector refused it')])).toBe(
      false
    );
    expect(messages()).not.toMatch(/The exit code stays 0/);
  });

  test('a folder that is left alone for the selection is a warning and no failure', async () => {
    expect(
      await run([
        { id: 'alpha/One' },
        {
          id: 'realms/alpha/applications/A/application.json',
          skipped: 'left',
        },
      ])
    ).toBe(true);
    expect(messages()).toMatch(/A\/application.json': left/);
  });
});
