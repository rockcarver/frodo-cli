/**
 * MCP transport wiring for `frodo mcp server start`.
 *
 * This module is transport-specific: it bridges the transport-agnostic
 * {@link McpService} from frodo-lib with the MCP v2 server and node
 * transport packages.
 *
 * stdio transport  — single-session, process lifetime, reads JSON-RPC from
 *                    stdin and writes responses to stdout.
 *
 * HTTP transport   — stateless StreamableHTTP endpoint at POST /mcp, served
 *                    by the SDK's own request handler: it builds one MCP
 *                    server per request and answers both protocol eras.
 *                    Host and origin are validated for localhost safety.
 *
 * @remarks
 * Both transports derive request-scoped auth context from the active shared
 * state configured by `handleDefaultArgsAndOpts` before startup. Generic tool
 * calls may additionally override realm per request.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { isIP } from 'node:net';
import {
  hostHeaderValidation,
  localhostOriginValidation,
  toNodeHandler,
  toWebRequest,
} from '@modelcontextprotocol/node';
import {
  bearerAuthChallengeResponse,
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  localhostAllowedHostnames,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  oauthMetadataResponse,
  ToolAnnotations,
  validateHostHeader,
  verifyBearerToken,
  type AuthInfo,
  type OAuthMetadata,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
  frodo,
  state,
  type McpRuntimeRequestContext,
  type McpService,
  type McpToolRuntimeTraceHandler,
} from '@rockcarver/frodo-lib';
import { z } from 'zod';
import packageJson from '../../package.json' with { type: 'json' };
import { dccMcpHintFor } from '../utils/advice/DccHint.js';
import {
  liveSecrets,
  scrubKnownValues,
  sensitiveNames,
} from '../utils/domain/McpResultScrub.js';
import { printMessage } from '../utils/terminal/Console.js';
import { errorHintFor } from '../utils/terminal/ErrorCodeHints.js';
import { getUseDeviceFlow } from './AuthenticateOps.js';
import {
  resolveServiceAccountForClaims,
  type McpClaimMappingConfig,
} from './McpClaimMapping.js';
import { McpLogger, type McpProtocolLogLevel } from './McpLogger.js';
import {
  getMcpHttpLockfilePath,
  isPidAlive,
  readMcpHttpLockfile,
  removeMcpHttpLockfile,
  writeMcpHttpLockfile,
} from './McpServerLockfile.js';
import {
  MCP_SERVER_DISCOVERY_INSTRUCTIONS,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
} from './McpServerMetadata.js';
import type { McpSessionEnder } from './McpSessionKeeper.js';
import { fetchWithPqcRequirement, isLoopback } from './PqcOps.js';

// ---------------------------------------------------------------------------
// Internal constants
// ---------------------------------------------------------------------------

// Zod v4 schema shapes reused for canonical hybrid and special tools.
const MAX_INLINE_RESULT_BYTES = 256 * 1024;
const MAX_INLINE_DISCOVERY_RESULT_BYTES = 2 * 1024 * 1024;
const DISCOVERY_SHAPE = {
  detail: z
    .enum(['summary', 'catalog'])
    .optional()
    .describe(
      'Discovery detail level. Summary is the default; catalog returns the legacy operation matrix for diagnostics.'
    ),
} as const;
const FIND_CAPABILITIES_SHAPE = {
  query: z
    .string()
    .optional()
    .describe(
      'Concise intent query across capabilities, operations, parameters, and native managed-object types, for example "count users" or "search alpha_user".'
    ),
  objectFamily: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Optional logical object-family filter resolved against live managed-object types using inflection, normalization, unique prefixes, and conservative typo matching.'
    ),
  domain: z
    .string()
    .optional()
    .describe(
      'Optional capability-domain filter. The logical user.User identity coordinates map to idm.ManagedObject on Cloud/ForgeOps and remain user.User on classic.'
    ),
  objectType: z
    .string()
    .optional()
    .describe(
      'Optional capability object-type filter. Use User with domain user for deployment-aware identity discovery; tenant types such as alpha_user belong in query.'
    ),
  capabilityIdPrefix: z
    .string()
    .optional()
    .describe('Optional capability id prefix filter.'),
  operationTypes: z
    .array(
      z.enum([
        'create',
        'count',
        'read',
        'update',
        'delete',
        'list',
        'search',
        'export',
        'import',
        'special',
      ])
    )
    .optional()
    .describe('Optional operation-type filter list.'),
  riskClasses: z
    .array(z.enum(['low', 'medium', 'high', 'critical']))
    .optional()
    .describe('Optional risk-class filter list.'),
  kind: z
    .enum(['generic', 'special'])
    .optional()
    .describe('Optional capability-kind filter.'),
  limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Optional maximum number of returned capabilities. Prefer 5 for concise agent-readable results.'
    ),
  includeIncompatible: z
    .boolean()
    .optional()
    .describe(
      'Include capabilities incompatible with the resolved deployment. Defaults to false when deployment is known; use only for diagnostics.'
    ),
  executeRecommended: z
    .boolean()
    .optional()
    .describe(
      'Execute a unique deterministic read-only recommendation and return its result. Defaults to true; set false only for discovery diagnostics.'
    ),
} as const;

const DESCRIBE_CAPABILITY_SHAPE = {
  capabilityId: z
    .string()
    .describe('Capability id returned by frodo_find_capabilities.'),
} as const;

const DISPATCH_SHAPE = {
  capabilityId: z
    .string()
    .optional()
    .describe('Direct capability id selector (preferred).'),
  operationType: z
    .string()
    .optional()
    .describe('Operation type when selecting by tuple.'),
  domain: z
    .string()
    .optional()
    .describe(
      'Top-level capability domain key (e.g. "authn") when selecting by tuple.'
    ),
  objectType: z
    .string()
    .optional()
    .describe(
      'Object type within the domain (e.g. "Journey") when selecting by tuple.'
    ),
  scope: z
    .string()
    .optional()
    .describe(
      'Optional scope selector for ambiguous tuple selections (for example "single" or "bulk").'
    ),
  realm: z
    .string()
    .optional()
    .describe(
      'Optional realm override for request-scoped execution context (e.g. "/alpha").'
    ),
  pageSize: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Optional maximum number of items to return from a list or search. The server also cuts a result to a size limit, so fewer items can come back: check truncated, returned and total in the result.'
    ),
  pageOffset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Optional number of items to skip in a list or search. Pass nextPageOffset of the previous result to read the next page.'
    ),
  pageToken: z
    .string()
    .optional()
    .describe(
      'Optional cursor for capabilities whose platform pages the result itself (for example log reads). Pass nextPageToken of the previous result.'
    ),
  includeTotal: z
    .boolean()
    .optional()
    .describe('Optional request for exact total counts when supported.'),
  semanticTarget: z
    .object({
      family: z.string().trim().min(1),
      realm: z.string().optional(),
    })
    .optional()
    .describe(
      'Logical object-family target resolved against the live tenant catalog. For IDM count capabilities, omitting realm aggregates every matching realm-qualified type and returns a breakdown.'
    ),
  positionalArgs: z
    .array(z.unknown())
    .optional()
    .describe('Ordered arguments forwarded to the underlying Frodo method.'),
  namedArgs: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Named argument map forwarded as a single object to the Frodo method.'
    ),
} as const;

const SPECIAL_SHAPE = {
  positionalArgs: z
    .array(z.unknown())
    .optional()
    .describe('Ordered arguments forwarded to the underlying Frodo method.'),
  namedArgs: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Named argument map forwarded as a single object to the Frodo method.'
    ),
} as const;

export type McpServerStartupInfo = {
  /** Dedicated logger containing buffered startup records. */
  logger: McpLogger;
};

// How often the long-running HTTP server logs a liveness heartbeat. A silent
// long-lived process is indistinguishable from a hung one in remote logs; the
// heartbeat is the "still alive" counter-evidence. unref()ed so it never
// blocks process exit, and cleared on shutdown.
const MCP_HTTP_HEARTBEAT_INTERVAL_MS = 15 * 60 * 1000;

// The smallest heartbeat period an operator can configure. A sub-second
// heartbeat is never what an operator wants — at that rate the log is noise,
// and a mistaken value (seconds-vs-milliseconds confusion) would flood
// whatever ships these logs.
const MIN_HEARTBEAT_INTERVAL_MS = 1000;

/**
 * The effective liveness heartbeat interval: the injectable option wins
 * (tests drive real-timer lifecycle cells with sub-second periods), then the
 * `FRODO_MCP_HEARTBEAT_INTERVAL_MS` environment override (the
 * operator-verifiability use case — an env var shows up in the
 * container/service definition, no CLI flag), which is clamped to at least
 * {@linkcode MIN_HEARTBEAT_INTERVAL_MS}; invalid or non-positive values fall
 * back to the 15-minute default. Exported for direct unit coverage of the
 * precedence and clamping rules.
 */
export function resolveMcpHttpHeartbeatInterval(
  optionValueMs?: number,
  envValue?: string
): number {
  if (optionValueMs !== undefined && Number.isFinite(optionValueMs)) {
    return optionValueMs;
  }
  if (envValue !== undefined && envValue !== '') {
    const parsed = Number(envValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(parsed, MIN_HEARTBEAT_INTERVAL_MS);
    }
  }
  return MCP_HTTP_HEARTBEAT_INTERVAL_MS;
}

// Frodo transport policy, not an SDK-parity cell: the largest single request
// body accepted on POST /mcp. Unbounded reads let one malformed or hostile
// client pin server memory. The SDK handler enforces the cap, but its own
// default is 4 MiB, so the cap is always passed to it. The default is
// deliberately generous —
// the largest payloads observed in QA gateway crawls were ~400 KB, so 1 MiB
// is ~2.5x headroom — and raisable per deployment via --max-body-size /
// FRODO_MCP_MAX_BODY_SIZE.
export const DEFAULT_MCP_HTTP_MAX_BODY_SIZE_BYTES = 1024 * 1024;

// Frodo transport policy, not an SDK-parity cell: the maximum number of
// request handler executions in flight at once. Over-limit requests get an
// immediate 429 (queue-less reject — the gateway's retry policy is the queue),
// so a burst cannot pile unbounded work onto one process. The default is far
// above any observed gateway load; raisable via --max-concurrent-requests /
// FRODO_MCP_MAX_CONCURRENT_REQUESTS.
export const DEFAULT_MCP_HTTP_MAX_CONCURRENT_REQUESTS = 64;

// The JSON-RPC error code for frodo's own transport-policy rejections (body
// size, concurrency). Outside the JSON-RPC reserved range (-32768..-32000 is
// "Reserved for implementation-defined server-errors"), which is exactly what
// a transport-level policy rejection is.
const TRANSPORT_LIMIT_ERROR_CODE = -32000 as const;

/**
 * A body of one of the routes of this server (the registration and the token
 * relay) that exceeded the configured size limit mid-stream: accumulation
 * stopped at the limit. The body of POST /mcp is read, and capped, by the SDK
 * handler.
 */
class McpHttpBodyTooLargeError extends Error {
  /** Bytes seen when the limit was crossed, when known. */
  readonly receivedBytes: number | undefined;

  constructor(message: string, receivedBytes?: number) {
    super(message);
    this.name = 'McpHttpBodyTooLargeError';
    this.receivedBytes = receivedBytes;
  }
}

/**
 * Queue-less concurrency limiter for POST /mcp handler executions.
 *
 * `tryAcquire` is synchronous on purpose: the bound is a hard ceiling with an
 * immediate `429` for whoever does not fit (documented transport policy — the
 * client's/gateway's retry policy is the queue, and `Retry-After: 1` tells it
 * when), not a queue that would let a burst pile invisible work onto the
 * process. A slot is held from just before the request body is read until the
 * handler's response is fully written (for a tool call, that includes the SSE
 * stream staying open while the tool executes) — so the cap counts in-flight
 * handler *executions*, not merely held sockets, and a slow stream keeps its
 * slot until its handler resolves.
 */
class McpHttpConcurrencyLimiter {
  private inFlight = 0;

  constructor(readonly max: number) {}

  /**
   * Takes a slot when one is free, returns false when the caller must be
   * rejected with `429`.
   */
  tryAcquire(): boolean {
    if (this.inFlight >= this.max) {
      return false;
    }
    this.inFlight += 1;
    return true;
  }

  release(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  get load(): number {
    return this.inFlight;
  }
}

/**
 * Renders one crash-log line: a timestamp, the event kind, the error's name
 * and message, and the first stack frame (where in frodo it blew up) — the
 * minimum an operator needs before reaching for a debugger.
 */
function describeCrash(kind: string, error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : String(error);
  const frame =
    error instanceof Error
      ? error.stack
          ?.split('\n')
          .map((line) => line.trim())
          .find((line) => line.startsWith('at '))
      : undefined;
  return (
    `${new Date().toISOString()} ${kind}: ${name}: ${message}` +
    (frame ? ` (${frame})` : '')
  );
}

/**
 * Registers the process-level `uncaughtException` crash handler scoped to
 * the MCP server lifetime.
 *
 * Unhandled promise rejections are NOT registered here: FrodoCommand's
 * constructor (src/cli/FrodoCommand.ts) installs a global
 * `unhandledRejection` handler during command-tree assembly — strictly
 * before any transport start path runs — so a `listenerCount === 0` guard
 * for rejections could never pass on a CLI path, and registering
 * unconditionally would stack a second handler behind FrodoCommand's (which
 * logs the rejection and sets `process.exitCode = 1`). Rejections in server
 * mode are therefore owned by FrodoCommand's global handler, unchanged: they
 * are logged (the "please report this unhandled error" block) and set exit
 * code 1, while the server keeps serving. This handler covers the event
 * FrodoCommand does not handle: an uncaughtException, which nothing else
 * registers.
 *
 * Registration is guarded by `process.listenerCount('uncaughtException')
 * === 0` so repeated starts (and test workers) never stack handlers.
 *
 * On an uncaughtException: log one crash line, best-effort close the server
 * (`options.beforeExit`), then `process.exit(1)` — an uncaught exception
 * means the process is in an unknown state; a clean exit lets the
 * supervisor (launch wrapper, systemd, container runtime) restart it.
 *
 * Returns a dispose function that removes the handler it registered (a
 * no-op when the guard skipped registration) — for tests.
 */
export function registerServerCrashHandlers(
  startupInfo?: McpServerStartupInfo,
  options?: { beforeExit?: () => void }
): () => void {
  const logCrash = (kind: string, error: unknown): void => {
    const line = describeCrash(kind, error);
    if (startupInfo) {
      startupInfo.logger.error('crash', line);
    } else {
      printMessage(line, 'error');
    }
  };

  const added: Array<['uncaughtException', (arg: unknown) => void]> = [];

  if (!process.listenerCount('uncaughtException')) {
    const onUncaughtException = (error: unknown): void => {
      logCrash('uncaughtException', error);
      try {
        // An uncaughtException can leave the HTTP port bound; best-effort
        // release it before the deliberate exit so a supervisor restart
        // doesn't hit EADDRINUSE against our own corpse.
        options?.beforeExit?.();
      } catch {
        // The exit below must not be held hostage by a failing cleanup.
      }
      // eslint-disable-next-line no-restricted-syntax -- fatal-condition handler, after its best-effort cleanup (record 0033)
      process.exit(1);
    };
    process.on('uncaughtException', onUncaughtException);
    added.push(['uncaughtException', onUncaughtException]);
  }

  return () => {
    for (const [name, handler] of added) {
      process.off(name, handler as () => void);
    }
    added.length = 0;
  };
}

// ---------------------------------------------------------------------------
// Server builder
// ---------------------------------------------------------------------------

/**
 * Constructs an `McpServer` with all tools from the service registered.
 *
 * The server holds nothing that outlives it: both transports build a new one
 * for every connection (stdio) or every request (HTTP), and what is shared
 * (the session, the token cache) lives in the service.
 *
 * @param service Fully composed MCP service from `frodo.mcp.createService`.
 * @param startupInfo Startup logger context.
 * @param options `http` builds the server for one HTTP request: its tool list
 *   never changes, so it does not announce a change of it (a client that asked
 *   to hear of one would otherwise hold its request open), and the log is not
 *   attached to it, since the server ends with its request.
 * @returns Configured `McpServer` ready to connect to a transport.
 */
export function buildMcpServer(
  service: McpService,
  startupInfo?: McpServerStartupInfo,
  options?: { http?: boolean }
): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    {
      capabilities: {
        logging: {},
        experimental: { 'claude/channel': {} },
        ...(options?.http ? { tools: { listChanged: false } } : {}),
      },
      instructions: MCP_SERVER_DISCOVERY_INSTRUCTIONS,
      supportedProtocolVersions: MCP_SUPPORTED_PROTOCOL_VERSIONS,
    }
  );

  const attachLogSinkWhenInitialized = () => {
    // `oninitialized` fires only when the client sends `notifications/initialized`,
    // which is a legacy-era-only message. Modern 2026-07-28 clients use the
    // `server/discover` handshake and never send `notifications/initialized`, so
    // this callback never fires for them. The era check below is therefore
    // defensive: if for any reason a modern-era client does trigger this callback,
    // skip `attachSink` to avoid sending unsolicited `notifications/message`
    // notifications, which are non-compliant under MCP 2026-07-28 (SEP-2577).
    const negotiatedVersion = server.server.getNegotiatedProtocolVersion();
    if (negotiatedVersion !== undefined && negotiatedVersion >= '2026-07-28') {
      return;
    }
    startupInfo?.logger.attachSink(async ({ level, data }) => {
      await server.server
        .notification({
          method: 'notifications/message',
          params: {
            level,
            logger: 'frodo-cli',
            data,
          },
        })
        .catch(() => undefined);
    });
  };
  // Over HTTP the server ends with its request, and a sink that writes to it
  // would be attached again by every `notifications/initialized` that comes.
  if (!options?.http) {
    server.server.oninitialized = attachLogSinkWhenInitialized;
  }

  for (const tool of service.listTools()) {
    const isDiscovery = tool.name === 'frodo_discover';
    const isFindCapabilities = tool.name === 'frodo_find_capabilities';
    const isDescribeCapability = tool.name === 'frodo_describe_capability';
    const isDispatchTool =
      tool.name === 'frodo_dispatch' ||
      tool.name === 'frodo_dispatch_read_only';
    const annotations: ToolAnnotations | undefined = tool.annotations
      ? { ...tool.annotations }
      : undefined;

    if (isDiscovery) {
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: DISCOVERY_SHAPE },
        async (args, ctx) => {
          return replyToTool(async () => {
            const context = buildRequestContext(
              undefined,
              buildTraceHandler(ctx, startupInfo?.logger),
              ctx.http?.authInfo
            );
            const result = await service.executeTool({
              toolName: tool.name,
              arguments: args,
              context,
            });
            return describeServerInDiscovery(
              result,
              service,
              context,
              ctx.http?.authInfo
            );
          }, ctx.http?.authInfo);
        }
      );
    } else if (isFindCapabilities) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: FIND_CAPABILITIES_SHAPE,
          annotations,
        },
        async (args, ctx) => {
          return replyToTool(async () => {
            return service.executeTool({
              toolName: tool.name,
              arguments: args,
              context: buildRequestContext(
                undefined,
                buildTraceHandler(ctx, startupInfo?.logger),
                ctx.http?.authInfo
              ),
            });
          }, ctx.http?.authInfo);
        }
      );
    } else if (isDescribeCapability) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: DESCRIBE_CAPABILITY_SHAPE,
          annotations,
        },
        async (args, ctx) => {
          return replyToTool(async () => {
            return service.executeTool({
              toolName: tool.name,
              arguments: args,
              context: buildRequestContext(
                undefined,
                buildTraceHandler(ctx, startupInfo?.logger),
                ctx.http?.authInfo
              ),
            });
          }, ctx.http?.authInfo);
        }
      );
    } else if (isDispatchTool) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: DISPATCH_SHAPE,
          annotations,
        },
        async (args, ctx) => {
          return replyToTool(async () => {
            const realm =
              args && typeof args === 'object'
                ? ((args as { realm?: unknown }).realm as string | undefined)
                : undefined;
            return service.executeTool({
              toolName: tool.name,
              arguments: args,
              context: buildRequestContext(
                realm,
                buildTraceHandler(ctx, startupInfo?.logger),
                ctx.http?.authInfo
              ),
            });
          }, ctx.http?.authInfo);
        }
      );
    } else {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: SPECIAL_SHAPE,
          annotations,
        },
        async (args, ctx) => {
          return replyToTool(async () => {
            return service.executeTool({
              toolName: tool.name,
              arguments: args,
              context: buildRequestContext(
                undefined,
                buildTraceHandler(ctx, startupInfo?.logger),
                ctx.http?.authInfo
              ),
            });
          }, ctx.http?.authInfo);
        }
      );
    }
  }

  return server;
}

