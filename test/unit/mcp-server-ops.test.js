/**
 * Unit tests for the MCP HTTP transport layer (McpServerOps.ts): signal
 * handling, EADDRINUSE ergonomics, Host allow-list computation, the bearer
 * auth helper, the gates in front of the SDK request handler, and what a
 * client sees of the SDK handler's answers.
 *
 * Mocking mirrors ThemeConfig.test.js: the real import graph pulls in all of
 * frodo-lib (whose bundled ESM cannot load under jest's ESM runtime), so a
 * minimal frodo-lib surface plus Console/Version are mocked BEFORE the
 * dynamic import of the module under test. The MCP SDK packages are the real
 * ones — the SDK is exactly what the transport wraps, so exercising it keeps
 * every cell about its answers honest against real SDK semantics (a cell that
 * fails after an SDK update shows a real difference). The one thing done to
 * it is a pass-through that keeps the handlers it creates, so that a cell can
 * see that the server closes its handler.
 */
import childProcess from 'node:child_process';
import fsPromise from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import osPromise from 'node:os';
import pathPromise from 'node:path';
import { jest } from '@jest/globals';

// ESM tests have no `require`; alias the pieces the tests need.
const { request: httpRequest } = http;
// The launcher test below needs fs/os/path; `path` is also used by the
// resolveMcpAuthTokenValue import at line ~330 in its own scope.

// Overridable per-test; buildAmTokenInfoVerifier's tests reassign this.
let mockGetTokenInfo = async () => {
  throw new Error('getTokenInfo mock not configured');
};
// Overridable per-test; buildRequestContext's bearer-token tests reassign
// these. Every other existing test in this file relies on the undefined
// default (no host configured).
let mockStateHost;
// Overridable per-test; buildErrorResult's note for a session that needs re-authentication.
let mockNeedsReauthentication = false;
let mockStateDeploymentType;
// Overridable per-test; the tests of the text of a tool result set these.
let mockStateSecrets = {};
// whether the person who started the server lets the results of its tools show secrets (`--show-secrets`)
let mockShowSecrets = false;
// Overridable per-test; the requirement for post-quantum TLS (PqcOps.test.js covers the rules of it).
let mockRequirePqc = false;
// Overridable per-test; the tests of what frodo_discover says about the credential set these. A mode of the
// context of a request is chosen by what the state holds: a service account, else a user name and password,
// else an interactive login, else the state itself.
let mockStateAuth = {};
// Overridable per-test; the version that the library reports.
let mockLibVersion = () => '5.0.0-72';
// Overridable per-test; the credential that the library recorded as the one it logged in with
// (`state.getActiveCredentialSource()`): 'svcacct', 'user', 'browser' or 'amster', and undefined before a login.
let mockActiveCredentialSource = () => undefined;
// Overridable per-test; external-IDP verifier/resolver tests reassign these.
let mockVerifyJwtAgainstJwks = async () => {
  throw new Error('verifyJwtAgainstJwks mock not configured');
};
let mockGetAdditionalServiceAccount = async () => {
  throw new Error('getAdditionalServiceAccount mock not configured');
};

// The part of the capability inventory of the library that the text of a replaced result reads: whether a
// capability pages, and the sentence of its descriptor on how to narrow a result that is large. The inventory
// is read once per process, so this list is fixed.
const LARGE_RESULT_HINT =
  'Read one part of a large entity with `idm.config.readSubConfigEntity`, giving `entityId` and `name`.';
const PAGE_HINT =
  'Pass a smaller `pageSize`, or `fields` that name only the properties that you need.';
const mockCapabilityInventory = [
  { id: 'authn.journey.readJourneys', supportsPaging: true },
  { id: 'agent.readAIAgent', supportsPaging: false },
  {
    id: 'idm.config.readConfigEntity',
    supportsPaging: false,
    largeResultHint: LARGE_RESULT_HINT,
  },
  {
    id: 'idm.managed.queryManagedObjects',
    supportsPaging: true,
    largeResultHint: PAGE_HINT,
  },
  // a search that does not page: it has no pageSize to ask for fewer items with
  { id: 'cloud.log.searchEvents', supportsPaging: false },
];

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  // Pulled in transitively via ./AuthenticateOps.js's getUseDeviceFlow
  // import (frodo-cli's own AuthenticateOps.ts destructures frodo.login/
  // frodo.utils.constants at module top level) — only needs to exist, this
  // test never exercises browser-login auth mode.
  frodo: {
    mcp: {
      buildCapabilityInventory: () => mockCapabilityInventory,
    },
    login: {
      getTokens: async () => ({}),
      getTokensInteractive: async () => ({}),
    },
    oauth2oidc: {
      endpoint: {
        getTokenInfo: (...args) => mockGetTokenInfo(...args),
      },
    },
    conn: {
      getAdditionalServiceAccount: (...args) =>
        mockGetAdditionalServiceAccount(...args),
    },
    utils: {
      version: { getVersion: () => mockLibVersion() },
      constants: { DEPLOYMENT_TYPES: [] },
      jose: {
        verifyJwtAgainstJwks: (...args) => mockVerifyJwtAgainstJwks(...args),
      },
    },
  },
  state: {
    // Overridable by buildRequestContext's bearer-token tests; every other
    // existing test in this file relies on the undefined default.
    getHost: () => mockStateHost,
    getRealm: () => undefined,
    getServiceAccountId: () => mockStateAuth.serviceAccountId,
    getServiceAccountJwk: () => mockStateAuth.serviceAccountJwk,
    getUsername: () => mockStateAuth.username,
    getPassword: () => mockStateAuth.password ?? mockStateSecrets.password,
    getCookieName: () => mockStateSecrets.cookieName,
    getAuthenticationHeaderOverrides: () =>
      mockStateSecrets.authenticationOverrides,
    getConfigurationHeaderOverrides: () =>
      mockStateSecrets.configurationOverrides,
    getBearerToken: () => mockStateSecrets.bearer,
    getPfBearerToken: () => mockStateSecrets.pfBearer,
    getCookieValue: () => mockStateSecrets.cookie,
    getDeploymentType: () => mockStateDeploymentType,
    getAllowInsecureConnection: () => false,
    // without the requirement for post-quantum TLS the requests of the server are plain fetch
    getRequirePqc: () => mockRequirePqc,
    getDebug: () => false,
    getCurlirize: () => false,
    getState: () => ({}),
    getAuthMode: () => mockStateAuth.authMode ?? 'noninteractive',
    getActiveCredentialSource: () => mockActiveCredentialSource(),
    getAdminClientRedirectUri: () => undefined,
    getBrowserLoginClientId: () => undefined,
    getBrowserLoginScope: () => undefined,
    getBrowserLoginRedirectPort: () => undefined,
    getNeedsReauthentication: () => mockNeedsReauthentication,
    getShowSecretsInToolResults: () => mockShowSecrets,
  },
}));

const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => {
    printed.push({ msg: String(msg), type });
  },
  // Pulled in transitively via ./AuthenticateOps.js's getUseDeviceFlow
  // import — only need to exist, this test never exercises them.
  printError: () => {},
  verboseMessage: () => {},
}));

jest.unstable_mockModule('../../src/utils/settings/Version', () => ({
  getCliBuildTimestamp: () => 'test-build',
}));

// The real SDK, with the handlers that it creates kept (nothing else changes).
const actualSdkServer = await import('@modelcontextprotocol/server');
const createdHandlers = [];
jest.unstable_mockModule('@modelcontextprotocol/server', () => ({
  ...actualSdkServer,
  createMcpHandler: (...args) => {
    const handler = actualSdkServer.createMcpHandler(...args);
    createdHandlers.push(handler);
    return handler;
  },
}));

const {
  buildAmOAuthMetadata,
  buildAmTokenInfoVerifier,
  buildClaimMappedCredentialResolver,
  buildDcrRegistrationResponse,
  buildErrorResult,
  buildExternalIdpVerifier,
  buildMcpServer,
  buildRequestContext,
  buildSuccessResult,
  computeHttpAllowedHosts,
  isLoopbackBindHost,
  registerServerCrashHandlers,
  replyToTool,
  resolveFrodoForMcpRequest,
  resolveForwardedResourceValue,
  resolveResourceServerUrl,
  startHttpTransport,
  verifyMcpBearerAuthorization,
  verifyMcpOAuthBearerToken,
} = await import('../../src/ops/McpServerOps.ts');
const { MCP_SERVER_DISCOVERY_INSTRUCTIONS } =
  await import('../../src/ops/McpServerMetadata.ts');

describe('resolveFrodoForMcpRequest', () => {
  test('uses the singleton facade to resolve a different request realm', async () => {
    const scopedInstance = {};
    const context = { realm: 'other-realm' };
    const resolveRequestScopedFrodo = jest.fn(() => scopedInstance);
    const singleton = {
      mcp: {
        getRealmFromContext: jest.fn(() => 'other-realm'),
        resolveRequestScopedFrodo,
      },
    };

    await expect(
      resolveFrodoForMcpRequest(context, singleton, 'default')
    ).resolves.toBe(scopedInstance);
    expect(resolveRequestScopedFrodo).toHaveBeenCalledWith(context);
  });

  test('reuses the singleton when no different realm is requested', async () => {
    const context = {};
    const resolveRequestScopedFrodo = jest.fn();
    const singleton = {
      mcp: {
        getRealmFromContext: jest.fn(() => undefined),
        resolveRequestScopedFrodo,
      },
    };

    await expect(
      resolveFrodoForMcpRequest(context, singleton, 'default')
    ).resolves.toBe(singleton);
    expect(resolveRequestScopedFrodo).not.toHaveBeenCalled();
  });

  test('reuses the singleton when the requested realm matches its realm', async () => {
    const context = { realm: 'default' };
    const resolveRequestScopedFrodo = jest.fn();
    const singleton = {
      mcp: {
        getRealmFromContext: jest.fn(() => 'default'),
        resolveRequestScopedFrodo,
      },
    };

    await expect(
      resolveFrodoForMcpRequest(context, singleton, 'default')
    ).resolves.toBe(singleton);
    expect(resolveRequestScopedFrodo).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Binds an ephemeral port, reads it back, and releases it. */
function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

/**
 * Starts the transport and resolves once the listener accepts connections.
 *
 * Returns the transport's shutdown promise itself (NOT an async wrapper):
 * awaiting an `async` helper here would adopt the shutdown promise and block
 * the test until the server stops, instead of handing it back for the
 * afterEach cleanup to resolve.
 */
function startServer(bindHost, port, options) {
  return startHttpTransport(
    { listTools: () => [] },
    bindHost,
    port,
    undefined,
    options
  );
}

/** Polls until the port accepts connections (or the deadline passes). */
function waitForListening(bindHost, port, deadlineMs = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tryConnect = () => {
      const socket = net.connect(port, bindHost);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() > started + deadlineMs) {
          reject(
            new Error(
              `server on ${bindHost}:${port} never accepted a connection`
            )
          );
        } else {
          setTimeout(tryConnect, 25);
        }
      });
    };
    tryConnect();
  });
}

/**
 * Polls until the condition holds. The time is only the guard against a hang: what
 * the condition was when it ran out is left to the assertion after the poll.
 */
async function pollUntil(condition, deadlineMs = 5000) {
  const deadline = Date.now() + deadlineMs;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A raw node:http request, bypassing fetch's normalizations. */
function rawRequest(port, method, path, headers, body) {
  return new Promise((resolve, reject) => {
    // settled: the answer was taken (by the response, or by a failure)
    let settled = false;
    const req = httpRequest(
      { host: '127.0.0.1', port, method, path, headers: headers ?? {} },
      (res) => {
        const chunks = [];
        // SSE responses never end; resolve on first data so tests can read
        // the priming event and move on. Regular responses resolve on 'end'.
        const settle = () => {
          if (settled) return;
          settled = true;
          req.destroy();
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        };
        res.on('data', (chunk) => {
          chunks.push(chunk);
          if (
            String(res.headers['content-type']).includes('text/event-stream')
          ) {
            settle();
          }
        });
        res.once('end', settle);
      }
    );
    // Reject on a request error before the answer was taken, and tolerate the
    // ECONNRESET/socket hang up that destroying the socket after a settled
    // response produces.
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    if (body !== undefined) {
      req.end(body);
    } else {
      req.end();
    }
  });
}

/** A JSON-RPC POST body shaped like a 2025-era initialize handshake. */
function legacyInitializeBody(version = '2025-06-18') {
  return JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    },
  });
}

const JSON_HEADERS = {
  'content-type': 'application/json',
  // Streamable HTTP requires both accept types on POST /mcp.
  accept: 'application/json, text/event-stream',
};

// The 2026-07-28 envelope keys (SDK parity) and the modern revision, used by
// both the metadata-gate suite and the HTTP integration cells.
const META = 'io.modelcontextprotocol/protocolVersion';
const CAPS = 'io.modelcontextprotocol/clientCapabilities';
const PV = '2026-07-28';

// ---------------------------------------------------------------------------
// Host allow-list computation
// ---------------------------------------------------------------------------

