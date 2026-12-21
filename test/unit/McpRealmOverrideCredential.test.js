/**
 * Which credential serves an MCP call that names a realm of its own, over the real state and the real library (the
 * unit tests of `buildMcpServer` hand it a small state of their own).
 *
 * Such a call is served by an instance that is built for it from the context of the request, not by the instance
 * that the server logged in with. The library chose the credential of that login once and recorded it
 * (`state.getActiveCredentialSource()`), so the instance of a call has to be built with that one: a profile that
 * holds a service account and a user, where the process logged in as the user (by the choice of the operator or
 * of the library), must not serve a call with the service account. Only when no login was recorded does the
 * state decide, by the order that it always had.
 *
 * These tests build the context the way the tools of the server do, and then the instance the way the server
 * does (`resolveFrodoForMcpRequest`). Most of them look at the instance that it holds; the last block lets the
 * instance log in against the fake tenant (test/utils/FakeAm.mjs) and reads the request log, because what an
 * instance logs in with is decided by the library, from what it holds and from the environment of the process (a
 * service account in `FRODO_SA_ID` and `FRODO_SA_JWK` is held by every instance).
 */
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: () => {},
  printError: () => {},
  verboseMessage: () => {},
}));
jest.unstable_mockModule('../../src/utils/settings/Version', () => ({
  getCliBuildTimestamp: () => 'test-build',
}));

const { startFakeAm } = await import('../utils/StartFakeAm.js');
const { readRequests, startsLogin } = await import('../utils/FakeAmLog.js');
const { frodo, state } = await import('@rockcarver/frodo-lib');
const { buildMcpServer, buildRequestContext, resolveFrodoForMcpRequest } =
  await import('../../src/ops/McpServerOps.ts');

const HOST = 'https://openam-matrix.example.com/am';
const SECRETS = {
  serviceAccountId: 'MARKER-SERVICEACCOUNT-1',
  jwkKey: 'MARKER-JWKKEY-000001',
  user: 'MARKER-USER-00000001',
  password: 'MARKER-PASSWORD-00001',
  token: 'MARKER-TOKEN-0000001',
  amsterKey: 'MARKER-AMSTERKEY-00001',
};
const SERVICE_ACCOUNT = {
  setServiceAccountId: SECRETS.serviceAccountId,
  setServiceAccountJwk: { kty: 'RSA', d: SECRETS.jwkKey },
};
const USER = { setUsername: SECRETS.user, setPassword: SECRETS.password };
const BOTH = { ...SERVICE_ACCOUNT, ...USER };
const AMSTER = { setAmsterPrivateKey: SECRETS.amsterKey };
// where the token cache of the process is; nothing is read or written there
const CACHE_PATH = path.join(
  os.tmpdir(),
  'frodo-realm-cred-cache',
  'TokenCache.json'
);

const reset = () => {
  jest.restoreAllMocks();
  // the state keeps an empty object for a key that was set to nothing, which no environment fallback can replace
  state.reset();
  state.setAuthMode('noninteractive');
  delete process.env.FRODO_SA_ID;
  delete process.env.FRODO_SA_JWK;
  delete process.env.FRODO_FORCE_LOGIN_AS_USER;
};
beforeEach(reset);
afterAll(reset);

/**
 * Puts a state of a process that logged in once: what it holds, and what the library recorded.
 * @param {object} setup `held` (setters and values), `source` (what the library recorded, if anything),
 * `interactive`, `host` (default: the sample host), `deploymentType` (and then an insecure connection, which the
 * fake tenant needs), `lost` (a getter of the state that now says nothing: the state cannot be asked to forget a
 * key, since it keeps an empty object for it)
 */