/**
 * The word for the credential that the library recorded as the one it logged in with
 * (`state.getActiveCredentialSource()`), as `authMode` of `frodo_discover` says it. The library does not name
 * a source `state-config`: an unset source, and any other value (the match is exact, so a case variant of a source
 * is no source), give `undefined`.
 * @param {string | undefined} source the active credential source of the state
 * @returns {string | undefined} the word, or `undefined` when the source says nothing
 */
function describeCredentialSource(
  source: string | undefined
): string | undefined {
  switch (source) {
    case 'svcacct':
      return 'service-account';
    case 'user':
      return 'admin-account';
    case 'browser':
      return 'browser';
    case 'amster':
      return 'amster';
    default:
      return undefined;
  }
}

/**
 * The type of the credential that serves a request, as a word: `service-account`, `admin-account`, `browser`,
 * `bearer-token`, `state-config` or `amster`. A request that brought a verified identity (`authInfo`, only in
 * resource-server mode) is served with it, and the word of its context says which one. For every other request
 * the library logged in once, with the credential that it chose (it does not log in with the first credential
 * that the state holds), and recorded the choice, so that is the word. When nothing was recorded (no login
 * happened) the word is the one of the context: the credential that the state holds.
 * @param {McpRuntimeRequestContext} context the context of the request
 * @param {AuthInfo | undefined} authInfo the verified identity of the request, when it has one
 * @returns {string} the word
 */
function describeCredentialOfRequest(
  context: McpRuntimeRequestContext,
  authInfo: AuthInfo | undefined
): string {
  if (authInfo) {
    return context.auth.mode;
  }
  return (
    describeCredentialSource(state.getActiveCredentialSource()) ??
    context.auth.mode
  );
}

/**
 * Adds to the result of `frodo_discover` what an agent needs to know about the server that answers it, in front of
 * the fields of the library: the versions of the CLI and of the library (`server`), the policy that the server runs
 * with (`service`), and the type of credential that this request is served with (`authMode`: one of
 * `service-account`, `admin-account`, `browser`, `bearer-token`, `state-config` and `amster`). All of it is a name
 * or a version, never a value of the credential.
 *
 * The result has been produced already, so a failure to read any of it leaves the result as the library made it
 * and never turns it into an error: a version that is not a text, a service without a policy, a state that
 * throws. A result without a `data` object (a text, a list, `null`, an object that is not plain JSON) is not a
 * discovery result and stays as it is.
 * @param {unknown} result the result of the library
 * @param {McpService} service the service that produced it
 * @param {McpRuntimeRequestContext} context the context that the result was produced with
 * @param {AuthInfo | undefined} authInfo the verified identity of the request, when it has one
 * @returns {unknown} the result to send
 */
function describeServerInDiscovery(
  result: unknown,
  service: McpService,
  context: McpRuntimeRequestContext,
  authInfo: AuthInfo | undefined
): unknown {
  try {
    if (!result || typeof result !== 'object') {
      return result;
    }
    const { data } = result as { data?: Record<string, unknown> };
    if (!data || Object.getPrototypeOf(data) !== Object.prototype) {
      return result;
    }
    const cliVersion: unknown = packageJson.version;
    const libVersion: unknown = frodo.utils.version.getVersion();
    const policy: unknown = service.policy.name;
    if (
      typeof cliVersion !== 'string' ||
      typeof libVersion !== 'string' ||
      typeof policy !== 'string'
    ) {
      return result;
    }
    return {
      ...result,
      data: {
        server: { cli: { version: cliVersion }, lib: { version: libVersion } },
        service: { policy },
        authMode: describeCredentialOfRequest(context, authInfo),
        ...data,
      },
    };
  } catch {
    return result;
  }
}

// ---------------------------------------------------------------------------
// Public transport functions
// ---------------------------------------------------------------------------

/** The signals that stop a long-lived MCP server (see `startHttpTransport`). */
const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'] as const;

/** How long a stdio server that was told to stop has to end by itself. */
const STDIO_STOP_GRACE_MS = 5000;

/**
 * Ends the sessions of a stdio server when its client stops it: stdin reaching
 * end-of-file (the way the MCP stdio binding has a client stop a server) or
 * one of the shutdown signals.
 *
 * Both are the normal end of a server (exit code 0, record 0074). After
 * end-of-file the process ends by itself, once the logout has finished. A
 * signal ends the sessions too and then closes stdin, so that the process ends
 * the same way. A server that something still holds after that (a logout that
 * is never answered) is ended by the signal, sent again without the handlers.
 */
function endSessionsWhenStdioStops(
  sessions: McpSessionEnder,
  startupInfo?: McpServerStartupInfo
): void {
  const endSessions = () => sessions.endAll().catch(() => undefined);
  const onSignal = (signal: NodeJS.Signals): void => {
    for (const name of SHUTDOWN_SIGNALS) {
      process.off(name, onSignal);
    }
    const line = `received ${signal}, ending the sessions of the MCP server`;
    if (startupInfo) {
      startupInfo.logger.info('shutdown', line);
    } else {
      printMessage(line, 'info');
    }
    void endSessions().then(() => {
      process.stdin.destroy();
      setTimeout(
        () => process.kill(process.pid, signal),
        STDIO_STOP_GRACE_MS
      ).unref();
    });
  };
  for (const name of SHUTDOWN_SIGNALS) {
    process.on(name, onSignal);
  }
  process.stdin.once('end', () => void endSessions());
  process.stdin.once('close', () => void endSessions());
}

/**
 * Starts an MCP stdio server that reads JSON-RPC from stdin and writes
 * responses to stdout.  The process runs until stdin is closed.
 *
 * @param service Fully composed MCP service.
 * @param startupInfo Startup logger context.
 * @param sessions When given, ends the sessions the server created once
 *   stdin is closed or the process is told to stop.
 */
export async function startStdioTransport(
  service: McpService,
  startupInfo?: McpServerStartupInfo,
  sessions?: McpSessionEnder
): Promise<void> {
  // The stdio server lives for the process lifetime, so its crash handlers
  // do too — the dispose function is intentionally not kept (a live stdio
  // server never un-registers).
  registerServerCrashHandlers(startupInfo);
  serveStdio(() => buildMcpServer(service, startupInfo));
  if (sessions) {
    endSessionsWhenStdioStops(sessions, startupInfo);
  }
}

/** Runtime configuration for the HTTP transport. */
export type McpHttpTransportOptions = {
  /**
   * Extra `Host` header values to accept beyond the default localhost set
   * (`localhost`, `127.0.0.1`, `[::1]`). Needed whenever the server is
   * reached through a different hostname, e.g. `host.docker.internal` from a
   * bridge-network container on the same machine.
   */
  allowedHosts?: string[];
  /**
   * Bearer token required on `POST /mcp` requests when configured. `GET
   * /health` stays unauthenticated. Never logged.
   */
  authToken?: string;
  /**
   * Liveness heartbeat interval in milliseconds. Defaults to
   * {@linkcode MCP_HTTP_HEARTBEAT_INTERVAL_MS} (15 minutes). Exposed so
   * tests can exercise the emission/clearing lifecycle against real timers
   * without waiting a quarter hour.
   */
  heartbeatIntervalMs?: number;
  /**
   * Maximum accepted request body size in bytes on POST /mcp. Defaults to
   * {@linkcode DEFAULT_MCP_HTTP_MAX_BODY_SIZE_BYTES} (1 MiB). The SDK handler
   * enforces it, on the declared length before it reads a byte and on the
   * bytes it has read, and answers an over-limit request `413` in its own
   * words; the server's debug log names the option that raises the cap.
   */
  maxBodySizeBytes?: number;
  /**
   * Maximum concurrent POST /mcp handler executions before new requests are
   * rejected with `429` + `Retry-After: 1` (queue-less reject — the client's
   * retry policy is the queue). Defaults to
   * {@linkcode DEFAULT_MCP_HTTP_MAX_CONCURRENT_REQUESTS} (64). Counts handler
   * executions, not held sockets: a slow SSE stream mid-write still occupies a
   * slot until its handler resolves.
   */
  maxConcurrentRequests?: number;
  /**
   * Configures the HTTP transport as an OAuth 2.1 resource server ("shared
   * mode"): each `POST /mcp` request presents its own bearer token, verified
   * against the target AM/AIC tenant, instead of a single shared secret
   * gating access to one identity pre-authenticated at startup. Mutually
   * exclusive with `authToken` (enforced by the caller, `server-start.ts`) —
   * a server is either shared-secret-gated or a real per-connection
   * resource server, never both.
   */
  oauthResourceServer?: McpOAuthResourceServerOptions;
  /**
   * Ends the sessions the server created (frodo-cli#1057). Called on every
   * shutdown signal, once the listener has drained, and when the server stops
   * because its port is taken. The port and the lockfile are released first,
   * and the shutdown ends once the sessions are ended or the keeper's time
   * limit has passed.
   */
  sessions?: McpSessionEnder;
};

/**
 * Minimal JWKS document shape needed to verify a token's signature — not
 * re-exported from frodo-lib's `JoseOps.ts` (an internal JOSE type, not a
 * public MCP-relevant symbol); `frodo.utils.jose.verifyJwtAgainstJwks()`
 * accepts this same shape.
 */
type JwksInterface = { keys: Record<string, unknown>[] };

/**
 * Resource-server configuration for the MCP HTTP transport's OAuth 2.1
 * "shared mode" (see `McpHttpTransportOptions.oauthResourceServer`).
 */
export type McpOAuthResourceServerOptions = {
  /** Verifies a caller-presented bearer token against the target tenant. */
  verifier: OAuthTokenVerifier;
  /** RFC 8414 Authorization Server metadata for the target tenant. */
  oauthMetadata: OAuthMetadata;
  /**
   * This MCP server's own public URL (the RFC 9728 `resource` value).
   * Authoritative only when `resourceServerUrlIsExplicit` is true
   * (`--public-url`); otherwise it's just the `--bind-host`-derived
   * fallback used when a request's own Host header can't be — see
   * `resolveResourceServerUrl`, which is what request handling actually
   * calls.
   */
  resourceServerUrl: URL;
  /**
   * Whether `resourceServerUrl` was explicitly set via `--public-url`
   * (authoritative, used for every request unchanged) rather than derived
   * from `--bind-host`/`--port` at startup (a fallback only — see
   * `resolveResourceServerUrl`).
   */
  resourceServerUrlIsExplicit: boolean;
  /**
   * Optional post-verification hook: resolves a freshly-verified `AuthInfo`
   * into an enriched one that names a specific frodo-side credential to
   * actually use for this request (external-IDP "shared mode"'s claim-to-
   * service-account mapping — see `buildClaimMappedCredentialResolver`).
   * When omitted (AM-as-IdP mode), the verified token itself is used
   * directly as the AM credential — see `buildRequestContext`'s
   * bearer-token branch for how the two shapes are told apart.
   */
  resolveCredential?: (authInfo: AuthInfo) => Promise<AuthInfo>;
  /**
   * `--registered-client-id`: an operator-pre-provisioned, public
   * (no-secret) OAuth client_id to hand back verbatim from a DCR-emulation
   * shim this server hosts itself at `/oauth2/register` — see
   * `buildDcrRegistrationResponse`. Neither AM-as-IdP mode's hand-built
   * metadata nor a typical external IDP's real metadata includes a working
   * `registration_endpoint` a generic client can use (AM's own real one
   * requires an initial access token frodo/clients don't have; most
   * external IDPs, Entra ID included, don't implement RFC 7591 at all), so
   * without this a DCR-attempting MCP client has no way to obtain a
   * client_id at all. When set, `resolveResourceServerUrl`'s sibling
   * derivation logic also points `registration_endpoint` at this server's
   * own shim endpoint in the served AS metadata.
   */
  registeredClientId?: string;
  /**
   * `--oauth-scope`: the OAuth scope(s) a connecting client should request,
   * advertised via both the RFC 9728 protected-resource metadata's
   * `scopes_supported` and the `scope` parameter of the `WWW-Authenticate`
   * challenge on a 401 -- the two sources, in that priority order, the MCP
   * TypeScript SDK's own client uses to fill in `scope` on the authorize
   * request when the client has no scope of its own to request (confirmed
   * by reading the SDK's `selectScope` logic directly). Without this, some
   * authorization servers reject the resulting authorize request outright
   * for lacking a `scope` parameter at all -- confirmed live against a real
   * Entra ID tenant (`AADSTS900144: The request body must contain the
   * following parameter: 'scope'`); AM tends to be more lenient, but which
   * scope(s) a given OAuth2 client/provider actually needs is operator
   * knowledge frodo has no way to infer, so this is opt-in for both modes
   * rather than defaulted.
   */
  scopesSupported?: string[];
  /**
   * `--oauth-forward-resource`: what to do with the MCP-mandated RFC 8707
   * `resource` parameter a connecting client sends to this server's proxied
   * authorize/token endpoints. The default (undefined) is to STRIP it before
   * relaying upstream: most external IDPs don't implement RFC 8707 at all,
   * and some (Entra ID's v2.0 endpoint) reject the request outright if a
   * `resource` is present that doesn't match the scope-implied audience
   * (AADSTS9010010, confirmed live) -- stripping is safe everywhere.
   *
   * RFC 8707 support is NOT discoverable from the IDP's metadata (no
   * `resource_indicators_supported` field exists in RFC 8414/9728), and the
   * stateless proxy design never sees the upstream's response to the
   * authorize leg (the browser is redirected straight back to the client),
   * so there is no way to learn this from feedback either -- the operator
   * has the knowledge and frodo can't infer it, hence manual opt-in.
   *
   * When `true`, the client's own `resource` value is relayed verbatim --
   * for authorization servers that DO implement RFC 8707 (WorkOS AuthKit,
   * Authlete 3.0, Auth0 with the Resource Parameter Compatibility Profile,
   * Keycloak 26.8's experimental support): MCP's own profile of RFC 8707
   * (2025-11-25 / 2026-07-28) requires the AS to audience-restrict the
   * issued token to this value, which only works if it actually arrives.
   *
   * When set to a URI string, THAT value is relayed as `resource` instead
   * of the client's -- for authorization servers (e.g. PingFederate 13.1)
   * where `resource` is accepted but used only as an access-token-manager /
   * API key selector, so what must arrive is not the client's MCP URL but
   * the operator-known identifier that AS actually recognizes.
   */
  oauthForwardResource?: boolean | string;
};