describe('computeHttpAllowedHosts', () => {
  test('defaults to the localhost set on a loopback bind', () => {
    expect(computeHttpAllowedHosts('127.0.0.1')).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
    ]);
    expect(computeHttpAllowedHosts('localhost')).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
    ]);
    expect(computeHttpAllowedHosts('::1')).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
    ]);
  });

  test('extends the localhost set with the provided hosts', () => {
    expect(computeHttpAllowedHosts('127.0.0.1', ['gateway.internal'])).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
      'gateway.internal',
    ]);
  });

  test('auto-includes host.docker.internal on a non-loopback bind', () => {
    const hosts = computeHttpAllowedHosts('0.0.0.0', ['gateway.internal']);
    expect(hosts).toContain('host.docker.internal');
    expect(hosts).toContain('gateway.internal');
    expect(hosts).toContain('localhost');
  });

  test('does not duplicate host.docker.internal when provided explicitly', () => {
    const hosts = computeHttpAllowedHosts('0.0.0.0', ['host.docker.internal']);
    expect(hosts.filter((h) => h === 'host.docker.internal')).toHaveLength(1);
  });

  test('ignores empty entries', () => {
    expect(computeHttpAllowedHosts('127.0.0.1', ['', 'x'])).toEqual([
      'localhost',
      '127.0.0.1',
      '[::1]',
      'x',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Loopback bind-host classification
// ---------------------------------------------------------------------------

describe('isLoopbackBindHost', () => {
  test('classifies loopback addresses and names', () => {
    expect(isLoopbackBindHost('127.0.0.1')).toBe(true);
    expect(isLoopbackBindHost('127.9.9.9')).toBe(true);
    expect(isLoopbackBindHost('localhost')).toBe(true);
    expect(isLoopbackBindHost('LOCALHOST')).toBe(true);
    expect(isLoopbackBindHost('::1')).toBe(true);
    expect(isLoopbackBindHost('[::1]')).toBe(true);
  });

  test('classifies non-loopback binds as exposed', () => {
    expect(isLoopbackBindHost('0.0.0.0')).toBe(false);
    expect(isLoopbackBindHost('192.168.1.10')).toBe(false);
    expect(isLoopbackBindHost('host.example.com')).toBe(false);
    expect(isLoopbackBindHost('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Bearer-token verification
// ---------------------------------------------------------------------------

describe('verifyMcpBearerAuthorization', () => {
  test('accepts the exact token in a Bearer header', () => {
    expect(
      verifyMcpBearerAuthorization('Bearer testsecret', 'testsecret')
    ).toBe(true);
  });

  test('is case-insensitive on the scheme and tolerates extra whitespace', () => {
    expect(
      verifyMcpBearerAuthorization('bearer  testsecret', 'testsecret')
    ).toBe(true);
    expect(
      verifyMcpBearerAuthorization(' BEARER\ttestsecret ', 'testsecret')
    ).toBe(true);
  });

  test('rejects a wrong token', () => {
    expect(verifyMcpBearerAuthorization('Bearer wrong', 'testsecret')).toBe(
      false
    );
  });

  test('rejects missing/malformed headers without throwing', () => {
    expect(verifyMcpBearerAuthorization(undefined, 'testsecret')).toBe(false);
    expect(verifyMcpBearerAuthorization('', 'testsecret')).toBe(false);
    expect(verifyMcpBearerAuthorization('Bearer', 'testsecret')).toBe(false);
    expect(verifyMcpBearerAuthorization('Bearer ', 'testsecret')).toBe(false);
    expect(
      verifyMcpBearerAuthorization('Basic dXNlcjpwYXNz', 'testsecret')
    ).toBe(false);
  });

  test('rejects when no token is configured', () => {
    expect(verifyMcpBearerAuthorization('Bearer testsecret', '')).toBe(false);
    expect(verifyMcpBearerAuthorization('Bearer testsecret', undefined)).toBe(
      false
    );
  });

  test('does not leak the token via prefix matching', () => {
    // A prefix of the real token must not authenticate.
    expect(verifyMcpBearerAuthorization('Bearer testsecre', 'testsecret')).toBe(
      false
    );
    // A longer string sharing the prefix must not authenticate either.
    expect(
      verifyMcpBearerAuthorization('Bearer testsecret-extra', 'testsecret')
    ).toBe(false);
  });

  test('rejects the duplicate-header folding shape (first value wins in node:http)', () => {
    // node:http folds repeated Authorization headers into a single
    // comma-joined header value — except `authorization`, which is on
    // node's single-value header list, so the SERVER sees only the FIRST
    // value (verified against a live node:http server). The joined form
    // below is therefore only reachable at this helper's own boundary (a
    // reverse proxy that joins duplicates before forwarding); asserting it
    // documents the failure mode: whatever reaches the timing-safe compare
    // must match the token exactly, and a folded string never does.
    expect(
      verifyMcpBearerAuthorization(
        'Bearer testsecret, Bearer other',
        'testsecret'
      )
    ).toBe(false);
    expect(
      verifyMcpBearerAuthorization(
        'Bearer testsecret, Bearer testsecret',
        'testsecret'
      )
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Bearer-token resolution (CLI flag / env fallback)
// ---------------------------------------------------------------------------

describe('resolveMcpAuthTokenValue', () => {
  const ENV_NAME = 'FRODO_MCP_AUTH_TOKEN';
  let savedEnv;
  let resolveMcpAuthTokenValue;

  beforeAll(async () => {
    // server-auth.ts is dependency-free, so this import needs no mocks.
    ({ resolveMcpAuthTokenValue } =
      await import('../../src/cli/mcp/server/server-auth.ts'));
  });

  beforeEach(() => {
    savedEnv = process.env[ENV_NAME];
    delete process.env[ENV_NAME];
  });

  afterEach(() => {
    if (savedEnv === undefined) {
      delete process.env[ENV_NAME];
    } else {
      process.env[ENV_NAME] = savedEnv;
    }
  });

  test('prefers the flag over the environment variable', () => {
    process.env[ENV_NAME] = 'env-token';
    expect(resolveMcpAuthTokenValue('flag-token', process.env[ENV_NAME])).toBe(
      'flag-token'
    );
  });

  test('falls back to the environment variable', () => {
    process.env[ENV_NAME] = 'env-token';
    expect(resolveMcpAuthTokenValue(undefined, process.env[ENV_NAME])).toBe(
      'env-token'
    );
  });

  test('treats an empty string as unset (flag and env)', () => {
    // An empty bearer token would be enforceable yet trivially guessable;
    // resolution must yield undefined so the startup refusal for non-loopback
    // binds and the "no token configured" path both see it as absent rather
    // than enforcing a zero-length secret.
    expect(resolveMcpAuthTokenValue('', undefined)).toBeUndefined();
    expect(resolveMcpAuthTokenValue(undefined, '')).toBeUndefined();
    // An empty flag does not shadow a set env var (falsy, so env is read).
    expect(resolveMcpAuthTokenValue('', 'env-token')).toBe('env-token');
  });
});

// ---------------------------------------------------------------------------
// Server-mode crash handlers (scoped to the MCP server start path)
// ---------------------------------------------------------------------------

describe('registerServerCrashHandlers', () => {
  // Registration is guarded by process.listenerCount('uncaughtException')
  // === 0, so these tests assert the guard, the dispose contract, and the
  // crash-line shape. The uncaughtException exit(1) path cannot run inside
  // the jest worker (it would kill the suite); the spawned-child test
  // (FRODO_MCP_CRASH_TEST) exercises it against the built dist instead.
  // Unhandled promise rejections are deliberately NOT registered here:
  // FrodoCommand's constructor installs a global unhandledRejection handler
  // before any transport start path runs, so rejections in server mode are
  // owned by FrodoCommand (logged + exitCode 1) — a scoped registration
  // could only ever stack behind it.
  let savedExitCode;

  beforeEach(() => {
    savedExitCode = process.exitCode;
  });

  afterEach(() => {
    process.exitCode = savedExitCode;
  });

  test('registers exactly one uncaughtException handler when none exist', () => {
    const beforeException = process.listenerCount('uncaughtException');
    const dispose = registerServerCrashHandlers();
    if (beforeException === 0) {
      expect(process.listenerCount('uncaughtException')).toBe(1);
    } else {
      // Guard parity: an existing handler (FrodoCommand's, or another
      // transport's) suppresses the scoped registration entirely.
      expect(process.listenerCount('uncaughtException')).toBe(beforeException);
    }
    dispose();
  });

  test('never registers an unhandledRejection handler (FrodoCommand owns rejections)', () => {
    // FrodoCommand's constructor registers the global unhandledRejection
    // handler during command-tree assembly — before any startHttpTransport
    // call — so the old listenerCount-guarded rejection registration was
    // dead code on every CLI path (review finding). The scoped handler
    // covers only uncaughtException; a rejection inside the jest worker
    // reaches FrodoCommand's handler, not this one.
    const beforeRejection = process.listenerCount('unhandledRejection');
    const dispose = registerServerCrashHandlers();
    expect(process.listenerCount('unhandledRejection')).toBe(beforeRejection);
    dispose();
  });

  test('dispose removes exactly the handler it added (re-start re-registers cleanly)', () => {
    const beforeException = process.listenerCount('uncaughtException');
    const beforeRejection = process.listenerCount('unhandledRejection');
    const dispose = registerServerCrashHandlers();
    dispose();
    expect(process.listenerCount('uncaughtException')).toBe(beforeException);
    expect(process.listenerCount('unhandledRejection')).toBe(beforeRejection);
    // Idempotent dispose.
    dispose();
    expect(process.listenerCount('uncaughtException')).toBe(beforeException);
  });

  test('skips registration when an uncaughtException handler already exists (guard parity)', () => {
    const fake = () => {};
    process.on('uncaughtException', fake);
    const countBefore = process.listenerCount('uncaughtException');
    const dispose = registerServerCrashHandlers();
    expect(process.listenerCount('uncaughtException')).toBe(countBefore);
    process.off('uncaughtException', fake);
    dispose();
  });

  test('the crash line carries name, message, and first stack frame', () => {
    // The crash-line shape is shared by every crash log; exercised through
    // the uncaughtException handler itself (registered here when the worker
    // has none, so emitting dispatches only to handlers this suite added —
    // all log-and-continue in the worker because process.exit is stubbed
    // below; a real exit(1) would kill the suite).
    const exitSpy = jest
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined);
    const dispose = registerServerCrashHandlers();
    try {
      process.emit('uncaughtException', new TypeError('typed-probe'));
      const line = printed.find((p) => p.msg.includes('typed-probe'));
      expect(line).toBeDefined();
      expect(line.type).toBe('error');
      expect(line.msg).toContain('TypeError: typed-probe');
      expect(line.msg).toMatch(/\d{4}-\d{2}-\d{2}T/);
      expect(line.msg).toMatch(/\(at .+/);
      // The deliberate exit is part of the contract.
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      exitSpy.mockRestore();
      dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// Ending the sessions of the server (frodo-cli#1057)
// ---------------------------------------------------------------------------

describe('startHttpTransport ends the sessions of the server', () => {
  // The transport writes a PID lockfile into the config directory: a private
  // one, so that these tests never touch the real ~/.frodo.
  let tmpConfigDir;
  let savedConfigPath;

  beforeEach(() => {
    savedConfigPath = process.env.FRODO_CONFIG_PATH;
    tmpConfigDir = fsPromise.mkdtempSync(
      pathPromise.join(osPromise.tmpdir(), 'frodo-mcp-sessions-')
    );
    process.env.FRODO_CONFIG_PATH = tmpConfigDir;
  });

  afterEach(() => {
    if (savedConfigPath === undefined) {
      delete process.env.FRODO_CONFIG_PATH;
    } else {
      process.env.FRODO_CONFIG_PATH = savedConfigPath;
    }
    fsPromise.rmSync(tmpConfigDir, { recursive: true, force: true });
  });

  test('a shutdown signal ends the sessions of the server, after the port is released, and resolves once they are ended', async () => {
    const port = await getFreePort();
    let finishEnding;
    const ending = new Promise((resolve) => (finishEnding = resolve));
    const sessions = { endAll: jest.fn(() => ending) };
    const done = startHttpTransport(
      { listTools: () => [] },
      '127.0.0.1',
      port,
      undefined,
      { sessions }
    );
    await waitForListening('127.0.0.1', port);
    let resolved = false;
    done.then(() => (resolved = true));

    process.emit('SIGTERM', 'SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 150));

    // The logout is under way, and the listener is already closed: a restart
    // does not wait for it. The shutdown itself is not over yet.
    expect(sessions.endAll).toHaveBeenCalledTimes(1);
    const rebind = await new Promise((resolve, reject) => {
      const server = http.createServer();
      server.on('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.close(() => resolve(true));
      });
    });
    expect(rebind).toBe(true);
    expect(resolved).toBe(false);

    finishEnding();
    await done;
    expect(resolved).toBe(true);
  }, 30000);

  test('the sessions are ended once a request that is still running has finished', async () => {
    const port = await getFreePort();
    const sessions = { endAll: jest.fn(async () => undefined) };
    const done = startHttpTransport(
      { listTools: () => [] },
      '127.0.0.1',
      port,
      undefined,
      { sessions }
    );
    await waitForListening('127.0.0.1', port);
    // A request whose headers have not all arrived: the connection is busy,
    // not idle, so closing the server waits for it.
    const socket = net.connect(port, '127.0.0.1');
    await new Promise((resolve) => socket.once('connect', resolve));
    socket.write('POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\n');
    await new Promise((resolve) => setTimeout(resolve, 100));

    process.emit('SIGTERM', 'SIGTERM');
    try {
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sessions.endAll).not.toHaveBeenCalled();
    } finally {
      // Whatever the outcome, the request ends and the server can stop.
      socket.destroy();
    }

    await done;
    expect(sessions.endAll).toHaveBeenCalledTimes(1);
  }, 30000);

  test('every shutdown signal ends the sessions of the server', async () => {
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) {
      const port = await getFreePort();
      const sessions = { endAll: jest.fn(async () => undefined) };
      const done = startHttpTransport(
        { listTools: () => [] },
        '127.0.0.1',
        port,
        undefined,
        { sessions }
      );
      await waitForListening('127.0.0.1', port);

      process.emit(signal, signal);
      await done;

      expect(sessions.endAll).toHaveBeenCalledTimes(1);
    }
  }, 30000);

  test('a failing logout does not fail the shutdown or change the exit code', async () => {
    const port = await getFreePort();
    const exitCodeBefore = process.exitCode;
    const sessions = {
      endAll: jest.fn(async () => {
        throw new Error('logout failed');
      }),
    };
    const done = startHttpTransport(
      { listTools: () => [] },
      '127.0.0.1',
      port,
      undefined,
      { sessions }
    );
    await waitForListening('127.0.0.1', port);

    process.emit('SIGTERM', 'SIGTERM');

    await expect(done).resolves.toBeUndefined();
    expect(sessions.endAll).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(exitCodeBefore);
  }, 30000);

  test('a server that cannot bind its port ends its sessions before it gives up', async () => {
    const port = await getFreePort();
    const incumbent = http.createServer();
    await new Promise((r) => incumbent.listen(port, '127.0.0.1', r));
    try {
      const exitCodeBefore = process.exitCode;
      const sessions = { endAll: jest.fn(async () => undefined) };

      const done = startHttpTransport(
        { listTools: () => [] },
        '127.0.0.1',
        port,
        undefined,
        { sessions }
      );

      await expect(done).resolves.toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(sessions.endAll).toHaveBeenCalledTimes(1);
      process.exitCode = exitCodeBefore;
    } finally {
      incumbent.close();
    }
  }, 30000);
});

// ---------------------------------------------------------------------------
// HTTP integration through the real listener
// ---------------------------------------------------------------------------

describe('startHttpTransport', () => {
  beforeEach(() => {
    printed.length = 0;
  });

  afterEach(async () => {
    // Release any listener this test started and restore default signal
    // disposition for subsequent tests.
    await shutdownTransport();
  });

  let currentDone = null;
  async function shutdownTransport() {
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      // process.emit, not process.kill: jest replaces the worker's process
      // object, so real OS signals never reach handlers registered in tests
      // (the worker just dies). Emitting dispatches to the registered
      // handlers synchronously, exactly what the shutdown closure needs.
      process.emit('SIGTERM', 'SIGTERM');
      await done;
    }
  }

  // Debug-level gate logging is emitted through printMessage(msg, 'debug')
  // in the unit setup (no startupInfo). The McpLogger maps winston 'debug'
  // to stderr as "[frodo-mcp] debug: http: <message>" — here the Console
  // mock records { msg, type }, so debug lines are the 'debug'-typed entries.
  function debugLines() {
    return printed.filter((p) => p.type === 'debug');
  }

  test('serves /health unauthenticated and stateless', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, { authToken: 'tok123' });
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(port, 'GET', '/health');
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ status: 'ok' });
  });

  test('enforces the bearer token on /mcp and never on /health', async () => {
    const port = await getFreePort();
    const body = legacyInitializeBody();
    currentDone = startServer('127.0.0.1', port, { authToken: 'tok123' });
    await waitForListening('127.0.0.1', port);

    const missing = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
    expect(missing.status).toBe(401);
    expect(missing.headers['www-authenticate']).toBe(
      'Bearer error="invalid_token"'
    );
    const missingPayload = JSON.parse(missing.text);
    expect(missingPayload.error.code).toBe(-32001);

    const wrong = await rawRequest(
      port,
      'POST',
      '/mcp',
      { ...JSON_HEADERS, authorization: 'Bearer nope' },
      body
    );
    expect(wrong.status).toBe(401);

    // With the token, both gates pass and the SDK transport answers the
    // initialize itself.
    const ok = await rawRequest(
      port,
      'POST',
      '/mcp',
      { ...JSON_HEADERS, authorization: 'Bearer tok123' },
      body
    );
    expect(ok.status).toBe(200);
  }, 30000);

  test('serves a 2025-era initialize without any modern metadata headers', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(res.status).toBe(200);
    // The SDK answers an initialize with an SSE stream (the Accept header
    // includes text/event-stream), carrying one `data:` line: the result.
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    const payload = JSON.parse(dataLine.replace(/^data: /, ''));
    expect(payload.result.serverInfo.name).toBe('frodo-mcp');
  }, 30000);

  test('answers an initialize with an unknown protocol version with the newest 2025-era version it supports (as stdio does)', async () => {
    // The SDK negotiates down, as the stdio server always did; this server
    // used to refuse the call with -32022.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody('1999-01-01')
    );
    expect(res.status).toBe(200);
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    expect(
      JSON.parse(dataLine.replace(/^data: /, '')).result.protocolVersion
    ).toBe('2025-11-25');
    // No session is ever issued: the server is stateless.
    expect(res.headers['mcp-session-id']).toBeUndefined();
  }, 30000);

  test('rejects an empty JSON-RPC batch with 400 -32600 (SDK empty-batch parity)', async () => {
    // Before the fix the hand-wired transport silently answered 202 for [].
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, '[]');
    expect(res.status).toBe(400);
    const payload = JSON.parse(res.text);
    expect(payload.error.code).toBe(-32600);
    expect(payload.error.message).toBe('Bad Request: empty JSON-RPC batch');
    expect(payload.id).toBeNull();
  }, 30000);

  test('forwards a non-empty legacy JSON-RPC batch to the transport (existing behavior)', async () => {
    // classifyBatch parity: only the empty array is a batch-shaped
    // rejection; a batch of legacy elements keeps reaching the transport,
    // which answers the initialize element itself.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const initialize = JSON.parse(legacyInitializeBody());
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      JSON.stringify([initialize])
    );
    expect(res.status).toBe(200);
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    const payload = JSON.parse(dataLine.replace(/^data: /, ''));
    expect(payload.result.serverInfo.name).toBe('frodo-mcp');
  }, 30000);

  test('rejects a compound envelope shape (non-string claim, no caps) with caps-missing first, end to end (SDK parity)', async () => {
    // The QA reproduction, updated to the SDK's missing-keys-first order:
    // before this fix a claimed _meta carrying a number revision and no
    // capabilities key answered the claim's type error; the SDK reports
    // `clientCapabilities: missing` (verified live: validateEnvelopeMeta
    // lists the missing key first and classifyInboundRequest reports the
    // first issue). A non-string claim WITH the capabilities key still
    // answers the type error (the sibling unit cell covers that shape).
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'frodo_discover',
        arguments: {},
        _meta: { 'io.modelcontextprotocol/protocolVersion': 12345 },
      },
    });
    const res = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
    expect(res.status).toBe(400);
    const payload = JSON.parse(res.text);
    expect(payload.error.code).toBe(-32602);
    expect(payload.error.message).toBe(
      'Invalid _meta envelope for protocol revision 2026-07-28: io.modelcontextprotocol/clientCapabilities: missing'
    );
    expect(payload.error.data).toEqual({
      envelope: {
        key: 'io.modelcontextprotocol/clientCapabilities',
        problem: 'missing',
      },
    });
  }, 30000);

  test('serves a claimed notification without clientCapabilities (SDK classifyNotificationBody parity)', async () => {
    // Verified live: the SDK serves a notification whose envelope claim
    // names any revision with no capabilities key (kind=modern,
    // messageKind=notification). The old full-envelope check answered
    // -32602 for these; notifications get only the claim-string semantics.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: {
          _meta: { [META]: '2026-07-28' },
        },
      })
    );
    // The SDK transport answers a notification with 202 and no body.
    expect(res.status).toBe(202);
  }, 30000);

  test('rejects a non-string claim on a notification with 400 -32602 (claim-key problem, SDK parity)', async () => {
    // The one notification envelope rejection the SDK has: a claim whose
    // value is not a string, keyed on the claim key's own type error.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: {
          _meta: { [META]: { nested: 1 } },
        },
      })
    );
    expect(res.status).toBe(400);
    const payload = JSON.parse(res.text);
    expect(payload.error.code).toBe(-32602);
    expect(payload.error.message).toBe(
      `Invalid _meta envelope for protocol revision 2026-07-28: ${META}: Invalid input: expected string, received object`
    );
  }, 30000);

  test('SIGHUP and SIGQUIT release the listener, log the signal, and resolve the promise', async () => {
    for (const signal of ['SIGHUP', 'SIGQUIT']) {
      const port = await getFreePort();
      printed.length = 0;
      const done = startHttpTransport(
        { listTools: () => [] },
        '127.0.0.1',
        port
      );
      await waitForListening('127.0.0.1', port);
      // Emit with the signal name: a real OS signal delivers the name to
      // signal handlers, but a bare process.emit('SIGHUP') passes no
      // argument (Node 24), so the name must be passed explicitly here.
      process.emit(signal, signal);
      await done;
      // Signal receipt is logged (the only record of WHY the server went
      // down when shutdown is triggered remotely). At-least-one rather than
      // exactly-one: jest's shared worker process has accumulated shutdown
      // handlers from every transport this suite started, so one emit
      // dispatches to all of them (each logs its own line).
      const signalLines = printed.filter(
        (p) =>
          p.type === 'info' &&
          p.msg === `received ${signal}, shutting down MCP HTTP server`
      );
      expect(signalLines.length).toBeGreaterThanOrEqual(1);
      // Port released: a fresh bind on the same port must succeed.
      const rebind = await new Promise((resolve, reject) => {
        const server = http.createServer();
        server.on('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.close(() => resolve(true));
        });
      });
      expect(rebind).toBe(true);
    }
  }, 30000);

  test('EADDRINUSE prints one actionable message and resolves with exit code 1', async () => {
    const port = await getFreePort();
    const incumbent = http.createServer();
    await new Promise((r) => incumbent.listen(port, '127.0.0.1', r));
    try {
      const exitCodeBefore = process.exitCode;
      printed.length = 0;
      const done = startHttpTransport(
        { listTools: () => [] },
        '127.0.0.1',
        port
      );
      await expect(done).resolves.toBeUndefined();
      expect(process.exitCode).toBe(1);
      const errorLines = printed.filter((p) => p.type === 'error');
      expect(errorLines).toHaveLength(1);
      expect(errorLines[0].msg).toContain(
        `port ${port} on 127.0.0.1 is already in use`
      );
      expect(errorLines[0].msg).toContain('lsof');
      expect(errorLines[0].msg).toContain('--port');
      // A plain TCP squatter (no /health endpoint) does NOT claim an MCP
      // server is answering — the health probe must gate that variant.
      expect(errorLines[0].msg).not.toContain(
        'another MCP server is answering'
      );
      process.exitCode = exitCodeBefore;
    } finally {
      incumbent.close();
    }
  }, 30000);

  test('EADDRINUSE names a live MCP incumbent when its /health answers', async () => {
    const port = await getFreePort();
    // A minimal stand-in MCP incumbent: an HTTP server answering GET /health
    // with 200 — exactly what a real frodo mcp server (or any conforming
    // liveness endpoint) gives the probe.
    const incumbent = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise((r) => incumbent.listen(port, '127.0.0.1', r));
    try {
      const exitCodeBefore = process.exitCode;
      printed.length = 0;
      const done = startHttpTransport(
        { listTools: () => [] },
        '127.0.0.1',
        port
      );
      await expect(done).resolves.toBeUndefined();
      expect(process.exitCode).toBe(1);
      const errorLines = printed.filter((p) => p.type === 'error');
      expect(errorLines).toHaveLength(1);
      expect(errorLines[0].msg).toContain(
        'another MCP server is answering on this port'
      );
      // The lsof hint still covers discovery (no PID claim — the incumbent
      // process is not this process's child).
      expect(errorLines[0].msg).toContain('lsof');
      process.exitCode = exitCodeBefore;
    } finally {
      incumbent.close();
    }
  }, 30000);

  test('the listening line carries the server PID', async () => {
    const port = await getFreePort();
    printed.length = 0;
    const done = startHttpTransport({ listTools: () => [] }, '127.0.0.1', port);
    try {
      await waitForListening('127.0.0.1', port);
      const listening = printed.find((p) => p.msg.includes('listening on'));
      expect(listening).toBeDefined();
      expect(listening.msg).toBe(
        `MCP HTTP server (pid ${process.pid}) listening on http://127.0.0.1:${port}/mcp`
      );
    } finally {
      currentDone = done;
      await shutdownTransport();
    }
  }, 30000);

  test('the heartbeat interval logs a liveness line and is cleared on shutdown', async () => {
    // The production interval is 15 minutes — far beyond a test's patience,
    // and jest fake timers installed after startHttpTransport would not
    // capture an interval created under real timers. The interval is
    // injectable (options.heartbeatIntervalMs), so this drives the real
    // emission/clearing lifecycle with a 40ms period against real timers.
    const port = await getFreePort();
    printed.length = 0;
    const done = startServer('127.0.0.1', port, { heartbeatIntervalMs: 40 });
    await waitForListening('127.0.0.1', port);
    try {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await sleep(100);
      const beats = printed.filter((p) => p.msg.includes('still listening'));
      expect(beats.length).toBeGreaterThanOrEqual(1);
      expect(beats[0].msg).toBe(
        `MCP HTTP server still listening on http://127.0.0.1:${port}/mcp (pid ${process.pid})`
      );
      // Shutdown clears the interval: after the transport stops, no further
      // beats accumulate.
      currentDone = done;
      await shutdownTransport();
      const beatsAtShutdown = printed.filter((p) =>
        p.msg.includes('still listening')
      ).length;
      await sleep(120);
      expect(
        printed.filter((p) => p.msg.includes('still listening'))
      ).toHaveLength(beatsAtShutdown);
    } catch (err) {
      // Make sure a failure doesn't strand the listener.
      currentDone = done;
      await shutdownTransport();
      throw err;
    }
  }, 30000);

  test('a POST to /mcp with a query string reaches the endpoint (query-param routing)', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    // The pre-fix router compared req.url !== '/mcp', 404ing any query string;
    // RFC 9110: the query is not part of the path, and gateways append
    // trace/correlation parameters.
    const res = await rawRequest(
      port,
      'POST',
      '/mcp?source=gateway&requestId=abc123',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(res.status).toBe(200);
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    const payload = JSON.parse(dataLine.replace(/^data: /, ''));
    expect(payload.result.serverInfo.name).toBe('frodo-mcp');
    // The path check now ignores the query string on BOTH routes: /health
    // with a query answers 200 like the bare path (RFC 9110 — the query is
    // not part of the path), and unknown paths stay 404.
    const health = await rawRequest(port, 'GET', '/health');
    expect(health.status).toBe(200);
    const healthQuery = await rawRequest(port, 'GET', '/health?probe=1');
    expect(healthQuery.status).toBe(200);
    const notFound = await rawRequest(port, 'GET', '/other?x=1');
    expect(notFound.status).toBe(404);
    const notFoundQuery = await rawRequest(port, 'GET', '/other?x=1');
    expect(notFoundQuery.status).toBe(404);
  }, 30000);

  test('a non-empty batch containing ANY claimed element is rejected -32600 (batch-with-modern-element parity)', async () => {
    // SDK classifyBatch parity (verified live): a batch with any element
    // carrying an envelope claim — valid modern, malformed, legacy-dated, or
    // a claimed notification — answers 400 -32600 with the SDK's exact
    // wording. Presence-only: the claim's validity is never consulted.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const cases = {
      'valid modern claim': {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {
          _meta: { [META]: PV, [CAPS]: {} },
        },
      },
      'malformed claim': {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { [META]: 12345 } },
      },
      'legacy-dated claim': {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: { _meta: { [META]: '2025-11-25', [CAPS]: {} } },
      },
      'claimed notification element': {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
        params: { _meta: { [META]: PV, [CAPS]: {} } },
      },
    };
    for (const [label, element] of Object.entries(cases)) {
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        JSON.stringify([
          {
            jsonrpc: '2.0',
            id: 90,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo: {},
            },
          },
          element,
        ])
      );
      expect(res.status).toBe(400);
      const payload = JSON.parse(res.text);
      expect(payload.error.code).toBe(-32600);
      expect(payload.error.message).toBe(
        'Bad Request: JSON-RPC batches may not contain requests for protocol revision 2026-07-28 or later'
      );
      expect(payload.id).toBeNull();
    }
  }, 30000);

  test('a modern claim missing clientCapabilities is rejected -32602 with the SDK envelope-invalid wording', async () => {
    // The claim-only-modern regression cell, updated for full envelope
    // validation: before this change a request carrying ONLY the claim key
    // was accepted (P1 deferral); the SDK requires the capabilities key on
    // every claimed request and answers exactly this message.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'frodo_discover',
        arguments: {},
        _meta: { [META]: PV },
      },
    });
    const res = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
    expect(res.status).toBe(400);
    const payload = JSON.parse(res.text);
    expect(payload.error.code).toBe(-32602);
    expect(payload.error.message).toBe(
      `Invalid _meta envelope for protocol revision 2026-07-28: ${CAPS}: missing`
    );
    expect(payload.error.data).toEqual({
      envelope: { key: CAPS, problem: 'missing' },
    });
  }, 30000);

  test('an initialize with a modern claim but no clientCapabilities stays legacy (SDK precedence, end to end)', async () => {
    // SDK parity probe: carriesValidModernEnvelopeClaim requires a FULLY
    // valid envelope, so an initialize whose _meta claims a modern revision
    // without the capabilities key classifies as the legacy handshake and is
    // ANSWERED (the SDK negotiates 2025-era initialize) — not rejected.
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port);
    await waitForListening('127.0.0.1', port);
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
        _meta: { [META]: PV },
      },
    });
    const res = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
    expect(res.status).toBe(200);
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    const payload = JSON.parse(dataLine.replace(/^data: /, ''));
    expect(payload.result.serverInfo.name).toBe('frodo-mcp');
    // The initialize version is honored (not a -32020 or -32602 rejection).
    expect(payload.result.protocolVersion).toBe('2025-06-18');
  }, 30000);

  test.each([
    ['MCP-Protocol-Version', ['mcp-method', 'mcp-name']],
    ['Mcp-Method', ['mcp-protocol-version', 'mcp-name']],
    ['Mcp-Name', ['mcp-protocol-version', 'mcp-method']],
  ])(
    'a 2026-era call without the %s header is rejected -32020 and the answer names it',
    async (missing, present) => {
      const port = await getFreePort();
      currentDone = startServer('127.0.0.1', port);
      await waitForListening('127.0.0.1', port);
      const all = {
        'mcp-protocol-version': PV,
        'mcp-method': 'tools/call',
        'mcp-name': 'frodo_discover',
      };
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        {
          ...JSON_HEADERS,
          ...Object.fromEntries(present.map((name) => [name, all[name]])),
        },
        JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'frodo_discover',
            arguments: {},
            _meta: { [META]: PV, [CAPS]: {} },
          },
        })
      );
      expect(res.status).toBe(400);
      const payload = JSON.parse(res.text);
      expect(payload.error.code).toBe(-32020);
      expect(payload.error.message).toContain(missing);
      expect(payload.id).toBe(4);
    },
    30000
  );

  test('gate decisions are logged at debug level (unauthorized, host, acceptance)', async () => {
    // The per-request gate observability contract: an operator at
    // --mcp-log-level debug can tell "requests arrive and are rejected at a
    // gate" from "requests never arrive". Each decision point emits one
    // line; token/authorization VALUES are never logged (presence only).
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, { authToken: 'tok123' });
    await waitForListening('127.0.0.1', port);
    const body = legacyInitializeBody();

    // Unauthorized POST (no header): gate line without any header material.
    const missing = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
    expect(missing.status).toBe(401);
    const unauthorizedLines = debugLines().filter((p) =>
      p.msg.includes('rejected: unauthorized')
    );
    expect(unauthorizedLines.length).toBeGreaterThanOrEqual(1);
    expect(
      unauthorizedLines.some((p) => p.msg.includes('no Authorization header'))
    ).toBe(true);
    // The secret token value must never appear in any log line.
    expect(printed.some((p) => p.msg.includes('tok123'))).toBe(false);

    // Wrong token: presence is logged, contents are not.
    await rawRequest(
      port,
      'POST',
      '/mcp',
      { ...JSON_HEADERS, authorization: 'Bearer wrong-value' },
      body
    );
    expect(
      debugLines().some((p) =>
        p.msg.includes('Authorization header did not verify')
      )
    ).toBe(true);
    expect(printed.some((p) => p.msg.includes('wrong-value'))).toBe(false);

    // Accepted request: one arrival line + one acceptance line.
    await rawRequest(
      port,
      'POST',
      '/mcp',
      { ...JSON_HEADERS, authorization: 'Bearer tok123' },
      body
    );
    expect(debugLines().some((p) => p.msg.includes('accepted from'))).toBe(
      true
    );
    expect(debugLines().some((p) => p.msg.includes('POST /mcp from'))).toBe(
      true
    );

    // Host rejection: a bad Host header is named by the gate line.
    const badHost = await rawRequest(
      port,
      'POST',
      '/mcp',
      {
        ...JSON_HEADERS,
        authorization: 'Bearer tok123',
        host: 'evil.example.com',
      },
      body
    );
    expect(badHost.status).toBe(403);
    expect(
      debugLines().some((p) => p.msg.includes('rejected: invalid Host header'))
    ).toBe(true);

    // The arrival line logs the route path only: a caller that puts secret
    // material in a query parameter must not see it echoed into the log.
    await rawRequest(
      port,
      'POST',
      '/mcp?token=supersecret&correlationId=x',
      { ...JSON_HEADERS, authorization: 'Bearer tok123' },
      body
    );
    const arrivalWithQuery = debugLines().find((p) =>
      p.msg.includes('token=supersecret')
    );
    expect(arrivalWithQuery).toBeUndefined();
    expect(
      debugLines().some(
        (p) => p.msg.includes('POST /mcp from') && !p.msg.includes('?')
      )
    ).toBe(true);
  }, 30000);

  test('gate logging stays silent at the default (info) level contract', async () => {
    // The DEBUG marker is what gates the output: production runs default to
    // --mcp-log-level info, and the logger's own level filter (McpLogger
    // constructor: level 'info' drops debug records) is what keeps stdout
    // quiet. Here assert the unit-level counterpart: every debug line the
    // transport emits is typed 'debug' (never 'info'/'error'), so wiring the
    // real logger at info cannot leak these lines.
    const port = await getFreePort();
    printed.length = 0;
    currentDone = startServer('127.0.0.1', port, { authToken: 'tok123' });
    await waitForListening('127.0.0.1', port);
    await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    const nonDebugGateLines = printed.filter(
      (p) =>
        (p.msg.includes('rejected:') || p.msg.includes('accepted from')) &&
        p.type !== 'debug'
    );
    expect(nonDebugGateLines).toEqual([]);
    const arrival = debugLines().find((p) => p.msg.includes('POST /mcp'));
    expect(arrival).toBeDefined();
  }, 30000);

  function minimalOauthResourceServer(port, registeredClientId) {
    return {
      verifier: {
        verifyAccessToken: async () => {
          throw new Error('not exercised by this test');
        },
      },
      oauthMetadata: {
        issuer: 'https://idp.example.com',
        authorization_endpoint: 'https://idp.example.com/authorize',
        token_endpoint: 'https://idp.example.com/token',
      },
      resourceServerUrl: new URL(`http://127.0.0.1:${port}/mcp`),
      resourceServerUrlIsExplicit: true,
      registeredClientId,
    };
  }

  test('DCR shim: POST /oauth2/register returns the pre-registered client_id and logs the redirect_uri at info level', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, {
      oauthResourceServer: minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      ),
    });
    await waitForListening('127.0.0.1', port);

    const res = await rawRequest(
      port,
      'POST',
      '/oauth2/register',
      JSON_HEADERS,
      JSON.stringify({
        redirect_uris: ['http://127.0.0.1:54321/callback'],
        client_name: 'Test Client',
      })
    );

    expect(res.status).toBe(201);
    const body = JSON.parse(res.text);
    expect(body.client_id).toBe('frodo-mcp-preregistered');
    expect(body.redirect_uris).toEqual(['http://127.0.0.1:54321/callback']);

    const dcrLine = printed.find(
      (p) =>
        p.type === 'info' && p.msg.includes('served pre-registered client_id')
    );
    expect(dcrLine).toBeDefined();
    expect(dcrLine.msg).toContain('frodo-mcp-preregistered');
    expect(dcrLine.msg).toContain('http://127.0.0.1:54321/callback');
  });

  test('DCR shim: malformed body returns a spec-shaped 400', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, {
      oauthResourceServer: minimalOauthResourceServer(port, 'client-id'),
    });
    await waitForListening('127.0.0.1', port);

    const res = await rawRequest(
      port,
      'POST',
      '/oauth2/register',
      JSON_HEADERS,
      'not json'
    );

    expect(res.status).toBe(400);
    expect(JSON.parse(res.text)).toMatchObject({
      error: 'invalid_client_metadata',
    });
  });

  test('discovery metadata advertises registration_endpoint only when registeredClientId is configured', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, {
      oauthResourceServer: minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      ),
    });
    await waitForListening('127.0.0.1', port);

    const res = await rawRequest(
      port,
      'GET',
      '/.well-known/oauth-authorization-server'
    );
    const metadata = JSON.parse(res.text);
    expect(metadata.registration_endpoint).toBe(
      `http://127.0.0.1:${port}/oauth2/register`
    );
    // issuer/authorization_endpoint/token_endpoint also change together --
    // covered by their own dedicated test below, not duplicated here.
  });

  test('discovery metadata has no registration_endpoint when registeredClientId is not configured', async () => {
    const port = await getFreePort();
    const options = minimalOauthResourceServer(port, undefined);
    delete options.registeredClientId;
    currentDone = startServer('127.0.0.1', port, {
      oauthResourceServer: options,
    });
    await waitForListening('127.0.0.1', port);

    const res = await rawRequest(
      port,
      'GET',
      '/.well-known/oauth-authorization-server'
    );
    const metadata = JSON.parse(res.text);
    expect(metadata.registration_endpoint).toBeUndefined();
  });

  test('discovery metadata: issuer/authorization_endpoint/token_endpoint all point at this server when registeredClientId is configured', async () => {
    const port = await getFreePort();
    currentDone = startServer('127.0.0.1', port, {
      oauthResourceServer: minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      ),
    });
    await waitForListening('127.0.0.1', port);

    const res = await rawRequest(
      port,
      'GET',
      '/.well-known/oauth-authorization-server'
    );
    const metadata = JSON.parse(res.text);
    const selfOrigin = `http://127.0.0.1:${port}`;
    expect(metadata.issuer).toBe(selfOrigin);
    expect(metadata.authorization_endpoint).toBe(
      `${selfOrigin}/oauth2/authorize`
    );
    expect(metadata.token_endpoint).toBe(`${selfOrigin}/oauth2/token`);
  });

  describe('--oauth-scope', () => {
    test('protected-resource metadata advertises scopes_supported when configured', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(port, undefined);
      delete options.registeredClientId;
      options.scopesSupported = ['openid', 'api://client-id/.default'];
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/.well-known/oauth-protected-resource/mcp'
      );
      const metadata = JSON.parse(res.text);
      expect(metadata.scopes_supported).toEqual([
        'openid',
        'api://client-id/.default',
      ]);
    });

    test('protected-resource metadata has no scopes_supported when not configured', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(port, undefined);
      delete options.registeredClientId;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/.well-known/oauth-protected-resource/mcp'
      );
      const metadata = JSON.parse(res.text);
      expect(metadata.scopes_supported).toBeUndefined();
    });

    test('401 challenge on /mcp carries the configured scope(s)', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(port, undefined);
      delete options.registeredClientId;
      options.scopesSupported = ['openid', 'profile'];
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        legacyInitializeBody()
      );
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toContain(
        'scope="openid profile"'
      );
    });

    test('401 challenge on /mcp omits scope when not configured', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(port, undefined);
      delete options.registeredClientId;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        legacyInitializeBody()
      );
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).not.toContain('scope=');
    });
  });

  /** Starts a throwaway HTTP server standing in for the real upstream AS. */
  function startFakeUpstream(handler) {
    return new Promise((resolve) => {
      const server = http.createServer(handler);
      server.listen(0, '127.0.0.1', () => {
        resolve({ server, port: server.address().port });
      });
    });
  }

  describe('authorize/token proxy (--registered-client-id)', () => {
    test('/oauth2/authorize redirects to the real upstream, passing query params straight through', async () => {
      const port = await getFreePort();
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: minimalOauthResourceServer(
          port,
          'frodo-mcp-preregistered'
        ),
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/oauth2/authorize?client_id=frodo-mcp-preregistered&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&code_challenge=abc123&code_challenge_method=S256&state=xyz'
      );

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location);
      expect(`${location.origin}${location.pathname}`).toBe(
        'https://idp.example.com/authorize'
      );
      expect(location.searchParams.get('client_id')).toBe(
        'frodo-mcp-preregistered'
      );
      expect(location.searchParams.get('redirect_uri')).toBe(
        'http://127.0.0.1:54321/callback'
      );
      expect(location.searchParams.get('code_challenge')).toBe('abc123');
      expect(location.searchParams.get('state')).toBe('xyz');
    });

    test('/oauth2/authorize strips the resource param before redirecting upstream (RFC 8707 unsupported by e.g. Entra)', async () => {
      const port = await getFreePort();
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: minimalOauthResourceServer(
          port,
          'frodo-mcp-preregistered'
        ),
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/oauth2/authorize?client_id=frodo-mcp-preregistered&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&scope=openid&resource=http%3A%2F%2F127.0.0.1%3A' +
          port +
          '%2Fmcp&state=xyz'
      );

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location);
      expect(location.searchParams.has('resource')).toBe(false);
      // Everything else still passed through unmodified.
      expect(location.searchParams.get('scope')).toBe('openid');
      expect(location.searchParams.get('redirect_uri')).toBe(
        'http://127.0.0.1:54321/callback'
      );
      expect(location.searchParams.get('state')).toBe('xyz');
    });

    test('/oauth2/authorize with oauthForwardResource=true relays the client resource value upstream verbatim (RFC 8707-compliant AS)', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthForwardResource = true;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const clientResource = `http://127.0.0.1:${port}/mcp`;
      const res = await rawRequest(
        port,
        'GET',
        `/oauth2/authorize?client_id=frodo-mcp-preregistered&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&scope=openid&resource=${encodeURIComponent(
          clientResource
        )}&state=xyz`
      );

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location);
      expect(location.searchParams.get('resource')).toBe(clientResource);
      // Everything else still passed through unmodified.
      expect(location.searchParams.get('scope')).toBe('openid');
      expect(location.searchParams.get('state')).toBe('xyz');
    });

    test('/oauth2/authorize with a fixed oauthForwardResource uri substitutes that value for the client resource (e.g. PingFederate ATM key)', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthForwardResource = 'urn:ping:atm:mcp-prod';
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        `/oauth2/authorize?client_id=frodo-mcp-preregistered&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&scope=openid&resource=${encodeURIComponent(
          `http://127.0.0.1:${port}/mcp`
        )}&state=xyz`
      );

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location);
      expect(location.searchParams.get('resource')).toBe(
        'urn:ping:atm:mcp-prod'
      );
      expect(location.searchParams.get('state')).toBe('xyz');
    });

    test('/oauth2/authorize with oauthForwardResource=true and NO client resource param does not invent one (relay, not originate)', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthForwardResource = true;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/oauth2/authorize?client_id=frodo-mcp-preregistered&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&scope=openid&state=xyz'
      );

      expect(res.status).toBe(302);
      const location = new URL(res.headers.location);
      expect(location.searchParams.has('resource')).toBe(false);
    });

    test('/oauth2/authorize rejects a client_id that does not match the pre-registered one', async () => {
      const port = await getFreePort();
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: minimalOauthResourceServer(
          port,
          'frodo-mcp-preregistered'
        ),
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'GET',
        '/oauth2/authorize?client_id=someone-elses-client&response_type=code'
      );

      expect(res.status).toBe(400);
      expect(JSON.parse(res.text)).toMatchObject({
        error: 'unauthorized_client',
      });
    });

    test.each([
      ['a loopback address', 'http://127.0.0.1:54321/callback'],
      ['an address of someone else', 'https://elsewhere.example.com/collect'],
    ])(
      '/oauth2/authorize answers a client_id mismatch itself and sends the browser nowhere, with a redirect_uri of %s (RFC 6749 §4.1.2.1)',
      async (_name, redirectUri) => {
        const port = await getFreePort();
        currentDone = startServer('127.0.0.1', port, {
          oauthResourceServer: minimalOauthResourceServer(
            port,
            'frodo-mcp-preregistered'
          ),
        });
        await waitForListening('127.0.0.1', port);

        const res = await rawRequest(
          port,
          'GET',
          `/oauth2/authorize?client_id=someone-elses-client&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&state=xyz`
        );

        expect(res.status).toBe(400);
        expect(res.headers.location).toBeUndefined();
        expect(JSON.parse(res.text)).toMatchObject({
          error: 'unauthorized_client',
        });
      }
    );

    test.each([
      ['a Host that is not of this server', { host: 'elsewhere.example.com' }],
      [
        'an Origin of another site',
        { origin: 'https://elsewhere.example.com' },
      ],
    ])(
      '/oauth2/token refuses %s and relays nothing',
      async (_name, headers) => {
        let received = 0;
        const upstream = await startFakeUpstream((req, res) => {
          received++;
          res.writeHead(200).end('{}');
        });
        const port = await getFreePort();
        const options = minimalOauthResourceServer(
          port,
          'frodo-mcp-preregistered'
        );
        options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
        currentDone = startServer('127.0.0.1', port, {
          oauthResourceServer: options,
        });
        await waitForListening('127.0.0.1', port);

        try {
          const res = await rawRequest(
            port,
            'POST',
            '/oauth2/token',
            {
              'content-type': 'application/x-www-form-urlencoded',
              ...headers,
            },
            'grant_type=authorization_code&code=made-up-code'
          );

          expect(res.status).toBe(403);
          expect(received).toBe(0);
        } finally {
          upstream.server.close();
        }
      }
    );

    test('/oauth2/token does not follow a redirect of the upstream, so the code goes nowhere else', async () => {
      let receivedElsewhere = 0;
      const elsewhere = await startFakeUpstream((req, res) => {
        receivedElsewhere++;
        res.writeHead(200).end('{}');
      });
      const upstream = await startFakeUpstream((req, res) => {
        req.on('data', () => {});
        req.on('end', () =>
          res
            .writeHead(307, {
              Location: `http://127.0.0.1:${elsewhere.port}/token`,
            })
            .end()
        );
      });
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          'grant_type=authorization_code&code=made-up-code'
        );

        expect(res.status).toBe(502);
        expect(receivedElsewhere).toBe(0);
      } finally {
        upstream.server.close();
        elsewhere.server.close();
      }
    });

    test('/oauth2/token under the requirement for post-quantum TLS is not relayed over plain HTTP while a proxy is named', async () => {
      let received = 0;
      const upstream = await startFakeUpstream((req, res) => {
        received++;
        req.resume();
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
      });
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const names = ['HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'];
      const saved = names.map((name) => [name, process.env[name]]);
      const relay = () =>
        rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          'grant_type=authorization_code&code=made-up-code'
        );
      try {
        mockRequirePqc = true;
        for (const name of names) delete process.env[name];
        process.env.HTTP_PROXY = 'http://proxy.frodo.invalid:3128';
        expect((await relay()).status).toBe(502);
        expect(received).toBe(0);

        // and without a proxy it is relayed to this computer as before
        delete process.env.HTTP_PROXY;
        expect((await relay()).status).toBe(200);
        expect(received).toBe(1);
      } finally {
        mockRequirePqc = false;
        for (const [name, value] of saved) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
        upstream.server.close();
      }
    });

    test('/oauth2/token relays a real request/response to and from the upstream, substituting nothing', async () => {
      let receivedBody;
      let receivedContentType;
      const upstream = await startFakeUpstream((req, res) => {
        receivedContentType = req.headers['content-type'];
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'real-upstream-token',
              token_type: 'Bearer',
              expires_in: 3600,
            })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const body =
          'grant_type=authorization_code&code=real-upstream-code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&client_id=frodo-mcp-preregistered&code_verifier=verifier123';
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          body
        );

        expect(res.status).toBe(200);
        expect(JSON.parse(res.text)).toEqual({
          access_token: 'real-upstream-token',
          token_type: 'Bearer',
          expires_in: 3600,
        });
        // Byte-faithful relay -- nothing substituted or re-encoded.
        expect(receivedBody).toBe(body);
        expect(receivedContentType).toBe('application/x-www-form-urlencoded');
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token strips the resource param before relaying to upstream (RFC 8707 unsupported by e.g. Entra)', async () => {
      let receivedBody;
      const upstream = await startFakeUpstream((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: 'tok', token_type: 'Bearer' })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const body = `grant_type=authorization_code&code=real-upstream-code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&client_id=frodo-mcp-preregistered&resource=http%3A%2F%2F127.0.0.1%3A${port}%2Fmcp`;
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          body
        );

        expect(res.status).toBe(200);
        const receivedParams = new URLSearchParams(receivedBody);
        expect(receivedParams.has('resource')).toBe(false);
        expect(receivedParams.get('grant_type')).toBe('authorization_code');
        expect(receivedParams.get('code')).toBe('real-upstream-code');
        expect(receivedParams.get('redirect_uri')).toBe(
          'http://127.0.0.1:54321/callback'
        );
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token with oauthForwardResource=true relays the client resource value upstream verbatim (RFC 8707-compliant AS)', async () => {
      let receivedBody;
      const upstream = await startFakeUpstream((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: 'tok', token_type: 'Bearer' })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      options.oauthForwardResource = true;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const clientResource = `http://127.0.0.1:${port}/mcp`;
        const body = `grant_type=authorization_code&code=real-upstream-code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback&client_id=frodo-mcp-preregistered&resource=${encodeURIComponent(
          clientResource
        )}`;
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          body
        );

        expect(res.status).toBe(200);
        const receivedParams = new URLSearchParams(receivedBody);
        expect(receivedParams.get('resource')).toBe(clientResource);
        expect(receivedParams.get('grant_type')).toBe('authorization_code');
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token with a fixed oauthForwardResource uri substitutes that value on the token leg too (both legs agree)', async () => {
      let receivedBody;
      const upstream = await startFakeUpstream((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: 'tok', token_type: 'Bearer' })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      options.oauthForwardResource = 'urn:ping:atm:mcp-prod';
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const body = `grant_type=refresh_token&refresh_token=abc&client_id=frodo-mcp-preregistered&resource=http%3A%2F%2F127.0.0.1%3A${port}%2Fmcp`;
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          body
        );

        expect(res.status).toBe(200);
        const receivedParams = new URLSearchParams(receivedBody);
        expect(receivedParams.get('resource')).toBe('urn:ping:atm:mcp-prod');
        expect(receivedParams.get('grant_type')).toBe('refresh_token');
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token with oauthForwardResource=true and no client resource param does not invent one, and relays other bodies untouched', async () => {
      let receivedBody;
      const upstream = await startFakeUpstream((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: 'tok', token_type: 'Bearer' })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      options.oauthForwardResource = true;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const body =
          'grant_type=refresh_token&refresh_token=abc&client_id=frodo-mcp-preregistered';
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          body
        );

        expect(res.status).toBe(200);
        const receivedParams = new URLSearchParams(receivedBody);
        expect(receivedParams.has('resource')).toBe(false);
        expect(receivedParams.get('refresh_token')).toBe('abc');
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token with a non-form content type relays the body byte-faithful even with oauthForwardResource set (RFC 6749 §3.2 scope only)', async () => {
      let receivedBody;
      let receivedContentType;
      const upstream = await startFakeUpstream((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          receivedBody = Buffer.concat(chunks).toString('utf8');
          receivedContentType = req.headers['content-type'];
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: 'tok', token_type: 'Bearer' })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      options.oauthForwardResource = 'urn:ping:atm:mcp-prod';
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const jsonBody = JSON.stringify({
          grant_type: 'token_exchange',
          resource: 'http://127.0.0.1/mcp',
        });
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/json' },
          jsonBody
        );

        expect(res.status).toBe(200);
        expect(receivedContentType).toBe('application/json');
        expect(receivedBody).toBe(jsonBody);
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token relays a real upstream error response unchanged (e.g. an invalid/expired code)', async () => {
      const upstream = await startFakeUpstream((req, res) => {
        req.on('data', () => {});
        req.on('end', () => {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          'grant_type=authorization_code&code=bad-code'
        );

        expect(res.status).toBe(400);
        expect(JSON.parse(res.text)).toEqual({ error: 'invalid_grant' });
      } finally {
        upstream.server.close();
      }
    });

    test('/oauth2/token logs the upstream error body at debug level (Entra AADSTS diagnostics), and never logs a success body', async () => {
      // A rejected code exchange used to surface to the client only as the
      // SDK's own follow-on error (it clears the client registration on
      // invalid_client and retries, reporting "Existing OAuth client
      // information is required when exchanging an authorization code") --
      // the AADSTS code naming the real cause (e.g. public client flows
      // disabled) never appeared anywhere. The failure body reaching the
      // debug log is what makes this diagnosable from the server side.
      const upstream = await startFakeUpstream((req, res) => {
        req.on('data', () => {});
        req.on('end', () => {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: 'invalid_client',
              error_description:
                'AADSTS7000218: The client assertion must be sent as client_secret.',
            })
          );
        });
      });

      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      options.oauthMetadata.token_endpoint = `http://127.0.0.1:${upstream.port}/token`;
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      try {
        const res = await rawRequest(
          port,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          'grant_type=authorization_code&code=bad-code'
        );

        expect(res.status).toBe(400);
        expect(JSON.parse(res.text)).toMatchObject({ error: 'invalid_client' });
        const errorBodyLine = debugLines().find((p) =>
          p.msg.includes('token: upstream error body:')
        );
        expect(errorBodyLine).toBeDefined();
        expect(errorBodyLine.msg).toContain('AADSTS7000218');
      } finally {
        upstream.server.close();
      }

      // Success path: the response body carries a bearer token and must
      // never reach the log -- assert the success exchange emits no
      // 'upstream error body' line at all.
      printed.length = 0;
      const okUpstream = await startFakeUpstream((req, res) => {
        req.on('data', () => {});
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: 'super-secret-token',
              token_type: 'Bearer',
              expires_in: 3600,
            })
          );
        });
      });

      const okPort = await getFreePort();
      const okOptions = minimalOauthResourceServer(
        okPort,
        'frodo-mcp-preregistered'
      );
      okOptions.oauthMetadata.token_endpoint = `http://127.0.0.1:${okUpstream.port}/token`;
      currentDone = startServer('127.0.0.1', okPort, {
        oauthResourceServer: okOptions,
      });
      await waitForListening('127.0.0.1', okPort);

      try {
        const res = await rawRequest(
          okPort,
          'POST',
          '/oauth2/token',
          { 'content-type': 'application/x-www-form-urlencoded' },
          'grant_type=authorization_code&code=good-code'
        );

        expect(res.status).toBe(200);
        expect(
          debugLines().some((p) => p.msg.includes('upstream error body'))
        ).toBe(false);
        expect(res.text).toContain('super-secret-token');
      } finally {
        okUpstream.server.close();
      }
    }, 30000);

    test('/oauth2/token returns 502 when the upstream is unreachable', async () => {
      const port = await getFreePort();
      const options = minimalOauthResourceServer(
        port,
        'frodo-mcp-preregistered'
      );
      // Nothing listens here -- guaranteed unreachable.
      options.oauthMetadata.token_endpoint = 'http://127.0.0.1:1/token';
      currentDone = startServer('127.0.0.1', port, {
        oauthResourceServer: options,
      });
      await waitForListening('127.0.0.1', port);

      const res = await rawRequest(
        port,
        'POST',
        '/oauth2/token',
        { 'content-type': 'application/x-www-form-urlencoded' },
        'grant_type=authorization_code&code=x'
      );

      expect(res.status).toBe(502);
      expect(JSON.parse(res.text)).toMatchObject({ error: 'server_error' });
    });
  });
});