function logIn({
  held = {},
  source,
  interactive,
  host = HOST,
  deploymentType,
  lost,
}) {
  state.setHost(host);
  state.setRealm('alpha');
  if (deploymentType) {
    state.setDeploymentType(deploymentType);
    state.setAllowInsecureConnection(true);
  }
  for (const [setter, value] of Object.entries(held)) {
    state[setter](value);
  }
  if (interactive) {
    state.setAuthMode('interactive');
  }
  if (source !== undefined) {
    state.setActiveCredentialSource(source);
  }
  if (lost) {
    jest.spyOn(state, lost).mockReturnValue(undefined);
  }
}

/**
 * The tools of the server of the CLI over a service that remembers the context of the call that reached it (the
 * library builds the instance of a call from that context, and sends the request with it).
 */
function serverOf() {
  const reached = [];
  const tools = buildMcpServer({
    policy: { name: 'read-only' },
    listTools: () =>
      ['frodo_discover', 'frodo_dispatch_read_only', 'frodo_dispatch'].map(
        (name) => ({ name, description: name })
      ),
    executeTool: async (request) => {
      reached.push(request.context);
      return { toolName: request.toolName, data: { activeTarget: { HOST } } };
    },
  })._registeredTools;
  return { tools, reached };
}

/**
 * A call that names a realm, as the tool of the server receives it. The instance of the call is the one that the
 * server builds for that context (`resolveFrodoForMcpRequest`, with the realm of the process as the realm of the
 * instance that it logged in with).
 */
async function callWithRealm(
  realm,
  { tool = 'frodo_dispatch_read_only' } = {}
) {
  const { tools, reached } = serverOf();
  const result = await tools[tool].handler({ realm }, {});
  const context = reached[0];
  const instance =
    context && (await resolveFrodoForMcpRequest(context, frodo, 'alpha'));
  return { result, context, instance, reached };
}

/** The credentials that an instance holds, as words (and nothing of their values). */
function heldBy(instance) {
  const found = [];
  if (
    instance.state.getServiceAccountId() &&
    instance.state.getServiceAccountJwk()
  ) {
    found.push('service-account');
  }
  if (instance.state.getUsername() && instance.state.getPassword()) {
    found.push('admin-account');
  }
  return found;
}

describe('a call with a realm override is served with the credential that the process logged in with', () => {
  test.each([
    [
      'a service account and a user held, the process logged in as the user',
      { held: BOTH, source: 'user' },
      'state-config',
      ['admin-account'],
    ],
    [
      'a service account and a user held, the process logged in with the service account',
      { held: BOTH, source: 'svcacct' },
      'service-account',
      ['service-account'],
    ],
    [
      'a service account and a user held, the user chosen by a saved preference of the connection',
      { held: { ...BOTH, setPreferredCredential: 'user' }, source: 'user' },
      'state-config',
      ['admin-account'],
    ],
  ])('%s', async (_name, setup, mode, credentials) => {
    logIn(setup);

    const { result, context, instance } = await callWithRealm('bravo');

    expect(result.isError).toBeUndefined();
    expect(context.auth.mode).toBe(mode);
    expect(instance.state.getRealm()).toBe('bravo');
    expect(heldBy(instance)).toEqual(credentials);
  });

  test.each([
    [
      'a browser login while a service account and a user are held',
      { held: BOTH, source: 'browser', interactive: true },
      'browser',
    ],
    [
      'a cached browser session reused while a service account is held (the state is what carries it)',
      { held: SERVICE_ACCOUNT, source: 'browser' },
      'state-config',
    ],
    [
      'an Amster login while a service account is held',
      { held: { ...SERVICE_ACCOUNT, ...AMSTER }, source: 'amster' },
      'state-config',
    ],
  ])(
    '%s: neither the service account nor the user is the mode of the context',
    async (_name, setup, mode) => {
      logIn(setup);

      const { result, context } = await callWithRealm('bravo');

      expect(result.isError).toBeUndefined();
      expect(context.auth.mode).toBe(mode);
    }
  );

  test.each([['frodo_dispatch_read_only'], ['frodo_dispatch']])(
    'the tool %s does the same: the realm of the call is a realm of the instance',
    async (tool) => {
      logIn({ held: BOTH, source: 'user' });

      const { context, instance } = await callWithRealm('bravo', { tool });

      expect(context.auth.mode).toBe('state-config');
      expect(context.auth.config.realm).toBe('bravo');
      expect(heldBy(instance)).toEqual(['admin-account']);
    }
  );

  test('what frodo_discover says (authMode) and the credential that the instance of the call holds are one', async () => {
    for (const [source, held, word] of [
      ['user', BOTH, 'admin-account'],
      ['svcacct', BOTH, 'service-account'],
    ]) {
      reset();
      logIn({ held, source });
      const { tools } = serverOf();

      const discovered = JSON.parse(
        (await tools.frodo_discover.handler({}, {})).content[0].text
      );
      const { instance } = await callWithRealm('bravo');

      expect(discovered.data.authMode).toBe(word);
      expect(heldBy(instance)).toEqual([discovered.data.authMode]);
    }
  });

  test('a browser login: authMode and the mode of the context are the same word', async () => {
    logIn({ held: BOTH, source: 'browser', interactive: true });
    const { tools } = serverOf();

    const discovered = JSON.parse(
      (await tools.frodo_discover.handler({}, {})).content[0].text
    );
    const { context } = await callWithRealm('bravo');

    expect(discovered.data.authMode).toBe('browser');
    expect(context.auth.mode).toBe(discovered.data.authMode);
  });
});