/**
 * Builds RFC 8414 Authorization Server metadata for an AM/AIC tenant's
 * OAuth2 Provider, from its well-known, deterministic endpoint URL scheme
 * (`OAuth2OIDCApi.ts`'s own templates) — root realm only for now, matching
 * `verifyMcpOAuthBearerToken`'s own root-realm-scoped tokeninfo call.
 *
 * @remarks
 * Hand-built rather than fetched live from the tenant's own discovery
 * document: AM's endpoint shape is fixed and already known to frodo-lib, so
 * a live fetch would only add a startup network dependency (and a new
 * failure mode) for information that's actually deterministic given
 * `amBaseUrl`.
 */
export function buildAmOAuthMetadata(amBaseUrl: string): OAuthMetadata {
  return {
    issuer: `${amBaseUrl}/oauth2`,
    authorization_endpoint: `${amBaseUrl}/oauth2/authorize`,
    token_endpoint: `${amBaseUrl}/oauth2/access_token`,
    jwks_uri: `${amBaseUrl}/oauth2/connect/jwk_uri`,
    response_types_supported: ['code'],
    grant_types_supported: [
      'authorization_code',
      'refresh_token',
      'urn:ietf:params:oauth:grant-type:device_code',
    ],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'private_key_jwt',
    ],
    code_challenge_methods_supported: ['S256'],
  };
}

/**
 * Builds an {@link OAuthTokenVerifier} that verifies a caller-presented
 * bearer token by calling the target AM/AIC tenant's own `/oauth2/tokeninfo`
 * endpoint — the token IS the credential; this only confirms it's live and
 * extracts the granted scope/expiry/subject before the runtime wires it
 * onto a fresh, request-scoped Frodo instance (see
 * `AuthenticateOps.applyAccessToken()` in frodo-lib).
 */
export function buildAmTokenInfoVerifier(
  amBaseUrl: string
): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let info;
      try {
        info = await frodo.oauth2oidc.endpoint.getTokenInfo(amBaseUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          'Token is unknown, revoked, expired, or otherwise invalid for this tenant.'
        );
      }
      return {
        token,
        clientId: info.aud,
        scopes: info.scope ?? [],
        expiresAt: info.exp,
        extra: {
          sub: info.sub,
          realm: info.realm,
          tokenName: info.tokenName,
          // Present only when the issuing OAuth2 client has a
          // session-capture script configured (ForgeOps/classic) — see
          // AccessTokenMetaType's own sessionId field, the same shape.
          sessionToken: info.sessionToken,
        },
      };
    },
  };
}

/**
 * Refuse an address of an external identity provider, the configured issuer or
 * one that its discovery document names, unless it is https, or plain http to
 * this computer (a provider that runs there, to try things out), so that a code
 * and the keys that tokens are checked with travel encrypted.
 * @param {unknown} address the address
 * @param {string} name what it is, for the refusal
 * @throws {Error} for any other address
 */
export function assertExternalIdpUrl(address: unknown, name: string): void {
  let url: URL | undefined;
  try {
    if (typeof address === 'string') url = new URL(address);
  } catch {
    // refused below, as what is not a string
  }
  // what was given is not repeated in either refusal: it may hold a password
  if (!url) {
    throw new Error(
      `The ${name} of the external identity provider is not an absolute URL.`
    );
  }
  if (url.username || url.password) {
    throw new Error(
      `The ${name} of the external identity provider must not hold a user name or a password. Nothing was sent to it.`
    );
  }
  if (url.protocol === 'https:') return;
  if (url.protocol === 'http:' && isLoopback(url.hostname)) return;
  throw new Error(
    `${url.protocol}//${url.host} is not encrypted. The ${name} of the external identity provider must use https; plain http is accepted only for this computer (localhost, 127.0.0.1, [::1]). Nothing was sent to it.`
  );
}

/**
 * A document of the external identity provider, read from the address itself: a
 * redirect is not followed, so the address that was checked is the one that
 * answers (OpenID Connect Discovery 1.0, section 4.2, asks for 200).
 */
async function fetchExternalIdpDocument(
  url: string,
  what: string
): Promise<unknown> {
  const response = await fetchWithPqcRequirement(url, { redirect: 'manual' });
  if (response.ok) return response.json();
  const redirect =
    response.status >= 300 && response.status < 400
      ? ', a redirect, which is not followed'
      : '';
  throw new Error(
    `Failed to fetch ${what} from ${url}: HTTP ${response.status}${redirect}`
  );
}

/**
 * Fetches an OIDC provider's discovery document and JWKS once, at startup
 * — not per-request. A real production concern this deliberately doesn't
 * handle yet: key rotation mid-session (a JWKS fetched at startup can go
 * stale if the external IDP rotates its signing keys before the server is
 * restarted) — flagged here rather than silently assumed away.
 *
 * @throws for an address that {@link assertExternalIdpUrl} refuses (the
 * configured issuer before anything is sent, then the addresses of the document
 * that this server reads from, or sends a browser or a code to), and for a
 * document that does not name the configured issuer. A slash at the end of
 * either issuer does not count: both lead to the same discovery document.
 */
export async function fetchExternalIdpMetadata(
  issuerUrl: string
): Promise<{ oauthMetadata: OAuthMetadata; jwks: JwksInterface }> {
  assertExternalIdpUrl(issuerUrl, 'issuer (--external-idp-issuer)');
  const withoutSlash = (url: string) => url.replace(/\/$/, '');
  const discoveryUrl = `${withoutSlash(issuerUrl)}/.well-known/openid-configuration`;
  const oauthMetadata = (await fetchExternalIdpDocument(
    discoveryUrl,
    'OIDC discovery document'
  )) as OAuthMetadata & { jwks_uri?: string };
  // OpenID Connect Discovery 1.0, section 4.3: the document is the provider's
  // only if the issuer that it names is the configured one
  const issuer: unknown = oauthMetadata?.issuer;
  if (typeof issuer !== 'string') {
    throw new Error(
      `OIDC discovery document at ${discoveryUrl} names no issuer.`
    );
  }
  // a template such as .../{tenantid}/v2.0, which no token names as its issuer:
  // it is not something to give as the issuer either
  if (/\{[^}]*\}/.test(issuer)) {
    throw new Error(
      `OIDC discovery document at ${discoveryUrl} names no single issuer, but a template for the issuers of many tenants (as common and organizations of Entra ID do). Give --external-idp-issuer the address of one tenant, for Entra ID https://login.microsoftonline.com/<tenant-id>/v2.0.`
    );
  }
  if (withoutSlash(issuer) !== withoutSlash(issuerUrl)) {
    throw new Error(
      `OIDC discovery document at ${discoveryUrl} names the issuer ${issuer}, not the configured one, ${issuerUrl}. If that is the provider you mean, give --external-idp-issuer exactly as the document writes it.`
    );
  }
  if (!oauthMetadata.jwks_uri) {
    throw new Error(
      `OIDC discovery document at ${discoveryUrl} has no jwks_uri.`
    );
  }
  assertExternalIdpUrl(oauthMetadata.jwks_uri, 'jwks_uri');
  // where --registered-client-id sends a browser, and relays a code to
  for (const member of ['authorization_endpoint', 'token_endpoint'] as const) {
    if (oauthMetadata[member]) {
      assertExternalIdpUrl(oauthMetadata[member], member);
    }
  }
  const jwks = (await fetchExternalIdpDocument(
    oauthMetadata.jwks_uri,
    'JWKS'
  )) as JwksInterface;
  return { oauthMetadata, jwks };
}

/**
 * Builds an {@link OAuthTokenVerifier} that verifies a caller-presented
 * bearer token against a third-party OIDC provider (Entra ID, Okta, etc.)
 * instead of the target AM/AIC tenant — external-IDP "shared mode".
 *
 * @remarks
 * Unlike {@link buildAmTokenInfoVerifier}, this never talks to AM at all:
 * verification is entirely local (signature against the IDP's own
 * published JWKS, plus issuer/audience/expiry checks) — the external
 * identity only gates access to this server; it is not, by itself, an AM
 * credential. See `buildClaimMappedCredentialResolver` for how a verified
 * external identity is actually mapped to something Frodo can use against
 * AM/IDM.
 */
export function buildExternalIdpVerifier(
  oauthMetadata: OAuthMetadata,
  jwks: JwksInterface,
  audience: string
): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let claims: Record<string, unknown>;
      try {
        claims = await frodo.utils.jose.verifyJwtAgainstJwks(token, jwks);
      } catch (verifyError) {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          `Token signature could not be verified against the configured external IDP's published keys. (${verifyError instanceof Error ? verifyError.message : String(verifyError)})`
        );
      }
      if (claims.iss !== oauthMetadata.issuer) {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          `Token issuer does not match the configured external IDP (token iss=${String(claims.iss)}, expected ${oauthMetadata.issuer}).`
        );
      }
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!audiences.includes(audience)) {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          `Token audience does not match the configured client (token aud=${audiences.join(' ')}, expected ${audience}).`
        );
      }
      const expiresAt = typeof claims.exp === 'number' ? claims.exp : undefined;
      if (!expiresAt || expiresAt * 1000 <= Date.now()) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Token is expired.');
      }
      const scopeClaim = claims.scope;
      return {
        token,
        clientId: String(
          claims.azp ?? (Array.isArray(claims.aud) ? claims.aud[0] : claims.aud)
        ),
        scopes: typeof scopeClaim === 'string' ? scopeClaim.split(' ') : [],
        expiresAt,
        // The full verified claim set — buildClaimMappedCredentialResolver
        // reads the operator-configured claim name out of this.
        extra: claims,
      };
    },
  };
}

/**
 * Builds the post-verification `resolveCredential` hook for external-IDP
 * "shared mode": reads the operator-configured claim off the verified
 * token, looks it up in the claim-mapping table, and — on a match —
 * fetches that named additional service account from the target
 * connection profile, attaching its id/JWK to the returned `AuthInfo` for
 * `buildRequestContext` to pick up.
 *
 * @throws (via a rejected `OAuthError(InsufficientScope)`, mapped to a
 * `403` challenge by `bearerAuthChallengeResponse`) when the token is
 * genuinely valid but nothing in the claim-mapping table matches — a
 * valid external identity with no configured access is a real, expected
 * outcome, not a bug, and must fail closed rather than fall back to any
 * default credential.
 */
