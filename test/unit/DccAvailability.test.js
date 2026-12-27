import { jest } from '@jest/globals';

/**
 * Whether Direct Configuration Changes (DCC) applies to the tenant of the
 * session: what `readDccAvailability` answers for every shape of the two reads,
 * the second login that asks for `fr:idc:feature:read` (with `fr:am:*`, which a
 * login needs), and what it leaves as it was. The library is mocked, so the test sees every call.
 *
 * `frodo dcc session` against a fake tenant, with the real library, is
 * DccSessionFakeAm.test.js.
 */

const FEATURE_ID = 'customer-controlled-config';

/** An error as the library throws it when a login lacks a scope. */
const scopeError = () => {
  const inner = Object.assign(new Error('lacks scope'), {
    name: 'FrodoError',
    code: 'INSUFFICIENT_SCOPE',
  });
  return Object.assign(new Error('Error reading environment features'), {
    name: 'FrodoError',
    originalErrors: [inner],
  });
};

/** An error as the library throws it for an answer of the tenant. */
const httpError = (status, data) => {
  const inner = Object.assign(new Error('Request failed'), {
    name: 'AxiosError',
    response: { status, data },
  });
  return Object.assign(new Error('Error reading environment features'), {
    name: 'FrodoError',
    originalErrors: [inner],
  });
};

const calls = [];
let escalationHandler;
let credentialSource;
let info;
let features;
let readerFeatures;
let readerLoginError;
let readerConfig;
let readerState;
let readerLogin;
let readerFeatureReads;
let escalationDuringReads;

const exportRawConfig = jest.fn(async (options) => {
  calls.push(`raw ${options.path}`);
  escalationDuringReads.push(escalationHandler);
  if (info instanceof Error) throw info;
  return info;
});
const readEnvFeatures = jest.fn(async () => {
  calls.push('features');
  escalationDuringReads.push(escalationHandler);
  if (features instanceof Error) throw features;
  return features;
});
const createInstance = jest.fn((config) => {
  calls.push('createInstance');
  readerConfig = config;
  readerState = {
    setUseTokenCache: jest.fn(),
    setDebug: jest.fn(),
    setCurlirize: jest.fn(),
    setCurlirizeSecrets: jest.fn(),
  };
  readerLogin = jest.fn(async () => {
    calls.push('reader login');
    if (readerLoginError) throw readerLoginError;
  });
  readerFeatureReads = jest.fn(async () => {
    calls.push('reader features');
    if (readerFeatures instanceof Error) throw readerFeatures;
    return readerFeatures;
  });
  return {
    state: readerState,
    login: { getTokens: readerLogin },
    cloud: { env: { readEnvFeatures: readerFeatureReads } },
  };
});

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    utils: { constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' } },
    rawConfig: { exportRawConfig },
    cloud: { env: { readEnvFeatures } },
    createInstance,
  },
  state: {
    getPrivilegeEscalationHandler: () => escalationHandler,
    setPrivilegeEscalationHandler: (handler) => {
      escalationHandler = handler;
    },
    getActiveCredentialSource: () => credentialSource,
    getHost: () => 'https://openam-tenant.example.com/am',
    getServiceAccountId: () => 'sa-id',
    getServiceAccountJwk: () => ({ kid: 'sa-key' }),
    getAllowInsecureConnection: () => false,
    getAuthenticationHeaderOverrides: () => ({ 'x-proxy': 'yes' }),
    getDebug: () => true,
    getCurlirize: () => false,
    getCurlirizeSecrets: () => false,
  },
}));

const { readDccAvailability, isMissingScope } =
  await import('../../src/ops/cloud/DccAvailabilityOps');

const installed = [{ _id: FEATURE_ID, status: 'installed' }];
const uninstalled = [{ _id: FEATURE_ID, status: 'uninstalled' }];
const theHandler = async () => true;

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  escalationDuringReads = [];
  escalationHandler = theHandler;
  credentialSource = 'svcacct';
  info = { immutable: true, locked: false };
  features = installed;
  readerFeatures = installed;
  readerLoginError = undefined;
  readerConfig = undefined;
});

describe('the answer of the environment info', () => {
  test('is read from environment/info with the version of that API', async () => {
    await readDccAvailability();

    expect(exportRawConfig).toHaveBeenCalledWith({
      path: 'environment/info',
      apiVersion: { protocol: '1.0', resource: '1.0' },
    });
  });

  test('immutable false means direct changes, and no feature is read', async () => {
    info = { immutable: false, locked: false };

    expect(await readDccAvailability()).toEqual({ verdict: 'direct-changes' });
    expect(calls).toEqual(['raw environment/info']);
  });

  test.each([
    ['a refused read', new Error('401')],
    ['a tenant that refuses the scope', httpError(403, {})],
  ])('that fails (%s) is unknown, and no feature is read', async (_, error) => {
    info = error;

    expect(await readDccAvailability()).toEqual({ verdict: 'unknown' });
    expect(calls).toEqual(['raw environment/info']);
  });

  test.each([
    ['no immutable', {}],
    ['immutable as text', { immutable: 'true' }],
    ['no body', undefined],
  ])('with %s is unknown, and no feature is read', async (_, body) => {
    info = body;

    expect(await readDccAvailability()).toEqual({ verdict: 'unknown' });
    expect(calls).toEqual(['raw environment/info']);
  });
});