describe('a call with a realm override, when no login was recorded, is served by the credential that the state holds first', () => {
  test.each([
    ['a service account and a user held', BOTH, false, 'service-account'],
    ['a service account held', SERVICE_ACCOUNT, false, 'service-account'],
    ['a user held', USER, false, 'admin-account'],
    ['a user held, an interactive login', USER, true, 'admin-account'],
    [
      'a service account held, an interactive login',
      SERVICE_ACCOUNT,
      true,
      'service-account',
    ],
    ['an interactive login, nothing else held', {}, true, 'browser'],
    ['nothing held', {}, false, 'state-config'],
  ])('%s', async (_name, held, interactive, mode) => {
    logIn({ held, interactive });

    const { result, context } = await callWithRealm('bravo');

    expect(result.isError).toBeUndefined();
    expect(context.auth.mode).toBe(mode);
  });
});

describe('a process that holds one credential serves a call with a realm override as it always did', () => {
  test.each([
    ['a service account', SERVICE_ACCOUNT, 'svcacct', false, 'service-account'],
    ['a user and a password', USER, 'user', false, 'state-config'],
    ['an interactive login', {}, 'browser', true, 'browser'],
    [
      'a cached browser session (a user name without a password)',
      { setUsername: SECRETS.user },
      'browser',
      false,
      'state-config',
    ],
    ['an Amster login', AMSTER, 'amster', false, 'state-config'],
  ])('%s', async (_name, held, source, interactive, mode) => {
    logIn({ held, source, interactive });

    const { result, context, instance } = await callWithRealm('bravo');

    expect(result.isError).toBeUndefined();
    expect(context.auth.mode).toBe(mode);
    expect(instance.state.getRealm()).toBe('bravo');
  });

  test('the service account of the process is the one that the instance holds', async () => {
    logIn({ held: SERVICE_ACCOUNT, source: 'svcacct' });

    const { instance } = await callWithRealm('bravo');

    expect(instance.state.getServiceAccountId()).toBe(SECRETS.serviceAccountId);
    expect(heldBy(instance)).toEqual(['service-account']);
  });

  test('the user of the process is the one that the instance holds', async () => {
    logIn({ held: USER, source: 'user' });

    const { instance } = await callWithRealm('bravo');

    expect(instance.state.getUsername()).toBe(SECRETS.user);
    expect(heldBy(instance)).toEqual(['admin-account']);
  });
});