// ---------------------------------------------------------------------------
// Signals sent to the entry process (src/launch.ts, dist/launch.cjs)
// ---------------------------------------------------------------------------

describe('signals sent to the entry process', () => {
  // dist/launch.cjs runs the app in its own process: there is no second
  // process to forward a signal to. A signal delivered to only that process
  // (closing SSH session -> SIGHUP, `kill <pid>` -> SIGTERM) must still end
  // a long-running `frodo mcp server start` and release the port. Driven
  // against the built dist/launch.cjs running the real `mcp server start
  // --transport http` (the listener comes up without a tenant connection).
  const { spawn } = childProcess;
  const fs = fsPromise;
  const os = osPromise;
  const path = pathPromise;
  const launchPath = path.resolve('dist/launch.cjs');
  const hasDist = fs.existsSync(launchPath);

  const cond = (name, fn) =>
    hasDist ? test(name, fn, 60000) : test.skip(name, fn);

  cond(
    'SIGHUP to the entry process ends the server and releases the port',
    async () => {
      const port = await getFreePort();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-launch-'));
      const profilesPath = path.join(tmpDir, 'Connections.json');
      fs.writeFileSync(profilesPath, JSON.stringify({}));
      const child = spawn(
        process.execPath,
        [
          launchPath,
          'mcp',
          'server',
          'start',
          '--transport',
          'http',
          '--port',
          String(port),
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            FRODO_TEST: '1',
            NO_COLOR: '1',
            FRODO_CONNECTION_PROFILES_PATH: profilesPath,
          },
        }
      );
      try {
        await waitForListening('127.0.0.1', port, 30000);
        // The process exits on the SIGHUP (its graceful-shutdown handler
        // resolves the transport promise, then the process unwinds).
        process.kill(child.pid, 'SIGHUP');
        const [code, signal] = await new Promise((resolve) =>
          child.once('exit', (c, s) => resolve([c, s]))
        );
        expect(code ?? signal).not.toBeNull();
        // Port released: a fresh bind on the same port must succeed.
        const rebind = await new Promise((resolve, reject) => {
          const server = http.createServer();
          server.on('error', reject);
          server.listen(port, '127.0.0.1', () =>
            server.close(() => resolve(true))
          );
        });
        expect(rebind).toBe(true);
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );
});

// ---------------------------------------------------------------------------
// UncaughtException crash path, end to end (FRODO_MCP_CRASH_TEST probe)
// ---------------------------------------------------------------------------

describe('uncaughtException crash path (spawned child)', () => {
  // The uncaughtException handler exits the process (by contract), so it
  // cannot be exercised inside the jest worker. FRODO_MCP_CRASH_TEST=1 (a
  // test/debug-only env hook documented in docs/MCP_CLIENT_SETUP.md) makes
  // the HTTP server throw an uncaught exception shortly after listening, so
  // the full path — one timestamped crash line, best-effort port release,
  // exit 1 — runs in the real compiled dist through the real entry.
  // Skipped when dist is absent (the launcher-test pattern).
  const { spawn } = childProcess;
  const fs = fsPromise;
  const os = osPromise;
  const path = pathPromise;
  const launchPath = path.resolve('dist/launch.cjs');
  const hasDist = fs.existsSync(launchPath);

  const cond = (name, fn) =>
    hasDist ? test(name, fn, 60000) : test.skip(name, fn);

  cond(
    'an uncaught exception logs one crash line, exits 1, and releases the port',
    async () => {
      const port = await getFreePort();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-crash-'));
      const profilesPath = path.join(tmpDir, 'Connections.json');
      fs.writeFileSync(profilesPath, JSON.stringify({}));
      const child = spawn(
        process.execPath,
        [
          launchPath,
          'mcp',
          'server',
          'start',
          '--transport',
          'http',
          '--port',
          String(port),
        ],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            FRODO_TEST: '1',
            NO_COLOR: '1',
            FRODO_CONNECTION_PROFILES_PATH: profilesPath,
            FRODO_MCP_CRASH_TEST: '1',
          },
        }
      );
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      try {
        const [code, signal] = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve([null, 'timeout']), 45000);
          child.once('exit', (c, s) => {
            clearTimeout(timer);
            resolve([c, s]);
          });
        });
        // The crash handler's deliberate exit(1): the process must not be
        // killed by an unhandled signal or left running to the timeout.
        expect([code, signal]).not.toEqual([null, 'timeout']);
        expect(code).toBe(1);
        // One timestamped crash line, naming the probe error.
        const crashLines = stderr
          .split('\n')
          .filter((line) => line.includes('uncaughtException: Error:'));
        expect(crashLines.length).toBe(1);
        expect(crashLines[0]).toMatch(/\d{4}-\d{2}-\d{2}T/);
        expect(crashLines[0]).toContain(
          'FRODO_MCP_CRASH_TEST uncaught exception probe'
        );
        // Port released by the best-effort beforeExit close: a fresh bind on
        // the same port must succeed (a supervisor restart must not hit
        // EADDRINUSE against our own corpse).
        const rebind = await new Promise((resolve, reject) => {
          const server = http.createServer();
          server.on('error', reject);
          server.listen(port, '127.0.0.1', () =>
            server.close(() => resolve(true))
          );
        });
        expect(rebind).toBe(true);
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );
});

// ---------------------------------------------------------------------------
// `mcp server stop` against spawned dist children (the real CLI + lockfile +
// stop command, end to end). The stop command signals a process by PID, which
// cannot be exercised in-process, so like the launcher/crash cells above this
// suite drives the compiled dist and is skipped when dist is absent. Every
// cell gets its own temp FRODO_CONFIG_PATH (the lockfile lives there) and
// kills its spawned server in finally.
// ---------------------------------------------------------------------------