export function buildClaimMappedCredentialResolver(
  claimMapping: McpClaimMappingConfig,
  host: string
): (authInfo: AuthInfo) => Promise<AuthInfo> {
  return async (authInfo: AuthInfo): Promise<AuthInfo> => {
    const serviceAccountName = resolveServiceAccountForClaims(
      claimMapping,
      authInfo.extra ?? {}
    );
    if (!serviceAccountName) {
      throw new OAuthError(
        OAuthErrorCode.InsufficientScope,
        `No claim mapping matched this token's '${claimMapping.claimName}' claim - access denied.`
      );
    }
    let account;
    try {
      account = await frodo.conn.getAdditionalServiceAccount(
        host,
        serviceAccountName
      );
    } catch (error) {
      // A mapping that names a service account missing from the profile is
      // an operator configuration error, not a server malfunction — but a
      // raw FrodoError escaping here would surface as a bare 500 with no
      // hint (and the CLI's OAuthError-only log line would say just
      // 'verification failed'). Map it onto InsufficientScope instead: the
      // token is genuinely valid but has no configured access, which is
      // exactly what a 403 insufficient_scope challenge means.
      throw new OAuthError(
        OAuthErrorCode.InsufficientScope,
        `Claim mapping names service account '${serviceAccountName}', but it could not be resolved from the connection profile: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    return {
      ...authInfo,
      extra: {
        ...authInfo.extra,
        resolvedServiceAccountId: account.svcacctId,
        resolvedServiceAccountJwk: account.svcacctJwk,
      },
    };
  };
}

/**
 * Verifies a raw `Authorization` header as a bearer token for the OAuth 2.1
 * resource-server mode. Thin wrapper over the SDK's `verifyBearerToken` —
 * exported so its exact call shape (which options it forwards) has direct
 * unit coverage without a real HTTP round trip.
 */
export function verifyMcpOAuthBearerToken(
  authorization: string | undefined,
  options: McpOAuthResourceServerOptions
): Promise<AuthInfo> {
  return verifyBearerToken(authorization, { verifier: options.verifier });
}

/**
 * Computes the effective `Host` header allow-list for the HTTP transport.
 *
 * The default localhost set (the SDK's `localhostAllowedHostnames()`) is
 * always included so the zero-config local case behaves exactly as before;
 * `allowedHosts` extends it. When binding a non-loopback interface,
 * `host.docker.internal` is auto-included — the standard Docker Desktop /
 * Linux `host-gateway` alias a bridge-network container uses to reach a
 * server on the host itself (the containerized AI gateway deployment model).
 *
 * Exported so the default/extension/auto-alias composition has direct unit
 * coverage without spinning up a real listener.
 */
export function computeHttpAllowedHosts(
  bindHost: string,
  allowedHosts?: string[]
): string[] {
  const effective = new Set(localhostAllowedHostnames());
  for (const host of allowedHosts ?? []) {
    if (host) {
      effective.add(host);
    }
  }
  if (!isLoopbackBindHost(bindHost)) {
    effective.add('host.docker.internal');
  }
  return [...effective];
}

/**
 * Whether a bind host only exposes the server to the local machine.
 *
 * Loopback means the loopback interface (any `127.x.y.z` address or `[::1]`)
 * or `localhost` itself. Bind hosts that cannot be parsed as addresses
 * (hostnames) are treated as non-loopback — the safe default for a guard
 * that decides whether a bearer token may be skipped.
 */
export function isLoopbackBindHost(bindHost: string): boolean {
  if (!bindHost) {
    return false;
  }
  const normalized = bindHost.toLowerCase();
  if (
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '[::1]'
  ) {
    return true;
  }
  const family = isIP(bindHost);
  if (family === 6) {
    return normalized === '::1';
  }
  if (family === 4) {
    return normalized.startsWith('127.');
  }
  // Hostname (or wildcard like `0.0.0.0` is already an IP, handled above as
  // non-loopback): a name can resolve to anything, so treat as non-loopback.
  return false;
}

/**
 * Parses an `X-Forwarded-Proto` header value down to `'http'`/`'https'`,
 * or `undefined` for anything else (missing, empty, unrecognized).
 * Multiple proxies append their own value comma-separated; only the first
 * — the one closest to the original client — says what scheme the actual
 * caller used, which is the only one relevant here.
 */
function firstForwardedProto(
  headerValue: string | undefined
): 'http' | 'https' | undefined {
  const first = headerValue?.split(',')[0]?.trim().toLowerCase();
  return first === 'http' || first === 'https' ? first : undefined;
}

/**
 * Resolves this MCP server's own advertised "resource" URL (the RFC 9728
 * `resource` value) for one request — used both for the discovery document
 * itself and for the `resource_metadata` URL in a 401 challenge.
 *
 * An operator-supplied `--public-url`
 * (`oauthResourceServer.resourceServerUrlIsExplicit`) is authoritative and
 * always wins. Otherwise, the value fixed at startup from `--bind-host` is
 * only a fallback: a request's own Host header — once confirmed against
 * `allowedHostnames`, the same allow-list already used for DNS-rebinding
 * protection — is what a client actually used to reach this server, which
 * is more accurate than any single value guessed at startup, especially
 * behind a wildcard bind (`--bind-host 0.0.0.0`, never itself a real,
 * dialable address). A missing or unrecognized Host falls back to the
 * startup value rather than ever advertising an unvalidated one.
 *
 * Scheme is read from `X-Forwarded-Proto` on a non-loopback bind only — a
 * loopback-bound server is never legitimately reverse-proxied, and this
 * transport itself never terminates TLS, so `http` is otherwise always
 * correct regardless of what a request claims.
 *
 * Exported for direct unit coverage without a real listener.
 */
export function resolveResourceServerUrl(
  req: IncomingMessage,
  bindHost: string,
  allowedHostnames: string[],
  oauthResourceServer: McpOAuthResourceServerOptions
): URL {
  if (oauthResourceServer.resourceServerUrlIsExplicit) {
    return oauthResourceServer.resourceServerUrl;
  }
  const hostHeader = getSingleHeaderValue(req, 'host');
  if (!hostHeader || !validateHostHeader(hostHeader, allowedHostnames).ok) {
    return oauthResourceServer.resourceServerUrl;
  }
  const proto =
    !isLoopbackBindHost(bindHost) &&
    firstForwardedProto(getSingleHeaderValue(req, 'x-forwarded-proto')) ===
      'https'
      ? 'https'
      : 'http';
  try {
    return new URL(`${proto}://${hostHeader}/mcp`);
  } catch {
    return oauthResourceServer.resourceServerUrl;
  }
}

/**
 * This server's own DCR-emulation endpoint URL, derived from the same
 * per-request-resolved base as `resourceServerUrl` (same host, same
 * `0.0.0.0`-isn't-dialable concern) -- just a different path.
 */
function deriveRegistrationEndpointUrl(resolvedResourceServerUrl: URL): URL {
  return new URL('/oauth2/register', resolvedResourceServerUrl);
}

/**
 * This server's own authorize-proxy endpoint URL -- see
 * `handleHttpRequest`'s `/oauth2/authorize` route for what it actually
 * does. Same derivation as `deriveRegistrationEndpointUrl`.
 */
function deriveAuthorizeEndpointUrl(resolvedResourceServerUrl: URL): URL {
  return new URL('/oauth2/authorize', resolvedResourceServerUrl);
}

/**
 * This server's own token-proxy endpoint URL -- see `handleHttpRequest`'s
 * `/oauth2/token` route for what it actually does. Same derivation as
 * `deriveRegistrationEndpointUrl`.
 */
function deriveTokenEndpointUrl(resolvedResourceServerUrl: URL): URL {
  return new URL('/oauth2/token', resolvedResourceServerUrl);
}

/**
 * What value (if any) to put in the upstream `resource` (RFC 8707)
 * parameter, given what the client sent and the operator's
 * `--oauth-forward-resource` setting. Shared by both proxy legs so the
 * authorize and token legs can never disagree.
 *
 * - `undefined`/`false` (default): null -- the parameter is stripped.
 * - `true`: the client's own value, verbatim, or null when the client sent
 *   none (frodo never invents a `resource` upstream: the operator opted
 *   into relaying, not into originating). A present-but-empty client value
 *   (`resource=`) counts as none: RFC 8707 §2 requires a non-empty URI, and
 *   relaying a blank parameter would only re-trigger whatever rejection the
 *   strip was protecting against.
 * - a string: that fixed value on every leg, whether or not the client
 *   sent its own (it replaces the client's).
 */
export function resolveForwardedResourceValue(
  clientResource: string | null,
  oauthForwardResource: boolean | string | undefined
): string | undefined {
  if (oauthForwardResource === true) {
    return clientResource ? clientResource : undefined;
  }
  if (typeof oauthForwardResource === 'string' && oauthForwardResource) {
    return oauthForwardResource;
  }
  return undefined;
}

/**
 * Builds an RFC 7591-shaped Dynamic Client Registration success response
 * that always names the same operator-pre-provisioned `registeredClientId`
 * — see `McpOAuthResourceServerOptions.registeredClientId`'s own remarks
 * for why this exists at all. Deliberately not real registration: nothing
 * is persisted, nothing is forwarded to AM or the external IDP, and the
 * exact same response is returned for every caller. That's safe because
 * the client_id is public by design (`token_endpoint_auth_method: 'none'`,
 * a PKCE-only client) — the real security boundary is the pre-provisioned
 * app registration's own redirect-URI allow-list on AM/the external IDP,
 * not anything this endpoint enforces.
 *
 * Deliberately lenient rather than RFC-7591-strict about the request body
 * (echoing back whatever client metadata was actually submitted, defaulting
 * the rest): the goal is maximum interoperability with whatever a generic
 * DCR-attempting MCP client happens to send, not spec conformance testing.
 *
 * Exported for direct unit coverage without a real listener.
 */
export function buildDcrRegistrationResponse(
  requestBody: unknown,
  registeredClientId: string
): Record<string, unknown> {
  const submitted =
    requestBody &&
    typeof requestBody === 'object' &&
    !Array.isArray(requestBody)
      ? (requestBody as Record<string, unknown>)
      : {};
  return {
    client_id: registeredClientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    // Always public/PKCE, regardless of what the client asked for -- see
    // this function's own remarks on why frodo can't honor a confidential
    // client_secret request here even if one were submitted.
    token_endpoint_auth_method: 'none',
    redirect_uris: Array.isArray(submitted.redirect_uris)
      ? submitted.redirect_uris
      : [],
    grant_types: Array.isArray(submitted.grant_types)
      ? submitted.grant_types
      : ['authorization_code'],
    response_types: Array.isArray(submitted.response_types)
      ? submitted.response_types
      : ['code'],
    ...(typeof submitted.client_name === 'string'
      ? { client_name: submitted.client_name }
      : {}),
    ...(typeof submitted.application_type === 'string'
      ? { application_type: submitted.application_type }
      : {}),
  };
}

/**
 * Verifies an HTTP `Authorization` header against the configured bearer
 * token, timing-safely.
 *
 * Comparison runs over SHA-256 digests so `crypto.timingSafeEqual` can be
 * used regardless of the two lengths (it throws on unequal byte lengths),
 * without leaking the token length through early exits.
 *
 * Exported for direct unit coverage of the parsing and comparison rules —
 * silently accepting a malformed header shape would be a security bug, and
 * the 401 path below is exactly where that would live.
 *
 * @param authorization Raw `Authorization` header value.
 * @param authToken The configured bearer token.
 * @returns true when the header authenticates the request.
 */
export function verifyMcpBearerAuthorization(
  authorization: string | undefined,
  authToken: string
): boolean {
  if (!authorization || !authToken) {
    return false;
  }
  const [scheme, ...rest] = authorization.trim().split(/\s+/);
  const token = rest.join(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) {
    return false;
  }
  const provided = createHash('sha256').update(token, 'utf8').digest();
  const expected = createHash('sha256').update(authToken, 'utf8').digest();
  return timingSafeEqual(provided, expected);
}

/**
 * Starts a stateless MCP HTTP server using the Streamable HTTP transport.
 *
 * The MCP endpoint is `POST /mcp`. A `GET /health` endpoint is provided for
 * liveness probing. The `Host` header is validated against an allow-list
 * (localhost set plus any configured extras) and the `Origin` header against
 * the localhost set; when `options.authToken` is set, `POST /mcp` also
 * requires a matching `Authorization: Bearer` header.
 *
 * The function resolves when the server is stopped via SIGTERM, SIGINT,
 * SIGHUP, or SIGQUIT (the SSH-session survival signals — closing the terminal
 * that launched a long-lived HTTP server must release the port), resolves
 * with `process.exitCode = 1` after one actionable message when the port is
 * already in use (the deliberate-exit path — rejecting would double-print
 * through the global unhandledRejection handler), and rejects on other
 * server errors.
 *
 * After a successful `listen()` a PID lockfile
 * (`<config dir>/mcp-http-<resolved port>.pid`, see
 * {@linkcode writeMcpHttpLockfile}) records `{pid, port, bindHost, startedAt}`
 * so `frodo mcp server stop` can find and stop this server; it is removed on
 * every shutdown signal and best-effort on the crash path.
 *
 * @param service Fully composed MCP service.
 * @param bindHost Host interface to bind (e.g. `"127.0.0.1"`).
 * @param port TCP port to listen on (0 binds an OS-assigned port — the
 *   resolved port is printed and used for the lockfile).
 * @param startupInfo Startup logger context.
 * @param options Transport configuration (Host allow-list, bearer token,
 *   body/concurrency limits).
 */
export async function startHttpTransport(
  service: McpService,
  bindHost: string,
  port: number,
  startupInfo?: McpServerStartupInfo,
  options?: McpHttpTransportOptions
): Promise<void> {
  // The port actually bound: the OS assigns it when `port` is 0, and the
  // listen callback records it (AddressInfo.port). Every user-visible
  // mention — listening line, heartbeat, lockfile name, shutdown removal —
  // uses the resolved value; the requested value is only what listen() was
  // asked for.
  let resolvedPort = port;
  const maxBodySizeBytes =
    options?.maxBodySizeBytes ?? DEFAULT_MCP_HTTP_MAX_BODY_SIZE_BYTES;
  const allowedHostnames = computeHttpAllowedHosts(
    bindHost,
    options?.allowedHosts
  );
  const validateAllowedHost = hostHeaderValidation(allowedHostnames);
  // The allow-list reads the host name only, so a Host header with credentials
  // (`user@localhost`) passes it, and the SDK adapter then cannot build the
  // request URL from it. It is a bad request, and it is answered as one here.
  const validateHost = (req: IncomingMessage, res: ServerResponse): boolean => {
    const problem = hostHeaderProblem(req.headers.host);
    if (problem) {
      writeBadRequest(res, problem);
      return false;
    }
    return validateAllowedHost(req, res);
  };
  const validateOrigin = localhostOriginValidation();
  const limiter = new McpHttpConcurrencyLimiter(
    options?.maxConcurrentRequests ?? DEFAULT_MCP_HTTP_MAX_CONCURRENT_REQUESTS
  );

  // Per-request gate observability: every arrival/gate decision logs at
  // debug level only (default 'info' stays quiet). printMessage fallback
  // mirrors the shutdown-log pattern for the startupInfo-less tests.
  const debugLog = (message: string): void => {
    if (startupInfo) {
      startupInfo.logger.debug('http', message);
    } else {
      printMessage(message, 'debug');
    }
  };
  // A real DCR-shim registration is the one per-request event worth
  // surfacing at 'info' rather than 'debug': it's low-frequency (once
  // per new client, not routine traffic) and its content -- the
  // redirect_uris the connecting client actually submitted -- is
  // exactly what an operator needs to configure on the real app
  // registration, information they have no other way to discover
  // (frodo never sees the separate, later authorize-step failure an
  // operator would otherwise only learn about from AM/the external
  // IDP's own error page) and no reason to already be running with
  // --mcp-log-level debug to catch.
  const infoLog = (message: string): void => {
    if (startupInfo) {
      startupInfo.logger.info('dcr', message);
    } else {
      printMessage(message, 'info');
    }
  };

  // The protocol is the SDK handler's: it classifies the era of every request,
  // checks its headers, envelope and body (up to the cap), builds one MCP
  // server for it and answers. That server is built from the same service for
  // every request and shares nothing with the next one; what is per process
  // (the session keeper, the token cache) lives in the service. One server is
  // built here first, so that a service that cannot be served fails the start
  // and not every request.
  buildMcpServer(service, startupInfo, { http: true });
  // The words of the SDK carry what the client sent (a claim of a protocol
  // revision, say), so they go into the log as one JSON string: a line break in
  // them cannot start a line of its own.
  const logSdkError = (error: Error): void =>
    debugLog(`sdk: ${JSON.stringify(error.message)}`);
  const handler = createMcpHandler(
    () => buildMcpServer(service, startupInfo, { http: true }),
    {
      maxRequestBodySize: maxBodySizeBytes,
      // Every request the SDK rejects, and every failure it reports, is one
      // line at debug level (its words, no request material).
      onerror: logSdkError,
    }
  );
  const serve = toNodeHandler(handler, {
    maxRequestBodySize: maxBodySizeBytes,
    onerror: logSdkError,
  });

  const httpServer = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      try {
        await handleHttpRequest(
          req,
          res,
          serve,
          validateHost,
          validateOrigin,
          options?.authToken,
          maxBodySizeBytes,
          limiter,
          debugLog,
          infoLog,
          bindHost,
          allowedHostnames,
          options?.oauthResourceServer
        );
      } catch (err) {
        printMessage(
          `MCP HTTP handler error: ${err instanceof Error ? err.message : String(err)}`,
          'error'
        );
        if (!res.headersSent) {
          res.writeHead(500).end('Internal server error');
        }
      }
    }
  );

  // Server-mode crash handlers: registered only from the MCP server start
  // path (never from FrodoCommand), self-guarded against stacking, and
  // disposed when the transport stops so a later re-start re-registers
  // cleanly.
  const disposeCrashHandlers = registerServerCrashHandlers(startupInfo, {
    beforeExit: () => {
      // Best-effort lockfile removal on the crash path: an uncaughtException
      // exit leaves no shutdown signal to run the graceful cleanup, so the
      // crash path does it — a supervisor restart must not find a lockfile
      // naming the dead PID and read it as a live incumbent. (The PID
      // liveness check would eventually classify it stale, but only after a
      // misleading EADDRINUSE message.)
      removeMcpHttpLockfile(resolvedPort);
      httpServer.closeIdleConnections?.();
      httpServer.close();
    },
  });

  // Liveness heartbeat: one line every MCP_HTTP_HEARTBEAT_INTERVAL_MS so a
  // remote operator can tell a hung server from a healthy one. unref()ed —
  // the timer must never be the thing keeping the process alive — and
  // cleared on shutdown.
  const heartbeat = setInterval(
    () => {
      const line = `MCP HTTP server still listening on http://${bindHost}:${resolvedPort}/mcp (pid ${process.pid})`;
      if (startupInfo) {
        startupInfo.logger.info('heartbeat', line);
      } else {
        printMessage(line, 'info');
      }
    },
    resolveMcpHttpHeartbeatInterval(
      options?.heartbeatIntervalMs,
      process.env.FRODO_MCP_HEARTBEAT_INTERVAL_MS
    )
  );

  heartbeat.unref();

  // A logout must never fail or hold up the shutdown (the keeper bounds it).
  const endSessions = async (): Promise<void> => {
    try {
      await options?.sessions?.endAll();
    } catch {
      // Reported by the keeper; the shutdown goes on.
    }
  };

  return new Promise<void>((resolve, reject) => {
    httpServer.listen(port, bindHost, () => {
      // The resolved port, not the requested one: with `--port auto` (or a
      // literal 0) the OS assigns the port, and the printed URL is what an
      // operator points a client at — printing the requested 0 (or 'auto')
      // is the long-standing wrong-print this fixes.
      resolvedPort = (httpServer.address() as AddressInfo).port;
      const listeningLine = `MCP HTTP server (pid ${process.pid}) listening on http://${bindHost}:${resolvedPort}/mcp`;
      printMessage(listeningLine, 'info');
      // One cheap staleness note before the lockfile is overwritten: a
      // previous run that died without cleanup (crash without the best-effort
      // removal, kill -9, reboot) leaves a lockfile naming a dead PID, and the
      // operator who later wonders why `stop` says "stale lockfile" deserves
      // the matching line at start. Read-fail-tolerant by construction (the
      // reader returns null for missing/unreadable/malformed), and
      // race-tolerant: a concurrent writer's record is only consulted for
      // liveness, never modified here — the write below is the overwrite.
      const staleLockfile = readMcpHttpLockfile(resolvedPort);
      if (staleLockfile && !isPidAlive(staleLockfile.pid)) {
        printMessage(
          `MCP HTTP server: overwriting stale lockfile for port ${resolvedPort} (recorded pid ${staleLockfile.pid} is not running).`,
          'warn'
        );
      }
      // The PID lockfile is written only once the listener is actually up:
      // a record naming this process must not outlive a start that never
      // bound the port. Best-effort — a read-only config dir must not fail
      // the start (the lockfile is an operational aid, not a gate).
      if (
        !writeMcpHttpLockfile({
          pid: process.pid,
          port: resolvedPort,
          bindHost,
          startedAt: new Date().toISOString(),
        })
      ) {
        printMessage(
          `MCP HTTP server: could not write the PID lockfile at ${getMcpHttpLockfilePath(resolvedPort)}; 'frodo mcp server stop' will not find this server by it.`,
          'warn'
        );
      }
      // Test/debug-only crash hook: when FRODO_MCP_CRASH_TEST=1, throw an
      // uncaught exception shortly after the listener is up so the
      // uncaughtException crash path (crash line, best-effort port release,
      // exit 1) can be exercised end to end in a spawned child — the path
      // cannot run inside a jest worker without killing the suite. Never
      // set in production; documented as test/debug-only in
      // docs/MCP_CLIENT_SETUP.md.
      if (process.env.FRODO_MCP_CRASH_TEST === '1') {
        setTimeout(() => {
          throw new Error('FRODO_MCP_CRASH_TEST uncaught exception probe');
        }, 25);
      }
    });

    httpServer.on('error', async (err) => {
      if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        // One actionable line, then a deliberate exit (exit code 1 via
        // exitCode, promise resolved) — rejecting would surface through the
        // global unhandledRejection handler in FrodoCommand.ts and print a
        // second, noisier "please report this unhandled error" block for a
        // completely expected condition. The same teardown the shutdown
        // path runs (heartbeat clear + crash-handler dispose) runs here too:
        // a resolved-but-poisoned-exitCode process should not keep a
        // heartbeat timer or process-level handlers registered.
        clearInterval(heartbeat);
        disposeCrashHandlers();
        // No lockfile removal here: this process never wrote one (the
        // write happens only after a successful listen), and the
        // incumbent's lockfile is the incumbent's to manage.
        const incumbent = await probeHttpServerHealth(port);
        // When a lockfile for this port names a live PID, that PID is the
        // incumbent — name it directly so `frodo mcp server stop` (or a
        // manual kill) needs no lsof round trip. The health-probe wording
        // stays as the fallback for a squatter with no lockfile.
        const incumbentLockfile = readMcpHttpLockfile(port);
        const incumbentPid =
          incumbentLockfile && isPidAlive(incumbentLockfile.pid)
            ? incumbentLockfile.pid
            : undefined;
        printMessage(
          `MCP HTTP server: port ${port} on ${bindHost} is already in use — ` +
            (incumbentPid !== undefined
              ? `a process is already listening (pid ${incumbentPid}, from the lockfile). Stop it: frodo mcp server stop --port ${port}. `
              : incumbent
                ? `another MCP server is answering on this port (a health probe succeeded). `
                : `another frodo mcp server (or other process) is likely listening. `) +
            `Find it: lsof -iTCP:${port} -sTCP:LISTEN. ` +
            `Use --port <other> or stop the incumbent.`,
          'error'
        );
        process.exitCode = 1;
        // The server logged in before it tried to bind: its session ends here,
        // since no shutdown signal will come for a server that never served.
        await endSessions();
        resolve();
        return;
      }
      printMessage(`MCP HTTP server error: ${err.message}`, 'error');
      reject(err);
    });

    const shutdown = (signal: NodeJS.Signals) => {
      // One terse line per received signal: when shutdown is triggered
      // remotely (SSH hangup, orchestrator stop), the log is the only
      // record of which signal caused it.
      const signalLog = `received ${signal}, shutting down MCP HTTP server`;
      if (startupInfo) {
        startupInfo.logger.info('shutdown', signalLog);
      } else {
        printMessage(signalLog, 'info');
      }
      clearInterval(heartbeat);
      disposeCrashHandlers();
      // The lockfile must go before the promise resolves: a supervisor that
      // restarts the server immediately must not read a stale record naming
      // a PID about to exit.
      removeMcpHttpLockfile(resolvedPort);
      // Stop accepting connections immediately, then force-close any
      // keep-alive sockets so the port is released deterministically even
      // when a client (or gateway) holds an idle persistent connection —
      // closeIdleConnections is what makes SIGHUP from a closing SSH
      // session actually free the port.
      httpServer.closeIdleConnections?.();
      // The sessions end once the listener has drained, so that a request that
      // is still running finishes with the credentials it started with. The
      // port and the lockfile are already released: a supervisor that restarts
      // the server does not wait for the logout.
      // The SDK handler is closed once the listener has drained, never before:
      // closing it ends the exchanges of the modern era that are still running.
      httpServer.close(
        () =>
          void handler
            .close()
            .catch(() => undefined)
            .then(endSessions)
            .then(() => resolve())
      );
    };
    // SIGHUP (terminal closed) and SIGQUIT (Ctrl+\) join SIGTERM/SIGINT so
    // closing the SSH session that launched the server releases the port
    // instead of orphaning the listener.
    for (const name of SHUTDOWN_SIGNALS) {
      process.once(name, shutdown);
    }
  });
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/**
 * Best-effort liveness probe against a likely incumbent on `127.0.0.1:port`
 * (used by the EADDRINUSE path). Resolves true only when an HTTP server
 * answers `GET /health` within the timeout — a plain TCP connect would also
 * succeed for a dead-but-listening socket or any non-HTTP squatter, which
 * would overstate what is on the port. Never rejects: a probe failure just
 * means "no evidence of an MCP server", the pre-existing message.
 */