describe('the instance of a call is told which credential it is for, so that nothing else that is held can take its place', () => {
  test('a user: the context names the user, carries the user and the realm of the call, and carries no service account', async () => {
    logIn({ held: BOTH, source: 'user' });

    const { context, instance } = await callWithRealm('bravo');

    expect(context.auth.config).toMatchObject({
      host: HOST,
      username: SECRETS.user,
      password: SECRETS.password,
      realm: 'bravo',
      defaultCredential: 'user',
    });
    expect(context.auth.config.serviceAccountId).toBeUndefined();
    expect(context.auth.config.serviceAccountJwk).toBeUndefined();
    expect(instance.state.getPreferredCredential()).toBe('user');
  });

  // The library copies the token cache of the process into an instance only for the two modes that it knows (a service
  // account and an admin account), so the copy of a user carries the switch and the path itself. Without them every
  // call with a realm of its own logs in again, and leaves a session behind. The copy also carries the other
  // settings of the connection that the instance of an admin account always had (the debug and curl output).
  test.each([true, false])(
    'a user: the context carries the settings of the connection and the token cache of the process (cache on: %s), as the instance has to share them',
    async (cacheOn) => {
      logIn({ held: USER, source: 'user', deploymentType: 'cloud' });
      jest.spyOn(state, 'getUseTokenCache').mockReturnValue(cacheOn);
      jest.spyOn(state, 'getDebug').mockReturnValue(true);
      jest.spyOn(state, 'getCurlirize').mockReturnValue(true);
      state.setTokenCachePath(CACHE_PATH);

      const { context, instance } = await callWithRealm('bravo');

      expect(context.auth.config).toMatchObject({
        deploymentType: 'cloud',
        allowInsecureConnection: true,
        debug: true,
        curlirize: true,
        useTokenCache: cacheOn,
        tokenCachePath: CACHE_PATH,
      });
      expect(instance.state.getDeploymentType()).toBe('cloud');
      expect(instance.state.getTokenCachePath()).toBe(CACHE_PATH);
    }
  );

  test.each([
    ['a cached browser session', { held: BOTH, source: 'browser' }, 'browser'],
    [
      'an Amster login',
      { held: { ...BOTH, ...AMSTER }, source: 'amster' },
      'amster',
    ],
  ])(
    '%s: the instance prefers the credential that the process logged in with',
    async (_name, setup, preferred) => {
      logIn(setup);

      const { context, instance } = await callWithRealm('bravo');

      expect(context.auth.mode).toBe('state-config');
      expect(context.auth.config.defaultCredential).toBe(preferred);
      expect(context.auth.config.realm).toBe('bravo');
      expect(instance.state.getPreferredCredential()).toBe(preferred);
    }
  );

  test('a service account: the instance holds only that credential, as before', async () => {
    logIn({ held: BOTH, source: 'svcacct' });

    const { context, instance } = await callWithRealm('bravo');

    expect(context.auth.mode).toBe('service-account');
    expect(heldBy(instance)).toEqual(['service-account']);
  });
});

describe('a verified identity of the request is served as it was, whatever the process logged in with', () => {
  const VERIFIED = {
    token: SECRETS.token,
    clientId: 'client',
    scopes: [],
    extra: {},
  };
  const CLAIM_MAPPED = {
    ...VERIFIED,
    extra: {
      resolvedServiceAccountId: SECRETS.serviceAccountId,
      resolvedServiceAccountJwk: { kty: 'RSA', d: SECRETS.jwkKey },
    },
  };

  test.each([
    ['user', VERIFIED, 'bearer-token'],
    ['svcacct', VERIFIED, 'bearer-token'],
    ['browser', CLAIM_MAPPED, 'service-account'],
    ['user', CLAIM_MAPPED, 'service-account'],
  ])(
    'the process logged in as %s: the request is served as %#',
    (source, authInfo, mode) => {
      logIn({ held: BOTH, source });

      expect(buildRequestContext('bravo', undefined, authInfo).auth.mode).toBe(
        mode
      );
    }
  );

  test('a request that carries a verified identity is not refused when the credential that the process recorded is not held', () => {
    logIn({ held: {}, source: 'svcacct' });

    expect(
      buildRequestContext('bravo', undefined, {
        token: SECRETS.token,
        clientId: 'client',
        scopes: [],
      }).auth.mode
    ).toBe('bearer-token');
  });
});