describe('mcp server stop (spawned dist)', () => {
  const { spawn } = childProcess;
  const fs = fsPromise;
  const os = osPromise;
  const path = pathPromise;
  const launchPath = path.resolve('dist/launch.cjs');
  const hasDist = fs.existsSync(launchPath);

  const cond = (name, fn) =>
    hasDist ? test(name, fn, 60000) : test.skip(name, fn);

  /**
   * Waits for the lockfile of a spawned server. The server writes it inside the
   * listen callback, after the port accepts connections and after the listening
   * line is printed, so a test that has seen either can beat the write by a hair:
   * poll for it (the time is only the guard against a hang), do not assert it at once.
   */
  async function waitForLockfile(lockPath, deadlineMs = 5000) {
    const deadline = Date.now() + deadlineMs;
    while (!fs.existsSync(lockPath)) {
      if (Date.now() > deadline) {
        throw new Error(`lockfile never appeared at ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  /**
   * Spawns `dist/launch.cjs mcp server start --transport http` on `port`
   * with a per-cell temp config dir (the lockfile lives at
   * $FRODO_CONFIG_PATH/mcp-http-<port>.pid) and resolves once the listening
   * line confirms the resolved port. Returns the child plus a cleanup
   * function every caller must run in finally.
   */
  async function spawnServer(port, configDir, extraArgs = []) {
    const profilesPath = path.join(configDir, 'Connections.json');
    fs.writeFileSync(profilesPath, JSON.stringify({}));
    const child = spawn(
      process.execPath,
      [
        launchPath,
        'mcp',
        'server',
        'start',
        '--transport',
        'http',
        '--port',
        String(port),
        ...extraArgs,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          FRODO_TEST: '1',
          NO_COLOR: '1',
          FRODO_CONNECTION_PROFILES_PATH: profilesPath,
          FRODO_CONFIG_PATH: configDir,
        },
      }
    );
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    if (port > 0) {
      await waitForListening('127.0.0.1', port, 30000);
    }
    return {
      child,
      stdout,
      stderr,
      getStdout: () => stdout,
      getStderr: () => stderr,
    };
  }

  /** The child's combined output so far (printMessage writes to stderr). */
  function allOutput(spawned) {
    return spawned.getStdout() + spawned.getStderr();
  }

  /** Runs a `dist/launch.cjs mcp server stop` invocation to completion. */
  function runStop(port, configDir) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [launchPath, 'mcp', 'server', 'stop', '--port', String(port)],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            FRODO_TEST: '1',
            NO_COLOR: '1',
            FRODO_CONFIG_PATH: configDir,
          },
        }
      );
      let out = '';
      child.stdout.on('data', (chunk) => {
        out += chunk.toString('utf8');
      });
      let err = '';
      child.stderr.on('data', (chunk) => {
        err += chunk.toString('utf8');
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`stop on port ${port} timed out`));
      }, 30000);
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal, output: out + err });
      });
    });
  }

  /** Polls until the port refuses connections (server gone) or deadline. */
  async function waitForPortClosed(port, deadlineMs = 15000) {
    const started = Date.now();
    const tryClose = () =>
      new Promise((resolve) => {
        const socket = net.connect(port, '127.0.0.1');
        socket.once('connect', () => {
          socket.destroy();
          resolve(false);
        });
        socket.once('error', () => resolve(true));
      });
    while (Date.now() < started + deadlineMs) {
      if (await tryClose()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`port ${port} is still accepting connections`);
  }

  /**
   * Reap-then-cleanup for the spawned server: a stop that succeeded already
   * ended the process, so kill() here only matters on failure paths.
   */
  function killChild(child) {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }

  cond(
    'stop happy path: exit 0, lockfile gone, port rebindable, process gone',
    async () => {
      const port = await getFreePort();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stop-'));
      let server;
      try {
        const spawned = await spawnServer(port, tmpDir);
        server = spawned.child;
        const lockPath = path.join(tmpDir, `mcp-http-${port}.pid`);
        // Wait for the lockfile instead of asserting it immediately (see
        // waitForLockfile).
        await waitForLockfile(lockPath);
        expect(fs.existsSync(lockPath)).toBe(true);

        const stop = await runStop(port, tmpDir);
        expect(stop.code).toBe(0);
        expect(stop.output).toContain(`port ${port} released`);
        // Lockfile gone after the confirmed death.
        expect(fs.existsSync(lockPath)).toBe(false);
        // Port actually released: a fresh bind must succeed.
        await waitForPortClosed(port);
        const rebind = await new Promise((resolve, reject) => {
          const s = http.createServer();
          s.on('error', reject);
          s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
        });
        expect(rebind).toBe(true);
        // The signaled process exits (its graceful shutdown runs).
        await new Promise((resolve) => {
          if (server.exitCode !== null || server.signalCode !== null) {
            resolve();
          } else {
            server.once('exit', resolve);
          }
        });
      } finally {
        killChild(server);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );

  cond(
    'stop with no lockfile: nothing to stop, exit 0 with the helpful message',
    async () => {
      const port = await getFreePort();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stop-no-'));
      try {
        const stop = await runStop(port, tmpDir);
        expect(stop.code).toBe(0);
        expect(stop.output).toContain(
          `No MCP HTTP server lockfile for port ${port}: nothing to stop`
        );
        expect(stop.output).toContain('was it started with --transport http?');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );

  cond(
    'stop on a stale lockfile (dead PID): exit 0, lockfile removed, stale message',
    async () => {
      const port = await getFreePort();
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stop-stale-'));
      try {
        const lockPath = path.join(tmpDir, `mcp-http-${port}.pid`);
        // A dead writer: an implausible PID the liveness check cannot find.
        fs.writeFileSync(
          lockPath,
          JSON.stringify({
            pid: 2147483000,
            port,
            bindHost: '127.0.0.1',
            startedAt: '2026-01-01T00:00:00.000Z',
          })
        );
        const stop = await runStop(port, tmpDir);
        expect(stop.code).toBe(0);
        expect(stop.output).toContain('Stale lockfile');
        expect(stop.output).toContain('2147483000');
        expect(stop.output).toContain('Lockfile removed');
        expect(fs.existsSync(lockPath)).toBe(false);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );

  cond(
    '--port auto: resolved port printed, /health answers, stop on the resolved port exits 0',
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stop-auto-'));
      let server;
      let resolvedPort;
      try {
        const spawned = await spawnServer('auto', tmpDir);
        server = spawned.child;
        // The listening line (printMessage -> stderr) carries the OS-resolved
        // port; the lockfile is keyed on it, which is how stop finds the
        // server.
        const listening = await new Promise((resolve, reject) => {
          const started = Date.now();
          const poll = () => {
            const match = allOutput(spawned).match(
              /listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp/
            );
            if (match) {
              resolve(Number(match[1]));
              return;
            }
            if (Date.now() > started + 30000) {
              reject(
                new Error(
                  `listening line never appeared; output: ${allOutput(spawned)}`
                )
              );
              return;
            }
            setTimeout(poll, 50);
          };
          poll();
        });
        resolvedPort = listening;
        expect(resolvedPort).toBeGreaterThan(0);
        expect(resolvedPort).not.toBe(6277);
        // Lockfile keyed on the RESOLVED port (not on 'auto' / 0), and
        // connectable on the printed port. The listening line can beat the
        // write of the lockfile by a hair: poll for it.
        await waitForLockfile(
          path.join(tmpDir, `mcp-http-${resolvedPort}.pid`)
        );
        expect(
          fs.existsSync(path.join(tmpDir, `mcp-http-${resolvedPort}.pid`))
        ).toBe(true);
        const health = await new Promise((resolve, reject) => {
          const req = httpRequest(
            {
              host: '127.0.0.1',
              port: resolvedPort,
              method: 'GET',
              path: '/health',
              timeout: 5000,
            },
            (res) => {
              res.resume();
              resolve(res.statusCode);
            }
          );
          req.on('timeout', () => {
            req.destroy();
            reject(new Error('health probe timed out'));
          });
          req.on('error', reject);
          req.end();
        });
        expect(health).toBe(200);

        const stop = await runStop(resolvedPort, tmpDir);
        expect(stop.code).toBe(0);
        expect(stop.output).toContain(`port ${resolvedPort} released`);
        expect(
          fs.existsSync(path.join(tmpDir, `mcp-http-${resolvedPort}.pid`))
        ).toBe(false);
      } finally {
        killChild(server);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  );
});

// ---------------------------------------------------------------------------
// Bounded request body (frodo transport policy: 413 before buffering and
// mid-stream) and the concurrency cap (429 + Retry-After, queue-less)
// ---------------------------------------------------------------------------

describe('transport limits (body size + concurrency)', () => {
  beforeEach(() => {
    printed.length = 0;
  });

  afterEach(async () => {
    await shutdownTransport();
  });

  // Re-declared here so this suite is self-contained within the file's
  // existing scope (the startHttpTransport describe keeps its own copies).
  let currentDone = null;
  async function shutdownTransport() {
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      process.emit('SIGTERM', 'SIGTERM');
      await done;
    }
  }

  function startServerWith(port, options) {
    currentDone = startHttpTransport(
      { listTools: () => [] },
      '127.0.0.1',
      port,
      undefined,
      options
    );
    return currentDone;
  }

  /**
   * Connects a raw socket to the test server. Every socket returned here has
   * a noop 'error' handler installed up front: the 413 paths destroy the
   * socket after responding (deliberately RSTing any unread body), and an
   * unhandled 'error' event on a jest worker's socket kills the whole run —
   * exactly the hang this suite once spent an afternoon on.
   */
  async function connectRaw(port) {
    return new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1');
      s.once('error', () => {
        // Suppress: resolve-time errors are handled per test below; later
        // errors (RST after a 413) are expected and ignorable.
      });
      s.once('connect', () => resolve(s));
      s.once('error', reject);
    });
  }

  test('413 on a Content-Length over the default limit, before any body byte is read', async () => {
    const port = await getFreePort();
    startServerWith(port, {});
    await waitForListening('127.0.0.1', port);
    // Declare 1 MiB + 1 bytes: over the default cap, but only ~1.5 MiB is
    // actually sent (smaller than a giant allocation; the pre-check fires on
    // the header, so even a partial send is enough).
    const overLimit = 1024 * 1024 + 1;
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      {
        ...JSON_HEADERS,
        'content-length': String(overLimit),
      },
      'x'.repeat(64)
    );
    expect(res.status).toBe(413);
    expect(res.headers.connection).toBe('close');
    const payload = JSON.parse(res.text);
    expect(payload.error.code).toBe(-32000);
    expect(payload.error.message).toBe(
      'Payload Too Large: Request body must not exceed 1048576 bytes'
    );
    // The SDK's sentence cannot say how this server raises the cap: the log does.
    const hint = printed.find(
      (p) => p.type === 'debug' && p.msg.includes('--max-body-size')
    );
    expect(hint.msg).toContain('1048576 bytes');
    expect(hint.msg).toContain('FRODO_MCP_MAX_BODY_SIZE');
  }, 30000);

  test('a body of exactly the default limit is served, one byte more is a 413 (the cap is the 1 MiB of the server, not the 4 MiB of the SDK)', async () => {
    const port = await getFreePort();
    startServerWith(port, {});
    await waitForListening('127.0.0.1', port);
    const withPadding = (padding) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 't', version: '1', padding },
        },
      });
    const empty = Buffer.byteLength(withPadding(''));
    const exact = withPadding('x'.repeat(1024 * 1024 - empty));
    expect(Buffer.byteLength(exact)).toBe(1024 * 1024);

    const ok = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, exact);
    expect(ok.status).toBe(200);
    // The server answers 413 and closes the connection: a client that is still
    // sending can see the close before the answer (then it is refused all the same).
    const over = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      withPadding('x'.repeat(1024 * 1024 - empty + 1))
    ).catch((error) => ({ error: String(error) }));
    if (over.error === undefined) {
      expect(over.status).toBe(413);
    } else {
      expect(over.error).toMatch(/ECONNRESET|EPIPE|socket hang up/);
    }
  }, 30000);

  test('413 arrives mid-stream while a chunked over-limit body is still being sent', async () => {
    const port = await getFreePort();
    startServerWith(port, { maxBodySizeBytes: 32 });
    await waitForListening('127.0.0.1', port);
    // The strongest form of the mid-stream guarantee: the 413 must come
    // back while the body is STILL ARRIVING — before the sender has finished
    // (the terminal 0-length chunk is deliberately never sent, and the two
    // sent chunks are separated in time so the cap trips between them).
    // (A lying Content-Length combined with chunked framing is rejected by
    // node's HTTP parser itself with a flat 400 — that never reaches frodo's
    // handler; chunked-only is the shape where the accumulation cap is the
    // only guard.)
    const socket = await connectRaw(port);
    let got413 = false;
    socket.on('data', (chunk) => {
      if (chunk.toString('utf8').includes('413')) {
        got413 = true;
      }
    });
    socket.write(
      'POST /mcp HTTP/1.1\r\n' +
        'Host: 127.0.0.1\r\n' +
        'Content-Type: application/json\r\n' +
        'Accept: application/json, text/event-stream\r\n' +
        'Transfer-Encoding: chunked\r\n' +
        '\r\n'
    );
    // Chunk 1 (40 bytes, over the 32-byte cap by itself).
    const chunk = 'z'.repeat(40);
    socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
    // the answer comes back over the socket: poll for it, do not wait a fixed time
    await pollUntil(() => got413);
    expect(got413).toBe(true);
    // The socket is destroyed server-side after the 413 (Connection: close).
    socket.destroy();
  }, 30000);

  test('a chunked body without Content-Length is also capped mid-stream', async () => {
    const port = await getFreePort();
    startServerWith(port, { maxBodySizeBytes: 32 });
    await waitForListening('127.0.0.1', port);
    // Write through the raw socket with a Content-Length of 0 and keep the
    // body coming: node:http server treats a Content-Length: 0 POST with
    // extra bytes as a body without a usable declared length, so the
    // accumulation cap is the only guard. (A plain chunked request is
    // achievable the same way.)
    const socket = await connectRaw(port);
    const responseText = await new Promise((resolve) => {
      let text = '';
      socket.on('data', (chunk) => {
        text += chunk.toString('utf8');
        if (
          text.includes('\r\n\r\n') &&
          (text.includes('413') || text.length > 200)
        ) {
          socket.end();
          resolve(text);
        }
      });
      socket.write(
        'POST /mcp HTTP/1.1\r\n' +
          'Host: 127.0.0.1\r\n' +
          'Content-Type: application/json\r\n' +
          'Accept: application/json, text/event-stream\r\n' +
          'Transfer-Encoding: chunked\r\n' +
          '\r\n'
      );
      // Two 40-byte chunks: 80 total, over the 32-byte cap, no declared length.
      const chunk = 'z'.repeat(40);
      socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
      socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
    });
    expect(responseText).toContain(' 413 ');
    expect(responseText).toContain('-32000');
    socket.destroy();
  }, 30000);

  test('under-limit request is served normally (default unchanged behavior)', async () => {
    const port = await getFreePort();
    startServerWith(port, {});
    await waitForListening('127.0.0.1', port);
    const res = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(res.status).toBe(200);
    const dataLine = res.text.split('\n').find((l) => l.startsWith('data: '));
    expect(
      JSON.parse(dataLine.replace(/^data: /, '')).result.serverInfo.name
    ).toBe('frodo-mcp');
  }, 30000);

  test('a configured maxBodySizeBytes overrides the default both ways', async () => {
    // A smaller cap rejects a body the default would accept.
    const smallPort = await getFreePort();
    startServerWith(smallPort, { maxBodySizeBytes: 16 });
    await waitForListening('127.0.0.1', smallPort);
    const rejected = await rawRequest(
      smallPort,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(rejected.status).toBe(413);
    expect(JSON.parse(rejected.text).error.message).toBe(
      'Payload Too Large: Request body must not exceed 16 bytes'
    );
    await shutdownTransport();

    // A larger cap accepts a body over the default 1 MiB.
    const bigPort = await getFreePort();
    startServerWith(bigPort, { maxBodySizeBytes: 2 * 1024 * 1024 });
    await waitForListening('127.0.0.1', bigPort);
    const big = legacyInitializeBody();
    const ok = await rawRequest(bigPort, 'POST', '/mcp', JSON_HEADERS, big);
    expect(ok.status).toBe(200);
  }, 30000);

  test('429 with Retry-After when the concurrency cap is saturated; under-cap requests unaffected', async () => {
    const port = await getFreePort();
    startServerWith(port, { maxConcurrentRequests: 1 });
    await waitForListening('127.0.0.1', port);

    // The first request must HOLD the only slot while the second one runs,
    // so it cannot go through rawRequest (an initialize's SSE handler
    // finishes on its own once the response is written, and rawRequest also
    // destroys the socket). A request whose body is only PARTIALLY sent
    // keeps its handler awaiting the body — the slot is genuinely in
    // flight. The second request then arrives while the first is stalled.
    const stalled = await connectRaw(port);
    // Declare 200 bytes, send only half: the handler awaits the rest.
    stalled.write(
      `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: 200\r\n\r\n${'a'.repeat(100)}`
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    // While that slot is held, the next request must bounce 429.
    const second = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(second.status).toBe(429);
    expect(second.headers['retry-after']).toBe('1');
    const payload = JSON.parse(second.text);
    expect(payload.error.code).toBe(-32000);
    expect(payload.error.message).toContain('Server busy');
    expect(payload.error.data.maxConcurrentRequests).toBe(1);

    // Release the slot (complete the stalled body), then the next request
    // is served: the cap counts in-flight executions, not cumulative
    // traffic.
    stalled.end('a'.repeat(100));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const third = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(third.status).toBe(200);
    stalled.destroy();
  }, 30000);

  test('health probes and non-POST routes never take a concurrency slot', async () => {
    const port = await getFreePort();
    startServerWith(port, { maxConcurrentRequests: 1 });
    await waitForListening('127.0.0.1', port);
    // Hold the only slot with a partially-sent body (see the 429 cell).
    const stalled = await connectRaw(port);
    stalled.write(
      `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: 200\r\n\r\n${'a'.repeat(100)}`
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    // /health and 404s answer while the only slot is held.
    const health = await rawRequest(port, 'GET', '/health');
    expect(health.status).toBe(200);
    const notFound = await rawRequest(port, 'GET', '/other');
    expect(notFound.status).toBe(404);
    stalled.destroy();
  }, 30000);

  test('the 429 counts handler executions and the slot frees after the response completes', async () => {
    // Non-SSE rejection paths (a rejection by the SDK handler) also hold + release slots.
    const port = await getFreePort();
    startServerWith(port, { maxConcurrentRequests: 1 });
    await waitForListening('127.0.0.1', port);
    // An empty batch is rejected 400 before any server is built: the slot
    // must be released by the time the next request runs.
    const batch = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, '[]');
    expect(batch.status).toBe(400);
    const next = await rawRequest(
      port,
      'POST',
      '/mcp',
      JSON_HEADERS,
      legacyInitializeBody()
    );
    expect(next.status).toBe(200);
  }, 30000);
});

// ---------------------------------------------------------------------------
// One running server answers many requests, each with its own identity
// ---------------------------------------------------------------------------

describe('startHttpTransport serves many requests to one running server', () => {
  // The transport writes a PID lockfile into the config directory: a private
  // one, so that these tests never touch the real ~/.frodo.
  let tmpConfigDir;
  let savedConfigPath;
  let currentDone = null;

  beforeEach(() => {
    printed.length = 0;
    mockStateHost = 'https://openam-matrix.example.com/am';
    savedConfigPath = process.env.FRODO_CONFIG_PATH;
    tmpConfigDir = fsPromise.mkdtempSync(
      pathPromise.join(osPromise.tmpdir(), 'frodo-mcp-many-')
    );
    process.env.FRODO_CONFIG_PATH = tmpConfigDir;
  });

  afterEach(async () => {
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      process.emit('SIGTERM', 'SIGTERM');
      await done;
    }
    mockStateHost = undefined;
    if (savedConfigPath === undefined) {
      delete process.env.FRODO_CONFIG_PATH;
    } else {
      process.env.FRODO_CONFIG_PATH = savedConfigPath;
    }
    fsPromise.rmSync(tmpConfigDir, { recursive: true, force: true });
  });

  /**
   * A service with one tool that records the identity its request carried, and
   * answers with the call it was given. `gate` lets a test hold a call inside
   * the tool, to have several requests in flight at the same time.
   */
  function identityService(seen, gate) {
    return {
      listTools: () => [
        {
          name: 'who_am_i',
          description: 'Reports the identity that the request carried.',
        },
      ],
      executeTool: async ({ arguments: args, context }) => {
        const call = args?.namedArgs?.call;
        seen.set(call, {
          mode: context.auth.mode,
          accessToken: context.auth.accessToken,
          serviceAccountId: context.auth.serviceAccountId,
        });
        await gate?.(call);
        return { call, mode: context.auth.mode };
      },
    };
  }

  function oauthServer(port, extra) {
    return {
      verifier: {
        // The token is the identity: a fake tenant that accepts every token.
        verifyAccessToken: async (token) => ({
          token,
          clientId: `client-of-${token}`,
          scopes: ['fr:idm:*'],
          expiresAt: Math.floor(Date.now() / 1000) + 600,
        }),
      },
      oauthMetadata: {
        issuer: 'https://openam-matrix.example.com/am/oauth2',
        authorization_endpoint:
          'https://openam-matrix.example.com/am/oauth2/authorize',
        token_endpoint:
          'https://openam-matrix.example.com/am/oauth2/access_token',
      },
      resourceServerUrl: new URL(`http://127.0.0.1:${port}/mcp`),
      resourceServerUrlIsExplicit: true,
      ...extra,
    };
  }

  // The four ways a request can be authenticated. `headers(n)` is what call n
  // presents (a token of its own in the two OAuth modes); `identity(n)` is what
  // the tool must see for call n.
  const MODES = {
    'no token': {
      options: () => ({}),
      headers: () => ({}),
      identity: () => ({ mode: 'state-config' }),
    },
    'a static token': {
      options: () => ({ authToken: 'static-secret' }),
      headers: () => ({ authorization: 'Bearer static-secret' }),
      identity: () => ({ mode: 'state-config' }),
    },
    'AM as the identity provider (OAuth shim)': {
      oauth: true,
      options: (port) => ({ oauthResourceServer: oauthServer(port) }),
      headers: (n) => ({ authorization: `Bearer am-token-${n}` }),
      identity: (n) => ({ mode: 'bearer-token', accessToken: `am-token-${n}` }),
    },
    'an external identity provider': {
      oauth: true,
      options: (port) => ({
        oauthResourceServer: oauthServer(port, {
          // The claims of the verified token name a service account of its own.
          resolveCredential: async (authInfo) => ({
            ...authInfo,
            extra: {
              resolvedServiceAccountId: `sa-of-${authInfo.token}`,
              resolvedServiceAccountJwk: { kty: 'oct', kid: 'k1' },
            },
          }),
        }),
      }),
      headers: (n) => ({ authorization: `Bearer idp-token-${n}` }),
      identity: (n) => ({
        mode: 'service-account',
        serviceAccountId: `sa-of-idp-token-${n}`,
      }),
    },
  };
  const OAUTH_MODES = Object.entries(MODES).filter(([, mode]) => mode.oauth);

  async function startWith(service, mode, extraOptions = {}, startupInfo) {
    const port = await getFreePort();
    currentDone = startHttpTransport(service, '127.0.0.1', port, startupInfo, {
      ...mode.options(port),
      ...extraOptions,
    });
    await waitForListening('127.0.0.1', port);
    return port;
  }

  /** One POST /mcp in the era given: the headers that era needs, and the body. */
  function buildPost(era, method, id, params, headers) {
    const requestHeaders = { ...JSON_HEADERS, ...headers };
    let body = { jsonrpc: '2.0', id, method, params };
    if (era === 'modern') {
      requestHeaders['mcp-protocol-version'] = PV;
      requestHeaders['mcp-method'] = method;
      if (method === 'tools/call') {
        requestHeaders['mcp-name'] = params.name;
      }
      body = {
        ...body,
        params: { ...params, _meta: { [META]: PV, [CAPS]: {} } },
      };
    }
    return { requestHeaders, body: JSON.stringify(body) };
  }

  /** Sends it; the answer is complete at its first byte of an event stream. */
  function post(port, era, method, id, params, headers) {
    const { requestHeaders, body } = buildPost(
      era,
      method,
      id,
      params,
      headers
    );
    return rawRequest(port, 'POST', '/mcp', requestHeaders, body);
  }

  /** Sends it, and waits for the end of the answer, a whole event stream too. */
  async function postToEnd(port, era, method, id, params, headers) {
    const { requestHeaders, body } = buildPost(
      era,
      method,
      id,
      params,
      headers
    );
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: requestHeaders,
      body,
      signal: AbortSignal.timeout(10000),
    });
    return {
      status: res.status,
      headers: Object.fromEntries(res.headers),
      text: await res.text(),
    };
  }

  /** The JSON-RPC messages of an answer: the events of a stream, or the one body. */
  function messagesOf(res) {
    if (String(res.headers['content-type']).includes('text/event-stream')) {
      return res.text
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice('data: '.length)));
    }
    return [JSON.parse(res.text)];
  }

  const callWho = (call) => ({
    name: 'who_am_i',
    arguments: { namedArgs: { call } },
  });

  /** The one message of an answer that is one event, or one body. */
  const messageOf = (res) => messagesOf(res)[0];

  /**
   * A JSON-RPC message that carries the per-request claim of a protocol
   * revision in its `_meta`, with the client capabilities unless `caps` is off;
   * a notification has no `id`.
   */
  const claimed = (
    method,
    claim,
    { caps = true, id = 8, notification = false, params = {} } = {}
  ) =>
    JSON.stringify({
      jsonrpc: '2.0',
      ...(notification ? {} : { id }),
      method,
      params: {
        ...params,
        _meta: { [META]: claim, ...(caps ? { [CAPS]: {} } : {}) },
      },
    });

  /** What the tool answered: its result is one text, that holds JSON. */
  function toolAnswerOf(res) {
    return JSON.parse(messageOf(res).result.content[0].text);
  }

  describe.each(Object.entries(MODES))('%s', (_label, mode) => {
    test('a 2025-era client is served from initialize on, one request after the other', async () => {
      const seen = new Map();
      const port = await startWith(identityService(seen), mode);

      const initialize = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, ...mode.headers(1) },
        legacyInitializeBody()
      );
      expect(initialize.status).toBe(200);
      expect(messageOf(initialize).result.serverInfo.name).toBe('frodo-mcp');

      const initialized = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, ...mode.headers(2) },
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
      );
      expect(initialized.status).toBe(202);

      const listed = await post(
        port,
        'legacy',
        'tools/list',
        3,
        {},
        mode.headers(3)
      );
      expect(listed.status).toBe(200);
      expect(messageOf(listed).result.tools.map((t) => t.name)).toEqual([
        'who_am_i',
      ]);

      for (const n of [4, 5, 6]) {
        const res = await post(
          port,
          'legacy',
          'tools/call',
          n,
          callWho(`call-${n}`),
          mode.headers(n)
        );
        expect(res.status).toBe(200);
        expect(toolAnswerOf(res).call).toBe(`call-${n}`);
        expect(seen.get(`call-${n}`)).toMatchObject(mode.identity(n));
      }
    }, 30000);

    test('a 2026-era client is served call after call, with no handshake', async () => {
      const seen = new Map();
      const port = await startWith(identityService(seen), mode);

      for (const n of [1, 2, 3]) {
        const res = await post(
          port,
          'modern',
          'tools/call',
          n,
          callWho(`call-${n}`),
          mode.headers(n)
        );
        expect(res.status).toBe(200);
        expect(toolAnswerOf(res).call).toBe(`call-${n}`);
        expect(seen.get(`call-${n}`)).toMatchObject(mode.identity(n));
      }
      const listed = await post(
        port,
        'modern',
        'tools/list',
        4,
        {},
        mode.headers(4)
      );
      expect(listed.status).toBe(200);
      expect(messageOf(listed).result.tools.map((t) => t.name)).toEqual([
        'who_am_i',
      ]);
    }, 30000);

    test('both eras alternate on the same server', async () => {
      const seen = new Map();
      const port = await startWith(identityService(seen), mode);

      for (const [n, era] of [
        [1, 'legacy'],
        [2, 'modern'],
        [3, 'legacy'],
        [4, 'modern'],
      ]) {
        const res = await post(
          port,
          era,
          'tools/call',
          n,
          callWho(`call-${n}`),
          mode.headers(n)
        );
        expect(res.status).toBe(200);
        expect(toolAnswerOf(res).call).toBe(`call-${n}`);
        expect(seen.get(`call-${n}`)).toMatchObject(mode.identity(n));
      }
    }, 30000);

    test('with one slot, a request after another is never refused with 429', async () => {
      const seen = new Map();
      const port = await startWith(identityService(seen), mode, {
        maxConcurrentRequests: 1,
      });

      for (const [n, era] of [
        [1, 'legacy'],
        [2, 'modern'],
        [3, 'legacy'],
      ]) {
        const res = await post(
          port,
          era,
          'tools/call',
          n,
          callWho(`call-${n}`),
          mode.headers(n)
        );
        expect(res.status).toBe(200);
      }
    }, 30000);
  });

  describe.each(OAUTH_MODES)('%s', (_label, mode) => {
    test('requests in flight together, of both eras, each see their own identity', async () => {
      const seen = new Map();
      // Every call waits in the tool until all three are inside it, so that the
      // three requests are in flight at the same time.
      let arrived = 0;
      let open;
      const allInside = new Promise((resolve) => (open = resolve));
      const gate = async () => {
        arrived += 1;
        if (arrived === 3) {
          open();
        }
        await Promise.race([
          allInside,
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
      };
      const port = await startWith(identityService(seen, gate), mode);

      const answers = await Promise.all(
        [
          [1, 'legacy'],
          [2, 'modern'],
          [3, 'legacy'],
        ].map(([n, era]) =>
          post(
            port,
            era,
            'tools/call',
            n,
            callWho(`call-${n}`),
            mode.headers(n)
          )
        )
      );

      expect(arrived).toBe(3);
      answers.forEach((res, i) => {
        const n = i + 1;
        expect(res.status).toBe(200);
        expect(toolAnswerOf(res).call).toBe(`call-${n}`);
        expect(seen.get(`call-${n}`)).toMatchObject(mode.identity(n));
      });
    }, 30000);
  });

  // What a client sees of the answers of the SDK handler. The cells pin the
  // words and codes of the SDK as the server wraps it: the server answers
  // nothing of the protocol itself, so a cell that fails after an update of
  // the SDK shows a real change for its clients to be told, not a test to bend.
  describe('what a client sees of the answers of the SDK handler', () => {
    const startPlain = (extra) =>
      startWith(identityService(new Map()), MODES['no token'], extra);
    const errorOf = (res) => {
      const { error } = messageOf(res);
      return { status: res.status, code: error.code, message: error.message };
    };
    const toolsList = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });
    const debugLines = () => printed.filter((p) => p.type === 'debug');

    test('a 2025-era call whose Accept lacks one of the two types is answered 406, as a JSON-RPC error', async () => {
      const port = await startPlain();
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        { 'content-type': 'application/json', accept: 'application/json' },
        toolsList
      );
      expect(errorOf(res)).toEqual({
        status: 406,
        code: -32000,
        message:
          'Not Acceptable: Client must accept both application/json and text/event-stream',
      });
    }, 30000);

    test.each([
      ['an Accept of application/json only', { accept: 'application/json' }],
      ['no Accept header', { accept: undefined }],
    ])(
      'a 2026-era call with %s is served, and answered as one JSON body',
      async (_label, accept) => {
        const port = await startPlain();
        const { requestHeaders, body } = buildPost(
          'modern',
          'tools/call',
          1,
          callWho('call-1')
        );
        const headers = { ...requestHeaders, ...accept };
        for (const name of Object.keys(headers)) {
          if (headers[name] === undefined) delete headers[name];
        }
        const res = await rawRequest(port, 'POST', '/mcp', headers, body);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('application/json');
        expect(toolAnswerOf(res).call).toBe('call-1');
      },
      30000
    );

    test('a POST whose content type is not JSON is answered 415, and the rejection is one debug line', async () => {
      const port = await startPlain();
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        { 'content-type': 'text/plain', accept: JSON_HEADERS.accept },
        toolsList
      );
      expect(errorOf(res)).toEqual({
        status: 415,
        code: -32000,
        message:
          'Unsupported Media Type: Content-Type must be application/json',
      });
      expect(
        debugLines().filter((p) => p.msg.startsWith('sdk: "Unsupported Media'))
      ).toHaveLength(1);
    }, 30000);

    test.each([
      ['a body that is not JSON', '{not json'],
      ['an empty body', ''],
    ])(
      'a POST with %s is answered 400 with a parse error',
      async (_label, body) => {
        const port = await startPlain();
        const res = await rawRequest(port, 'POST', '/mcp', JSON_HEADERS, body);
        expect(errorOf(res)).toEqual({
          status: 400,
          code: -32700,
          message: 'Parse error: Invalid JSON',
        });
      },
      30000
    );

    test('a 2025-era call whose protocol version header names an unknown version is answered 400, naming the versions that are supported', async () => {
      const port = await startPlain();
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, 'mcp-protocol-version': '1999-01-01' },
        toolsList
      );
      const { status, code, message } = errorOf(res);
      expect([status, code]).toEqual([400, -32000]);
      expect(message).toContain('Unsupported protocol version: 1999-01-01');
      expect(message).toContain(PV);
    }, 30000);

    test.each(['GET', 'DELETE', 'OPTIONS', 'PUT'])(
      '%s on /mcp is answered 405 by the server itself, with no Allow header',
      async (method) => {
        const port = await startPlain();
        const res = await rawRequest(port, method, '/mcp', JSON_HEADERS);
        expect(res.status).toBe(405);
        expect(res.text).toBe('Method not allowed');
        expect(res.headers.allow).toBeUndefined();
      },
      30000
    );

    test('a 2026-era server/discover is served', async () => {
      const port = await startPlain();
      const res = await post(port, 'modern', 'server/discover', 1, {});
      expect(res.status).toBe(200);
      const { result } = messageOf(res);
      expect(result.supportedVersions).toEqual([PV]);
      // the server announces the capabilities of the servers it builds
      expect(result.capabilities.tools).toEqual({ listChanged: false });
    }, 30000);

    // A per-request claim of a revision before 2026-07-28 is not what a 2025-era
    // client sends (that era carries no such claim): the SDK refuses it, and
    // names the one revision that it serves with a claim. A client that gets
    // this retries with that revision, or without a claim (the 2025 era).
    test.each([
      [
        'a tools/list that claims 2025-11-25 and has no header',
        {},
        claimed('tools/list', '2025-11-25'),
        '2025-11-25',
        8,
      ],
      [
        'a tools/list that claims 2025-11-25 and has the header 2025-11-25',
        { 'mcp-protocol-version': '2025-11-25' },
        claimed('tools/list', '2025-11-25'),
        '2025-11-25',
        8,
      ],
      [
        'a tools/list that claims 2025-06-18',
        {},
        claimed('tools/list', '2025-06-18'),
        '2025-06-18',
        8,
      ],
      [
        'a tools/call that claims 2025-11-25',
        {},
        claimed('tools/call', '2025-11-25', { params: callWho('call-1') }),
        '2025-11-25',
        8,
      ],
      [
        'a notification that claims 2025-11-25 and has no capabilities',
        {},
        claimed('notifications/initialized', '2025-11-25', {
          caps: false,
          notification: true,
        }),
        '2025-11-25',
        null,
      ],
    ])(
      '%s is answered 400 -32022, naming the revision that is supported',
      async (_label, headers, body, requested, id) => {
        const port = await startPlain();
        const res = await rawRequest(
          port,
          'POST',
          '/mcp',
          { ...JSON_HEADERS, ...headers },
          body
        );
        expect(res.status).toBe(400);
        expect(JSON.parse(res.text)).toEqual({
          jsonrpc: '2.0',
          error: {
            code: -32022,
            message: `Unsupported protocol version: ${requested}`,
            data: { supported: [PV], requested },
          },
          id,
        });
      },
      30000
    );

    // The neighbours of those answers, which did not change.
    test.each([
      [
        'a tools/list that claims 2025-11-25 without the client capabilities',
        {},
        claimed('tools/list', '2025-11-25', { caps: false }),
        400,
      ],
      [
        'an initialize that claims 2025-11-25 with the client capabilities (a handshake of the 2025 era)',
        {},
        claimed('initialize', '2025-11-25', {
          id: 1,
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 't', version: '1' },
          },
        }),
        200,
      ],
      [
        'a tools/list of the 2025 era with the header 2025-11-25 and no claim',
        { 'mcp-protocol-version': '2025-11-25' },
        toolsList,
        200,
      ],
    ])(
      '%s is answered %#: as before',
      async (_label, headers, body, status) => {
        const port = await startPlain();
        const res = await rawRequest(
          port,
          'POST',
          '/mcp',
          { ...JSON_HEADERS, ...headers },
          body
        );
        expect(res.status).toBe(status);
      },
      30000
    );

    test('a Host header that carries credentials is answered 400 before the SDK sees it, and is no error of the server', async () => {
      const port = await startPlain({ maxConcurrentRequests: 1 });
      for (const host of [
        'user@localhost',
        'user:secret@localhost',
        ':secret@localhost',
      ]) {
        const res = await rawRequest(
          port,
          'POST',
          '/mcp',
          { ...JSON_HEADERS, host },
          toolsList
        );
        expect(res.status).toBe(400);
        expect(JSON.parse(res.text).error.code).toBe(-32000);
      }
      expect(printed.filter((p) => p.type === 'error')).toEqual([]);
      // the one slot was never taken
      const next = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        toolsList
      );
      expect(next.status).toBe(200);
    }, 30000);

    // The other routes answer it the same way, also in OAuth mode.
    test.each([
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
      '/oauth2/authorize',
      '/health',
      '/mcp',
    ])(
      'in OAuth mode, a GET of %s with a Host header that is no host and port is answered 400',
      async (path) => {
        const port = await startWith(identityService(new Map()), {
          options: (listening) => ({
            oauthResourceServer: oauthServer(listening, {
              resourceServerUrlIsExplicit: false,
              registeredClientId: 'registered-client',
            }),
          }),
        });
        for (const host of [
          'user:HOSTSECRET123@localhost',
          'HOSTSECRET123@localhost',
          'user:HOSTSECRET123@local host',
          'user:HOSTSECRET123@localhost:notaport',
        ]) {
          const res = await rawRequest(port, 'GET', path, { host });
          expect(res.status).toBe(400);
          expect(JSON.stringify(res)).not.toContain('HOSTSECRET123');
        }
        expect(JSON.stringify(printed)).not.toContain('HOSTSECRET123');
        expect(printed.filter((p) => p.type === 'error')).toEqual([]);
      },
      30000
    );

    test.each([
      'u:HOSTTEXT123%40localhost',
      'a b HOSTTEXT123',
      'localhost:HOSTTEXT123',
      'localhost/HOSTTEXT123',
    ])(
      'in OAuth mode, the Host header "%s" is answered 400 on a GET and is no error of the server',
      async (host) => {
        const port = await startWith(identityService(new Map()), {
          options: (listening) => ({
            oauthResourceServer: oauthServer(listening, {
              resourceServerUrlIsExplicit: false,
            }),
          }),
        });
        for (const path of [
          '/.well-known/oauth-protected-resource/mcp',
          '/x',
          '/health',
        ]) {
          const res = await rawRequest(port, 'GET', path, { host });
          expect(res.status).toBe(400);
          expect(JSON.stringify(res)).not.toContain('HOSTTEXT123');
        }
        expect(JSON.stringify(printed)).not.toContain('HOSTTEXT123');
        expect(printed.filter((p) => p.type === 'error')).toEqual([]);
      },
      30000
    );

    test.each([
      ['a request target', 'http://u:HOSTTEXT123@localhost/x', {}],
      ['a path of two slashes', '//u:HOSTTEXT123@localhost/x', {}],
      ['an Origin', '/mcp', { origin: 'http://u:HOSTTEXT123@evil.example' }],
    ])(
      'the debug lines of %s leave out its user info',
      async (_label, path, headers) => {
        const port = await startPlain();
        await rawRequest(port, 'GET', path, headers);
        expect(JSON.stringify(printed)).not.toContain('HOSTTEXT123');
      },
      30000
    );

    test('in OAuth mode, a request target that makes no address is answered 400 and is no error of the server', async () => {
      const port = await startWith(identityService(new Map()), {
        options: (listening) => ({
          oauthResourceServer: oauthServer(listening),
        }),
      });
      const res = await rawRequest(
        port,
        'GET',
        'http://u:HOSTTEXT123@localhost/x',
        {}
      );
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(printed)).not.toContain('HOSTTEXT123');
      expect(printed.filter((p) => p.type === 'error')).toEqual([]);
    }, 30000);

    // The check of a Host header with credentials comes first: before the Origin
    // check, before the token and before the OAuth gate (whose 401 would put the
    // credentials of the Host header into its challenge).
    const CREDENTIALS_HOST = 'user:HOSTSECRET123@localhost';
    const expectCredentialsRefused = (res) => {
      expect(res.status).toBe(400);
      expect(JSON.parse(res.text).error.message).toBe(
        'Bad Request: the Host header must not carry credentials'
      );
      expect(res.headers['www-authenticate']).toBeUndefined();
      expect(JSON.stringify(res)).not.toContain('HOSTSECRET123');
    };

    test('a Host header with credentials is refused before the Origin is checked', async () => {
      const port = await startPlain();
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        {
          ...JSON_HEADERS,
          host: CREDENTIALS_HOST,
          origin: 'http://evil.example',
        },
        toolsList
      );
      expectCredentialsRefused(res);
      // the same Origin on its own is the 403 that it always was
      const origin = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, origin: 'http://evil.example' },
        toolsList
      );
      expect(origin.status).toBe(403);
    }, 30000);

    test('a Host header with credentials is refused before the token is checked', async () => {
      const port = await startWith(
        identityService(new Map()),
        MODES['a static token']
      );
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, host: CREDENTIALS_HOST },
        toolsList
      );
      expectCredentialsRefused(res);
      // without credentials the same request, with no token, is the 401 that it always was
      const noToken = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        toolsList
      );
      expect(noToken.status).toBe(401);
    }, 30000);

    test('a Host header with credentials is refused before the OAuth gate, whose challenge would carry them', async () => {
      const port = await startWith(identityService(new Map()), {
        // the address of the resource is the Host header of the request
        options: (listening) => ({
          oauthResourceServer: oauthServer(listening, {
            resourceServerUrlIsExplicit: false,
          }),
        }),
      });
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        { ...JSON_HEADERS, host: CREDENTIALS_HOST },
        toolsList
      );
      expectCredentialsRefused(res);
      // the challenge of a request with no token is the one that names the resource
      const noToken = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        toolsList
      );
      expect(noToken.status).toBe(401);
      expect(noToken.headers['www-authenticate']).toContain(
        'resource_metadata'
      );
    }, 30000);

    test('the log line of a refused Host header names the host, and never its credentials', async () => {
      const port = await startPlain();
      for (const [host, status, shown] of [
        ['user:HOSTSECRET123@localhost', 400, 'localhost'],
        ['user:HOSTSECRET123@evilhost', 400, 'evilhost'],
        ['evil.example:8080', 403, 'evil.example:8080'],
        ['not a host HOSTSECRET123', 400, '(not a host)'],
      ]) {
        const res = await rawRequest(
          port,
          'POST',
          '/mcp',
          { ...JSON_HEADERS, host },
          toolsList
        );
        expect(res.status).toBe(status);
        expect(debugLines().map((p) => p.msg)).toContain(
          `rejected: invalid Host header ${shown}`
        );
      }
      expect(printed.some((p) => p.msg.includes('HOSTSECRET123'))).toBe(false);
    }, 30000);

    // Only a 500 is a failure of the server. What a client did wrong, or did
    // not wait for, is the client's, and the SDK's words for it are one debug
    // line.
    test.each([
      [
        'a 415',
        415,
        { 'content-type': 'text/plain', accept: JSON_HEADERS.accept },
        toolsList,
      ],
      ['a 400', 400, JSON_HEADERS, '{not json'],
      [
        'a 406',
        406,
        { 'content-type': 'application/json', accept: 'application/json' },
        toolsList,
      ],
      [
        'a 413',
        413,
        { ...JSON_HEADERS, 'content-length': String(2 * 1024 * 1024) },
        'x'.repeat(64),
      ],
    ])(
      '%s leaves no error at the default level, and only a 413 says how to raise the cap',
      async (_label, status, headers, body) => {
        const port = await startPlain();
        const res = await rawRequest(port, 'POST', '/mcp', headers, body);
        expect(res.status).toBe(status);
        expect(printed.filter((p) => p.type === 'error')).toEqual([]);
        expect(
          printed.some(
            (p) => p.type === 'debug' && p.msg.includes('--max-body-size')
          )
        ).toBe(status === 413);
      },
      30000
    );
  });

  // What the server asks of the SDK handler, and what it keeps for itself.
  describe('the guards around the SDK handler', () => {
    test('a server is built from the service for every request, and none is shared by two requests', async () => {
      let listed = 0;
      const service = identityService(new Map());
      const listTools = service.listTools;
      service.listTools = () => {
        listed += 1;
        return listTools();
      };
      const port = await startWith(service, MODES['no token']);
      // one server is built at the start, so that a service that cannot be
      // served fails the start; the requests build their own
      expect(listed).toBe(1);

      for (const [n, era] of [
        [1, 'legacy'],
        [2, 'modern'],
        [3, 'legacy'],
      ]) {
        const res = await post(
          port,
          era,
          'tools/call',
          n,
          callWho(`call-${n}`)
        );
        expect(res.status).toBe(200);
        expect(listed).toBe(1 + n);
      }
    }, 30000);

    test('the servers announce that their list of tools never changes', async () => {
      const port = await startWith(
        identityService(new Map()),
        MODES['no token']
      );
      const res = await rawRequest(
        port,
        'POST',
        '/mcp',
        JSON_HEADERS,
        legacyInitializeBody()
      );
      expect(messageOf(res).result.capabilities.tools).toEqual({
        listChanged: false,
      });
    }, 30000);

    test('the log of the server is not attached to the server of a request, which ends with its request', async () => {
      const { McpLogger } = await import('../../src/ops/McpLogger.ts');
      const stderr = jest.spyOn(process.stderr, 'write').mockReturnValue(true);
      try {
        const logger = new McpLogger('info');
        const attachSink = jest.spyOn(logger, 'attachSink');
        const port = await startWith(
          identityService(new Map()),
          MODES['no token'],
          {},
          { logger }
        );
        const initialized = await rawRequest(
          port,
          'POST',
          '/mcp',
          JSON_HEADERS,
          JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/initialized',
          })
        );
        expect(initialized.status).toBe(202);
        expect(attachSink).not.toHaveBeenCalled();
      } finally {
        stderr.mockRestore();
      }
    }, 30000);

    test('the SDK handler is closed when the server stops', async () => {
      await startWith(identityService(new Map()), MODES['no token']);
      const close = jest.spyOn(createdHandlers.at(-1), 'close');
      const done = currentDone;
      currentDone = null;
      process.emit('SIGTERM', 'SIGTERM');
      await done;
      expect(close).toHaveBeenCalledTimes(1);
    }, 30000);

    test('what a client sent never makes a line of its own in the log', async () => {
      const { McpLogger } = await import('../../src/ops/McpLogger.ts');
      const writes = [];
      const stderr = jest
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk) => {
          writes.push(String(chunk));
          return true;
        });
      try {
        const port = await startWith(
          identityService(new Map()),
          MODES['no token'],
          {},
          { logger: new McpLogger('debug') }
        );
        // the SDK names the claim in its answer, and so in its report
        const forged =
          'x\n2026-12-16T00:00:00.000Z [frodo-mcp] error: FORGED LINE';
        const res = await rawRequest(
          port,
          'POST',
          '/mcp',
          JSON_HEADERS,
          claimed('tools/list', forged)
        );
        expect(res.status).toBe(400);
        const lines = writes
          .join('')
          .split('\n')
          .filter((line) => line.includes('FORGED LINE'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('[frodo-mcp] debug: http: sdk: ');
      } finally {
        stderr.mockRestore();
      }
    }, 30000);

    test('a client that disconnects while it sends its body is no error of the server', async () => {
      const port = await startWith(
        identityService(new Map()),
        MODES['no token'],
        { maxConcurrentRequests: 1 }
      );
      const socket = net.connect(port, '127.0.0.1');
      await new Promise((resolve) => socket.once('connect', resolve));
      // 1000 bytes announced, 16 sent
      socket.write(
        `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\n` +
          `Accept: ${JSON_HEADERS.accept}\r\nContent-Length: 1000\r\n\r\n{"jsonrpc":"2.0"`
      );
      await pollUntil(() => printed.some((p) => p.msg.includes('accepted')));
      socket.destroy();
      // the one slot is free again when the server is done with the request
      let next;
      for (let tries = 0; tries < 200; tries += 1) {
        next = await rawRequest(
          port,
          'POST',
          '/mcp',
          JSON_HEADERS,
          legacyInitializeBody()
        );
        if (next.status !== 429) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(next.status).toBe(200);
      expect(printed.filter((p) => p.type === 'error')).toEqual([]);
      // what happened is in the log at the level for it
      expect(
        printed.some(
          (p) =>
            p.type === 'debug' &&
            p.msg === 'the client disconnected before its request was read'
        )
      ).toBe(true);
    }, 30000);

    test('a failure after the client has left is no error of the server', async () => {
      const service = identityService(new Map());
      const listTools = service.listTools;
      let leave;
      service.listTools = () => {
        if (leave) {
          leave();
          throw new Error('listing failed');
        }
        return listTools();
      };
      const listen = jest.spyOn(net.Server.prototype, 'listen');
      let port;
      let server;
      try {
        port = await startWith(service, MODES['no token']);
        server = listen.mock.contexts.at(-1);
      } finally {
        listen.mockRestore();
      }
      // the connection goes while the server is busy with the request: the
      // last one it accepted is the request's (the one that waited for the
      // listener can still be accepted after this line)
      server.on('connection', (socket) => {
        leave = () => socket.destroy();
      });
      await expect(
        post(port, 'legacy', 'tools/call', 1, callWho('call-1'))
      ).rejects.toThrow();
      await pollUntil(() =>
        printed.some(
          (p) =>
            p.type === 'debug' &&
            p.msg === 'answered 500 to a client that had disconnected'
        )
      );
      expect(printed.filter((p) => p.type === 'error')).toEqual([]);
    }, 30000);

    test('a client that leaves while a tool runs is said to have left unanswered, not before its request was read', async () => {
      let running;
      let finish;
      const started = new Promise((resolve) => (running = resolve));
      const held = new Promise((resolve) => (finish = resolve));
      const port = await startWith(
        identityService(new Map(), () => {
          running();
          return held;
        }),
        MODES['no token']
      );
      const { requestHeaders, body } = buildPost(
        'modern',
        'tools/call',
        1,
        callWho('call-1')
      );
      const request = httpRequest({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/mcp',
        headers: requestHeaders,
      });
      request.on('error', () => {});
      request.end(body);
      try {
        await started;
        request.destroy();
        const said = () =>
          printed.filter((p) => p.msg.includes('client disconnected'));
        await pollUntil(() => said().length > 0);
        expect(said().map((p) => [p.type, p.msg])).toEqual([
          ['debug', 'the client disconnected before it was answered'],
        ]);
        expect(printed.filter((p) => p.type === 'error')).toEqual([]);
      } finally {
        finish();
      }
    }, 30000);

    test('a 2026-era subscriptions/listen is acknowledged and ends at once, so it never holds a slot or the shutdown', async () => {
      // A held stream would take the only slot for good, and keep the
      // listener from draining.
      const port = await startWith(
        identityService(new Map()),
        MODES['no token'],
        {
          maxConcurrentRequests: 1,
        }
      );
      const listen = await postToEnd(
        port,
        'modern',
        'subscriptions/listen',
        1,
        {
          notifications: { toolsListChanged: true },
        }
      );
      expect(listen.status).toBe(200);
      const [acknowledged, result] = messagesOf(listen);
      expect(acknowledged.method).toBe(
        'notifications/subscriptions/acknowledged'
      );
      // nothing of what the client asked for is offered: the list never changes
      expect(acknowledged.params.notifications).toEqual({});
      expect(result.result).toBeDefined();

      const next = await post(
        port,
        'modern',
        'tools/call',
        2,
        callWho('call-2')
      );
      expect(next.status).toBe(200);
    }, 30000);

    test('a 2026-era call that is running when the server is told to stop is finished, and only then does the shutdown end', async () => {
      let inside;
      const entered = new Promise((resolve) => (inside = resolve));
      let release;
      const held = new Promise((resolve) => (release = resolve));
      const gate = async () => {
        inside();
        await held;
      };
      const port = await startWith(
        identityService(new Map(), gate),
        MODES['no token']
      );
      const running = post(port, 'modern', 'tools/call', 1, callWho('call-1'));
      await entered;

      const done = currentDone;
      currentDone = null;
      let ended = false;
      done.then(() => (ended = true));
      process.emit('SIGTERM', 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(ended).toBe(false);

      release();
      const res = await running;
      expect(res.status).toBe(200);
      expect(toolAnswerOf(res).call).toBe('call-1');
      await done;
      expect(ended).toBe(true);
    }, 30000);

    test.each(['legacy', 'modern'])(
      'a trace notice of a tool reaches the client as a log message in the %s era',
      async (era) => {
        const { McpLogger } = await import('../../src/ops/McpLogger.ts');
        const stderr = jest
          .spyOn(process.stderr, 'write')
          .mockReturnValue(true);
        try {
          const service = identityService(new Map());
          service.executeTool = async ({ context }) => {
            context.trace?.({
              event: 'tool.completed',
              toolName: 'who_am_i',
              elapsedMs: 3,
            });
            // the logger hands the record to the client a moment later
            await new Promise((resolve) => setTimeout(resolve, 100));
            return { done: true };
          };
          const port = await startWith(
            service,
            MODES['no token'],
            {},
            {
              logger: new McpLogger('info'),
            }
          );

          const res = await postToEnd(
            port,
            era,
            'tools/call',
            1,
            callWho('call-1')
          );
          expect(res.status).toBe(200);
          const [notice, result] = messagesOf(res);
          expect(notice.method).toBe('notifications/message');
          expect(notice.params.logger).toBe('frodo-cli');
          expect(notice.params.data).toContain('tool=who_am_i');
          expect(result.result.content[0].text).toContain('done');
        } finally {
          stderr.mockRestore();
        }
      },
      30000
    );

    test('a request that the server fails to answer is a 500, said at the default level, and the next request is served', async () => {
      let broken = false;
      const service = identityService(new Map());
      const listTools = service.listTools;
      service.listTools = () => {
        if (broken) {
          throw new Error('listing failed');
        }
        return listTools();
      };
      const port = await startWith(service, MODES['no token']);

      broken = true;
      const failed = await post(
        port,
        'legacy',
        'tools/call',
        1,
        callWho('call-1')
      );
      expect(errorOf500(failed)).toEqual({ status: 500, code: -32603 });
      expect(
        printed.filter(
          (p) => p.type === 'error' && p.msg.includes('answered 500')
        )
      ).toHaveLength(1);
      // the cause is the debug line, and it never reaches the default level
      expect(
        printed.some(
          (p) => p.type === 'debug' && p.msg.includes('listing failed')
        )
      ).toBe(true);

      broken = false;
      const next = await post(
        port,
        'legacy',
        'tools/call',
        2,
        callWho('call-2')
      );
      expect(next.status).toBe(200);

      function errorOf500(res) {
        return { status: res.status, code: messageOf(res).error.code };
      }
    }, 30000);
  });

  test('a service that cannot be served fails the start, not every request', async () => {
    const listen = jest.spyOn(net.Server.prototype, 'listen');
    try {
      await expect(
        startHttpTransport(
          {
            listTools: () => {
              throw new Error('no tools today');
            },
          },
          '127.0.0.1',
          0
        )
      ).rejects.toThrow('no tools today');
      expect(listen).not.toHaveBeenCalled();
    } finally {
      listen.mockRestore();
    }
  }, 30000);
});