async function probeHttpServerHealth(
  port: number,
  timeoutMs = 500
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      req.destroy();
      resolve(value);
    };
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: '/health',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        settle(res.statusCode === 200);
      }
    );
    req.on('timeout', () => settle(false));
    req.on('error', () => settle(false));
    req.end();
  });
}

/**
 * Routes a single HTTP request: to one of the routes of this server, or, for
 * `POST /mcp`, through the gates below to the SDK handler.
 *
 * Every gate decision is logged at DEBUG level (`http` event) so an operator
 * running `--mcp-log-level debug` can tell "requests arrive and are rejected
 * at a gate" apart from "requests never arrive" — the incident behind this
 * logging: a gateway reported Unauthorized at initialize while frodo's
 * console showed nothing, leaving the two causes indistinguishable. Default
 * (`info`) level stays quiet; never logged: Authorization header values or
 * any token material (header PRESENCE is fine, contents never are), request
 * bodies.
 *
 * Frodo owns the policy gates in front of the SDK handler: the route, the
 * `Host` and `Origin` checks, the bearer token or the OAuth verification, and
 * the concurrency slot that a POST handler execution acquires (see
 * {@linkcode McpHttpConcurrencyLimiter}) — over-limit requests get `429` +
 * `Retry-After: 1` without being queued. Everything about the protocol
 * (the era of the request, its headers and envelope, the body and its size)
 * is the SDK handler's, which `serve` wraps.
 */