describe('a call with a realm override is refused when the credential that the process logged in with is not held', () => {
  /** What the refusal says: no value, no option, and the word of the credential or no word at all. */
  const expectRefusal = (call, wording) => {
    expect(call.result.isError).toBe(true);
    expect(call.reached).toEqual([]);
    const text = call.result.content[0].text;
    expect(text).toMatch(wording);
    expect(text).not.toMatch(/--[a-z]/);
    for (const secret of Object.values(SECRETS)) {
      expect(text).not.toContain(secret);
    }
  };
  const HELD_NOT = /logged in with \(.+\) is no longer held/;

  test.each([
    [
      'a service account was used and only a user is held now',
      { held: USER, source: 'svcacct' },
    ],
    [
      'a service account was used and nothing is held now',
      { held: {}, source: 'svcacct' },
    ],
    [
      'a service account was used and the key is gone',
      {
        held: { setServiceAccountId: SECRETS.serviceAccountId, ...USER },
        source: 'svcacct',
        lost: 'getServiceAccountJwk',
      },
    ],
    [
      'a service account was used and the identifier is gone',
      {
        held: {
          setServiceAccountJwk: { kty: 'RSA', d: SECRETS.jwkKey },
          ...USER,
        },
        source: 'svcacct',
      },
    ],
    [
      'a user was used and only a service account is held now',
      { held: SERVICE_ACCOUNT, source: 'user' },
    ],
    [
      'a user was used and the password is gone, a service account is held',
      {
        held: { setUsername: SECRETS.user, ...SERVICE_ACCOUNT },
        source: 'user',
      },
    ],
    [
      'a user was used and the user name is gone, a service account is held',
      {
        held: { setPassword: SECRETS.password, ...SERVICE_ACCOUNT },
        source: 'user',
      },
    ],
    [
      'a browser login was used and the host is gone',
      { held: BOTH, source: 'browser', interactive: true, host: '' },
    ],
    [
      'a cached browser session was used and the host is gone',
      { held: BOTH, source: 'browser', host: '' },
    ],
    [
      'an Amster login was used and the host is gone',
      { held: { ...BOTH, ...AMSTER }, source: 'amster', host: '' },
    ],
    [
      'an Amster login was used and the key is gone, a user is held',
      { held: BOTH, source: 'amster' },
    ],
  ])('%s', async (_name, setup) => {
    logIn(setup);

    expectRefusal(await callWithRealm('bravo'), HELD_NOT);
  });

  test.each([
    ['a text that is no source', 'sso'],
    ['the name of a property of every object', 'toString'],
    ['the name of the prototype of an object', '__proto__'],
    ['an empty text', ''],
    ['a case variant of a source', 'SVCACCT'],
    ['a case variant of another source', 'Browser'],
    ['a source with a space', 'user '],
    ['the word of a credential, not its source', 'service-account'],
    ['null', null],
    ['a number', 0],
    ['an object', { toString: () => 'svcacct' }],
    ['an object that is a text', new String('svcacct')],
    ['a list', ['svcacct']],
  ])(
    'a recorded source that is not one of the four selects nothing: %s',
    async (_name, source) => {
      logIn({ held: BOTH });
      state.setActiveCredentialSource(source);

      expectRefusal(
        await callWithRealm('bravo'),
        /recorded a credential that it does not know/
      );
    }
  );

  test('a state that cannot say what it logged in with refuses the call, and does not choose a credential', async () => {
    logIn({ held: BOTH });
    jest.spyOn(state, 'getActiveCredentialSource').mockImplementation(() => {
      throw new Error('no state');
    });
    const { tools, reached } = serverOf();

    const result = await tools.frodo_dispatch_read_only.handler(
      { realm: 'bravo' },
      {}
    );

    expect(result.isError).toBe(true);
    expect(reached).toEqual([]);
  });

  test.each([
    ['the password of a user', 'user', USER, 'getPassword'],
    [
      'the key of a service account',
      'svcacct',
      SERVICE_ACCOUNT,
      'getServiceAccountJwk',
    ],
    ['the key of an Amster login', 'amster', AMSTER, 'getAmsterPrivateKey'],
  ])(
    'a getter of %s that throws refuses the call with the sentence of the server, not the text of the getter',
    async (_name, source, held, getter) => {
      logIn({ held, source });
      jest.spyOn(state, getter).mockImplementation(() => {
        throw new Error(`boom ${SECRETS.password}`);
      });

      const call = await callWithRealm('bravo');

      expectRefusal(call, /could not be read/);
      expect(call.result.content[0].text).not.toContain('boom');
    }
  );

  test('a refusal is a refusal of the call, not of the server: the next call with a held credential is served', async () => {
    logIn({ held: USER, source: 'svcacct' });
    expectRefusal(await callWithRealm('bravo'), HELD_NOT);

    reset();
    logIn({ held: USER, source: 'user' });
    const { result, instance } = await callWithRealm('bravo');

    expect(result.isError).toBeUndefined();
    expect(heldBy(instance)).toEqual(['admin-account']);
  });
});