// ---------------------------------------------------------------------------
// Transport-limit option resolution (server-limits.ts: flag-over-env,
// invalid-means-default)
// ---------------------------------------------------------------------------

describe('transport limit resolution (server-limits)', () => {
  const BODY_ENV = 'FRODO_MCP_MAX_BODY_SIZE';
  const CONCURRENCY_ENV = 'FRODO_MCP_MAX_CONCURRENT_REQUESTS';
  let savedBody;
  let savedConcurrency;
  let resolveMcpHttpMaxBodySize;
  let resolveMcpHttpMaxConcurrentRequests;
  let parsePositiveIntOptionValue;

  beforeAll(async () => {
    ({
      resolveMcpHttpMaxBodySize,
      resolveMcpHttpMaxConcurrentRequests,
      parsePositiveIntOptionValue,
    } = await import('../../src/cli/mcp/server/server-limits.ts'));
  });

  beforeEach(() => {
    savedBody = process.env[BODY_ENV];
    savedConcurrency = process.env[CONCURRENCY_ENV];
    delete process.env[BODY_ENV];
    delete process.env[CONCURRENCY_ENV];
  });

  afterEach(() => {
    if (savedBody === undefined) {
      delete process.env[BODY_ENV];
    } else {
      process.env[BODY_ENV] = savedBody;
    }
    if (savedConcurrency === undefined) {
      delete process.env[CONCURRENCY_ENV];
    } else {
      process.env[CONCURRENCY_ENV] = savedConcurrency;
    }
  });

  test('defaults apply when neither flag nor env is set', () => {
    expect(resolveMcpHttpMaxBodySize(undefined, undefined)).toBe(1024 * 1024);
    expect(resolveMcpHttpMaxConcurrentRequests(undefined, undefined)).toBe(64);
  });

  test('flag wins over env, matching the auth-token precedence rule', () => {
    expect(resolveMcpHttpMaxBodySize('4096', '8192')).toBe(4096);
    expect(resolveMcpHttpMaxConcurrentRequests('8', '16')).toBe(8);
  });

  test('env applies when no flag is set', () => {
    expect(resolveMcpHttpMaxBodySize(undefined, '8192')).toBe(8192);
    expect(resolveMcpHttpMaxConcurrentRequests(undefined, '16')).toBe(16);
  });

  test.each([['0'], ['-1'], ['abc'], ['12.5'], [''], ['Infinity'], ['NaN']])(
    'invalid value %p falls back to the default and reports the ignored channel',
    (bad) => {
      // A zero/negative/garbage limit must never disable the cap entirely.
      const invalids = [];
      const bodySize = resolveMcpHttpMaxBodySize(bad, undefined, (invalid) =>
        invalids.push(invalid)
      );
      expect(bodySize).toBe(1024 * 1024);
      expect(invalids).toEqual([{ flag: bad, env: undefined }]);
      // Same via the env channel.
      const invalidsEnv = [];
      expect(
        resolveMcpHttpMaxConcurrentRequests(undefined, bad, (invalid) =>
          invalidsEnv.push(invalid)
        )
      ).toBe(64);
      expect(invalidsEnv).toEqual([{ flag: undefined, env: bad }]);
    }
  );

  test('an invalid flag does not shadow a valid env value', () => {
    expect(resolveMcpHttpMaxBodySize('abc', '4096')).toBe(4096);
    expect(resolveMcpHttpMaxConcurrentRequests('abc', '8')).toBe(8);
  });

  test('parsePositiveIntOptionValue rejects zero/negative/non-integer input', () => {
    expect(parsePositiveIntOptionValue('100')).toBe(100);
    expect(parsePositiveIntOptionValue('0')).toBeUndefined();
    expect(parsePositiveIntOptionValue('-5')).toBeUndefined();
    expect(parsePositiveIntOptionValue('3.14')).toBeUndefined();
    expect(parsePositiveIntOptionValue(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// PID lockfile, resolved-port printing, --port auto, heartbeat env override
// ---------------------------------------------------------------------------

describe('HTTP transport lockfile + resolved port', () => {
  const fs = fsPromise;
  const os = osPromise;
  const path = pathPromise;
  let tmpConfigDir;
  let savedConfigPath;
  let savedHeartbeatEnv;

  beforeEach(() => {
    printed.length = 0;
    tmpConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-lockfile-'));
    savedConfigPath = process.env.FRODO_CONFIG_PATH;
    process.env.FRODO_CONFIG_PATH = tmpConfigDir;
    savedHeartbeatEnv = process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS;
    delete process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS;
  });

  afterEach(async () => {
    await shutdownTransport();
    if (savedConfigPath === undefined) {
      delete process.env.FRODO_CONFIG_PATH;
    } else {
      process.env.FRODO_CONFIG_PATH = savedConfigPath;
    }
    if (savedHeartbeatEnv === undefined) {
      delete process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS;
    } else {
      process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS = savedHeartbeatEnv;
    }
    fs.rmSync(tmpConfigDir, { recursive: true, force: true });
  });

  let currentDone = null;
  async function shutdownTransport() {
    if (currentDone) {
      const done = currentDone;
      currentDone = null;
      process.emit('SIGTERM', 'SIGTERM');
      await done;
    }
  }

  function startServerOn(port, options) {
    currentDone = startHttpTransport(
      { listTools: () => [] },
      '127.0.0.1',
      port,
      undefined,
      options
    );
    return currentDone;
  }

  test('writes the lockfile on listen with the record shape, removes it on shutdown', async () => {
    const port = await getFreePort();
    startServerOn(port, {});
    await waitForListening('127.0.0.1', port);
    const lockPath = path.join(tmpConfigDir, `mcp-http-${port}.pid`);
    expect(fs.existsSync(lockPath)).toBe(true);
    const record = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    expect(record.pid).toBe(process.pid);
    expect(record.port).toBe(port);
    expect(record.bindHost).toBe('127.0.0.1');
    expect(record.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Shutdown (SIGTERM — one of the four signals; the other three share the
    // same shutdown closure) removes it.
    await shutdownTransport();
    expect(fs.existsSync(lockPath)).toBe(false);
  }, 30000);

  test('a start over a dead-PID lockfile warns stale, serves, and rewrites the record with a live PID', async () => {
    // The scenario: a previous server crashed without the best-effort
    // lockfile removal (kill -9, reboot) and left its record behind. The new
    // start must not be blocked by it — but it must say so, and the rewritten
    // lockfile must name the NEW process, or `frodo mcp server stop` would
    // SIGTERM a ghost. (A live-PID lockfile instead leads to EADDRINUSE —
    // covered implicitly by the EADDRINUSE cells — so only the dead-PID path
    // is reachable in-process.)
    const port = await getFreePort();
    const lockPath = path.join(tmpConfigDir, `mcp-http-${port}.pid`);
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 2147483000, // implausible PID: liveness check fails
        port,
        bindHost: '127.0.0.1',
        startedAt: '2026-01-01T00:00:00.000Z',
      })
    );
    printed.length = 0;
    startServerOn(port, {});
    await waitForListening('127.0.0.1', port);
    try {
      // One warn line naming the port and the dead PID.
      const staleNotes = printed.filter((p) =>
        p.msg.includes('stale lockfile for port')
      );
      expect(staleNotes).toHaveLength(1);
      expect(staleNotes[0].type).toBe('warn');
      expect(staleNotes[0].msg).toContain(String(port));
      expect(staleNotes[0].msg).toContain('2147483000');
      // The server is actually up (waitForListening already connected, and a
      // health probe doubles as the sanity check).
      const health = await rawRequest(port, 'GET', '/health');
      expect(health.status).toBe(200);
      // The lockfile was rewritten with the live writer's PID.
      const record = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      expect(record.pid).toBe(process.pid);
    } finally {
      await shutdownTransport();
    }
    expect(fs.existsSync(lockPath)).toBe(false);
  }, 30000);

  test('the listening line prints the OS-resolved port for --port 0, and the lockfile uses it', async () => {
    // The known wrong-print: requesting port 0 (or --port auto) used to echo
    // the REQUESTED port (0) in the listening line; the line must carry the
    // port the OS actually assigned, and the lockfile must be keyed on it.
    printed.length = 0;
    startServerOn(0, {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    const listening = printed.find((p) => p.msg.includes('listening on'));
    expect(listening).toBeDefined();
    const match = listening.msg.match(/http:\/\/127\.0\.0\.1:(\d+)\/mcp/);
    expect(match).not.toBeNull();
    const resolvedPort = Number(match[1]);
    expect(resolvedPort).toBeGreaterThan(0);
    // Connectable on the printed (resolved) port.
    await waitForListening('127.0.0.1', resolvedPort);
    // Lockfile keyed on the resolved port, not on 0.
    expect(fs.existsSync(path.join(tmpConfigDir, 'mcp-http-0.pid'))).toBe(
      false
    );
    expect(
      fs.existsSync(path.join(tmpConfigDir, `mcp-http-${resolvedPort}.pid`))
    ).toBe(true);
  }, 30000);

  test('FRODO_MCP_HEARTBEAT_INTERVAL_MS overrides the interval (clamped to >= 1000ms)', async () => {
    const port = await getFreePort();
    printed.length = 0;
    // env=50 clamps to the 1s floor: the first beat must fire at ~1000ms —
    // well before the 15-minute default ever could, which is exactly what
    // the override is for (operator-verifiable liveness cadence).
    process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS = '50';
    startServerOn(port, {});
    await waitForListening('127.0.0.1', port);
    try {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const beats = printed.filter((p) => p.msg.includes('still listening'));
      expect(beats.length).toBeGreaterThanOrEqual(1);
    } finally {
      await shutdownTransport();
    }
  }, 30000);

  test('an invalid FRODO_MCP_HEARTBEAT_INTERVAL_MS falls back to the 15-minute default (no rapid beats)', async () => {
    const port = await getFreePort();
    printed.length = 0;
    process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS = 'garbage';
    startServerOn(port, {});
    await waitForListening('127.0.0.1', port);
    try {
      await new Promise((resolve) => setTimeout(resolve, 250));
      // With the 15-minute default, no beat can have fired in 250ms.
      expect(
        printed.filter((p) => p.msg.includes('still listening'))
      ).toHaveLength(0);
    } finally {
      await shutdownTransport();
    }
  }, 30000);
});

// ---------------------------------------------------------------------------
// Lockfile + identity helpers (McpServerLockfile.ts, dependency-free)
// ---------------------------------------------------------------------------

describe('McpServerLockfile helpers', () => {
  const fs = fsPromise;
  const os = osPromise;
  const path = pathPromise;
  let tmpConfigDir;
  let savedConfigPath;
  let lock;

  beforeAll(async () => {
    lock = await import('../../src/ops/McpServerLockfile.ts');
  });

  beforeEach(() => {
    tmpConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-lock-'));
    savedConfigPath = process.env.FRODO_CONFIG_PATH;
    process.env.FRODO_CONFIG_PATH = tmpConfigDir;
  });

  afterEach(() => {
    if (savedConfigPath === undefined) {
      delete process.env.FRODO_CONFIG_PATH;
    } else {
      process.env.FRODO_CONFIG_PATH = savedConfigPath;
    }
    fs.rmSync(tmpConfigDir, { recursive: true, force: true });
  });

  test('write/read round-trips the record and honors FRODO_CONFIG_PATH', () => {
    const ok = lock.writeMcpHttpLockfile({
      pid: 4242,
      port: 6277,
      bindHost: '127.0.0.1',
      startedAt: '2026-09-02T00:00:00.000Z',
    });
    expect(ok).toBe(true);
    expect(lock.getMcpHttpLockfilePath(6277)).toBe(
      path.join(tmpConfigDir, 'mcp-http-6277.pid')
    );
    expect(lock.readMcpHttpLockfile(6277)).toEqual({
      pid: 4242,
      port: 6277,
      bindHost: '127.0.0.1',
      startedAt: '2026-09-02T00:00:00.000Z',
    });
  });

  test('a missing or malformed lockfile reads as null, never throws', () => {
    expect(lock.readMcpHttpLockfile(9999)).toBeNull();
    fs.writeFileSync(path.join(tmpConfigDir, 'mcp-http-9998.pid'), 'not json{');
    expect(lock.readMcpHttpLockfile(9998)).toBeNull();
    fs.writeFileSync(
      path.join(tmpConfigDir, 'mcp-http-9997.pid'),
      '{"port":1}'
    );
    expect(lock.readMcpHttpLockfile(9997)).toBeNull();
  });

  test('isPidAlive is true for our own pid and false for an implausible one', () => {
    expect(lock.isPidAlive(process.pid)).toBe(true);
    expect(lock.isPidAlive(2147483000)).toBe(false);
  });

  test('removeMcpHttpLockfile is a safe no-op for a missing file', () => {
    expect(() => lock.removeMcpHttpLockfile(12345)).not.toThrow();
  });

  test('verifyMcpProcessIdentity classifies a frodo child as frodo (PID-reuse guard)', async () => {
    // A real node process running our own module: its argv contains node and
    // a jest path — NOT a frodo entrypoint, so the guard must flag it as
    // "not frodo" on Linux (/proc) or via ps on macOS.
    const { spawn } = childProcess;
    const sleeper = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        stdio: 'ignore',
      }
    );
    try {
      // the process is known to the system's process list a moment after it was started
      await pollUntil(
        () => lock.verifyMcpProcessIdentity(sleeper.pid).verified
      );
      const identity = lock.verifyMcpProcessIdentity(sleeper.pid);
      expect(identity.verified).toBe(true);
      expect(identity.looksLikeFrodo).toBe(false);
    } finally {
      sleeper.kill('SIGKILL');
    }
  });
});

describe('port option resolution (parseMcpHttpPortOption)', () => {
  let parseMcpHttpPortOption;

  beforeAll(async () => {
    ({ parseMcpHttpPortOption } =
      await import('../../src/cli/mcp/server/server-limits.ts'));
  });

  test("resolves 'auto' (any case) to 0 for an OS-assigned port", () => {
    expect(parseMcpHttpPortOption('auto')).toBe(0);
    expect(parseMcpHttpPortOption('AUTO')).toBe(0);
    expect(parseMcpHttpPortOption('Auto')).toBe(0);
  });

  test('passes through valid ports and falls back to 6277 otherwise', () => {
    expect(parseMcpHttpPortOption('8443')).toBe(8443);
    expect(parseMcpHttpPortOption('6277')).toBe(6277);
    expect(parseMcpHttpPortOption(undefined)).toBe(6277);
    expect(parseMcpHttpPortOption('')).toBe(6277);
    expect(parseMcpHttpPortOption('0')).toBe(6277);
    expect(parseMcpHttpPortOption('-1')).toBe(6277);
    expect(parseMcpHttpPortOption('70000')).toBe(6277);
    expect(parseMcpHttpPortOption('abc')).toBe(6277);
  });
});

describe('heartbeat interval resolution (resolveMcpHttpHeartbeatInterval)', () => {
  let resolveMcpHttpHeartbeatInterval;

  beforeAll(async () => {
    ({ resolveMcpHttpHeartbeatInterval } =
      await import('../../src/ops/McpServerOps.ts'));
  });

  test('option wins over env; invalid env falls back to the 15-minute default', () => {
    const FIFTEEN_MIN = 15 * 60 * 1000;
    expect(resolveMcpHttpHeartbeatInterval(undefined, undefined)).toBe(
      FIFTEEN_MIN
    );
    // The injectable option is NOT clamped: tests drive the real-timer
    // lifecycle cells with sub-second periods (the 1s floor applies to the
    // env value only — an operator-visible knob, not a test hook).
    expect(resolveMcpHttpHeartbeatInterval(40, undefined)).toBe(40);
    expect(resolveMcpHttpHeartbeatInterval(5000, '123')).toBe(5000); // option wins
    expect(resolveMcpHttpHeartbeatInterval(undefined, '5000')).toBe(5000);
    expect(resolveMcpHttpHeartbeatInterval(undefined, '50')).toBe(1000); // clamped
    expect(resolveMcpHttpHeartbeatInterval(undefined, '0')).toBe(FIFTEEN_MIN);
    expect(resolveMcpHttpHeartbeatInterval(undefined, 'abc')).toBe(FIFTEEN_MIN);
    expect(resolveMcpHttpHeartbeatInterval(undefined, '')).toBe(FIFTEEN_MIN);
  });
});

describe('OAuth resource-server mode ("shared mode")', () => {
  const amBaseUrl = 'https://openam-example.forgeblocks.com/am';

  afterEach(() => {
    mockStateHost = undefined;
    mockStateDeploymentType = undefined;
  });

  describe('buildAmOAuthMetadata', () => {
    test("builds RFC 8414 metadata from the tenant's known endpoint scheme", () => {
      const metadata = buildAmOAuthMetadata(amBaseUrl);

      expect(metadata.issuer).toBe(`${amBaseUrl}/oauth2`);
      expect(metadata.authorization_endpoint).toBe(
        `${amBaseUrl}/oauth2/authorize`
      );
      expect(metadata.token_endpoint).toBe(`${amBaseUrl}/oauth2/access_token`);
      expect(metadata.jwks_uri).toBe(`${amBaseUrl}/oauth2/connect/jwk_uri`);
      expect(metadata.response_types_supported).toEqual(['code']);
    });
  });

  describe('buildAmTokenInfoVerifier', () => {
    test('maps a valid tokeninfo response to AuthInfo', async () => {
      mockGetTokenInfo = async (calledAmBaseUrl, config) => {
        expect(calledAmBaseUrl).toBe(amBaseUrl);
        expect(config.headers.Authorization).toBe('Bearer real-token');
        return {
          sub: 'jdoe',
          aud: 'some-mcp-client',
          scope: ['fr:idm:*'],
          exp: 1893456000,
          realm: '/',
          tokenName: 'access_token',
        };
      };

      const verifier = buildAmTokenInfoVerifier(amBaseUrl);
      const authInfo = await verifier.verifyAccessToken('real-token');

      expect(authInfo).toEqual({
        token: 'real-token',
        clientId: 'some-mcp-client',
        scopes: ['fr:idm:*'],
        expiresAt: 1893456000,
        extra: {
          sub: 'jdoe',
          realm: '/',
          tokenName: 'access_token',
          sessionToken: undefined,
        },
      });
    });

    test('throws an OAuthError(invalid_token) when the tenant rejects the token', async () => {
      mockGetTokenInfo = async () => {
        throw new Error('401 from AM');
      };

      const verifier = buildAmTokenInfoVerifier(amBaseUrl);

      await expect(
        verifier.verifyAccessToken('bad-token')
      ).rejects.toMatchObject({
        code: 'invalid_token',
      });
    });
  });

  describe('verifyMcpOAuthBearerToken', () => {
    test('returns AuthInfo for a valid Authorization header', async () => {
      mockGetTokenInfo = async () => ({
        sub: 'jdoe',
        aud: 'client',
        scope: ['fr:idm:*'],
        exp: 1893456000,
        realm: '/',
      });

      const authInfo = await verifyMcpOAuthBearerToken('Bearer real-token', {
        verifier: buildAmTokenInfoVerifier(amBaseUrl),
        oauthMetadata: buildAmOAuthMetadata(amBaseUrl),
        resourceServerUrl: new URL('http://127.0.0.1:6277/mcp'),
      });

      expect(authInfo.token).toBe('real-token');
      expect(authInfo.scopes).toEqual(['fr:idm:*']);
    });

    test('rejects a missing Authorization header', async () => {
      await expect(
        verifyMcpOAuthBearerToken(undefined, {
          verifier: buildAmTokenInfoVerifier(amBaseUrl),
          oauthMetadata: buildAmOAuthMetadata(amBaseUrl),
          resourceServerUrl: new URL('http://127.0.0.1:6277/mcp'),
        })
      ).rejects.toMatchObject({ code: 'invalid_token' });
    });
  });

  describe('resolveForwardedResourceValue', () => {
    test('default (undefined) strips: never forwards, even when the client sent a value', () => {
      expect(
        resolveForwardedResourceValue('http://10.1.0.178:6277/mcp', undefined)
      ).toBeUndefined();
      expect(
        resolveForwardedResourceValue('http://10.1.0.178:6277/mcp', false)
      ).toBeUndefined();
    });
    test('bare flag relays the client value verbatim', () => {
      expect(
        resolveForwardedResourceValue('http://10.1.0.178:6277/mcp', true)
      ).toBe('http://10.1.0.178:6277/mcp');
    });
    test('bare flag with no client value forwards nothing (relay, not originate)', () => {
      expect(resolveForwardedResourceValue(null, true)).toBeUndefined();
      expect(resolveForwardedResourceValue('', true)).toBeUndefined();
    });
    test('a fixed uri replaces whatever the client sent, always', () => {
      expect(
        resolveForwardedResourceValue(
          'http://10.1.0.178:6277/mcp',
          'urn:ping:atm:mcp-prod'
        )
      ).toBe('urn:ping:atm:mcp-prod');
      expect(resolveForwardedResourceValue(null, 'urn:ping:atm:mcp-prod')).toBe(
        'urn:ping:atm:mcp-prod'
      );
    });
    test('an empty-string fixed value is treated as unset (strip), not as a blank resource', () => {
      expect(
        resolveForwardedResourceValue('http://10.1.0.178:6277/mcp', '')
      ).toBeUndefined();
    });
  });

  describe('resolveResourceServerUrl', () => {
    const fallback = new URL('http://0.0.0.0:6277/mcp');
    const allowedHostnames = [
      'localhost',
      '127.0.0.1',
      '[::1]',
      'mcp.example.internal',
    ];

    function req(headers) {
      return { headers };
    }

    test('an explicit --public-url always wins, ignoring the request entirely', () => {
      const explicit = new URL('https://mcp.example.com/mcp');
      const options = {
        resourceServerUrl: explicit,
        resourceServerUrlIsExplicit: true,
      };
      expect(
        resolveResourceServerUrl(
          req({ host: 'evil.example.net', 'x-forwarded-proto': 'https' }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe(explicit.toString());
    });

    test('derives from an allow-listed Host header when not explicit', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({ host: 'mcp.example.internal:6277' }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe('http://mcp.example.internal:6277/mcp');
    });

    test('falls back to the static default when Host is missing', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({}),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe(fallback.toString());
    });

    test('falls back to the static default when Host is not allow-listed (never advertises an unvalidated value)', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({ host: 'evil.example.net' }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe(fallback.toString());
    });

    test('honors X-Forwarded-Proto: https on a non-loopback bind', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({
            host: 'mcp.example.internal',
            'x-forwarded-proto': 'https',
          }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe('https://mcp.example.internal/mcp');
    });

    test('takes the first value of a comma-separated X-Forwarded-Proto list', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({
            host: 'mcp.example.internal',
            'x-forwarded-proto': 'https, http',
          }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe('https://mcp.example.internal/mcp');
    });

    test('ignores an unrecognized X-Forwarded-Proto value, defaulting to http', () => {
      const options = {
        resourceServerUrl: fallback,
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({
            host: 'mcp.example.internal',
            'x-forwarded-proto': 'ftp',
          }),
          '0.0.0.0',
          allowedHostnames,
          options
        ).toString()
      ).toBe('http://mcp.example.internal/mcp');
    });

    test('ignores X-Forwarded-Proto on a loopback bind -- never legitimately reverse-proxied', () => {
      const options = {
        resourceServerUrl: new URL('http://127.0.0.1:6277/mcp'),
        resourceServerUrlIsExplicit: false,
      };
      expect(
        resolveResourceServerUrl(
          req({ host: 'localhost', 'x-forwarded-proto': 'https' }),
          '127.0.0.1',
          allowedHostnames,
          options
        ).toString()
      ).toBe('http://localhost/mcp');
    });
  });

  describe('buildDcrRegistrationResponse', () => {
    const registeredClientId = 'frodo-mcp-preregistered-client';

    test('always returns the pre-registered client_id, echoing back submitted metadata', () => {
      const response = buildDcrRegistrationResponse(
        {
          redirect_uris: ['http://127.0.0.1:54321/callback'],
          client_name: 'Claude Code',
          application_type: 'native',
        },
        registeredClientId
      );

      expect(response.client_id).toBe(registeredClientId);
      expect(response.token_endpoint_auth_method).toBe('none');
      expect(response.redirect_uris).toEqual([
        'http://127.0.0.1:54321/callback',
      ]);
      expect(response.client_name).toBe('Claude Code');
      expect(response.application_type).toBe('native');
      expect(typeof response.client_id_issued_at).toBe('number');
    });

    test('defaults grant_types/response_types when not submitted', () => {
      const response = buildDcrRegistrationResponse({}, registeredClientId);

      expect(response.grant_types).toEqual(['authorization_code']);
      expect(response.response_types).toEqual(['code']);
      expect(response.redirect_uris).toEqual([]);
    });

    test('is lenient with a malformed/non-object body -- still returns the client_id', () => {
      expect(
        buildDcrRegistrationResponse(null, registeredClientId).client_id
      ).toBe(registeredClientId);
      expect(
        buildDcrRegistrationResponse('garbage', registeredClientId).client_id
      ).toBe(registeredClientId);
      expect(
        buildDcrRegistrationResponse([], registeredClientId).client_id
      ).toBe(registeredClientId);
    });

    test('never honors a requested confidential auth method -- always public/PKCE', () => {
      const response = buildDcrRegistrationResponse(
        { token_endpoint_auth_method: 'client_secret_post' },
        registeredClientId
      );

      expect(response.token_endpoint_auth_method).toBe('none');
      expect(response.client_secret).toBeUndefined();
    });
  });

  describe('buildRequestContext bearer-token branch', () => {
    test('an authInfo argument wins outright, building a bearer-token auth context', () => {
      mockStateHost = amBaseUrl;
      mockStateDeploymentType = 'cloud';

      const context = buildRequestContext(undefined, undefined, {
        token: 'caller-token',
        clientId: 'client',
        scopes: ['fr:idm:*'],
        expiresAt: 1893456000,
        extra: { sessionToken: 'am-session-id' },
      });

      expect(context.auth).toEqual({
        mode: 'bearer-token',
        host: amBaseUrl,
        accessToken: 'caller-token',
        scope: 'fr:idm:*',
        expiresAt: 1893456000 * 1000,
        sessionId: 'am-session-id',
        realm: undefined,
        deploymentType: 'cloud',
        allowInsecureConnection: false,
        debug: false,
        curlirize: false,
      });
    });

    test('with no authInfo, falls back to the existing ambient-state resolution (state-config)', () => {
      mockStateHost = undefined;

      const context = buildRequestContext();

      expect(context.auth.mode).toBe('state-config');
    });

    test('a resolved claim-mapped service account wins over the bearer-token branch', () => {
      mockStateHost = 'https://openam-example.forgeblocks.com/am';
      mockStateDeploymentType = 'cloud';

      const context = buildRequestContext(undefined, undefined, {
        token: 'external-idp-token',
        clientId: 'external-client',
        scopes: [],
        extra: {
          resolvedServiceAccountId: 'sa-id-1',
          resolvedServiceAccountJwk: { kty: 'RSA', kid: 'k1' },
        },
      });

      expect(context.auth).toEqual({
        mode: 'service-account',
        host: 'https://openam-example.forgeblocks.com/am',
        serviceAccountId: 'sa-id-1',
        serviceAccountJwk: JSON.stringify({ kty: 'RSA', kid: 'k1' }),
        realm: undefined,
        deploymentType: 'cloud',
        allowInsecureConnection: false,
        debug: false,
        curlirize: false,
      });
    });
  });

  describe('buildExternalIdpVerifier (external-IDP "shared mode")', () => {
    const oauthMetadata = {
      issuer: 'https://login.example.com/tenant/v2.0',
      authorization_endpoint: 'https://login.example.com/tenant/v2.0/authorize',
      token_endpoint: 'https://login.example.com/tenant/v2.0/token',
      response_types_supported: ['code'],
    };
    const jwks = { keys: [] };

    afterEach(() => {
      mockVerifyJwtAgainstJwks = async () => {
        throw new Error('verifyJwtAgainstJwks mock not configured');
      };
    });

    test('maps verified claims to AuthInfo when issuer/audience/expiry all check out', async () => {
      const claims = {
        iss: oauthMetadata.issuer,
        aud: 'test-audience',
        azp: 'test-audience',
        scope: 'openid profile',
        exp: Math.floor(Date.now() / 1000 + 300),
        groups: ['frodo-mcp-admins'],
      };
      mockVerifyJwtAgainstJwks = async () => claims;

      const verifier = buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'test-audience'
      );
      const authInfo = await verifier.verifyAccessToken('some-jwt');

      expect(authInfo.token).toBe('some-jwt');
      expect(authInfo.clientId).toBe('test-audience');
      expect(authInfo.scopes).toEqual(['openid', 'profile']);
      expect(authInfo.expiresAt).toBe(claims.exp);
      expect(authInfo.extra).toEqual(claims);
    });

    test('rejects a token whose issuer does not match', async () => {
      mockVerifyJwtAgainstJwks = async () => ({
        iss: 'https://not-the-right-issuer.example.com',
        aud: 'test-audience',
        exp: Math.floor(Date.now() / 1000 + 300),
      });

      const verifier = buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'test-audience'
      );

      await expect(
        verifier.verifyAccessToken('some-jwt')
      ).rejects.toMatchObject({ code: 'invalid_token' });
    });

    test('rejects a token whose audience does not match', async () => {
      mockVerifyJwtAgainstJwks = async () => ({
        iss: oauthMetadata.issuer,
        aud: 'someone-elses-client',
        exp: Math.floor(Date.now() / 1000 + 300),
      });

      const verifier = buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'test-audience'
      );

      await expect(
        verifier.verifyAccessToken('some-jwt')
      ).rejects.toMatchObject({ code: 'invalid_token' });
    });

    test('rejects an expired token', async () => {
      mockVerifyJwtAgainstJwks = async () => ({
        iss: oauthMetadata.issuer,
        aud: 'test-audience',
        exp: Math.floor(Date.now() / 1000 - 60),
      });

      const verifier = buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'test-audience'
      );

      await expect(
        verifier.verifyAccessToken('some-jwt')
      ).rejects.toMatchObject({ code: 'invalid_token' });
    });

    test('rejects a token that fails signature verification', async () => {
      mockVerifyJwtAgainstJwks = async () => {
        throw new Error('no key found');
      };

      const verifier = buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'test-audience'
      );

      await expect(
        verifier.verifyAccessToken('some-jwt')
      ).rejects.toMatchObject({ code: 'invalid_token' });
    });
  });

  describe('buildClaimMappedCredentialResolver (external-IDP claim-to-credential mapping)', () => {
    const claimMapping = {
      claimName: 'groups',
      mappings: [
        { claimValue: 'frodo-mcp-admins', serviceAccount: 'admin-sa' },
      ],
    };

    afterEach(() => {
      mockGetAdditionalServiceAccount = async () => {
        throw new Error('getAdditionalServiceAccount mock not configured');
      };
    });

    test('resolves a matched claim to the named additional service account', async () => {
      mockGetAdditionalServiceAccount = async (host, name) => {
        expect(host).toBe('https://openam-example.forgeblocks.com/am');
        expect(name).toBe('admin-sa');
        return {
          name: 'admin-sa',
          svcacctId: 'sa-id-1',
          svcacctJwk: { kty: 'RSA', kid: 'k1' },
          svcacctScope: 'fr:idm:*',
        };
      };
      const resolver = buildClaimMappedCredentialResolver(
        claimMapping,
        'https://openam-example.forgeblocks.com/am'
      );

      const resolved = await resolver({
        token: 'x',
        clientId: 'c',
        scopes: [],
        extra: { groups: ['frodo-mcp-admins'] },
      });

      expect(resolved.extra.resolvedServiceAccountId).toBe('sa-id-1');
      expect(resolved.extra.resolvedServiceAccountJwk).toEqual({
        kty: 'RSA',
        kid: 'k1',
      });
      // Original claims are preserved alongside the resolved credential.
      expect(resolved.extra.groups).toEqual(['frodo-mcp-admins']);
    });

    test('fails closed (InsufficientScope) when nothing matches — never a default credential', async () => {
      const resolver = buildClaimMappedCredentialResolver(
        claimMapping,
        'https://openam-example.forgeblocks.com/am'
      );

      await expect(
        resolver({
          token: 'x',
          clientId: 'c',
          scopes: [],
          extra: { groups: ['unmapped-group'] },
        })
      ).rejects.toMatchObject({ code: 'insufficient_scope' });
    });
  });
});

describe('buildErrorResult: the error of a tool that failed, and the advice of this command line', () => {
  /** What frodo-lib throws: a FrodoError with a code, and the wrapper around it. */
  function libError(message, { code, inner } = {}) {
    const error = Object.assign(new Error(message), {
      name: 'FrodoError',
      ...(code ? { code } : {}),
      originalErrors: inner ? [inner] : [],
    });
    error.getCombinedMessage = () =>
      inner ? `${message}\n  ${inner.message}` : message;
    return error;
  }
  const LOG_API =
    "MCP runtime error: descriptor 'cloud.log.fetch' requires a Log API key/secret, which is not configured for this connection.";

  beforeEach(() => {
    mockNeedsReauthentication = false;
  });

  test('a condition with a code gets one line of advice after the error of the library', () => {
    const result = buildErrorResult(
      libError(LOG_API, { code: 'LOG_API_CREDENTIAL_MISSING' })
    );

    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    const { text } = result.content[0];
    expect(text.startsWith(`Error: ${LOG_API}`)).toBe(true);
    expect(text).toContain(
      'Set FRODO_LOG_KEY and FRODO_LOG_SECRET for the server'
    );
    expect(text).toContain(
      "'frodo conn set --log-api-key <key> --log-api-secret <secret>'"
    );
    expect(text.split('FRODO_LOG_KEY')).toHaveLength(2);
    expect(text.indexOf(LOG_API)).toBeLessThan(text.indexOf('FRODO_LOG_KEY'));
  });

  test('the code is found through the wrapper that the library puts around a failed call', () => {
    const wrapper = libError('Error executing tool', {
      inner: libError(LOG_API, { code: 'LOG_API_CREDENTIAL_MISSING' }),
    });

    expect(buildErrorResult(wrapper).content[0].text).toContain(
      'FRODO_LOG_KEY'
    );
  });

  test('an error without a code gets none', () => {
    const result = buildErrorResult(libError('Error reading something'));

    expect(result.content[0].text).toBe('Error: Error reading something');
  });

  test('a plain error and a value that is not an error get none', () => {
    expect(buildErrorResult(new Error('boom')).content[0].text).toBe(
      'Error: boom'
    );
    expect(buildErrorResult('boom').content[0].text).toBe('Error: boom');
  });

  test('the advice comes before the note for a session that needs re-authentication', () => {
    mockNeedsReauthentication = true;

    const { text } = buildErrorResult(
      libError(LOG_API, { code: 'LOG_API_CREDENTIAL_MISSING' })
    ).content[0];

    expect(text).toContain('FRODO_LOG_KEY');
    expect(text).toContain('needs re-authentication');
    expect(text.indexOf('FRODO_LOG_KEY')).toBeLessThan(
      text.indexOf('needs re-authentication')
    );
  });
});

describe('the text of a tool result of a server that shows secrets (--show-secrets)', () => {
  const OWN = 'MARKER-A-000000001';
  // what a tenant may hold in an object: a write that sends the object back has to send these texts, not `<redacted>`
  const DATA = {
    headers: {
      Authorization: 'Bearer made-up-value-of-the-tenant',
      'x-api-key': 'made-up-key',
      Cookie: 'session=made-up',
    },
    url: 'https://someone:made-up-password@tenant.example.com/x',
    client_secret: 'a1b2c3d4e5'.repeat(4),
  };
  const failure = (authorization) => ({
    name: 'FrodoError',
    message: 'Error deleting node',
    originalErrors: [
      {
        name: 'AxiosError',
        message: 'Request failed with status code 500',
        headers: { Authorization: authorization },
      },
    ],
  });

  beforeEach(() => {
    mockShowSecrets = true;
    mockStateSecrets = { bearer: OWN };
    mockNeedsReauthentication = false;
  });
  afterEach(() => {
    mockShowSecrets = false;
    mockStateSecrets = {};
  });

  test('1: data is written as the tenant holds it, credential headers too', () => {
    const { text } = buildSuccessResult({ data: DATA }).content[0];

    expect(JSON.parse(text).data).toEqual(DATA);
    expect(text).not.toContain('<redacted>');
  });

  test('2: what the server holds for its connection is still replaced', () => {
    const { text } = buildSuccessResult({
      data: { headers: { Authorization: `Bearer ${OWN}` } },
    }).content[0];

    expect(text).not.toContain(OWN);
  });

  test('3: an error inside a result stays redacted, and the data beside it does not', () => {
    const { text } = buildSuccessResult({
      data: {
        object: DATA,
        nodes: {
          n1: {
            status: 'error',
            error: failure('Bearer anotherMadeUpValue-999999'),
          },
        },
      },
    }).content[0];

    const { object, nodes } = JSON.parse(text).data;
    expect(object).toEqual(DATA);
    expect(text).not.toContain('anotherMadeUpValue-999999');
    expect(nodes.n1.error.originalErrors[0].headers.Authorization).toBe(
      'Bearer <redacted>'
    );
  });

  test('4: the failures of a run of many items stay redacted', () => {
    const { text } = buildSuccessResult({
      data: DATA,
      itemResults: {
        failures: [
          { message: 'Authorization: Bearer anotherMadeUpValue-999999' },
        ],
      },
    }).content[0];

    const written = JSON.parse(text);
    expect(written.data).toEqual(DATA);
    expect(written.itemResults.failures[0].message).toBe(
      'Authorization: Bearer <redacted>'
    );
  });

  test('5: a result that is too large for the answer keeps its errors redacted', () => {
    const { text } = buildSuccessResult({
      toolName: 'frodo_dispatch',
      itemResults: {
        failures: [
          { message: 'Authorization: Bearer anotherMadeUpValue-999999' },
        ],
      },
      data: 'x'.repeat(300 * 1024),
    }).content[0];

    expect(JSON.parse(text).data._truncated).toBe(true);
    expect(text).not.toContain('anotherMadeUpValue-999999');
  });

  test('6: the error of a tool that failed stays redacted', () => {
    const { text } = buildErrorResult(
      new Error('headers: {"Authorization":"Bearer anotherMadeUpValue-999999"}')
    ).content[0];

    expect(text).not.toContain('anotherMadeUpValue-999999');
    expect(text).toContain('Bearer <redacted>');
  });

  test('7: without the option the headers of data are redacted as before', () => {
    mockShowSecrets = false;

    const { text } = buildSuccessResult({ data: DATA }).content[0];

    expect(text).not.toContain('made-up-value-of-the-tenant');
    expect(text).not.toContain('made-up-password');
  });
});

describe('the text of a tool result is scrubbed of the known values of the connection', () => {
  const VALUE_A = 'MARKER-A-000000001';
  const VALUE_PF = 'MARKER-PF-0000000001';
  const VALUE_B = 'MARKER-B-000000001';
  const VALUE_CALLER = 'MARKER-CALLER-000000001';

  /** The shape of an error that holds the config of its request, as the library wrote it before. */
  function errorWithConfig(authorization = `Bearer ${VALUE_A}`) {
    return {
      status: 'error',
      nodes: {
        n1: {
          status: 'error',
          error: {
            name: 'AxiosError',
            message: 'Request failed with status code 409',
            config: {
              url: 'https://tenant.example.com/am/json/x',
              headers: {
                Accept: 'application/json',
                Authorization: authorization,
              },
              extra: authorization,
            },
          },
        },
      },
    };
  }

  beforeEach(() => {
    mockStateSecrets = { bearer: VALUE_A, pfBearer: VALUE_PF, cookie: VALUE_B };
    mockNeedsReauthentication = false;
  });
  afterEach(() => {
    mockStateSecrets = {};
  });

  test('1: a success result is written with the value redacted and the header kept', () => {
    const { text } = buildSuccessResult({ data: errorWithConfig() }).content[0];

    expect(text).not.toContain(VALUE_A);
    expect(text).toContain('"Authorization": "Bearer <redacted>"');
    expect(text).toContain('"url": "https://tenant.example.com/am/json/x"');
    // the rest of the result is as it was
    expect(JSON.parse(text).data.nodes.n1.error.message).toBe(
      'Request failed with status code 409'
    );
  });

  test.each([
    ['the first value of the state', VALUE_A],
    ['the second value of the state', VALUE_PF],
    ['the third value of the state', VALUE_B],
  ])(
    '2: %s is replaced wherever it stands in a success result',
    (_name, value) => {
      const { text } = buildSuccessResult({
        data: { deep: [{ list: [`prefix-${value}-suffix`] }], [value]: value },
      }).content[0];

      expect(text).not.toContain(value);
      expect(JSON.parse(text).data.deep[0].list[0]).toBe(
        'prefix-<redacted>-suffix'
      );
    }
  );

  test('3: a value that is in no state is found by its shape after Bearer', () => {
    const { text } = buildSuccessResult({
      data: errorWithConfig('Bearer someOtherValue-999999'),
    }).content[0];

    expect(text).not.toContain('someOtherValue-999999');
    expect(text).toContain('Bearer <redacted>');
  });

  test('4: the values of the request are replaced as well', () => {
    const { text } = buildSuccessResult({ data: { echoed: VALUE_CALLER } }, [
      VALUE_CALLER,
      undefined,
    ]).content[0];

    expect(text).not.toContain(VALUE_CALLER);
    expect(JSON.parse(text).data.echoed).toBe('<redacted>');
  });

  test('5: a result that is too large for the answer is cut, and what stays is scrubbed', () => {
    const { text } = buildSuccessResult({
      toolName: 'frodo_dispatch',
      itemResults: {
        failures: [{ message: `Authorization: Bearer ${VALUE_A}` }],
      },
      data: 'x'.repeat(300 * 1024),
    }).content[0];

    const written = JSON.parse(text);
    expect(written.data._truncated).toBe(true);
    expect(text).not.toContain(VALUE_A);
    expect(written.itemResults.failures[0].message).toBe(
      'Authorization: Bearer <redacted>'
    );
  });

  test('6: a result that holds nothing to replace is written as it was', () => {
    const result = {
      toolName: 'frodo_dispatch',
      data: {
        name: 'journey one',
        note: 'Bearer authentication is used',
        word: 'password',
      },
    };

    expect(buildSuccessResult(result).content[0].text).toBe(
      JSON.stringify(result, null, 2)
    );
  });

  test('7: an error result is written with the values redacted as well', () => {
    const error = Object.assign(new Error('Error deleting node'), {
      name: 'FrodoError',
      originalErrors: [],
      getCombinedMessage: () =>
        `Error deleting node\n  headers: {"Authorization":"Bearer ${VALUE_A}","Cookie":"iPlanetDirectoryPro=${VALUE_B}"}\n  other: Bearer unknownValue123456789`,
    });

    const result = buildErrorResult(error);
    const { text } = result.content[0];

    expect(result.isError).toBe(true);
    expect(text).not.toContain(VALUE_A);
    expect(text).not.toContain(VALUE_B);
    expect(text).not.toContain('unknownValue123456789');
    expect(text).toContain('"Authorization":"Bearer <redacted>"');
    // the Cookie line is replaced as a whole
    expect(text).toContain('"Cookie":"<redacted>"');
  });

  test('8: an error result is written without the values of the request', () => {
    const { text } = buildErrorResult(
      new Error(`failed with ${VALUE_CALLER}`),
      [VALUE_CALLER]
    ).content[0];

    expect(text).toBe('Error: failed with <redacted>');
  });

  test('9: the advice and the note of the error result are kept', () => {
    mockNeedsReauthentication = true;

    const { text } = buildErrorResult(new Error(`value ${VALUE_A}`)).content[0];

    expect(text).toContain('Error: value <redacted>');
    expect(text).toContain('needs re-authentication');
  });

  test('10: a short value of the state is not looked for, so that a word is not replaced', () => {
    mockStateSecrets = { bearer: 'password', cookie: 'changeit' };

    const { text } = buildSuccessResult({
      data: { password: 'password', note: 'changeit' },
    }).content[0];

    expect(JSON.parse(text).data).toEqual({
      password: 'password',
      note: 'changeit',
    });
  });

  test('11: the truncated envelope is scrubbed of the values of the request too', () => {
    const { text } = buildSuccessResult(
      {
        toolName: 'frodo_dispatch',
        itemResults: {
          failures: [{ message: `the caller ${VALUE_CALLER} was rejected` }],
        },
        data: 'x'.repeat(300 * 1024),
      },
      [VALUE_CALLER]
    ).content[0];

    const written = JSON.parse(text);
    expect(written.data._truncated).toBe(true);
    expect(text).not.toContain(VALUE_CALLER);
    expect(written.itemResults.failures[0].message).toBe(
      'the caller <redacted> was rejected'
    );
  });

  test('12: an authentication override with a neutral name and a value of 10 characters is replaced, as it is, JSON-escaped and URL-encoded', () => {
    const value = 'ab"c\\d12/+';
    mockStateSecrets = {
      authenticationOverrides: { 'X-Neutral-Name': value },
    };

    const { text } = buildSuccessResult({
      data: {
        plain: `echo ${value} end`,
        escaped: `echo ${JSON.stringify(value).slice(1, -1)} end`,
        encoded: `echo ${encodeURIComponent(value)} end`,
        exact: value,
      },
    }).content[0];

    expect(text).not.toContain(value);
    expect(text).not.toContain(JSON.stringify(value).slice(1, -1));
    expect(text).not.toContain(encodeURIComponent(value));
    expect(JSON.parse(text).data).toEqual({
      plain: 'echo <redacted> end',
      escaped: 'echo <redacted> end',
      encoded: 'echo <redacted> end',
      exact: '<redacted>',
    });
  });

  test('13: a configuration override with a neutral name and a short benign value is not replaced', () => {
    mockStateSecrets = {
      configurationOverrides: {
        'X-Neutral-Setting': 'en-US',
        'Accept-Language': 'application/json',
      },
    };
    const result = { data: { language: 'en-US', type: 'application/json' } };

    expect(buildSuccessResult(result).content[0].text).toBe(
      JSON.stringify(result, null, 2)
    );
  });

  test('14: the password of the profile, 12 characters long, is replaced in the line of the header that carries it and nowhere else', () => {
    mockStateSecrets = { password: 'Passw0rd-123' };

    const { text } = buildSuccessResult({
      data: {
        headers: 'X-OpenAM-Username: admin\nX-OpenAM-Password: Passw0rd-123',
        sentence: 'the Passw0rd-123 stays in prose',
      },
    }).content[0];

    const written = JSON.parse(text).data;
    expect(written.headers).toBe(
      'X-OpenAM-Username: admin\nX-OpenAM-Password: <redacted>'
    );
    expect(written.sentence).toBe('the Passw0rd-123 stays in prose');
  });

  test('15b: the text of an error has a user info without a scheme replaced, and the text of a result does not (it is data)', () => {
    const message =
      'connect user:ZQXpass9876@host.example then //u2:ZQXpass9876@h2.example/x';
    const error = buildErrorResult(new Error(message));
    expect(error.isError).toBe(true);
    expect(error.content[0].text).toBe(
      'Error: connect user:<redacted>@host.example then //u2:<redacted>@h2.example/x'
    );
    // the same words in the data of a result are the data
    const success = buildSuccessResult({
      data: { note: 'Contact:john@example.com' },
    });
    expect(success.content[0].text).toContain('Contact:john@example.com');
    // a URL with a scheme is replaced in both
    expect(
      buildSuccessResult({ data: { url: 'http://u:ZQXpass9876@h/x' } })
        .content[0].text
    ).toContain('http://u:<redacted>@h/x');
  });

  test('15: the session cookie: the value, a header named like the cookie and a Cookie line are replaced', () => {
    const cookie = 'MARKER-COOKIE-00000001';
    mockStateSecrets = { cookie, cookieName: 'customSession' };

    const { text } = buildSuccessResult({
      data: {
        free: `the session ${cookie} was refused`,
        encoded: `q=${encodeURIComponent(cookie + '"x')}`,
        line: `Cookie: a=b; customSession=${cookie}`,
        named: 'customSession: abc12',
      },
    }).content[0];

    expect(text).not.toContain(cookie);
    const written = JSON.parse(text).data;
    expect(written.free).toBe('the session <redacted> was refused');
    expect(written.line).toBe('Cookie: <redacted>');
    expect(written.named).toBe('customSession: <redacted>');
  });
});

describe('every tool of the MCP server writes its result through the scrub, with the values of its request', () => {
  const CALLER = 'MARKER-CALLER-000000001';
  const CALLER_SESSION = 'MARKER-CALLERSESSION-0001';
  const CALLER_KEY = 'MARKER-CALLERKEY-0000001';
  const TOOLS = [
    'frodo_discover',
    'frodo_find_capabilities',
    'frodo_describe_capability',
    'frodo_dispatch',
    'frodo_dispatch_read_only',
    'frodo_other',
  ];

  beforeEach(() => {
    mockNeedsReauthentication = false;
  });

  const authInfo = {
    token: CALLER,
    clientId: 'client',
    scopes: [],
    extra: {
      sessionToken: CALLER_SESSION,
      resolvedServiceAccountJwk: { kty: 'RSA', d: CALLER_KEY },
    },
  };

  /** The server of the CLI over a service that echoes what it is given, or fails with it. */
  function toolsOf(executeTool) {
    const service = {
      listTools: () => TOOLS.map((name) => ({ name, description: name })),
      executeTool,
    };
    return buildMcpServer(service)._registeredTools;
  }
  const echo = async ({ arguments: args }) => {
    if (args?.fail) {
      throw new Error(
        `failed with ${CALLER} and ${CALLER_SESSION} and Bearer ${CALLER}`
      );
    }
    return {
      echoed: [CALLER, CALLER_SESSION],
      key: JSON.stringify({ d: CALLER_KEY }),
    };
  };

  test.each(TOOLS)(
    '%s: a result is written without the values of the caller',
    async (name) => {
      const tools = toolsOf(echo);

      const result = await tools[name].handler({}, { http: { authInfo } });
      const { text } = result.content[0];

      expect(result.isError).toBeUndefined();
      for (const value of [CALLER, CALLER_SESSION, CALLER_KEY]) {
        expect(text).not.toContain(value);
      }
      expect(JSON.parse(text).echoed).toEqual(['<redacted>', '<redacted>']);
    }
  );

  test.each(TOOLS)(
    '%s: an error is written without the values of the caller',
    async (name) => {
      const tools = toolsOf(echo);

      const result = await tools[name].handler(
        { fail: true },
        { http: { authInfo } }
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe(
        'Error: failed with <redacted> and <redacted> and Bearer <redacted>'
      );
    }
  );

  test('a call that carries no request values still works', async () => {
    const tools = toolsOf(echo);

    const result = await tools.frodo_dispatch.handler({}, {});

    expect(JSON.parse(result.content[0].text).echoed).toEqual([
      CALLER,
      CALLER_SESSION,
    ]);
  });

  test('replyToTool: the value, the error, and an error from the writing of the value', async () => {
    const value = await replyToTool(async () => ({ a: 1 }), authInfo);
    expect(JSON.parse(value.content[0].text)).toEqual({ a: 1 });

    const failed = await replyToTool(async () => {
      throw new Error(`no ${CALLER}`);
    }, authInfo);
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).toBe('Error: no <redacted>');
  });
});

describe('buildSuccessResult: the inline limit of the transport and what a replaced result says', () => {
  const INLINE_LIMIT_BYTES = 256 * 1024;
  const DISCOVERY_LIMIT_BYTES = 2 * 1024 * 1024;
  /** What the replaced result of a list or search that pages says in `data.message` and, with no hint, in `metadata.result.warning`. */
  const REPLACEMENT_NOTE =
    'Result exceeded the inline response limit. Repeat the same request with a smaller pageSize; if a single item is too large, read it with a more specific read that names it by id; otherwise narrow the request.';
  /** What the library puts in front of `data` when a list was cut at its own size budget. */
  const LIBRARY_FIELDS = {
    truncated: true,
    returned: 28,
    total: 195,
    nextPageOffset: 28,
    warning:
      'Result is not complete: data holds 28 of 195 items; pass pageOffset: 28 to read on.',
  };
  /** The metadata of that list as the library builds it: the pagination names the page, the result its size. */
  const LIBRARY_METADATA = {
    scope: { appliedRealm: '/' },
    pagination: {
      isPartial: true,
      returnedCount: 28,
      totalCount: 195,
      requestedPageSize: 50,
      requestedPageOffset: 0,
      includeTotalRequested: false,
      hasMore: true,
      nextPageOffset: 28,
      warning: LIBRARY_FIELDS.warning,
    },
    result: {
      topLevelType: 'array',
      payloadSizeBytes: 64429,
      payloadSizeHuman: '62.9 KiB',
      isLarge: false,
      itemCount: 28,
    },
  };

  /**
   * A result whose indented JSON text is exactly `bytes` long, padded with ASCII in `data`.
   * @param {number} bytes the size of `JSON.stringify(result, null, 2)` in bytes
   * @param {{fields?: object, toolName?: string, data?: object, metadata?: object, after?: object}} [options]
   * top-level fields in front of `data`, the tool, the fixed part of `data`, the metadata, and the fields
   * that come after the metadata (the library puts `itemResults` and `partial` there)
   */
  function resultOfSize(
    bytes,
    {
      fields = {},
      toolName = 'frodo_dispatch_read_only',
      data = {},
      metadata = { pagination: { isPartial: false, returnedCount: 3 } },
      after = {},
    } = {}
  ) {
    const make = (padding) => ({
      toolName,
      descriptorId: 'authn.journey.readJourneys',
      ...fields,
      data: { ...data, padding: 'x'.repeat(padding) },
      metadata,
      ...after,
    });
    const fixed = Buffer.byteLength(JSON.stringify(make(0), null, 2));
    const result = make(bytes - fixed);
    expect(Buffer.byteLength(JSON.stringify(result, null, 2))).toBe(bytes);
    return result;
  }

  const textOf = (result) => {
    const { content } = buildSuccessResult(result);
    expect(content).toHaveLength(1);
    expect(content[0].type).toBe('text');
    return content[0].text;
  };

  describe('a result that fits the limit', () => {
    test('is returned as the indented JSON of the result, byte for byte', () => {
      const result = resultOfSize(1024);

      expect(textOf(result)).toBe(JSON.stringify(result, null, 2));
    });

    test('keeps the fields that the library put in front of data, in their order', () => {
      const result = resultOfSize(1024, { fields: LIBRARY_FIELDS });

      const text = textOf(result);

      expect(text).toBe(JSON.stringify(result, null, 2));
      expect(Object.keys(JSON.parse(text))).toEqual([
        'toolName',
        'descriptorId',
        'truncated',
        'returned',
        'total',
        'nextPageOffset',
        'warning',
        'data',
        'metadata',
      ]);
    });

    test('is returned as it is when it is exactly as large as the limit', () => {
      const result = resultOfSize(INLINE_LIMIT_BYTES);

      expect(textOf(result)).toBe(JSON.stringify(result, null, 2));
    });
  });

  describe('a result that is larger than the limit', () => {
    test('has its data replaced by a note, and its size recorded in the metadata', () => {
      const result = resultOfSize(INLINE_LIMIT_BYTES + 1);

      const parsed = JSON.parse(textOf(result));

      expect(parsed.data).toEqual({
        _truncated: true,
        message: REPLACEMENT_NOTE,
      });
      expect(parsed.metadata.result).toEqual({
        payloadSizeBytes: INLINE_LIMIT_BYTES + 1,
        payloadSizeHuman: '256.0 KiB',
        isLarge: true,
        isTruncated: true,
        warning: REPLACEMENT_NOTE,
      });
      expect(parsed.toolName).toBe('frodo_dispatch_read_only');
      expect(parsed.descriptorId).toBe('authn.journey.readJourneys');
    });

    test('keeps what the library put in metadata.result, and the rest of the metadata, and says the size of the result it replaced', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(300 * 1024, {
            fields: LIBRARY_FIELDS,
            metadata: LIBRARY_METADATA,
          })
        )
      );

      expect(parsed.metadata.scope).toEqual({ appliedRealm: '/' });
      expect(parsed.metadata.result).toEqual({
        topLevelType: 'array',
        payloadSizeBytes: 300 * 1024,
        payloadSizeHuman: '300.0 KiB',
        isLarge: true,
        isTruncated: true,
        itemCount: 28,
        warning: REPLACEMENT_NOTE,
      });
      expect(Object.keys(parsed.metadata)).toEqual([
        'scope',
        'pagination',
        'result',
      ]);
    });

    test('says in metadata.pagination, as in front of data, that nothing was returned and that it is cut, and leads to no next page', () => {
      const text = textOf(
        resultOfSize(300 * 1024, {
          fields: LIBRARY_FIELDS,
          metadata: LIBRARY_METADATA,
        })
      );

      const { pagination } = JSON.parse(text).metadata;

      expect(pagination).toEqual({
        isPartial: true,
        returnedCount: 0,
        totalCount: 195,
        requestedPageSize: 50,
        requestedPageOffset: 0,
        includeTotalRequested: false,
      });
      expect(Object.keys(pagination).slice(0, 2)).toEqual([
        'isPartial',
        'returnedCount',
      ]);
      expect(text).not.toContain('pageOffset: 28');
      expect(text).not.toContain('nextPageOffset');
      expect(text).not.toContain('hasMore');
    });

    test('does the same for a result that the platform pages, whose continuation is a token', () => {
      const pagedMetadata = {
        pagination: {
          isPartial: true,
          returnedCount: 10,
          requestedPageSize: 10,
          hasMore: true,
          warning:
            'Result is not complete: data.result holds 10 items and more exist. Do not count or search only this page. Pass nextPageToken as pageToken to read on, or use a count capability for the exact total.',
        },
      };
      const text = textOf(
        resultOfSize(300 * 1024, {
          fields: {
            truncated: true,
            returned: 10,
            total: null,
            nextPageToken: 'cookie-1',
            warning: pagedMetadata.pagination.warning,
          },
          metadata: pagedMetadata,
        })
      );

      const parsed = JSON.parse(text);

      expect(parsed.metadata.pagination).toEqual({
        isPartial: true,
        returnedCount: 0,
        requestedPageSize: 10,
      });
      expect(parsed).toMatchObject({
        truncated: true,
        returned: 0,
        total: null,
      });
      expect(text).not.toContain('cookie-1');
      expect(text).not.toContain('Pass nextPageToken');
    });

    test('adds no pagination to a result that had none, as the read of one object has none', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            metadata: { scope: { appliedRealm: '/' } },
          })
        )
      );
      const withoutMetadata = JSON.parse(
        textOf({
          toolName: 'frodo_dispatch_read_only',
          data: 'x'.repeat(INLINE_LIMIT_BYTES),
        })
      );

      expect(parsed.metadata).not.toHaveProperty('pagination');
      expect(parsed.metadata.scope).toEqual({ appliedRealm: '/' });
      expect(withoutMetadata.metadata).not.toHaveProperty('pagination');
      expect(Object.keys(withoutMetadata.metadata)).toEqual(['result']);
    });

    test('keeps every other field of the result, with its value and after the data where the library put it', () => {
      const itemResults = {
        successes: 2,
        failures: [{ id: 'agent-two', error: 'not found' }],
      };

      const parsed = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            fields: LIBRARY_FIELDS,
            metadata: LIBRARY_METADATA,
            after: { itemResults, partial: true },
          })
        )
      );

      expect(Object.keys(parsed)).toEqual([
        'toolName',
        'descriptorId',
        'truncated',
        'returned',
        'total',
        'warning',
        'data',
        'metadata',
        'itemResults',
        'partial',
      ]);
      expect(parsed.itemResults).toEqual(itemResults);
      expect(parsed.partial).toBe(true);
    });

    test('is judged by the indented text, not by the compact one', () => {
      // Compact, this list is about 215 KiB; indented, it is about 300 KiB.
      const items = Array.from({ length: 3500 }, (_, i) => ({
        _id: `journey-${i}`,
        name: 'x'.repeat(30),
      }));
      const result = { toolName: 'frodo_dispatch_read_only', data: items };
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(
        INLINE_LIMIT_BYTES
      );
      expect(
        Buffer.byteLength(JSON.stringify(result, null, 2))
      ).toBeGreaterThan(INLINE_LIMIT_BYTES);

      expect(JSON.parse(textOf(result)).data._truncated).toBe(true);
    });

    test('of the discovery tool has the larger limit', () => {
      const fits = resultOfSize(DISCOVERY_LIMIT_BYTES, {
        toolName: 'frodo_discover',
        data: { operationDetailsByType: {} },
      });
      const exceeds = resultOfSize(DISCOVERY_LIMIT_BYTES + 1, {
        toolName: 'frodo_discover',
        data: { operationDetailsByType: {} },
      });

      expect(textOf(fits)).toBe(JSON.stringify(fits, null, 2));
      const parsed = JSON.parse(textOf(exceeds));
      expect(parsed.data._truncated).toBe(true);
      expect(parsed.metadata.result.payloadSizeHuman).toBe('2.0 MiB');
      expect(parsed.warning).toContain(
        'inline response limit of 2097152 bytes (this one is 2097153 bytes)'
      );
    });

    test('says at the top level, in front of data, that it is not complete and that none of it is in the response', () => {
      const parsed = JSON.parse(textOf(resultOfSize(INLINE_LIMIT_BYTES + 1)));

      expect(parsed.truncated).toBe(true);
      expect(parsed.returned).toBe(0);
      expect(parsed.warning).toEqual(expect.any(String));
      expect(parsed).not.toHaveProperty('total');
      const keys = Object.keys(parsed);
      for (const field of ['truncated', 'returned', 'warning']) {
        expect(keys.indexOf(field)).toBeGreaterThan(-1);
        expect(keys.indexOf(field)).toBeLessThan(keys.indexOf('data'));
      }
      expect(keys.at(-1)).toBe('metadata');
    });

    test('contradicts the library when it had called the result complete, and keeps the total', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            fields: {
              truncated: false,
              returned: 1000,
              total: 1000,
            },
          })
        )
      );

      expect(parsed.truncated).toBe(true);
      expect(parsed.returned).toBe(0);
      expect(parsed.total).toBe(1000);
      // metadata.pagination agrees with it, although the library had called the result complete
      expect(parsed.metadata.pagination).toEqual({
        isPartial: true,
        returnedCount: 0,
      });
    });

    test('keeps a total that the library could not know as null', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            fields: { truncated: true, returned: 10, total: null },
          })
        )
      );

      expect(parsed).toHaveProperty('total', null);
    });

    test('does not point past a page that was never delivered, and replaces the warning of the library', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(300 * 1024, {
            fields: { ...LIBRARY_FIELDS, nextPageToken: 'cookie-1' },
          })
        )
      );

      expect(parsed).not.toHaveProperty('nextPageOffset');
      expect(parsed).not.toHaveProperty('nextPageToken');
      expect(parsed.warning).not.toContain('28 of 195');
      expect(parsed.warning).not.toContain('pass pageOffset: 28');
    });

    test('says what to do: repeat the request with a smaller pageSize, read one large item more specifically, or narrow the request, and gives the exact sizes', () => {
      const { warning } = JSON.parse(
        textOf(resultOfSize(INLINE_LIMIT_BYTES + 1))
      );

      expect(warning).toContain(
        'larger than the inline response limit of 262144 bytes (this one is 262145 bytes)'
      );
      expect(warning).toContain(
        'Repeat the same request with a smaller pageSize'
      );
      expect(warning).toContain(
        'if a single item is too large, read it with a more specific read that names it by id'
      );
      expect(warning).toContain('otherwise narrow the request');
      expect(warning).not.toContain('KiB');
      expect(warning).not.toContain('pageOffset');
    });

    test('asks for a smaller limit when the tool is frodo_find_capabilities, and does not mention pageSize', () => {
      const { warning } = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            toolName: 'frodo_find_capabilities',
            metadata: {},
          })
        )
      );

      expect(warning).toContain(
        'Repeat the same request with a smaller limit; otherwise narrow the request.'
      );
      expect(warning).not.toContain('pageSize');
      expect(warning).not.toContain('single item');
    });

    test('only says to narrow the request when the result is not a list or search and has no argument to ask for fewer items', () => {
      const read = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            metadata: { scope: { appliedRealm: '/' } },
          })
        )
      );
      const discovery = JSON.parse(
        textOf(
          resultOfSize(DISCOVERY_LIMIT_BYTES + 1, {
            toolName: 'frodo_discover',
            data: { operationDetailsByType: {} },
            metadata: {},
          })
        )
      );

      for (const { warning } of [read, discovery]) {
        expect(warning).toMatch(
          /holds none of the result\. Narrow the request\.$/
        );
        expect(warning).not.toContain('pageSize');
        expect(warning).not.toContain('limit;');
        expect(warning).not.toContain('single item');
      }
    });

    test('puts the fields in the order of a result of the library: before data, after the tool and the descriptor', () => {
      const parsed = JSON.parse(
        textOf(
          resultOfSize(INLINE_LIMIT_BYTES + 1, {
            fields: { ...LIBRARY_FIELDS },
          })
        )
      );

      expect(Object.keys(parsed)).toEqual([
        'toolName',
        'descriptorId',
        'truncated',
        'returned',
        'total',
        'warning',
        'data',
        'metadata',
      ]);
    });

    test('says that it is cut also when the library result has no data field, after the fields that it has', () => {
      const parsed = JSON.parse(
        textOf({
          toolName: 'frodo_dispatch_read_only',
          descriptorId: 'authn.journey.readJourneys',
          note: 'x'.repeat(INLINE_LIMIT_BYTES),
        })
      );

      expect(Object.keys(parsed)).toEqual([
        'toolName',
        'descriptorId',
        'note',
        'truncated',
        'returned',
        'warning',
        'data',
        'metadata',
      ]);
      expect(parsed.data._truncated).toBe(true);
    });

    describe('says what to read instead, in the words of the capability and of nothing that it lacks', () => {
      const NOTE_START = 'Result exceeded the inline response limit. ';
      /** What the library writes into `metadata.result.warning` of a large result of a capability without a hint. */
      const LIBRARY_GENERIC_WARNING =
        'Result is large for inline agent use; narrow the request using scope, deps=false, or paging controls.';
      const LIST_ADVICE =
        'Repeat the same request with a smaller pageSize; if a single item is too large, read it with a more specific read that names it by id; otherwise narrow the request.';
      const READ_METADATA = { scope: { appliedRealm: '/' } };
      const SEARCH_METADATA = {
        pagination: { isPartial: false, returnedCount: 3 },
      };
      const replacedResult = (descriptorId, metadata) =>
        JSON.parse(
          textOf(
            resultOfSize(INLINE_LIMIT_BYTES + 1, {
              fields: { descriptorId },
              metadata,
            })
          )
        );

      test('uses the hint of the descriptor for a result that is not a list, in the warning, in the note of the data and in metadata.result.warning', () => {
        const parsed = replacedResult('idm.config.readConfigEntity', {
          ...READ_METADATA,
          result: { isLarge: true, warning: LARGE_RESULT_HINT },
        });

        expect(parsed.warning).toMatch(
          /holds none of the result\. Read one part of a large entity with `idm\.config\.readSubConfigEntity`, giving `entityId` and `name`\.$/
        );
        expect(parsed.data).toEqual({
          _truncated: true,
          message: `${NOTE_START}${LARGE_RESULT_HINT}`,
        });
        expect(parsed.metadata.result.warning).toBe(LARGE_RESULT_HINT);
        expect(JSON.stringify(parsed)).not.toContain('scope, deps=false');
        expect(JSON.stringify(parsed)).not.toContain('Narrow the request');
      });

      test('does not pass on the generic text of the library for a capability without a hint, and names nothing that the capability may lack', () => {
        const parsed = replacedResult('agent.readAIAgent', {
          ...READ_METADATA,
          result: { isLarge: true, warning: LIBRARY_GENERIC_WARNING },
        });

        expect(parsed.metadata.result.warning).toBe(
          `${NOTE_START}Narrow the request.`
        );
        expect(parsed.data.message).toBe(`${NOTE_START}Narrow the request.`);
        expect(parsed.warning).toMatch(
          /holds none of the result\. Narrow the request\.$/
        );
        const text = [
          parsed.warning,
          parsed.data.message,
          parsed.metadata.result.warning,
        ].join(' ');
        for (const word of ['scope', 'deps', 'paging', 'pageSize']) {
          expect(text).not.toContain(word);
        }
      });

      test('says pageSize for a list or search of a capability that pages, and keeps the hint of the library in metadata.result.warning', () => {
        const parsed = replacedResult(
          'idm.managed.queryManagedObjects',
          SEARCH_METADATA
        );

        expect(parsed.warning).toMatch(
          new RegExp(`holds none of the result\\. ${LIST_ADVICE}$`)
        );
        expect(parsed.data.message).toBe(`${NOTE_START}${LIST_ADVICE}`);
        expect(parsed.metadata.result.warning).toBe(PAGE_HINT);
      });

      test('does not tell a search that does not page to ask for a smaller pageSize, although the library reports pagination for it', () => {
        const parsed = replacedResult(
          'cloud.log.searchEvents',
          SEARCH_METADATA
        );

        expect(parsed.warning).toMatch(
          /holds none of the result\. Narrow the request\.$/
        );
        expect(JSON.stringify(parsed)).not.toContain('pageSize');
      });

      test('judges a result of a capability that the inventory does not list by its metadata alone', () => {
        const search = replacedResult('zz.unlisted.search', SEARCH_METADATA);
        const read = replacedResult('zz.unlisted.read', READ_METADATA);

        expect(search.warning).toMatch(
          new RegExp(`holds none of the result\\. ${LIST_ADVICE}$`)
        );
        expect(read.warning).toMatch(
          /holds none of the result\. Narrow the request\.$/
        );
      });
    });

    describe('that carries warnings about the request', () => {
      const WARNINGS = [
        'A filter path into a relationship array can match nothing without an error on some tenants.',
      ];

      test('puts the fields that say it is cut in front of warnings, and warnings in front of data, where the library had it', () => {
        const parsed = JSON.parse(
          textOf(
            resultOfSize(INLINE_LIMIT_BYTES + 1, {
              fields: { ...LIBRARY_FIELDS, warnings: WARNINGS },
            })
          )
        );

        expect(Object.keys(parsed)).toEqual([
          'toolName',
          'descriptorId',
          'truncated',
          'returned',
          'total',
          'warning',
          'warnings',
          'data',
          'metadata',
        ]);
        expect(parsed.warnings).toEqual(WARNINGS);
      });

      test('puts them there also when the library reported no list fields, as for a count or a read', () => {
        const parsed = JSON.parse(
          textOf(
            resultOfSize(INLINE_LIMIT_BYTES + 1, {
              fields: { warnings: WARNINGS },
            })
          )
        );

        expect(Object.keys(parsed)).toEqual([
          'toolName',
          'descriptorId',
          'truncated',
          'returned',
          'warning',
          'warnings',
          'data',
          'metadata',
        ]);
        expect(parsed.warnings).toEqual(WARNINGS);
        expect(parsed.warning).toContain('holds none of the result');
      });
    });

    test('is marked also when it is not a list, and also the result of the discovery tool', () => {
      const discovery = JSON.parse(
        textOf(
          resultOfSize(DISCOVERY_LIMIT_BYTES + 1, {
            toolName: 'frodo_discover',
            data: { operationDetailsByType: {} },
          })
        )
      );
      const bareValue = JSON.parse(textOf('x'.repeat(INLINE_LIMIT_BYTES)));

      expect(discovery).toMatchObject({ truncated: true, returned: 0 });
      expect(bareValue).toMatchObject({
        truncated: true,
        returned: 0,
        data: { _truncated: true },
      });
    });
  });
});

