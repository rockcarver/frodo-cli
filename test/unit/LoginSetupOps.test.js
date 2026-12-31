/**
 * `frodo login setup`: what it writes, and the script allow list of the server,
 * which it changes only when the class is missing and the plan is approved.
 */
import vm from 'vm';
import { jest } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';

const escapableSelect = jest.fn();
jest.unstable_mockModule(
  '../../src/utils/interactive/EscapableSelectPrompt',
  () => ({ escapableSelect })
);
const printMessage = jest.fn();
const terminal = await import('../../src/utils/terminal/Console');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...terminal,
  printMessage,
}));

const CLASS = 'com.iplanet.sso.providers.dpro.SSOTokenIDImpl';
const notFound = Object.assign(new Error('not found'), { httpStatus: 404 });

const read = jest.fn();
const write = jest.fn();
const createClient = jest.fn();
frodo.oauth2oidc.client.readOAuth2Client = jest.fn(async () => {
  throw notFound;
});
frodo.oauth2oidc.client.createOAuth2Client = createClient;
frodo.script.readScript = jest.fn(async () => {
  throw notFound;
});
frodo.script.createScript = jest.fn();
frodo.info.getInfo = jest.fn(async () => ({ amVersion: '8.0.0' }));
frodo.scriptType.readScriptingEngineConfiguration = read;
frodo.scriptType.updateScriptingEngineConfiguration = write;

const { setupBrowserLogin, SESSION_CAPTURE_SCRIPT_BODY } =
  await import('../../src/ops/LoginSetupOps');

const options = {
  clientId: 'c',
  scriptId: 's',
  scriptName: 'n',
  scope: 'openid',
  enableDeviceGrant: false,
  assumeYes: true,
};
const printed = () => printMessage.mock.calls.map((call) => call[0]).join('\n');

beforeEach(() => {
  jest.clearAllMocks();
  state.setDeploymentType('forgeops');
  read.mockResolvedValue({ whiteList: ['java.lang.String'], maxThreads: 7 });
  write.mockResolvedValue({});
});

test('adds only the missing class and keeps everything else', async () => {
  await expect(setupBrowserLogin(options)).resolves.toBe(true);

  expect(write).toHaveBeenCalledWith('OAUTH2_ACCESS_TOKEN_MODIFICATION', {
    whiteList: ['java.lang.String', CLASS],
    maxThreads: 7,
  });
  expect(printed()).toContain('server-wide setting');
  expect(printed()).toContain('isConsentImplied: true');
  expect(printed()).toContain('To remove it again');
  expect(
    createClient.mock.calls[0][1].overrideOAuth2ClientConfig
  ).toMatchObject({
    statelessTokensEnabled: true,
    clientsCanSkipConsent: true,
  });
});

test('leaves a list that has the class alone', async () => {
  read.mockResolvedValue({ whiteList: [CLASS] });

  await expect(setupBrowserLogin(options)).resolves.toBe(true);

  expect(write).not.toHaveBeenCalled();
  expect(printed()).not.toContain('server-wide setting');
});

test('changes nothing when the plan is not approved', async () => {
  escapableSelect.mockResolvedValue(false);

  await setupBrowserLogin({ ...options, assumeYes: false });

  expect(write).not.toHaveBeenCalled();
  expect(createClient).not.toHaveBeenCalled();
});

test('says what to add by hand when the list cannot be read', async () => {
  read.mockRejectedValue(new Error('403'));

  await expect(setupBrowserLogin(options)).resolves.toBe(false);

  expect(write).not.toHaveBeenCalled();
  expect(createClient).toHaveBeenCalled();
  expect(printed()).toContain(`Add the class ${CLASS}`);
  expect(printed()).not.toContain('Done.');
});

test('writes nothing else, and fails, when the list cannot be written', async () => {
  write.mockRejectedValue(new Error('403'));

  await expect(setupBrowserLogin(options)).resolves.toBe(false);

  expect(createClient).not.toHaveBeenCalled();
  expect(frodo.script.createScript).not.toHaveBeenCalled();
  expect(printed()).toContain(`Add the class ${CLASS}`);
});

test('says how to undo the addition even when a later write fails', async () => {
  createClient.mockRejectedValueOnce(new Error('500'));

  await expect(setupBrowserLogin(options)).rejects.toThrow('500');

  expect(printed()).toContain('To remove it again');
});

test('claims no addition when the class appeared while the plan was open', async () => {
  read
    .mockResolvedValueOnce({ whiteList: [] })
    .mockResolvedValue({ whiteList: [CLASS] });

  await expect(setupBrowserLogin(options)).resolves.toBe(true);

  expect(write).not.toHaveBeenCalled();
  expect(printed()).not.toContain('To remove it again');
});

describe('the session-capture script', () => {
  const run = (session, addExtraData) => {
    const added = [];
    vm.runInNewContext(SESSION_CAPTURE_SCRIPT_BODY.join('\n'), {
      session,
      accessToken: {
        addExtraData: (key, value) => added.push(addExtraData(key, value)),
      },
    });
    return added;
  };
  const session = { getTokenID: () => 'sso' };

  test('passes a String where AM takes one', () => {
    expect(run(session, (key, value) => value)).toEqual(['sso']);
  });

  test('passes a function where AM takes a Supplier', () => {
    const supplier = (key, value) => {
      if (typeof value !== 'function') throw new Error("Can't find method");
      return value();
    };
    expect(run(session, supplier)).toEqual(['sso']);
  });

  test('adds nothing without a session', () => {
    expect(run(null, (key, value) => value)).toEqual([]);
    expect(run(undefined, (key, value) => value)).toEqual([]);
  });
});
