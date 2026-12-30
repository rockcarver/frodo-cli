import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';
import { Command, Option } from 'commander';

// A login of a saved service account asks for the scope list that the
// connection profile holds, so a scope that the account was granted later was
// never asked for. `frodo conn save` makes its login ask for the default list
// again (the library does that when it is told to, and turns the setting off
// when the service account has signed in), says in one line how the saved list
// changed, and says so when the list was not asked anew.

const HOST = 'https://openam-example.forgeblocks.com/am';

const getTokens = jest.fn();
const saveConnectionProfile = jest.fn();
const allowCredentialStorage = jest.fn(async () => true);
const printMessage = jest.fn();
let workDir;

// A stand-in for frodo-lib's state: setters store, getters read.
const store = {};
const state = new Proxy(
  {},
  {
    get: (_target, name) => (value) => {
      if (name === 'getDeploymentType') return 'cloud';
      if (name === 'getHost') return HOST;
      if (String(name).startsWith('set')) store[String(name).slice(3)] = value;
      else return store[String(name).slice(3)];
    },
  }
);

const profilesFile = () => path.join(workDir, 'Connections.json');

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state,
  frodo: {
    utils: { constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' } },
    cloud: { serviceAccount: { validateServiceAccount: jest.fn() } },
    conn: {
      addNewServiceAccount: jest.fn(),
      saveConnectionProfile,
      getConnectionProfilesPath: profilesFile,
      getConnectionProfileByHost: jest.fn(),
      findConnectionProfiles: (profiles, host) =>
        Object.entries(profiles)
          .filter(([tenant]) => tenant.includes(host))
          .map(([tenant, profile]) => ({ ...profile, tenant })),
    },
  },
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(...args);
      this.argument('[host]').argument('[username]').argument('[password]');
    }

    handleDefaultArgsAndOpts() {}

    withAlias(name) {
      return this.alias(name);
    }
  },
  preferredCredentialOption: new Option('--preferred-credential <type>'),
  allowLocalMasterKeyOption: new Option('--allow-local-master-key'),
  SecretOption: class extends Option {},
}));
jest.unstable_mockModule('../../src/ops/CredentialStorageOps', () => ({
  allowCredentialStorage,
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/ops/LogOps', () => ({
  provisionCreds: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  printError: jest.fn(),
  verboseMessage: jest.fn(),
  createObjectTable: jest.fn(),
  createTable: jest.fn(),
  debugMessage: jest.fn(),
  failSpinner: jest.fn(),
  showSpinner: jest.fn(),
  succeedSpinner: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));

const { default: setupConnSave } =
  await import('../../src/cli/conn/conn-save.ts');

async function save(host, options = {}) {
  process.exitCode = 0;
  const program = setupConnSave();
  const defaults = { sa: true, logApi: true, validate: true };
  for (const [key, value] of Object.entries({ ...defaults, ...options })) {
    program.setOptionValue(key, value);
  }
  await program._actionHandler.call(program, [host, undefined, undefined]);
}

/** A login of the service account: the library turns the setting off. */
const serviceAccountLogin = async () => {
  store.RenewServiceAccountScopes = false;
  return true;
};

const linesLike = (text) =>
  printMessage.mock.calls.filter(([message]) =>
    String(message).includes(text)
  );

const writeProfile = (profile) =>
  fs.writeFileSync(profilesFile(), JSON.stringify({ [HOST]: profile }));

const saved = (scope, svcacctId = 'matrix-sa') => ({
  svcacctId,
  ...(scope ? { svcacctScope: scope } : {}),
});

const changeLines = () =>
  printMessage.mock.calls
    .map(([message]) => String(message))
    .filter((message) => message.startsWith('Saved service account scopes'));

beforeEach(() => {
  jest.resetAllMocks();
  for (const key of Object.keys(store)) delete store[key];
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conn-save-scopes-'));
  getTokens.mockImplementation(serviceAccountLogin);
  saveConnectionProfile.mockResolvedValue(true);
  allowCredentialStorage.mockResolvedValue(true);
});

afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
  process.exitCode = 0;
});