describe('frodo_discover: what it says about the server that answers it', () => {
  const MARKERS = {
    token: 'MARKER-TOKEN-0000001',
    session: 'MARKER-SESSION-00001',
    jwkKey: 'MARKER-JWKKEY-000001',
    serviceAccount: 'MARKER-SERVICEACCOUNT-1',
    user: 'MARKER-USER-00000001',
    password: 'MARKER-PASSWORD-00001',
  };
  const HOST = 'https://openam-matrix.example.com/am';
  const CREDENTIAL_WORDS = [
    'service-account',
    'admin-account',
    'browser',
    'bearer-token',
    'state-config',
    'amster',
  ];
  const cliVersion = JSON.parse(
    fsPromise.readFileSync('package.json', 'utf8')
  ).version;
  /** What the library answers: the active target first, as the summary of the discovery does. */
  const libraryResult = () => ({
    toolName: 'frodo_discover',
    data: {
      activeTarget: { host: HOST, profile: 'all' },
      activeDeploymentType: 'cloud',
      capabilityCount: 12,
    },
  });
  const authInfo = {
    token: MARKERS.token,
    clientId: 'client',
    scopes: [],
    extra: { sessionToken: MARKERS.session },
  };

  afterEach(() => {
    mockStateHost = undefined;
    mockStateAuth = {};
    mockLibVersion = () => '5.0.0-72';
    mockActiveCredentialSource = () => undefined;
  });

  /** The server of the CLI over a service with this policy that answers with `answer`, and its tools. */
  const toolsOf = (answer, policy = { name: 'read-only' }) =>
    buildMcpServer({
      policy,
      listTools: () =>
        [
          'frodo_discover',
          'frodo_find_capabilities',
          'frodo_describe_capability',
          'frodo_dispatch_read_only',
          'frodo_dispatch',
        ].map((name) => ({ name, description: name })),
      executeTool: async () => answer(),
    })._registeredTools;
  const discover = async (tools, extra = {}) => {
    const result = await tools.frodo_discover.handler({}, extra);
    expect(result.isError).toBeUndefined();
    return JSON.parse(result.content[0].text);
  };

  test.each([
    ['state-config', {}, undefined],
    [
      'service-account',
      {
        host: HOST,
        auth: {
          serviceAccountId: MARKERS.serviceAccount,
          serviceAccountJwk: { kty: 'RSA', d: MARKERS.jwkKey },
        },
      },
      undefined,
    ],
    [
      'admin-account',
      {
        host: HOST,
        auth: { username: MARKERS.user, password: MARKERS.password },
      },
      undefined,
    ],
    ['browser', { host: HOST, auth: { authMode: 'interactive' } }, undefined],
    ['bearer-token', { host: HOST }, authInfo],
  ])(
    'says the type of the credential that the state holds when no login was recorded (%s), the policy and both versions, and no value of the credential',
    async (mode, setup, requestAuthInfo) => {
      mockStateHost = setup.host;
      mockStateAuth = setup.auth ?? {};
      const tools = toolsOf(libraryResult);

      const parsed = await discover(
        tools,
        requestAuthInfo && { http: { authInfo: requestAuthInfo } }
      );

      expect(CREDENTIAL_WORDS).toContain(parsed.data.authMode);
      expect(parsed.data.authMode).toBe(mode);
      expect(parsed.data.server).toEqual({
        cli: { version: cliVersion },
        lib: { version: '5.0.0-72' },
      });
      expect(parsed.data.service).toEqual({ policy: 'read-only' });
      // nothing else was added, and what the library said is still there, after what was added
      expect(Object.keys(parsed.data)).toEqual([
        'server',
        'service',
        'authMode',
        'activeTarget',
        'activeDeploymentType',
        'capabilityCount',
      ]);
      expect(parsed.data.activeTarget).toEqual({
        host: HOST,
        profile: 'all',
      });
      expect(Object.keys(parsed)).toEqual(['toolName', 'data']);
      const text = JSON.stringify(parsed);
      for (const marker of Object.values(MARKERS)) {
        expect(text).not.toContain(marker);
      }
    }
  );

  describe('the credential that the library logged in with is the one that it says', () => {
    const SA_STATE = {
      serviceAccountId: MARKERS.serviceAccount,
      serviceAccountJwk: { kty: 'RSA', d: MARKERS.jwkKey },
    };
    const USER_STATE = { username: MARKERS.user, password: MARKERS.password };
    const CLAIM_MAPPED = {
      token: MARKERS.token,
      clientId: 'client',
      scopes: [],
      extra: {
        resolvedServiceAccountId: MARKERS.serviceAccount,
        resolvedServiceAccountJwk: { kty: 'RSA', d: MARKERS.jwkKey },
      },
    };

    // [name, what the state holds, the source that the library recorded, the verified identity, the word of the
    // request context (what the state holds, first match), the word that is said]
    test.each([
      // the rows where the credential that the state holds is not the one that was used
      [
        'a service account and a user both held, the library logged in as the user',
        { ...SA_STATE, ...USER_STATE },
        'user',
        undefined,
        'service-account',
        'admin-account',
      ],
      [
        'a cached browser session reused: a user name and no password held',
        { username: MARKERS.user },
        'browser',
        undefined,
        'state-config',
        'browser',
      ],
      ['an Amster login', {}, 'amster', undefined, 'state-config', 'amster'],
      [
        'a browser login while the connection also holds a user and a password',
        USER_STATE,
        'browser',
        undefined,
        'admin-account',
        'browser',
      ],
      // the rows where the two agree: a service account (environment), a user (arguments, environment, saved connection)
      [
        'a service account held and used',
        SA_STATE,
        'svcacct',
        undefined,
        'service-account',
        'service-account',
      ],
      [
        'a user and a password held and used',
        USER_STATE,
        'user',
        undefined,
        'admin-account',
        'admin-account',
      ],
      // a verified identity of the request is first, whatever the process logged in with
      [
        'a verified identity of the request, a user recorded',
        USER_STATE,
        'user',
        authInfo,
        'bearer-token',
        'bearer-token',
      ],
      [
        'a service account that the claims of the request map to, a browser login recorded',
        {},
        'browser',
        CLAIM_MAPPED,
        'service-account',
        'service-account',
      ],
    ])(
      '%s',
      async (_name, held, source, requestAuthInfo, contextWord, word) => {
        mockStateHost = HOST;
        mockStateAuth = held;
        mockActiveCredentialSource = () => source;
        // the row is the case that it claims to be: the state alone would say another word
        expect(
          buildRequestContext(undefined, undefined, requestAuthInfo).auth.mode
        ).toBe(contextWord);

        const parsed = await discover(
          toolsOf(libraryResult),
          requestAuthInfo && { http: { authInfo: requestAuthInfo } }
        );

        expect(parsed.data.authMode).toBe(word);
        expect(CREDENTIAL_WORDS).toContain(parsed.data.authMode);
        const text = JSON.stringify(parsed);
        for (const marker of Object.values(MARKERS)) {
          expect(text).not.toContain(marker);
        }
      }
    );

    test.each([
      ['svcacct', 'service-account'],
      ['user', 'admin-account'],
      ['browser', 'browser'],
      ['amster', 'amster'],
    ])(
      'the source %s is the word %s, whatever the state holds',
      async (source, word) => {
        mockStateHost = HOST;
        mockActiveCredentialSource = () => source;

        const parsed = await discover(toolsOf(libraryResult));

        expect(parsed.data.authMode).toBe(word);
      }
    );

    test.each([
      ['a source that is not one of the four', 'sso'],
      ['the name of a property of every object', 'toString'],
      ['an empty source', ''],
      ['a case variant of a source that is not recorded that way', 'SVCACCT'],
      ['a capitalised source', 'Browser'],
    ])(
      '%s is no credential: the word is the one that the state holds',
      async (_name, source) => {
        mockStateHost = HOST;
        mockStateAuth = USER_STATE;
        mockActiveCredentialSource = () => source;

        const parsed = await discover(toolsOf(libraryResult));

        expect(parsed.data.authMode).toBe('admin-account');
      }
    );

    test('a state that cannot say what it logged in with leaves the result as the library made it, and no error', async () => {
      mockStateHost = HOST;
      mockActiveCredentialSource = () => {
        throw new Error('no state');
      };

      const parsed = await discover(toolsOf(libraryResult));

      expect(parsed).toEqual(libraryResult());
    });
  });

  test('says the policy that the server runs with, whichever it is', async () => {
    const parsed = await discover(toolsOf(libraryResult, { name: 'admin' }));

    expect(parsed.data.service).toEqual({ policy: 'admin' });
  });

  test('says the version of the library that is loaded, not a fixed one', async () => {
    mockLibVersion = () => '5.0.0-99';

    const parsed = await discover(toolsOf(libraryResult));

    expect(parsed.data.server.lib).toEqual({ version: '5.0.0-99' });
  });

  describe('when it cannot say it', () => {
    test('a version that cannot be read leaves the result as the library made it, and no error', async () => {
      mockLibVersion = () => {
        throw new Error('no version');
      };

      const parsed = await discover(toolsOf(libraryResult));

      expect(parsed).toEqual(libraryResult());
    });

    test('a service without a policy leaves the result as the library made it, and no error', async () => {
      const parsed = await discover(toolsOf(libraryResult, null));

      expect(parsed).toEqual(libraryResult());
    });

    test.each([
      ['a text', { toolName: 'frodo_discover', data: 'text' }],
      ['a list', { toolName: 'frodo_discover', data: ['a'] }],
      ['no data', { toolName: 'frodo_discover' }],
      ['null', null],
      ['data null', { toolName: 'frodo_discover', data: null }],
    ])('a result whose data is %s is sent as it is', async (_name, answer) => {
      const parsed = await discover(toolsOf(() => answer));

      expect(parsed).toEqual(answer);
    });

    test.each([
      ['a Date', () => new Date(0)],
      ['a Map', () => new Map([['a', 1]])],
      [
        'an instance of a class that serializes itself',
        () =>
          new (class Data {
            a = 1;
            toJSON() {
              return { a: this.a };
            }
          })(),
      ],
      ['an object without a prototype', () => Object.create(null)],
    ])(
      'a result whose data is %s is sent as it is, not spread into the new fields',
      async (_name, makeData) => {
        const data = makeData();

        const result = await toolsOf(() => ({
          toolName: 'frodo_discover',
          data,
        })).frodo_discover.handler({}, {});

        expect(result.isError).toBeUndefined();
        expect(JSON.parse(result.content[0].text)).toEqual(
          JSON.parse(JSON.stringify({ toolName: 'frodo_discover', data }))
        );
        for (const field of ['server', 'service', 'authMode']) {
          expect(result.content[0].text).not.toContain(field);
        }
      }
    );

    test('a data that throws when it is first read is no error, the result is sent as it is', async () => {
      let reads = 0;
      const answer = {
        toolName: 'frodo_discover',
        get data() {
          if (reads++ === 0) {
            throw new Error('data getter');
          }
          return { activeDeploymentType: 'cloud' };
        },
      };

      const result = await toolsOf(() => answer).frodo_discover.handler({}, {});

      expect(result.isError).toBeUndefined();
      expect(JSON.parse(result.content[0].text)).toEqual({
        toolName: 'frodo_discover',
        data: { activeDeploymentType: 'cloud' },
      });
    });

    test.each([
      ['undefined', undefined],
      ['null', null],
      ['a number', 5],
      ['an object', { version: '5.0.0-72' }],
    ])(
      'a version of the library that is %s is a lookup that failed: the result is sent as it is',
      async (_name, version) => {
        mockLibVersion = () => version;

        const parsed = await discover(toolsOf(libraryResult));

        expect(parsed).toEqual(libraryResult());
      }
    );

    test.each([
      ['undefined', undefined],
      ['a number', 5],
      ['an object', { name: 'read-only' }],
    ])(
      'a policy name that is %s is a lookup that failed: the result is sent as it is',
      async (_name, name) => {
        const parsed = await discover(toolsOf(libraryResult, { name }));

        expect(parsed).toEqual(libraryResult());
      }
    );

    test('an error of the library is still an error of the tool', async () => {
      const tools = buildMcpServer({
        policy: { name: 'read-only' },
        listTools: () => [{ name: 'frodo_discover', description: 'x' }],
        executeTool: async () => {
          throw new Error('the library failed');
        },
      })._registeredTools;

      const result = await tools.frodo_discover.handler({}, {});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe('Error: the library failed');
    });
  });

  test.each([
    'frodo_find_capabilities',
    'frodo_describe_capability',
    'frodo_dispatch_read_only',
    'frodo_dispatch',
  ])('says nothing of the sort in the result of %s', async (name) => {
    const tools = toolsOf(libraryResult);

    const result = await tools[name].handler({}, {});

    expect(JSON.parse(result.content[0].text)).toEqual(libraryResult());
  });
});

