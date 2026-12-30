/**
 * The log commands create a log API key when the connection profile holds none, and save it into the profile. Nobody
 * asked for that save, so it is made as one that writes nothing that only an environment variable gives.
 */
import { jest } from '@jest/globals';

const held = {
  getHost: () => 'https://openam-matrix.example.com/am',
  setHost: jest.fn(),
  getUsername: () => held.username,
  setUsername: (value) => (held.username = value),
  getPassword: () => held.password,
  setPassword: (value) => (held.password = value),
  getLogApiKey: () => held.logApiKey,
  setLogApiKey: (value) => (held.logApiKey = value),
  getLogApiSecret: () => held.logApiSecret,
  setLogApiSecret: (value) => (held.logApiSecret = value),
};
const saveConnectionProfile = jest.fn(async () => true);
const createLogApiKey = jest.fn(async () => ({
  api_key_id: 'made-up-key',
  api_key_secret: 'made-up-secret',
}));
const allowCredentialStorage = jest.fn(async () => true);

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    cloud: {
      log: {
        getLogApiKeys: async () => [],
        createLogApiKey,
      },
    },
    conn: {
      getConnectionProfile: async () => ({
        tenant: 'https://openam-matrix.example.com/am',
        username: 'neo',
        password: 'made-up-password',
      }),
      saveConnectionProfile,
    },
  },
  state: held,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  createKeyValueTable: jest.fn(),
  createTable: jest.fn(),
  debugMessage: jest.fn(),
  failSpinner: jest.fn(),
  printError: jest.fn(),
  printMessage: jest.fn(),
  showSpinner: jest.fn(),
  succeedSpinner: jest.fn(),
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
jest.unstable_mockModule('../../src/ops/CredentialStorageOps', () => ({
  allowCredentialStorage,
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens: jest.fn(async () => true),
}));
jest.unstable_mockModule('../../src/utils/OperationRun', () => ({
  OperationRun: jest.fn(),
}));

const { ensureLogApiCredentials } = await import('../../src/ops/LogOps');

test('the save of a created log API key is one that nobody asked for', async () => {
  await expect(ensureLogApiCredentials()).resolves.toBe(true);

  expect(saveConnectionProfile).toHaveBeenCalledWith(
    'https://openam-matrix.example.com/am',
    { automatic: true }
  );
});

test('no log API key is made when it may not be saved, and the caller is told that this was said', async () => {
  held.username = undefined;
  held.password = undefined;
  held.logApiKey = undefined;
  held.logApiSecret = undefined;
  createLogApiKey.mockClear();
  saveConnectionProfile.mockClear();
  allowCredentialStorage.mockResolvedValueOnce(false);

  await expect(ensureLogApiCredentials([])).resolves.toBe(null);

  expect(allowCredentialStorage).toHaveBeenLastCalledWith(
    'https://openam-matrix.example.com/am',
    { adding: ['logApi'], allowLocalMasterKey: undefined, logApi: true }
  );
  expect(createLogApiKey).not.toHaveBeenCalled();
  expect(saveConnectionProfile).not.toHaveBeenCalled();
});