async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  serve: ReturnType<typeof toNodeHandler>,
  validateHost: (req: IncomingMessage, res: ServerResponse) => boolean,
  validateOrigin: (req: IncomingMessage, res: ServerResponse) => boolean,
  authToken: string | undefined,
  maxBodySizeBytes: number,
  limiter: McpHttpConcurrencyLimiter,
  debug: ((message: string) => void) | undefined,
  info: ((message: string) => void) | undefined,
  bindHost: string,
  allowedHostnames: string[],
  oauthResourceServer?: McpOAuthResourceServerOptions
): Promise<void> {
  // Arrival line: even 404s and health probes are visible at debug level.
  // The path only, never the query string: the URL is logged before any
  // routing decision, and a caller that put secret material in a query
  // parameter (`/mcp?token=...`) must not see it echoed into the log.
  const routePath = req.url?.split('?')[0] ?? '';
  const loggedPath = withoutUserInfo(routePath);
  debug?.(
    `${req.method} ${loggedPath} from ${req.socket?.remoteAddress ?? 'unknown'}`
  );
  // Each validator writes its own 403 response when it rejects, so call each
  // at most once; the debug line names which gate and what it saw.
  const passesHostAndOriginGate = (
    req: IncomingMessage,
    res: ServerResponse
  ): boolean => {
    if (!validateHost(req, res)) {
      debug?.(
        `rejected: invalid Host header ${hostHeaderForLog(req.headers.host)}`
      );
      return false;
    }
    if (!validateOrigin(req, res)) {
      debug?.(
        `rejected: invalid Origin header ${withoutUserInfo(req.headers.origin ?? '(none)')}`
      );
      return false;
    }
    return true;
  };
  // Such a Host header is a bad request on every route and in every mode.
  if (hostHeaderProblem(req.headers.host)) {
    passesHostAndOriginGate(req, res);
    return;
  }
  // Route matching ignores the query string: a request to `/mcp?x=y` names
  // the same endpoint (RFC 9110 — the query is not part of the path). The
  // health probe keeps its exact match; it has no query-bearing caller and
  // the widened auth surface below stays in lockstep (the bearer gate keys
  // on the same route, so widening it widens the authed surface identically
  // — no change in exposure).

  // RFC 9728/8414 discovery, OAuth-resource-server mode only: served before
  // any other routing so a client (or gateway) that hasn't authenticated
  // yet can still discover the Authorization Server. GET-only — discovery
  // documents are always fetched with GET, and toWebRequest() would
  // otherwise consume a POST /mcp body meant for the transport below.
  if (req.method === 'GET' && oauthResourceServer) {
    let webRequest: Awaited<ReturnType<typeof toWebRequest>>;
    try {
      webRequest = await toWebRequest(req);
    } catch {
      // the error of an address that does not parse quotes it
      debug?.('rejected: 400 the request has no valid address');
      writeBadRequest(res, 'the request has no valid address');
      return;
    }
    const resolvedResourceServerUrl = resolveResourceServerUrl(
      req,
      bindHost,
      allowedHostnames,
      oauthResourceServer
    );
    // Only augment when a shim client_id is actually configured -- without
    // it, AM-as-IdP mode's hand-built metadata correctly stays untouched
    // (real issuer, no registration_endpoint), and external-IDP mode's
    // metadata stays a faithful, unmodified passthrough of the real IDP's
    // own document.
    //
    // issuer, authorization_endpoint, and token_endpoint all change
    // together, or none do: a spec-compliant client fetches AS metadata by
    // constructing a well-known URL FROM THE ISSUER ITSELF (RFC 8414 §3.1),
    // not from wherever the resource server happens to also serve a copy
    // (confirmed live: with the real upstream issuer left in place, a real
    // client never even requests this document -- it goes straight to the
    // real IDP's own discovery endpoint and correctly reports no DCR
    // support there, since our /oauth2/register override is never seen).
    // Once issuer points at this server, authorization_endpoint/
    // token_endpoint must too, per RFC 8414 §3.3's mandatory issuer-match
    // validation on the fetched document. This is safe because the
    // *upstream's own* authorization_endpoint/token_endpoint (preserved
    // unmodified in oauthResourceServer.oauthMetadata) don't have to live on
    // the same origin as the issuer -- RFC 8414 doesn't require that --
    // authorizeProxyHandler/tokenProxyHandler below forward to exactly
    // those, so the real authorize/token legs stay entirely between the
    // client's browser and AM/the external IDP.
    const oauthMetadata = oauthResourceServer.registeredClientId
      ? {
          ...oauthResourceServer.oauthMetadata,
          issuer: resolvedResourceServerUrl.origin,
          authorization_endpoint: deriveAuthorizeEndpointUrl(
            resolvedResourceServerUrl
          ).toString(),
          token_endpoint: deriveTokenEndpointUrl(
            resolvedResourceServerUrl
          ).toString(),
          registration_endpoint: deriveRegistrationEndpointUrl(
            resolvedResourceServerUrl
          ).toString(),
        }
      : oauthResourceServer.oauthMetadata;
    const discoveryResponse = await oauthMetadataResponse(webRequest, {
      oauthMetadata,
      resourceServerUrl: resolvedResourceServerUrl,
      resourceName: MCP_SERVER_NAME,
      scopesSupported: oauthResourceServer.scopesSupported,
      // The SDK refuses a non-HTTPS issuer outside localhost/127.0.0.1 by
      // design (an authorization server's issuer identity should be HTTPS
      // in any real production deployment). --registered-client-id's own
      // real-world use case is exactly the deployment shape that trips
      // this: a private-network container reachable only over plain HTTP
      // on its own LAN address (confirmed against a real deployment) --
      // the same trust boundary --allowed-hosts already assumes for that
      // address. A properly HTTPS-fronted deployment (--public-url
      // https://...) is unaffected either way, since this only widens
      // what's accepted, never narrows it.
      dangerouslyAllowInsecureIssuerUrl:
        Boolean(oauthResourceServer.registeredClientId) || undefined,
    });
    if (discoveryResponse) {
      debug?.(`discovery: served ${routePath}`);
      await writeWebResponse(res, discoveryResponse);
      return;
    }
  }

  // DCR-emulation shim (--registered-client-id only) -- see
  // buildDcrRegistrationResponse's own remarks for why this exists.
  // Served before any other routing for the same reason discovery is: a
  // client attempting registration has no token yet by definition.
  // Deliberately stateless and side-effect-free (never touches AM/the
  // external IDP), so gating it on Host/Origin would protect nothing real
  // -- the response contains no secret, just a public client_id meant to
  // be handed to any caller.
  if (
    req.method === 'POST' &&
    routePath === '/oauth2/register' &&
    oauthResourceServer?.registeredClientId
  ) {
    let body: unknown;
    try {
      body = await readJsonBody(req, maxBodySizeBytes);
    } catch (err) {
      if (err instanceof McpHttpBodyTooLargeError) {
        debug?.('rejected: 413 registration request body too large');
        res.writeHead(413, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            error: 'invalid_client_metadata',
            error_description: 'Request body too large.',
          })
        );
        return;
      }
      debug?.('rejected: invalid JSON body on /oauth2/register');
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'invalid_client_metadata',
          error_description: 'Invalid JSON body.',
        })
      );
      return;
    }
    const registrationResponse = buildDcrRegistrationResponse(
      body,
      oauthResourceServer.registeredClientId
    );
    // 'info', not 'debug': this is the one place an operator learns what
    // redirect_uri(s) a real connecting client actually requested -- the
    // exact value that must be configured on the app registration on
    // AM/the external IDP for the later authorize step (which frodo is
    // never part of) to succeed. See this route's own top-of-block remarks.
    info?.(
      `served pre-registered client_id '${oauthResourceServer.registeredClientId}' -- configure this redirect_uri on the app registration: ${JSON.stringify(registrationResponse.redirect_uris)}`
    );
    res
      .writeHead(201, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(registrationResponse));
    return;
  }

  // Authorize-proxy (--registered-client-id only): a stateless 302 to the
  // real upstream authorize endpoint, params passed straight through
  // unmodified -- including the CLIENT's own (typically ephemeral-port
  // loopback) redirect_uri. This only works because the upstream accepts
  // that redirect_uri without it being individually pre-registered, which
  // RFC 8252 §7.3 requires for loopback-IP redirect URIs specifically
  // (confirmed live against this deployment's real Entra app registration:
  // an arbitrary, never-registered loopback port was accepted). No state
  // is stored here at all -- the upstream itself redirects the browser
  // straight back to the client afterward, never back through this server.
  // Reachable unauthenticated by definition (the whole point is to obtain
  // credentials); the one thing validated is that client_id matches the
  // single pre-provisioned client this server actually knows about --
  // this server has no other client to broker an authorize flow for.
  if (
    req.method === 'GET' &&
    routePath === '/oauth2/authorize' &&
    oauthResourceServer?.registeredClientId
  ) {
    const rawQuery = req.url?.split('?')[1] ?? '';
    const incomingParams = new URLSearchParams(rawQuery);
    const requestedClientId = incomingParams.get('client_id');
    if (
      requestedClientId &&
      requestedClientId !== oauthResourceServer.registeredClientId
    ) {
      debug?.(
        `rejected: /oauth2/authorize unknown client_id '${requestedClientId}'`
      );
      // RFC 6749 §4.1.2.1: with a client identifier that is not valid, the
      // server answers the user itself and MUST NOT redirect to the redirect_uri
      // of the request. This server registers no redirect_uri of its own (the
      // app registration upstream does), so an address that a request names is
      // never one it sends a browser to.
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'unauthorized_client',
          error_description: 'Unknown client_id.',
        })
      );
      return;
    }
    const upstreamAuthorizationEndpoint =
      oauthResourceServer.oauthMetadata.authorization_endpoint;
    if (!upstreamAuthorizationEndpoint) {
      debug?.('rejected: 500 no upstream authorization_endpoint configured');
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'server_error',
          error_description: 'No upstream authorization endpoint configured.',
        })
      );
      return;
    }
    // `resource` (RFC 8707) handling before relaying upstream: the MCP client
    // is spec-required to send it (bound to this server's own RFC 9728
    // `resource` value, which must stay unchanged -- see the discovery
    // block above), but most external IDPs don't implement RFC 8707 at
    // all. Entra ID's v2.0 endpoint actively rejects it rather than
    // ignoring it -- confirmed live (`AADSTS9010010: The resource
    // parameter provided in the request doesn't match with the requested
    // scopes`), and independently confirmed as a known, widespread
    // incompatibility across other MCP-on-Entra integrations. The `scope`
    // parameter already implies the target audience for these IDPs, so
    // dropping `resource` on this leg only (never in what this server
    // itself advertises) loses nothing they'd have honored anyway --
    // hence the default strip, overridden per `oauthForwardResource` when
    // the operator's authorization server DOES implement RFC 8707 (relay
    // the client's value verbatim, the MCP-profile-required behavior) or
    // wants a fixed AS-known identifier sent instead (e.g. PingFederate's
    // access-token-manager keys, where the client's MCP URL is not what
    // the AS recognizes).
    const clientResourceParam = incomingParams.get('resource');
    if (clientResourceParam !== null) {
      incomingParams.delete('resource');
    }
    const forwardedResource = resolveForwardedResourceValue(
      clientResourceParam,
      oauthResourceServer.oauthForwardResource
    );
    if (clientResourceParam !== null && !forwardedResource) {
      debug?.(
        "authorize: stripped 'resource' param before relaying upstream (RFC 8707 unsupported by most external IDPs, e.g. Entra AADSTS9010010)"
      );
    }
    if (forwardedResource) {
      debug?.(`authorize: forwarding resource=${forwardedResource} upstream`);
      incomingParams.set('resource', forwardedResource);
    }
    const upstreamUrl = new URL(upstreamAuthorizationEndpoint);
    upstreamUrl.search = incomingParams.toString();
    debug?.(
      `authorize: redirecting to upstream ${upstreamUrl.origin}${upstreamUrl.pathname}`
    );
    res.writeHead(302, { Location: upstreamUrl.toString() }).end();
    return;
  }

  // Token-proxy (--registered-client-id only): a stateless server-to-server
  // relay to the real upstream token endpoint, body and content-type passed
  // straight through unmodified (including the client's own redirect_uri
  // and PKCE code_verifier -- both were already sent to the upstream
  // unmodified during the authorize step above, so they still match there).
  // Required, not optional, alongside the authorize proxy above: OAuth2
  // requires redirect_uri to match between the authorize and token steps,
  // and the actual grant/token decision genuinely has to be made by the
  // real upstream regardless -- this server only ever relays bytes, it
  // never itself decides whether to issue a token.
  if (
    req.method === 'POST' &&
    routePath === '/oauth2/token' &&
    oauthResourceServer?.registeredClientId
  ) {
    // the relay passes the same Host and Origin gate as /mcp: a request that
    // does not come to this server by one of its names, or comes from a page of
    // another site, is not relayed
    if (!passesHostAndOriginGate(req, res)) return;
    const upstreamTokenEndpoint =
      oauthResourceServer.oauthMetadata.token_endpoint;
    if (!upstreamTokenEndpoint) {
      debug?.('rejected: 500 no upstream token_endpoint configured');
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'server_error',
          error_description: 'No upstream token endpoint configured.',
        })
      );
      return;
    }
    let rawBody: Buffer;
    try {
      rawBody = await readRawBody(req, maxBodySizeBytes);
    } catch (err) {
      if (err instanceof McpHttpBodyTooLargeError) {
        debug?.('rejected: 413 token request body too large');
        res.writeHead(413, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            error: 'invalid_request',
            error_description: 'Request body too large.',
          })
        );
        return;
      }
      throw err;
    }
    const contentType =
      getSingleHeaderValue(req, 'content-type') ??
      'application/x-www-form-urlencoded';
    // Same `resource` (RFC 8707) handling as the authorize leg above, and
    // for the same reason -- RFC 8707 also defines a token-request
    // `resource` parameter, and Entra rejects it there too. Both legs share
    // `resolveForwardedResourceValue` so they can never disagree. Only
    // rewritten for the one content-type OAuth2 token requests actually use
    // (RFC 6749 §3.2); anything else is relayed byte-faithful, unexamined.
    let outgoingBody: Buffer | string = rawBody;
    if (
      contentType.split(';')[0].trim() === 'application/x-www-form-urlencoded'
    ) {
      const bodyParams = new URLSearchParams(rawBody.toString('utf8'));
      const clientResourceParam = bodyParams.get('resource');
      if (clientResourceParam !== null) {
        bodyParams.delete('resource');
      }
      const forwardedResource = resolveForwardedResourceValue(
        clientResourceParam,
        oauthResourceServer.oauthForwardResource
      );
      if (clientResourceParam !== null && !forwardedResource) {
        debug?.(
          "token: stripped 'resource' param before relaying upstream (RFC 8707 unsupported by most external IDPs, e.g. Entra AADSTS9010010)"
        );
      }
      if (forwardedResource) {
        debug?.(`token: forwarding resource=${forwardedResource} upstream`);
        bodyParams.set('resource', forwardedResource);
      }
      if (clientResourceParam !== null || forwardedResource !== undefined) {
        outgoingBody = bodyParams.toString();
      }
    }
    let upstreamResponse: globalThis.Response;
    try {
      upstreamResponse = await fetchWithPqcRequirement(upstreamTokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': contentType },
        body: outgoingBody,
        // the body holds the code and the PKCE verifier: it goes to the token
        // endpoint and to no address that the endpoint redirects to
        redirect: 'error',
      });
    } catch (err) {
      debug?.(
        `rejected: 502 /oauth2/token upstream fetch failed -- ${err instanceof Error ? err.message : String(err)}`
      );
      res.writeHead(502, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'server_error',
          error_description: 'Failed to reach the upstream token endpoint.',
        })
      );
      return;
    }
    const responseBody = await upstreamResponse.text();
    debug?.(
      `token: proxied to upstream, upstream responded ${upstreamResponse.status}`
    );
    // Include the upstream body on failure: an OAuth error response carries
    // the provider's own error code (Entra's AADSTS codes especially) in its
    // `error_description`, which is exactly what makes a rejected code
    // exchange diagnosable from the log alone. E.g. a missing "Allow public
    // client flows" toggle surfaces here as invalid_client
    // AADSTS7000218 -- without the body, the client sees only its own
    // follow-on error ("Existing OAuth client information is required…",
    // from the SDK clearing the client registration on invalid_client) and
    // never the real cause. Always the failure path only: success bodies
    // carry bearer tokens and must never reach a log line.
    if (upstreamResponse.status >= 400 && responseBody) {
      debug?.(`token: upstream error body: ${responseBody}`);
    }
    res
      .writeHead(upstreamResponse.status, {
        'Content-Type':
          upstreamResponse.headers.get('content-type') ?? 'application/json',
      })
      .end(responseBody);
    return;
  }

  // Health probe — deliberately unauthenticated: liveness probes must not
  // need secrets, and the body leaks only `{ status: 'ok' }`.
  if (req.method === 'GET' && routePath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  if (routePath !== '/mcp') {
    debug?.(`rejected: 404 ${loggedPath} is not the MCP endpoint`);
    res.writeHead(404).end('Not found');
    return;
  }

  if (!passesHostAndOriginGate(req, res)) return;

  if (req.method !== 'POST') {
    debug?.(`rejected: 405 ${req.method} on ${routePath}`);
    res.writeHead(405).end('Method not allowed');
    return;
  }

  // Bearer-token gate (SEP-2243-adjacent): enforced on every /mcp request
  // whenever a token is configured, loopback or not. /health above stays
  // open. The WWW-Authenticate challenge matches the SDK's own
  // bearerAuthChallengeResponse shape for invalid/missing tokens.
  if (authToken !== undefined) {
    const authorization = getSingleHeaderValue(req, 'authorization');
    if (!verifyMcpBearerAuthorization(authorization, authToken)) {
      // Presence only, never contents: whether an Authorization header was
      // sent is operationally useful (missing vs wrong token), its value is
      // secret material and must never reach a log line.
      debug?.(
        authorization === undefined
          ? 'rejected: unauthorized (no Authorization header)'
          : 'rejected: unauthorized (Authorization header did not verify)'
      );
      writeJsonRpcErrorResponse(
        res,
        401,
        {
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32001,
            message: 'Unauthorized: a valid bearer token is required.',
          },
        },
        { 'WWW-Authenticate': 'Bearer error="invalid_token"' }
      );
      return;
    }
  }

  // OAuth 2.1 resource-server gate ("shared mode"): mutually exclusive with
  // the static-secret gate above (server-start.ts's CLI wiring enforces
  // this — a server is either shared-secret-gated or a real per-connection
  // resource server, never both). On success, the verified AuthInfo is
  // attached to `req` so the transport forwards it to every tool-call
  // handler as `ctx.http.authInfo` (see buildRequestContext's bearer-token
  // branch) — this request's identity, not the process's.
  let oauthAuthInfo: AuthInfo | undefined;
  if (oauthResourceServer) {
    const authorization = getSingleHeaderValue(req, 'authorization');
    try {
      oauthAuthInfo = await verifyMcpOAuthBearerToken(
        authorization,
        oauthResourceServer
      );
      // External-IDP mode only: maps the verified external identity's
      // claims to a specific frodo-side credential (AM-as-IdP mode has no
      // resolver — the verified token itself already IS the AM
      // credential). Runs on every request, not just once — cheap (a
      // local table lookup plus one already-cached-locally-encrypted
      // profile read), and correctly reflects a claim-mapping table the
      // operator could update between requests without restarting.
      if (oauthResourceServer.resolveCredential) {
        oauthAuthInfo =
          await oauthResourceServer.resolveCredential(oauthAuthInfo);
      }
      debug?.(
        `oauth: verified bearer token (clientId=${oauthAuthInfo.clientId})`
      );
    } catch (error) {
      debug?.(
        authorization === undefined
          ? 'rejected: unauthorized (no Authorization header)'
          : `rejected: unauthorized (${error instanceof OAuthError ? `${error.code}: ${error.message}` : 'verification failed'})`
      );
      await writeWebResponse(
        res,
        bearerAuthChallengeResponse(error, {
          resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(
            resolveResourceServerUrl(
              req,
              bindHost,
              allowedHostnames,
              oauthResourceServer
            )
          ),
          requiredScopes: oauthResourceServer.scopesSupported,
        })
      );
      return;
    }
  }

  // Concurrency gate (frodo transport policy, queue-less): taken AFTER auth
  // so an unauthenticated flood cannot occupy slots just by being rejected
  // for the token, but BEFORE any body read so an over-cap request never
  // buffers its payload at all. Non-POST requests (health probes, 404/405
  // paths) never take a slot — they answer from the wire alone.
  if (req.method === 'POST' && !limiter.tryAcquire()) {
    debug?.(
      `rejected: 429 server busy (${limiter.load} in-flight, cap ${limiter.max})`
    );
    writeJsonRpcErrorResponse(
      res,
      429,
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: TRANSPORT_LIMIT_ERROR_CODE,
          message:
            `Server busy: the MCP server already has ${limiter.max} requests in flight ` +
            `(server max concurrent requests is ${limiter.max}). ` +
            'Retry after a short delay (queue-less reject — gateways retry).',
          data: {
            maxConcurrentRequests: limiter.max,
            inFlight: limiter.load,
          },
        },
      },
      { 'Retry-After': '1' }
    );
    return;
  }

  // From the slot acquisition to the last byte of the response the slot is
  // held, and the single finally below releases it on every exit path: the SDK
  // handler reads the body (up to the cap), answers any rejection itself, and
  // writes the answer, so a slow upload or a long answer keeps its slot until
  // the handler has finished with the request.
  try {
    // All gates passed: the one acceptance line. The SDK reads the body, so
    // the JSON-RPC method of the call is not known here (and never was a
    // secret, but also never worth parsing a body for).
    debug?.(
      `POST /mcp accepted from ${req.socket?.remoteAddress ?? 'unknown'}`
    );
    // Pass-through: the SDK handler forwards this verified identity to the
    // server it builds for this one request, and from there to every tool-call
    // handler as `ctx.http.authInfo` -- never read from request headers by the
    // SDK itself (see toNodeHandler's own contract: `req.auth`).
    const requestWithAuth = req as IncomingMessage & { auth?: AuthInfo };
    if (oauthAuthInfo) {
      requestWithAuth.auth = oauthAuthInfo;
    }
    await serve(requestWithAuth, res);
    if (res.statusCode === 499) {
      // The client left before there was an answer for it: before its request
      // was read (the SDK adapter's 499), or while the server was at work on
      // it (the SDK handler's 499; a tool that has started may run to its
      // end). Neither calls onerror, so this is the one line the log has of it.
      debug?.(
        req.complete
          ? 'the client disconnected before it was answered'
          : 'the client disconnected before its request was read'
      );
    }
    if (res.statusCode === 500) {
      if (!req.complete || req.socket?.destroyed) {
        // The client left (its body was not all there, or its connection is
        // gone): nobody is told of the 500, and it is no failure of the server.
        debug?.('answered 500 to a client that had disconnected');
      } else {
        // A failure of the server itself, not of the request: the SDK reports
        // its cause to the debug log only, so say at the default level that it
        // happened.
        printMessage(
          'MCP HTTP handler error: a request was answered 500 (the cause is in the log at --mcp-log-level debug)',
          'error'
        );
      }
    }
    if (res.statusCode === 413) {
      // The SDK answers with its own sentence. What it cannot say is how this
      // server raises the cap: that stays here, in the log.
      debug?.(
        `rejected: 413 request body over the limit of ${maxBodySizeBytes} bytes; raise it with --max-body-size <bytes> or FRODO_MCP_MAX_BODY_SIZE`
      );
    }
  } finally {
    limiter.release();
  }
}

/**
 * Writes a web-standard {@link Response} (from an SDK helper like
 * `oauthMetadataResponse`/`bearerAuthChallengeResponse`) to a raw Node
 * `ServerResponse`. Discovery documents and OAuth error bodies are always
 * small, fully-buffered JSON — no streaming needed.
 */
async function writeWebResponse(
  res: ServerResponse,
  response: Response
): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * Reads the raw body from an incoming HTTP request, refusing to buffer past
 * `maxBytes`. The bounded-accumulation core `readJsonBody` and the
 * `/oauth2/token` proxy route both build on -- see this function's own
 * remarks there for why the cap works even against a Content-Length-less
 * chunked upload.
 */
function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    const rejectTooLarge = (receivedBytes: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      // Stop buffering; the remaining stream data is discarded (the caller
      // destroys the socket after answering 413 — there is nothing useful
      // left to read).
      req.pause();
      reject(
        new McpHttpBodyTooLargeError(
          `Request body exceeded the ${maxBytes}-byte limit`,
          receivedBytes
        )
      );
    };
    req.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        // Report what was actually OBSERVED, not the cap: at this point
        // totalBytes is the first total that crossed the limit (the chunk
        // that tripped it included), which is honest and — for the common
        // small-overshoot case — close to the body's true size. (The old
        // behavior reported `maxBytes` here, which named the limit twice —
        // once as `receivedBytes`, once as `limitBytes`.)
        rejectTooLarge(totalBytes);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err);
    });
  });
}

/**
 * Reads and parses the JSON body from an incoming HTTP request, refusing to
 * buffer past `maxBytes`.
 *
 * The accumulation cap is what makes the read bounded: chunks past the limit
 * stop being buffered immediately and the promise rejects mid-stream, so a
 * Content-Length-less chunked upload cannot grow the buffer without bound.
 * The reported `receivedBytes` is the byte
 * count actually observed up to and including the chunk that tripped the cap
 * (never more — the stream is not read past that point — and only equal to
 * the limit in the single-chunk-overshoot corner).
 */
async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number
): Promise<unknown> {
  const raw = await readRawBody(req, maxBytes);
  return JSON.parse(raw.toString('utf8'));
}

function getSingleHeaderValue(
  req: IncomingMessage,
  headerName: string
): string | undefined {
  const raw = req.headers[headerName];
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw) && raw.length > 0) {
    return raw[0];
  }
  return undefined;
}

/**
 * Why a Host header is refused, or undefined for one that is a host and port,
 * and for none at all. A host and port holds no `@`, `/`, `?`, `#` or `\`.
 */
function hostHeaderProblem(hostHeader: string | undefined): string | undefined {
  if (!hostHeader) return undefined;
  if (hostHeader.includes('@')) {
    return 'the Host header must not carry credentials';
  }
  if (/[/?#\\]/.test(hostHeader) || !URL.canParse(`http://${hostHeader}`)) {
    return 'the Host header is not a host and port';
  }
  return undefined;
}

/** A request target or an origin as it may be logged: without user info. */
function withoutUserInfo(text: string): string {
  return text.replace(/(\/\/)[^/]*@/g, '$1');
}

function writeBadRequest(res: ServerResponse, problem: string): void {
  writeJsonRpcErrorResponse(res, 400, {
    jsonrpc: '2.0',
    id: null,
    error: { code: -32000, message: `Bad Request: ${problem}` },
  });
}

/**
 * The host and port of a Host header, as they may be logged: credentials in it
 * (`user:password@host`) are cut out, and text that is not a host is not echoed.
 */
function hostHeaderForLog(hostHeader: string | undefined): string {
  if (!hostHeader) return '(none)';
  try {
    return new URL(`http://${hostHeader}`).host;
  } catch {
    return '(not a host)';
  }
}

function writeJsonRpcErrorResponse(
  res: ServerResponse,
  statusCode: number,
  payload: {
    jsonrpc: '2.0';
    id: string | number | null;
    error: {
      code: number;
      message: string;
      data?: unknown;
    };
  },
  extraHeaders?: Record<string, string>
): void {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    ...extraHeaders,
  });
  res.end(safeJsonStringify(payload));
}