describe('MCP_SERVER_DISCOVERY_INSTRUCTIONS: what a client is told to do with a result that was cut', () => {
  test('no longer tells a client to answer from the executed recommendation whatever it holds', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).not.toContain(
      'answer from execution.data and make no further discovery calls'
    );
  });

  test('says to answer from execution.data unless execution.truncated is true, and what to do then', () => {
    const sentence = MCP_SERVER_DISCOVERY_INSTRUCTIONS.split('. ').find(
      (candidate) => candidate.includes('when execution is returned')
    );

    expect(sentence).toContain('unless execution.truncated is true');
    expect(sentence).toContain('read on with pageOffset or pageToken');
    expect(sentence).toContain('count capability');
  });

  test('says as the library does that a cut execution is no answer to a question about counts or missing items, and not more', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'do not answer a question about counts or missing items from it'
    );
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).not.toContain(
      'do not answer from the first page'
    );
  });

  test('says in general that a list or search result is complete only when truncated is not true', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'A list or search result says whether it is complete (truncated, returned, total): when truncated is true, read on with pageOffset or pageToken or use a count capability'
    );
  });
});

describe('MCP_SERVER_DISCOVERY_INSTRUCTIONS: what a client is told about the credential of this server', () => {
  test('says that the credential this server runs with (see authMode) is the only one that these tools use, and that a local frodo command runs under the login of the operator, which can be wider', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'The credential this server runs with (see authMode) is the only one that these tools use: a local `frodo` command in a shell runs under the login of the operator, which can be wider than that credential, so do not run one in a read-only task unless asked to.'
    );
  });

  test('does not call the credential the credential of a profile, which is the name of a set of capabilities', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).not.toContain(
      'credential of this profile'
    );
  });
});