describe('a call that is served by the instance that the server logged in with is not refused, and its context is the one that the state holds first', () => {
  test.each([
    [
      'a service account was used and only a user is held',
      USER,
      'svcacct',
      false,
      'admin-account',
    ],
    [
      'a user was used and only a service account is held',
      SERVICE_ACCOUNT,
      'user',
      false,
      'service-account',
    ],
    ['a text that is no source', BOTH, 'sso', false, 'service-account'],
    [
      'a user was used, a service account is held too',
      BOTH,
      'user',
      false,
      'service-account',
    ],
    [
      'a browser login on an interactive state that also holds a service account and a user',
      BOTH,
      'browser',
      true,
      'service-account',
    ],
    [
      'a browser login on an interactive state that also holds a user',
      USER,
      'browser',
      true,
      'admin-account',
    ],
    [
      'a cached browser session (a user name without a password)',
      { setUsername: SECRETS.user },
      'browser',
      false,
      'state-config',
    ],
  ])('%s', async (_name, held, source, interactive, mode) => {
    logIn({ held, source, interactive });
    const { tools, reached } = serverOf();

    const sameRealm = await tools.frodo_dispatch_read_only.handler(
      { realm: 'alpha' },
      {}
    );
    const noRealm = await tools.frodo_dispatch_read_only.handler({}, {});
    const discovered = await tools.frodo_discover.handler({}, {});

    for (const result of [sameRealm, noRealm, discovered]) {
      expect(result.isError).toBeUndefined();
    }
    expect(reached.map((context) => context.auth.mode)).toEqual([
      mode,
      mode,
      mode,
    ]);
    // the realm of the call is the realm of the process: the instance of the process serves it
    expect(await resolveFrodoForMcpRequest(reached[0], frodo, 'alpha')).toBe(
      frodo
    );
  });

  test('a state that cannot say what it logged in with still serves a call of the instance of the process, with the first credential that the state holds', async () => {
    logIn({ held: BOTH });
    jest.spyOn(state, 'getActiveCredentialSource').mockImplementation(() => {
      throw new Error('no state');
    });
    const { tools, reached } = serverOf();

    const result = await tools.frodo_dispatch_read_only.handler({}, {});

    expect(result.isError).toBeUndefined();
    expect(reached.map((context) => context.auth.mode)).toEqual([
      'service-account',
    ]);
  });
});