describe('the feature list of an immutable environment', () => {
  test('with the feature installed: DCC applies', async () => {
    expect(await readDccAvailability()).toEqual({ verdict: 'applies' });
    expect(calls).toEqual(['raw environment/info', 'features']);
  });

  test.each([
    ['uninstalled', uninstalled],
    ['not listed', [{ _id: 'remote-mcp', status: 'installed' }]],
    ['an empty list', []],
  ])('with the feature %s: DCC is not enabled', async (_, list) => {
    features = list;

    expect(await readDccAvailability()).toEqual({ verdict: 'not-enabled' });
  });

  test.each([
    ['a word it does not know', 'installing'],
    ['no status', undefined],
  ])('with %s for the feature: unknown', async (_, status) => {
    features = [{ _id: FEATURE_ID, status }];

    expect(await readDccAvailability()).toEqual({ verdict: 'unknown' });
  });

  test('that cannot be read for another reason is unknown and names no scope', async () => {
    features = new Error('the answer is not a list of features');

    expect(await readDccAvailability()).toEqual({
      verdict: 'unknown',
      featureScopeMissing: false,
    });
    expect(createInstance).not.toHaveBeenCalled();
  });
});

describe('a service account that the login gave no feature scope', () => {
  beforeEach(() => {
    features = scopeError();
  });

  test('is asked for the read scope and fr:am:*, with a login of its own that no token cache sees', async () => {
    readerFeatures = installed;

    expect(await readDccAvailability()).toEqual({ verdict: 'applies' });
    expect(calls).toEqual([
      'raw environment/info',
      'features',
      'createInstance',
      'reader login',
      'reader features',
    ]);
    expect(readerConfig).toEqual({
      host: 'https://openam-tenant.example.com/am',
      serviceAccountId: 'sa-id',
      serviceAccountJwk: { kid: 'sa-key' },
      serviceAccountScope: 'fr:am:* fr:idc:feature:read',
      deploymentType: 'cloud',
      allowInsecureConnection: false,
      authenticationHeaderOverrides: { 'x-proxy': 'yes' },
      isIGA: false,
      isPingFed: false,
    });
    expect(readerState.setUseTokenCache).toHaveBeenCalledWith(false);
    expect(readerState.setDebug).toHaveBeenCalledWith(true);
    // the credential is the service account's and nothing else: not a browser session that is cached
    expect(readerLogin).toHaveBeenCalledWith(
      false,
      false,
      ['cloud'],
      null,
      false,
      undefined,
      'svcacct'
    );
  });

  test('that holds the read scope and finds the feature uninstalled: DCC is not enabled', async () => {
    readerFeatures = uninstalled;

    expect(await readDccAvailability()).toEqual({ verdict: 'not-enabled' });
  });

  test.each([
    ['the second login is refused', () => (readerLoginError = new Error('x'))],
    ['the second read fails', () => (readerFeatures = new Error('x'))],
  ])('that has neither (%s): unknown, and the scope is what is missing', async (_, arrange) => {
    arrange();

    expect(await readDccAvailability()).toEqual({
      verdict: 'unknown',
      featureScopeMissing: true,
    });
  });

  test('a tenant that answers 403 for the scope is asked the same way', async () => {
    features = httpError(403, {
      message: 'The access token does not have sufficient scope',
    });

    expect(await readDccAvailability()).toEqual({ verdict: 'applies' });
    expect(createInstance).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['a user', 'user'],
    ['a browser', 'browser'],
    ['no', undefined],
  ])('a session of %s gets no second login: unknown, the scope missing', async (_, source) => {
    credentialSource = source;

    expect(await readDccAvailability()).toEqual({
      verdict: 'unknown',
      featureScopeMissing: true,
    });
    expect(createInstance).not.toHaveBeenCalled();
  });
});

describe('the session is left as it was', () => {
  test('no escalation to another credential while the check reads, and the handler is back afterwards', async () => {
    await readDccAvailability();

    expect(escalationDuringReads).toEqual([undefined, undefined]);
    expect(escalationHandler).toBe(theHandler);
  });

  test('the handler is back after a check that failed', async () => {
    info = new Error('401');

    await readDccAvailability();

    expect(escalationHandler).toBe(theHandler);
  });
});

describe('isMissingScope', () => {
  test.each([
    ['the library refusing before it sends', scopeError()],
    [
      'a 403 that says so in the message',
      httpError(403, {
        message: 'The access token does not have sufficient scope',
      }),
    ],
    ['a 403 with insufficient_scope', httpError(403, { error: 'insufficient_scope' })],
  ])('is true for %s', (_, error) => {
    expect(isMissingScope(error)).toBe(true);
  });

  test.each([
    ['a 403 for another reason', httpError(403, { message: 'Forbidden' })],
    ['a 401', httpError(401, { message: 'sufficient scope' })],
    ['an error with no answer', new Error('sufficient scope')],
    ['a text', 'sufficient scope'],
    ['nothing', undefined],
  ])('is false for %s', (_, error) => {
    expect(isMissingScope(error)).toBe(false);
  });

  test('looks a bounded way down, also in a list that holds itself', () => {
    const loop = Object.assign(new Error('loop'), { originalErrors: [] });
    loop.originalErrors.push(loop);

    expect(isMissingScope(loop)).toBe(false);
  });
});