// core 0030, frodo-cli#1625: the first thing an agent reads is told what the guard of the library refuses, so that it
// does not write a placeholder of an ESV that does not exist into a script, not even in a comment.
describe('MCP_SERVER_DISCOVERY_INSTRUCTIONS: what a client is told about ESV placeholders in script text', () => {
  const sentences = () =>
    MCP_SERVER_DISCOVERY_INSTRUCTIONS.split('. ').filter((candidate) =>
      candidate.includes('esv.')
    );

  test('says never to write an ESV placeholder into script or custom node script text unless the ESV exists, comments included', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'Never write `&{esv.<name>}` into script or custom node script text unless that ESV exists in the tenant, not even in a comment'
    );
  });

  test('says that a missing ESV can stop AM from starting, with "can" and never "because", and that nothing can log in then', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'a missing ESV can stop AM from starting, and then nothing can log in to repair it'
    );
    expect(sentences().join('. ')).not.toMatch(/\bbecause\b/i);
  });

  test('says that the server refuses such text and that no tool call can switch that off, so that an agent does not look for an argument', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'so the server refuses such text and no tool call can switch that off'
    );
  });

  test('says how to read an ESV in a script instead, and that the ESV of that form must exist as well although frodo does not check it', () => {
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'Read an ESV in a script with `systemEnv.getProperty("esv.my.variable")`; that ESV must exist as well, and frodo does not check this form.'
    );
    expect(
      MCP_SERVER_DISCOVERY_INSTRUCTIONS.endsWith('does not check this form.')
    ).toBe(true);
  });

  test('names a placeholder only as the form `&{esv.<name>}`, never one that frodo could import', () => {
    const named = [
      ...MCP_SERVER_DISCOVERY_INSTRUCTIONS.matchAll(/&\{esv\.([^}\s]*)\}?/g),
    ].map(([, name]) => name);
    expect(named).toEqual(['<name>']);
  });
});
