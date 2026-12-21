/**
 * What `frodo_discover` says as `authMode`, over the real state of the library and the real `buildRequestContext`
 * (the unit tests of `buildMcpServer` hand it a small state of their own). The word is the credential that the
 * library logged in with, which it records in `state.getActiveCredentialSource()` and chooses by rules of its own
 * (a preferred credential of the connection, a reused browser session, a deployment type), not the first
 * credential that the state holds. The context of a request is built from that same record, so a call that is
 * served by an instance of its own uses the credential that is said (a reused browser session and an Amster login
 * have no mode of their own: they are served with the state, which carries them). These are the states in which
 * the word is the mode of the context, and the states in which it is not.
 */
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: () => {},
  printError: () => {},
  verboseMessage: () => {},
}));
jest.unstable_mockModule('../../src/utils/settings/Version', () => ({
  getCliBuildTimestamp: () => 'test-build',
}));

const { frodo, state } = await import('@rockcarver/frodo-lib');
const { buildMcpServer, buildRequestContext } =
  await import('../../src/ops/McpServerOps.ts');

const HOST = 'https://openam-matrix.example.com/am';
const SECRETS = {
  serviceAccountId: 'MARKER-SERVICEACCOUNT-1',
  jwkKey: 'MARKER-JWKKEY-000001',
  user: 'MARKER-USER-00000001',
  password: 'MARKER-PASSWORD-00001',
  token: 'MARKER-TOKEN-0000001',
};
const SERVICE_ACCOUNT = {
  setServiceAccountId: SECRETS.serviceAccountId,
  setServiceAccountJwk: { kty: 'RSA', d: SECRETS.jwkKey },
};
const USER = { setUsername: SECRETS.user, setPassword: SECRETS.password };
const VERIFIED = {
  token: SECRETS.token,
  clientId: 'client',
  scopes: [],
  extra: { sessionToken: 'MARKER-SESSION-00001' },
};
const CLAIM_MAPPED = {
  token: SECRETS.token,
  clientId: 'client',
  scopes: [],
  extra: {
    resolvedServiceAccountId: SECRETS.serviceAccountId,
    resolvedServiceAccountJwk: { kty: 'RSA', d: SECRETS.jwkKey },
  },
};

const FIELDS = [
  'setHost',
  'setServiceAccountId',
  'setServiceAccountJwk',
  'setUsername',
  'setPassword',
  'setPreferredCredential',
  'setActiveCredentialSource',
];
const reset = () => {
  for (const field of FIELDS) {
    state[field](undefined);
  }
  state.setAuthMode('noninteractive');
};
beforeEach(reset);
afterAll(reset);

/** The word that `frodo_discover` says for a state, and the word that the context of the request alone would say. */
async function wordFor({ held, source, interactive, authInfo }) {
  state.setHost(HOST);
  for (const [setter, value] of Object.entries(held)) {
    state[setter](value);
  }
  if (interactive) {
    state.setAuthMode('interactive');
  }
  if (source) {
    state.setActiveCredentialSource(source);
  }
  const tools = buildMcpServer({
    policy: { name: 'read-only' },
    listTools: () => [{ name: 'frodo_discover', description: 'x' }],
    executeTool: async () => ({
      toolName: 'frodo_discover',
      data: { activeDeploymentType: 'classic' },
    }),
  })._registeredTools;
  const result = await tools.frodo_discover.handler(
    {},
    authInfo ? { http: { authInfo } } : {}
  );
  expect(result.isError).toBeUndefined();
  const text = result.content[0].text;
  for (const secret of Object.values(SECRETS)) {
    expect(text).not.toContain(secret);
  }
  return {
    said: JSON.parse(text).data.authMode,
    context: buildRequestContext(undefined, undefined, authInfo).auth.mode,
    data: JSON.parse(text).data,
  };
}

describe('the credential that the library logged in with is the one that frodo_discover says', () => {
  test.each([
    [
      'a cached browser session reused: a user name held and no password',
      { held: { setUsername: 'operator-subject' }, source: 'browser' },
      'state-config',
      'browser',
    ],
    [
      'an Amster login',
      { held: {}, source: 'amster' },
      'state-config',
      'amster',
    ],
  ])(
    'is the state itself, which carries the session or the key, in the context: %s',
    async (_name, setup, context, said) => {
      const answer = await wordFor(setup);

      expect(answer.context).toBe(context);
      expect(answer.said).toBe(said);
    }
  );

  test.each([
    [
      'sa-env: a service account in the environment',
      { held: SERVICE_ACCOUNT, source: 'svcacct' },
      'service-account',
    ],
    [
      'admin-args: a user and a password on the command line',
      { held: USER, source: 'user' },
      'admin-account',
    ],
    [
      'admin-env: a user and a password in the environment',
      { held: USER, source: 'user' },
      'admin-account',
    ],
    [
      'saved: a saved connection with a user and a password',
      { held: { ...USER, setPreferredCredential: 'user' }, source: 'user' },
      'admin-account',
    ],
    [
      'an interactive login, nothing else held',
      { held: {}, source: 'browser', interactive: true },
      'browser',
    ],
    [
      'a service account and a user both held, the preferred credential is the user',
      { held: { ...SERVICE_ACCOUNT, ...USER }, source: 'user' },
      'admin-account',
    ],
    [
      'a browser login while the connection also holds a user and a password',
      { held: USER, source: 'browser', interactive: true },
      'browser',
    ],
    [
      'a browser login while the connection also holds a service account and a user',
      {
        held: { ...SERVICE_ACCOUNT, ...USER },
        source: 'browser',
        interactive: true,
      },
      'browser',
    ],
  ])('is the mode of the context: %s', async (_name, setup, word) => {
    const answer = await wordFor(setup);

    expect(answer.context).toBe(word);
    expect(answer.said).toBe(word);
  });

  test.each([
    [
      'a service account and a user held, no login recorded yet',
      { ...SERVICE_ACCOUNT, ...USER },
      'service-account',
    ],
    ['a user held, no login recorded yet', USER, 'admin-account'],
    ['nothing held, no login recorded yet', {}, 'state-config'],
  ])(
    'says what the state holds when no login was recorded: %s',
    async (_name, held, word) => {
      const answer = await wordFor({ held });

      expect(answer.said).toBe(word);
    }
  );

  test.each([
    ['a verified identity', VERIFIED, 'user', 'bearer-token'],
    [
      'an identity that the claims map to a service account',
      CLAIM_MAPPED,
      'browser',
      'service-account',
    ],
  ])(
    'a request with %s says its own credential, whatever the process logged in with',
    async (_name, authInfo, source, word) => {
      const answer = await wordFor({ held: USER, source, authInfo });

      expect(answer.said).toBe(word);
    }
  );

  test('the versions are those of the library that is loaded and of the CLI', async () => {
    const { data } = await wordFor({ held: USER, source: 'user' });

    expect(data.server.lib).toEqual({
      version: frodo.utils.version.getVersion(),
    });
    expect(data.server.cli.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(data.service).toEqual({ policy: 'read-only' });
  });
});