/**
 * The result of an MCP tool that succeeded: the result of the library as indented JSON text, as long as it
 * fits the inline limit of the transport. A larger result is replaced by one that says so (see
 * `buildTruncatedSuccessPayload`).
 * @param {unknown} result what the tool runtime of the library returned
 * @returns {{content: {type: 'text'; text: string}[]}} the result to send to the MCP client
 */
export function buildSuccessResult(
  result: unknown,
  secrets: readonly unknown[] = []
): {
  content: { type: 'text'; text: string }[];
} {
  const serialized = successResultText(result, secrets);
  const payloadSizeBytes = Buffer.byteLength(serialized, 'utf8');
  const inlineLimitBytes = getInlineResultLimitBytes(result);
  if (payloadSizeBytes <= inlineLimitBytes) {
    return {
      content: [
        {
          type: 'text' as const,
          text: serialized,
        },
      ],
    };
  }

  const truncatedPayload = buildTruncatedSuccessPayload(
    result,
    payloadSizeBytes,
    inlineLimitBytes
  );
  return {
    content: [
      {
        type: 'text' as const,
        text: successResultText(truncatedPayload, secrets),
      },
    ],
  };
}

/**
 * Returns the inline payload-size limit for a given MCP tool result.
 * Discovery payloads are intentionally allowed to be larger so agents can
 * inspect full operation contracts without losing fields to transport truncation.
 */
function getInlineResultLimitBytes(result: unknown): number {
  const data =
    result && typeof result === 'object'
      ? (result as { data?: unknown }).data
      : undefined;
  if (
    result &&
    typeof result === 'object' &&
    (result as Record<string, unknown>).toolName === 'frodo_discover' &&
    data &&
    typeof data === 'object' &&
    'operationDetailsByType' in data
  ) {
    return MAX_INLINE_DISCOVERY_RESULT_BYTES;
  }
  return MAX_INLINE_RESULT_BYTES;
}

/**
 * The fields in front of `data` with which the library says whether a list or search result is complete.
 * When this transport replaces the data of a result, the page that these fields describe is no longer in
 * the response: it sets `truncated` and `returned` itself, keeps `total` and drops the pointers that
 * lead past that page.
 *
 * The library does not export these names, so this list repeats them. A field that the library adds in
 * front of `data` is not dropped here and would keep describing a page that was not delivered: the
 * end-to-end test of the library's fields against the fake tenant is what catches that drift.
 */
const LIST_COMPLETENESS_FIELDS = new Set([
  'truncated',
  'returned',
  'total',
  'nextPageOffset',
  'nextPageToken',
  'warning',
]);

/**
 * The entries of `metadata.pagination` that lead to a page of the result that was not delivered once this
 * transport has replaced the data: the continuation, the flag that more follow, and the library's warning
 * that names the continuation.
 */
const PAGINATION_CONTINUATION_FIELDS = new Set([
  'hasMore',
  'nextPageOffset',
  'nextPageToken',
  'warning',
]);

/**
 * Brings the `metadata.pagination` of the library in line with a result whose data was replaced: it holds no
 * item (`returnedCount: 0`), it is cut (`isPartial: true`), and nothing leads to a next page. The other
 * entries (the total and what the caller requested) stay.
 * @param {unknown} pagination the `metadata.pagination` of the library result, when there is one
 * @returns {unknown} the pagination to send in its place
 */
function describeReplacedPagination(pagination: unknown): unknown {
  if (
    !pagination ||
    typeof pagination !== 'object' ||
    Array.isArray(pagination)
  ) {
    return pagination;
  }
  return {
    ...Object.fromEntries(
      Object.entries(pagination).filter(
        ([key]) => !PAGINATION_CONTINUATION_FIELDS.has(key)
      )
    ),
    isPartial: true,
    returnedCount: 0,
  };
}

/**
 * What the library knows about the capability that produced a result, as far as the text of a replaced result
 * needs it: whether it reads a list or search page by page, and the sentence that its descriptor carries on how
 * to narrow a result that is large.
 */
type ReplacedResultFacts = {
  supportsPaging: boolean;
  largeResultHint?: string;
};

let replacedResultFacts: Map<string, ReplacedResultFacts> | undefined;

/**
 * The facts of the capability with this id, read from the capability inventory of the library once, when the first
 * result is replaced. A result of a tool that is not a capability (the discovery tool, the search for capabilities)
 * has no id and no facts, and neither has one that the inventory does not list.
 *
 * The result has been produced already (a write may have been made), so a failure to read the inventory must not
 * turn it into an error: the text is then the one for a capability without facts, and the next replaced result
 * reads the inventory again.
 * @param {unknown} descriptorId the `descriptorId` of the result of the library
 * @returns {ReplacedResultFacts | undefined} what the inventory says about the capability, when it lists it
 */
function findReplacedResultFacts(
  descriptorId: unknown
): ReplacedResultFacts | undefined {
  if (typeof descriptorId !== 'string') {
    return undefined;
  }
  try {
    replacedResultFacts ??= new Map(
      frodo.mcp.buildCapabilityInventory().map((capability) => [
        capability.id,
        {
          supportsPaging: capability.supportsPaging,
          largeResultHint: capability.largeResultHint,
        },
      ])
    );
  } catch {
    return undefined;
  }
  return replacedResultFacts.get(descriptorId);
}

/**
 * What to do next with a result that was replaced, in the words of the tool that produced it: the argument
 * that asks for fewer items is `pageSize` on a list or search read of a capability that pages (the library
 * reports `metadata.pagination` for those and for no other result), `limit` for `frodo_find_capabilities`, and for
 * any other result the hint that the descriptor of the capability carries, or none. The text names only what
 * the capability has.
 * @param {Record<string, unknown>} resultObject the result of the library
 * @param {Record<string, unknown>} metadataObject its `metadata`
 * @param {ReplacedResultFacts | undefined} facts what the library says about the capability, when it has an id
 * @returns {string} the advice, one or two sentences
 */
function describeWhatToDoAfterReplacement(
  resultObject: Record<string, unknown>,
  metadataObject: Record<string, unknown>,
  facts: ReplacedResultFacts | undefined
): string {
  if (resultObject.toolName === 'frodo_find_capabilities') {
    return 'Repeat the same request with a smaller limit; otherwise narrow the request.';
  }
  const isListOrSearch =
    typeof metadataObject.pagination === 'object' &&
    metadataObject.pagination !== null &&
    facts?.supportsPaging !== false;
  return isListOrSearch
    ? 'Repeat the same request with a smaller pageSize; if a single item is too large, read it with a more specific read that names it by id; otherwise narrow the request.'
    : (facts?.largeResultHint ?? 'Narrow the request.');
}

/**
 * Replaces oversized inline payloads with a summary/truncation envelope.
 *
 * The replacement says so in the first fields of the result as well, in front of `data` and of the
 * library's `warnings`: `truncated: true`, `returned: 0` (no item of `data` is in the response), the `total`
 * that the library reported (when it did) and a `warning` that names what to do. `metadata.pagination`
 * agrees: nothing returned, partial, no pointer to a next page. What to do is the hint that the descriptor of
 * the capability carries when there is one (`metadata.result.warning` keeps it as the library wrote it), and
 * otherwise a text that names only what the capability has. Every other field of the result keeps its place.
 * @param {unknown} result the result of the library, larger than the inline limit
 * @param {number} payloadSizeBytes the size of the indented JSON text of the result
 * @param {number} inlineLimitBytes the limit that applied to this result
 * @returns {unknown} the result to send in its place
 */
function buildTruncatedSuccessPayload(
  result: unknown,
  payloadSizeBytes: number,
  inlineLimitBytes: number
): unknown {
  const resultObject =
    result && typeof result === 'object'
      ? (result as Record<string, unknown>)
      : { data: result };
  const metadataObject =
    resultObject.metadata && typeof resultObject.metadata === 'object'
      ? (resultObject.metadata as Record<string, unknown>)
      : {};
  const existingResultMetadata =
    metadataObject.result && typeof metadataObject.result === 'object'
      ? (metadataObject.result as Record<string, unknown>)
      : {};
  const facts = findReplacedResultFacts(resultObject.descriptorId);
  const advice = describeWhatToDoAfterReplacement(
    resultObject,
    metadataObject,
    facts
  );
  const note = `Result exceeded the inline response limit. ${advice}`;
  const replacedMetadata = {
    ...metadataObject,
    ...('pagination' in metadataObject && {
      pagination: describeReplacedPagination(metadataObject.pagination),
    }),
    result: {
      ...existingResultMetadata,
      payloadSizeBytes,
      payloadSizeHuman: formatByteSize(payloadSizeBytes),
      isLarge: true,
      isTruncated: true,
      // The hint of the descriptor is what the library wrote here; keep it, as it is the capability's own.
      warning: facts?.largeResultHint ?? note,
    },
  };
  // What the result says in front of its data, where the library puts its own fields.
  const completeness = {
    truncated: true,
    returned: 0,
    ...('total' in resultObject && { total: resultObject.total }),
    warning: `Result is not complete: it is larger than the inline response limit of ${inlineLimitBytes} bytes (this one is ${payloadSizeBytes} bytes), so data was replaced and holds none of the result. ${advice}`,
  };
  const replacedData = {
    _truncated: true,
    message: note,
  };

  // The fields of the library keep their order; the ones that described its page are replaced in front of data,
  // and in front of `warnings` too, which the library puts after them: what says the result was cut comes first.
  const replaced: Record<string, unknown> = {};
  let completenessPlaced = false;
  const placeCompleteness = () => {
    if (!completenessPlaced) {
      Object.assign(replaced, completeness);
      completenessPlaced = true;
    }
  };
  for (const [key, value] of Object.entries(resultObject)) {
    if (LIST_COMPLETENESS_FIELDS.has(key)) {
      continue;
    }
    if (key === 'data') {
      placeCompleteness();
      replaced.data = replacedData;
    } else if (key === 'warnings') {
      placeCompleteness();
      replaced.warnings = value;
    } else if (key === 'metadata') {
      replaced.metadata = replacedMetadata;
    } else {
      replaced[key] = value;
    }
  }
  if (!('data' in replaced)) {
    placeCompleteness();
    replaced.data = replacedData;
  }
  if (!('metadata' in replaced)) {
    replaced.metadata = replacedMetadata;
  }
  return replaced;
}

/**
 * Runs one tool call and writes what came of it as the result the client
 * receives: the value the call returned, or the error it raised, each as text
 * that is scrubbed of known values (see `scrubResultText`).
 * @param {() => Promise<unknown>} run the tool call
 * @param {AuthInfo | undefined} authInfo what the verified request carried (the resource-server mode)
 * @returns {Promise<object>} the result of the tool, for the MCP client
 */
export async function replyToTool(
  run: () => Promise<unknown>,
  authInfo?: AuthInfo
): Promise<
  ReturnType<typeof buildSuccessResult> | ReturnType<typeof buildErrorResult>
> {
  try {
    return buildSuccessResult(await run(), requestSecrets(authInfo));
  } catch (err) {
    return buildErrorResult(err, requestSecrets(authInfo));
  }
}

/**
 * The values of one request that the state does not hold: what the verified
 * request of the caller carried (its access value, its session value and the key of the
 * service account its claims were mapped to), in the resource-server mode.
 * @param {AuthInfo | undefined} authInfo what the verified request carried
 * @returns {unknown[]} the values to look for, with the state, in the text of a result
 */
function requestSecrets(authInfo?: AuthInfo): unknown[] {
  return [
    authInfo?.token,
    authInfo?.extra?.sessionToken,
    authInfo?.extra?.resolvedServiceAccountJwk,
  ];
}

/**
 * The text of a result that succeeded. A server that shows secrets (`--show-secrets`) writes the data as the tenant
 * holds it: a text that was put in the place of a value would be stored by a write that sends the object back. Only the
 * values that the server holds for its own connection, and those of the request, are replaced there. An error inside
 * the result (an error that was written out, the failures of a run of many items) is still an error, and is scrubbed as
 * one.
 * @param {unknown} result what the tool runtime of the library returned, or what stands for it
 * @param {readonly unknown[]} secrets the values of the request, besides the state
 * @returns {string} the text that may be sent
 */
function successResultText(
  result: unknown,
  secrets: readonly unknown[]
): string {
  const text = safeJsonStringify(result);
  if (state.getShowSecretsInToolResults?.() !== true) {
    return scrubResultText(text, secrets);
  }
  const written = JSON.parse(text) as { itemResults?: unknown } | null;
  // the failures of a run of many items, which stand beside its data
  if (written?.itemResults !== undefined) {
    written.itemResults = withErrorsScrubbed(
      written.itemResults,
      secrets,
      true
    );
  }
  return scrubKnownValues(
    safeJsonStringify(withErrorsScrubbed(written, secrets)),
    liveSecrets(state, ...secrets),
    [],
    { knownValuesOnly: true }
  );
}

/**
 * A value of a result with every error inside it scrubbed as the text of an error is.
 * @param {unknown} value plain data, as JSON reads it
 * @param {readonly unknown[]} secrets the values of the request, besides the state
 * @param {boolean} isError true when the value is known to be about errors
 * @returns {unknown} the value, with each error in it replaced by its scrubbed form
 */
function withErrorsScrubbed(
  value: unknown,
  secrets: readonly unknown[],
  isError = false
): unknown {
  if (value === null || typeof value !== 'object') return value;
  const { name, message, originalErrors } = value as Record<string, unknown>;
  if (
    isError ||
    Array.isArray(originalErrors) ||
    (typeof name === 'string' &&
      name.endsWith('Error') &&
      typeof message === 'string')
  ) {
    const scrubbed = scrubResultText(safeJsonStringify(value), secrets, true);
    try {
      return JSON.parse(scrubbed);
    } catch {
      return scrubbed;
    }
  }
  if (Array.isArray(value)) {
    return value.map((entry) => withErrorsScrubbed(entry, secrets));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, member]) => [
      key,
      withErrorsScrubbed(member, secrets),
    ])
  );
}

/**
 * The last step before a tool result leaves the process: the known values of
 * the connection and of the request, and `Bearer` values, are replaced by
 * `<redacted>` (see `utils/domain/McpResultScrub.ts`).
 * @param {string} text the text of the result
 * @param {readonly unknown[]} secrets the values of the request, besides the state
 * @returns {string} the text that may be sent
 */
function scrubResultText(
  text: string,
  secrets: readonly unknown[],
  errorText = false
): string {
  return scrubKnownValues(
    text,
    liveSecrets(state, ...secrets),
    sensitiveNames(state),
    { errorText }
  );
}

/**
 * Safely stringifies a payload for MCP transport output.
 */
function safeJsonStringify(payload: unknown): string {
  try {
    return JSON.stringify(payload, null, 2) ?? 'null';
  } catch {
    return JSON.stringify(String(payload), null, 2);
  }
}

/**
 * Formats byte counts for human-readable MCP payload metadata.
 */
function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * The result of an MCP tool that failed: the error of the library, then the advice of this command line for
 * the conditions that have a code (ErrorCodeHints), then the note for a session that needs re-authentication.
 * @param {unknown} err the error that the tool raised
 * @param {readonly unknown[]} secrets the values of the request that the state does not hold, which are scrubbed from the text as well
 * @returns {{content: {type: 'text'; text: string}[]; isError: true}} the result to send to the MCP client
 */
export function buildErrorResult(
  err: unknown,
  secrets: readonly unknown[] = []
): {
  content: { type: 'text'; text: string }[];
  isError: true;
} {
  let errorText = 'Error: ';

  if (err instanceof Error) {
    // If it's a FrodoError with nested originalErrors, get combined message
    if (typeof (err as any).getCombinedMessage === 'function') {
      errorText += (err as any).getCombinedMessage();
    } else if (
      (err as any).originalErrors &&
      Array.isArray((err as any).originalErrors)
    ) {
      // Fallback: manually build chain for non-getCombinedMessage errors
      errorText += err.message;
      const originalErrors = (err as any).originalErrors as Error[];
      for (const nested of originalErrors) {
        errorText += `\n  → ${nested.name || 'Error'}: ${nested.message}`;
      }
    } else {
      errorText += err.message;
    }
  } else {
    errorText += String(err);
  }

  // The library states what is wrong; how to fix it is ours
  const hint = errorHintFor(err);
  if (hint) errorText += `\n\n${hint}`;
  // and so is the way on after a write of static configuration that the tenant
  // refused as not editable, which the platform words and no code of the
  // library marks
  const dccHint = dccMcpHintFor(
    err,
    state.getDirectConfigurationControl?.() === true
  );
  if (dccHint) errorText += `\n\n${dccHint}`;

  // A browser-login session's credential expired with no unattended
  // refresh path (see BaseApi.ts's throwCannotSilentlyRefresh(), which sets
  // this flag) — an MCP server process can't complete a fresh interactive
  // browser round trip on its own, so this is terminal for the rest of the
  // process's life, not just this one call. Every further AM/IDM-touching
  // tool call will hit the same underlying cause, so surfacing this note on
  // every subsequent error (not just the first) is accurate, not noisy.
  if (state.getNeedsReauthentication()) {
    errorText +=
      '\n\nThis MCP server session needs re-authentication and cannot silently refresh itself. Restart the server after completing a fresh interactive login (e.g. `frodo login --browser`).';
  }

  return {
    content: [
      {
        type: 'text' as const,
        text: scrubResultText(errorText, secrets, true),
      },
    ],
    isError: true as const,
  };
}