describe('frodo conn save of a saved service account connection', () => {
  test('1: tells the library to ask for the default scopes before it logs in, given only a part of the host', async () => {
    writeProfile(saved('fr:am:* fr:idm:*'));
    let renewAtLogin;
    getTokens.mockImplementation(async () => {
      renewAtLogin = store.RenewServiceAccountScopes;
      return serviceAccountLogin();
    });

    await save('openam-example');

    expect(renewAtLogin).toBe(true);
    expect(saveConnectionProfile).toHaveBeenCalledTimes(1);
  });

  test('2: names the scopes that were added and dropped, in one line', async () => {
    writeProfile(saved('fr:am:* fr:autoaccess:* fr:idm:*'));
    saveConnectionProfile.mockImplementation(async () => {
      writeProfile(saved('fr:am:* fr:idc:feature:* fr:idm:* fr:idc:esv:*'));
      return true;
    });

    await save('openam-example');

    expect(changeLines()).toEqual([
      'Saved service account scopes changed: added fr:idc:feature:*, fr:idc:esv:*; dropped fr:autoaccess:*.',
    ]);
  });

  test('3: compares with what the profile held before the login, which may save it already', async () => {
    writeProfile(saved('fr:am:*'));
    getTokens.mockImplementation(async () => {
      writeProfile(saved('fr:am:* fr:idm:*'));
      return serviceAccountLogin();
    });

    await save('openam-example');

    expect(changeLines()).toEqual([
      'Saved service account scopes changed: added fr:idm:*.',
    ]);
  });

  test.each([
    ['nothing changed', saved('fr:am:* fr:idm:*'), saved('fr:idm:* fr:am:*')],
    ['the profile held no list', saved(undefined), saved('fr:am:*')],
    [
      'the account was replaced',
      saved('fr:am:*'),
      saved('fr:idm:*', 'zion-sa'),
    ],
  ])('4: says nothing when %s', async (_name, before, after) => {
    writeProfile(before);
    saveConnectionProfile.mockImplementation(async () => {
      writeProfile(after);
      return true;
    });

    await save('openam-example');

    expect(process.exitCode).toBe(0);
    expect(changeLines()).toEqual([]);
  });

  test('5: --no-validate logs in with nothing: the setting stays off and the save says that nothing was renewed', async () => {
    writeProfile(saved('fr:am:*'));

    await save('openam-example', { validate: false });

    expect(store.RenewServiceAccountScopes).toBeUndefined();
    expect(getTokens).not.toHaveBeenCalled();
    expect(linesLike('not renewed')).toEqual([
      [expect.stringContaining('--no-validate'), 'info'],
    ]);
  });

  test('6: a login that is not the service account is said, with what renews the scopes', async () => {
    writeProfile(saved('fr:am:*'));
    // another credential signs in: the setting is still on
    getTokens.mockResolvedValue(true);

    await save('openam-example');

    expect(saveConnectionProfile).toHaveBeenCalledTimes(1);
    expect(linesLike('not renewed')).toEqual([
      [expect.stringContaining('--credential svcacct'), 'warn'],
    ]);
  });

  test('7: nothing is said when the service account signed in', async () => {
    writeProfile(saved('fr:am:*'));

    await save('openam-example');

    expect(linesLike('not renewed')).toEqual([]);
  });

  test.each([
    ['no service account', {}],
    ['a service account without a saved list', saved(undefined)],
  ])(
    '8: a profile with %s has no list to renew, so nothing is said',
    async (_name, profile) => {
      writeProfile(profile);
      getTokens.mockResolvedValue(true);

      await save('openam-example', { sa: false });

      expect(process.exitCode).toBe(0);
      expect(linesLike('not renewed')).toEqual([]);
    }
  );
});