describe('a service account in the environment of the process does not take the place of the credential that the process logged in with', () => {
  // A throwaway key, made when the test process starts. Every instance holds it: the state falls back to the
  // environment for a service account that it was not given.
  const ENVIRONMENT_KEY = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
  const STATE_SERVICE_ACCOUNT = {
    setServiceAccountId: 'sa-state-id',
    setServiceAccountJwk: JSON.parse(ENVIRONMENT_KEY),
  };
  let fake;
  let directory;
  let recordPath;

  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-realm-cred-'));
    recordPath = path.join(directory, 'requests.jsonl');
    fake = await startFakeAm({
      recordPath,
      journey: 'password',
      sessionTtlSeconds: 3600,
    });
    process.env.FRODO_SA_ID = 'sa-environment-id';
    process.env.FRODO_SA_JWK = ENVIRONMENT_KEY;
  });
  afterEach(() => {
    fake.stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  /**
   * Logs the instance of a call with a realm override in against the fake tenant, and says what it logged in with:
   * a login of a user is an authenticate call, a login of a service account is a token request of the client of the
   * service accounts (the fake tenant does not finish either, which is of no interest here).
   */
  async function loggedInWith(setup) {
    logIn({ ...setup, host: `http://127.0.0.1:${fake.port}/am` });
    const { instance } = await callWithRealm('bravo');
    await instance.login.getTokens().catch(() => undefined);
    const requests = readRequests(recordPath);
    return {
      user: requests.some(startsLogin),
      serviceAccount: requests.some(
        (request) =>
          request.method === 'POST' &&
          request.url.includes('/oauth2/access_token') &&
          String(request.body).includes('client_id=service-account')
      ),
    };
  }

  test.each([
    [
      'a user, a cloud deployment',
      { held: USER, source: 'user', deploymentType: 'cloud' },
      {},
    ],
    [
      'a user, a cloud deployment of unknown type (nothing says the type)',
      { held: USER, source: 'user' },
      {},
    ],
    [
      'a user that the operator forced (the variable of the force of the login of the user), a cloud deployment',
      { held: USER, source: 'user', deploymentType: 'cloud' },
      { FRODO_FORCE_LOGIN_AS_USER: '1' },
    ],
    [
      'a user, a cloud deployment, and the state holds a service account as well',
      { held: BOTH, source: 'user', deploymentType: 'cloud' },
      {},
    ],
    [
      'a user, a classic deployment (the service account is no credential there)',
      { held: USER, source: 'user', deploymentType: 'classic' },
      {},
    ],
  ])(
    'the login is the one of the user: %s',
    async (_name, setup, environment) => {
      Object.assign(process.env, environment);

      expect(await loggedInWith(setup)).toEqual({
        user: true,
        serviceAccount: false,
      });
    }
  );

  test.each([
    [
      'a service account of the state, a cloud deployment',
      {
        held: STATE_SERVICE_ACCOUNT,
        source: 'svcacct',
        deploymentType: 'cloud',
      },
    ],
    [
      'a service account of the state and a user of the state, a cloud deployment',
      {
        held: { ...STATE_SERVICE_ACCOUNT, ...USER },
        source: 'svcacct',
        deploymentType: 'cloud',
      },
    ],
  ])(
    'the login is the one of the service account: %s',
    async (_name, setup) => {
      expect(await loggedInWith(setup)).toEqual({
        user: false,
        serviceAccount: true,
      });
    }
  );

  test.each([
    ['a user name, no password', { setUsername: SECRETS.user }],
    ['a user and a password', USER],
  ])(
    'a browser session that the process reused, a cloud deployment, %s held: the instance logs in with nothing else',
    async (_name, held) => {
      expect(
        await loggedInWith({ held, source: 'browser', deploymentType: 'cloud' })
      ).toEqual({ user: false, serviceAccount: false });
    }
  );
});