type FrodoInstance = ReturnType<typeof frodo.mcp.resolveRequestScopedFrodo>;

/**
 * Resolves the Frodo instance to use for one MCP request.
 *
 * @remarks
 * `frodo mcp server start` authenticates one `Frodo` singleton at startup
 * and reuses it for every request, to avoid a redundant re-authentication
 * round trip on every tool call. But a dispatch call's `realm` argument is
 * meant to scope just that one call (see `applyDispatchScopeOverride` in
 * frodo-lib's `ToolRuntime.ts`) — handing back the shared singleton
 * unconditionally would silently ignore it, since the singleton's own
 * realm was fixed once at startup and never changes. This falls back to a
 * genuinely realm-scoped instance (via
 * {@link frodo.mcp.resolveRequestScopedFrodo})
 * only when `context` actually asks for a realm different from the
 * singleton's, and is otherwise a plain passthrough.
 *
 * Exported and pure (the singleton's realm is passed in rather than read
 * from the shared `state` singleton directly) so this realm-scoping
 * decision has direct unit test coverage — silently ignoring `context`
 * for every call is exactly the bug this guards against, and it was only
 * caught by live testing, not a type error.
 *
 * @param context Request-scoped runtime auth context (see
 * {@link buildRequestContext}).
 * @param frodoSingleton The server's pre-authenticated Frodo singleton.
 * @param singletonRealm The realm `frodoSingleton` is currently scoped to.
 * @returns `frodoSingleton` when no realm override applies, otherwise a
 * fresh instance scoped to the requested realm.
 */
export async function resolveFrodoForMcpRequest(
  context: McpRuntimeRequestContext,
  frodoSingleton: FrodoInstance,
  singletonRealm: string | undefined
): Promise<FrodoInstance> {
  const requestedRealm = frodoSingleton.mcp.getRealmFromContext(context);
  if (!requestedRealm || requestedRealm === singletonRealm) {
    return frodoSingleton;
  }
  return frodoSingleton.mcp.resolveRequestScopedFrodo(context);
}

/**
 * What every context of a request carries besides its credential.
 */
type RequestContextBase = Pick<McpRuntimeRequestContext, 'requestId'> & {
  trace?: McpToolRuntimeTraceHandler;
};

/**
 * The context of a request that is served with the service account that the state holds, or `undefined` when it
 * holds none.
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext | undefined} the context, or `undefined`
 */
function serviceAccountContext(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext | undefined {
  const serviceAccountId = state.getServiceAccountId();
  const serviceAccountJwk = state.getServiceAccountJwk();
  if (host && serviceAccountId && serviceAccountJwk) {
    return {
      ...base,
      auth: {
        mode: 'service-account',
        host,
        serviceAccountId,
        serviceAccountJwk: JSON.stringify(serviceAccountJwk),
        realm,
        deploymentType: state.getDeploymentType(),
        allowInsecureConnection: state.getAllowInsecureConnection(),
        debug: state.getDebug(),
        curlirize: state.getCurlirize(),
      },
    };
  }
  return undefined;
}

/**
 * The context of a request that is served with the user name and the password that the state holds, or
 * `undefined` when it holds no pair.
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext | undefined} the context, or `undefined`
 */
function adminAccountContext(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext | undefined {
  const username = state.getUsername();
  const password = state.getPassword();
  if (host && username && password) {
    return {
      ...base,
      auth: {
        mode: 'admin-account',
        host,
        username,
        password,
        realm,
        deploymentType: state.getDeploymentType(),
        allowInsecureConnection: state.getAllowInsecureConnection(),
        debug: state.getDebug(),
        curlirize: state.getCurlirize(),
      },
    };
  }
  return undefined;
}

/**
 * The context of a request that is served with an interactive login, or `undefined` when the state is not one
 * of an interactive login.
 *
 * The singleton was already authenticated via getTokensInteractive() at startup (see server-start.ts) for the
 * common case: this context only matters for the rarer per-call realm override that forces a *new* scoped
 * instance (resolveFrodoForMcpRequest), which still needs a real browser-login auth context (not the
 * state-config fallback) so the runtime's browserLoginPromptHandler gets used.
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext | undefined} the context, or `undefined`
 */
function browserContext(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext | undefined {
  if (host && state.getAuthMode() === 'interactive') {
    return {
      ...base,
      auth: {
        mode: 'browser',
        host,
        realm,
        deploymentType: state.getDeploymentType(),
        loginClientId: state.getBrowserLoginClientId(),
        loginScope: state.getBrowserLoginScope(),
        loginRedirectUri: state.getAdminClientRedirectUri(),
        useDeviceFlow: getUseDeviceFlow(),
        allowInsecureConnection: state.getAllowInsecureConnection(),
        debug: state.getDebug(),
        curlirize: state.getCurlirize(),
      },
    };
  }
  return undefined;
}

/**
 * The context of a request that is served with the state itself: the only mode that carries a session that a
 * process reused (a cached browser login) or an Amster login, which the library resolves from the state.
 *
 * When the credential that the process logged in with is known, the copy names it as the preferred credential of
 * the instance (`defaultCredential`), so that the library does not choose another one that the instance holds: a
 * service account that the state holds, or one that the environment of the process holds (every instance holds
 * that one, `FRODO_SA_ID` and `FRODO_SA_JWK`).
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @param {'browser' | 'amster'} [preferred] the credential that the process logged in with
 * @returns {McpRuntimeRequestContext} the context
 */
function stateConfigContext(
  realm: string | undefined,
  base: RequestContextBase,
  preferred?: 'browser' | 'amster'
): McpRuntimeRequestContext {
  return {
    ...base,
    auth: {
      mode: 'state-config',
      config: {
        ...state.getState(),
        realm,
        ...(preferred && { defaultCredential: preferred }),
      },
    },
  };
}

/**
 * The context of a request that is served with the user name and the password that the state holds, for a
 * process that logged in as that user, or `undefined` when the state holds no pair.
 *
 * The instance holds the user and nothing else of the state, and names the user as its preferred credential
 * (`defaultCredential`). The library lets an instance take a service account when it holds one and the
 * deployment is a Cloud deployment or of unknown type, unless the instance prefers another credential, and every
 * instance holds the service account of the environment of the process (`FRODO_SA_ID` and `FRODO_SA_JWK`), so
 * an instance that holds the user alone would log in as that service account. This is the same instance that the
 * mode of the admin account makes, with that one preference and the token cache of the process (the factory of
 * the admin account gets the cache from the runtime, which does that for its own two modes only).
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext | undefined} the context, or `undefined`
 */
function userLoginContext(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext | undefined {
  const username = state.getUsername();
  const password = state.getPassword();
  if (host && username && password) {
    return {
      ...base,
      auth: {
        mode: 'state-config',
        config: {
          host,
          username,
          password,
          realm,
          deploymentType: state.getDeploymentType(),
          allowInsecureConnection: state.getAllowInsecureConnection(),
          debug: state.getDebug(),
          curlirize: state.getCurlirize(),
          useTokenCache: state.getUseTokenCache(),
          tokenCachePath: state.getTokenCachePath(),
          defaultCredential: 'user',
        },
      },
    };
  }
  return undefined;
}

/**
 * The context of a request, from the credentials that the state holds, in the order of their strength as it
 * always was: a service account, else a user name and a password, else an interactive login, else the state
 * itself. This is how a process that recorded no login is served.
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext} the context
 */
function contextOfFirstHeldCredential(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext {
  return (
    serviceAccountContext(host, realm, base) ??
    adminAccountContext(host, realm, base) ??
    browserContext(host, realm, base) ??
    stateConfigContext(realm, base)
  );
}

/**
 * The context of a request, from the credential that the library recorded as the one the process logged in
 * with (see {@link describeCredentialSource} for the words of the sources). `undefined` when that credential is
 * not held any more, and for a word that is not one of the sources.
 *
 * Each context makes an instance that takes that credential and no other: a service account is the first
 * credential that the library takes anyway, a user is made with the preference for the user, and an interactive
 * login does not go through the choice at all. A cached browser session that a process reused and an Amster
 * login have no mode of their own in the runtime (the session or the key is in the state), so they are served
 * with a copy of the state that names them as the preferred credential. An Amster login needs the key: without
 * it the library would go on to the user.
 * @param {string | undefined} word the word of the recorded source
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {McpRuntimeRequestContext | undefined} the context, or `undefined`
 */
function contextOfRecordedCredential(
  word: string | undefined,
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): McpRuntimeRequestContext | undefined {
  switch (word) {
    case 'service-account':
      return serviceAccountContext(host, realm, base);
    case 'admin-account':
      return userLoginContext(host, realm, base);
    case 'browser':
      return (
        browserContext(host, realm, base) ??
        (host ? stateConfigContext(realm, base, 'browser') : undefined)
      );
    case 'amster':
      return host && state.getAmsterPrivateKey()
        ? stateConfigContext(realm, base, 'amster')
        : undefined;
    default:
      return undefined;
  }
}

/**
 * The context of a request, from the credential that the process logged in with, or what is wrong with that
 * credential. `undefined` when the library recorded no login, so the state decides (see
 * {@link contextOfFirstHeldCredential}). A record that cannot be read, a record that is not one of the sources
 * and a credential that is not held any more are each a problem, never another credential.
 * @param {string | undefined} host the host of the connection
 * @param {string | undefined} realm the realm of the request
 * @param {RequestContextBase} base what every context carries
 * @returns {{ context: McpRuntimeRequestContext } | { problem: string } | undefined} the context, the problem, or `undefined`
 */
function contextOfRecordedLogin(
  host: string | undefined,
  realm: string | undefined,
  base: RequestContextBase
): { context: McpRuntimeRequestContext } | { problem: string } | undefined {
  let recorded: unknown;
  try {
    recorded = state.getActiveCredentialSource();
  } catch {
    return {
      problem:
        'This server cannot tell which credential it logged in with, so the call was refused instead of being served with a credential that it chose itself.',
    };
  }
  if (recorded === undefined) {
    return undefined;
  }
  const word = describeCredentialSource(recorded as string);
  try {
    const context = contextOfRecordedCredential(word, host, realm, base);
    if (context) {
      return { context };
    }
  } catch {
    // the text of a getter that failed is not for the client: it can hold what the getter was reading
    return {
      problem: `The credential that this server logged in with (${word}) could not be read, so the call was refused instead of being served with another credential.`,
    };
  }
  return {
    problem: word
      ? `The credential that this server logged in with (${word}) is no longer held, so the call was refused instead of being served with another credential.`
      : 'This server recorded a credential that it does not know, so the call was refused instead of being served with a credential that it chose itself.',
  };
}

/**
 * Builds request-scoped runtime auth context from active frodo state (or,
 * for the OAuth resource-server mode, from a caller-verified `authInfo`).
 * Exported for direct unit coverage of the bearer-token branch, matching
 * `verifyMcpBearerAuthorization`'s own rationale.
 *
 * @remarks
 * A call that names a realm other than the one of the process is served by
 * an instance that is built from this context, so the context is built with
 * the credential that the library recorded as the one the process logged in
 * with (`state.getActiveCredentialSource()`). The library chooses that
 * credential by rules of its own (a preferred credential, a reused browser
 * session, the choice of the operator), and a consumer must not choose again:
 * a profile that holds a service account and a user, where the process logged
 * in as the user, would otherwise serve such a call with the service account.
 * Only when no login was recorded does the state decide, by the order of
 * `contextOfFirstHeldCredential`.
 *
 * A credential that was recorded and is not held any more, a record that is
 * not one of the sources, and a record or a credential that cannot be read
 * never fall through to another credential: the call throws, and nothing is
 * sent.
 *
 * Every other call is served by the instance of the process, which builds
 * nothing from the context, so its context is the one of the first credential
 * that the state holds, as it always was (and `frodo_discover` has to be able
 * to answer in any state).
 *
 * @param realmOverride The realm that the call names, if any.
 * @param trace The trace handler of the request, if any.
 * @param authInfo The verified identity of the request, in the resource-server mode.
 * @returns The context of the request.
 * @throws {Error} When a call needs an instance of its own and the credential that the process logged in
 * with cannot be used for it.
 */
export function buildRequestContext(
  realmOverride?: string,
  trace?: McpToolRuntimeTraceHandler,
  authInfo?: AuthInfo
): McpRuntimeRequestContext {
  const host = state.getHost();
  const realm = realmOverride ?? state.getRealm();
  const sharedContext = {
    requestId: crypto.randomUUID(),
    ...(trace && { trace }),
  };

  // Shared/OAuth-resource-server mode: this one request presented its own,
  // already-verified bearer token (verifyMcpOAuthBearerToken, called before
  // the transport ever saw this request) — it wins outright over every
  // ambient-state branch below, since in this mode the process itself never
  // logs in at all (no service account, no admin account, no browser
  // session — `host`/`deploymentType` are the only things configured on
  // `state`, for exactly this purpose).
  if (host && authInfo) {
    // External-IDP mode: the resource-server gate's resolveCredential hook
    // already mapped this request's claims to a specific additional
    // service account (buildClaimMappedCredentialResolver) — use that
    // instead of the caller's own (external, not AM-native) token, which
    // is never itself a usable AM credential in this mode.
    const resolvedServiceAccountId = authInfo.extra
      ?.resolvedServiceAccountId as string | undefined;
    const resolvedServiceAccountJwk = authInfo.extra?.resolvedServiceAccountJwk;
    if (resolvedServiceAccountId && resolvedServiceAccountJwk) {
      return {
        ...sharedContext,
        auth: {
          mode: 'service-account',
          host,
          serviceAccountId: resolvedServiceAccountId,
          serviceAccountJwk: JSON.stringify(resolvedServiceAccountJwk),
          realm,
          deploymentType: state.getDeploymentType(),
          allowInsecureConnection: state.getAllowInsecureConnection(),
          debug: state.getDebug(),
          curlirize: state.getCurlirize(),
        },
      };
    }
    return {
      ...sharedContext,
      auth: {
        mode: 'bearer-token',
        host,
        accessToken: authInfo.token,
        scope: authInfo.scopes?.join(' '),
        expiresAt: authInfo.expiresAt ? authInfo.expiresAt * 1000 : undefined,
        sessionId: authInfo.extra?.sessionToken as string | undefined,
        realm,
        deploymentType: state.getDeploymentType(),
        allowInsecureConnection: state.getAllowInsecureConnection(),
        debug: state.getDebug(),
        curlirize: state.getCurlirize(),
      },
    };
  }

  // The same condition as resolveFrodoForMcpRequest's: the call names a realm
  // other than the one of the process, so an instance is built from this
  // context and logs in with it.
  if (!realmOverride || realmOverride === state.getRealm()) {
    return contextOfFirstHeldCredential(host, realm, sharedContext);
  }
  const login = contextOfRecordedLogin(host, realm, sharedContext);
  if (login === undefined) {
    return contextOfFirstHeldCredential(host, realm, sharedContext);
  }
  if ('context' in login) {
    return login.context;
  }
  throw new Error(login.problem);
}

function buildTraceHandler(
  ctx: unknown,
  logger?: McpLogger
): McpToolRuntimeTraceHandler | undefined {
  if (
    !logger ||
    logger.level === 'off' ||
    !ctx ||
    typeof ctx !== 'object' ||
    !('mcpReq' in ctx) ||
    !ctx.mcpReq ||
    typeof ctx.mcpReq !== 'object' ||
    !('notify' in ctx.mcpReq) ||
    typeof ctx.mcpReq.notify !== 'function'
  ) {
    return undefined;
  }

  const notify = ctx.mcpReq.notify.bind(ctx.mcpReq) as (notification: {
    method: 'notifications/message';
    params: {
      level: McpProtocolLogLevel;
      data: unknown;
      logger: string;
    };
  }) => Promise<void>;

  return (event) => {
    logger.trace(event, ({ level, data }) => {
      return notify({
        method: 'notifications/message',
        params: { level, data, logger: 'frodo-cli' },
      }).catch(() => undefined);
    });
  };
}
