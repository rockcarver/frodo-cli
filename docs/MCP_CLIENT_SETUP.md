# Setting up Frodo MCP in an MCP Client

This guide covers how to configure an MCP client to connect to Frodo's MCP server (`frodo mcp server start`). For what the server does once connected -- capability discovery, policy presets, profiles, logging -- see the [MCP Server](../.github/README.md#mcp-server) section of the main README. This guide is only about the client-side wiring: where each client's config file lives and what to put in it.

MCP client configuration file formats are still evolving and differ from client to client. The examples below were verified against each client's own documentation at the time of writing; if a client has since changed its config schema, trust that client's own current docs over this file, and please open an issue or PR to update this guide.

## Prerequisites

- Frodo installed and on `PATH` (`npm i -g @rockcarver/frodo-cli`), or invoked via `npx @rockcarver/frodo-cli`.
- A saved [connection profile](../.github/README.md#connection-profiles) for the tenant you want the MCP server to target (`frodo conn add ...`), so `frodo mcp server start <profile>` doesn't need credentials on the command line or in a client config file.

Frodo's MCP server supports two transports (`frodo mcp server start --help` for the full flag list):

- **stdio** (default): the client launches `frodo mcp server start ...` as a subprocess and talks to it over stdin/stdout. This is what every example below uses -- it's the simplest, most widely supported option and needs no separate process management.
- **http** (`--transport http --bind-host <host> --port <port>`, default `127.0.0.1:6277`): you start the server yourself as a long-running process, and point a client that supports HTTP/SSE-based MCP servers at its URL instead of a launch command. Support for this varies more by client than stdio does, so prefer stdio unless you have a specific reason to run the server long-lived and shared across multiple client sessions. See [Running the HTTP transport](#running-the-http-transport) below for bind/auth/host options.

## VS Code Copilot (Agent Mode)

VS Code reads MCP server definitions from a `.vscode/mcp.json` file in the workspace root (or from VS Code's user-level MCP settings for a config you want available across projects). Its schema uses a top-level `servers` key -- not `mcpServers`, which is what Claude Desktop and some other clients use -- and requires an explicit `"type": "stdio"` on each entry.

`.vscode/mcp.json`:

```json
{
  "servers": {
    "frodo": {
      "type": "stdio",
      "command": "frodo",
      "args": ["mcp", "server", "start", "my-tenant"]
    }
  }
}
```

Replace `my-tenant` with the name of a saved connection profile. Restart VS Code (or reload the window) after adding or changing this file. Once the workspace opens, Copilot starts the server and its tools become available in Agent Mode.

## Claude Code

Claude Code is configured via the `claude mcp add` command rather than by hand-editing a config file directly (though it does write one under the hood). For a stdio server, options come before the server name, and `--` separates the server name from the command Claude Code should run:

```console
claude mcp add --transport stdio frodo -- frodo mcp server start my-tenant
```

Use `--scope project` instead of the default user scope if you want this registered only for the current project rather than for all of Claude Code. Verify with `claude mcp list`.

## Claude Desktop

Claude Desktop reads `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Its schema uses `mcpServers` as the top-level key, and typically infers stdio transport from the presence of `command`/`args` rather than requiring an explicit `type` field (unlike VS Code):

```json
{
  "mcpServers": {
    "frodo": {
      "command": "frodo",
      "args": ["mcp", "server", "start", "my-tenant"]
    }
  }
}
```

Restart Claude Desktop after editing this file for the change to take effect.

## Other MCP clients

Any MCP client that supports launching a local stdio server should work the same way: point it at the `frodo` executable with args `["mcp", "server", "start", "<profile>"]` (or the fully-qualified path/`npx @rockcarver/frodo-cli` invocation, if `frodo` isn't globally on `PATH` in that client's execution environment). Consult the client's own documentation for its specific config file location and key names.

## The AIC remote MCP server

PingOne Advanced Identity Cloud has a remote MCP server of its own, separate from Frodo's MCP server: it runs in the tenant and Frodo only turns it on or off. Ping documents it in [Enable the AIC remote MCP server](https://docs.pingidentity.com/pingoneaic/build-with-ai/aic-remote-mcp-server-enable.html). It is a feature of the environment, so `frodo feature` manages it:

1. Use a connection profile with a service account that has the scope `fr:idc:feature:*` (the scope is among the defaults of a service account that Frodo creates, where the tenant offers it).
2. Look at its state: `frodo feature describe -i remote-mcp my-tenant`.
3. Turn it on: `frodo feature install -i remote-mcp --wait my-tenant`.
4. Connect your MCP client to the server as Ping's page describes.
5. Turn it off again: `frodo feature uninstall -i remote-mcp my-tenant`.

`install` and `uninstall` ask before they start; `-y` answers the question for a script.

## Running the HTTP transport

`frodo mcp server start --transport http` serves the MCP endpoint at `POST /mcp` and a liveness probe at `GET /health` (`{"status":"ok"}`, no auth -- liveness probes must not need secrets). The default bind is `127.0.0.1:6277`, which only exposes the port to the local machine; everything below exists to safely widen that.

### Bearer-token auth (`--mcp-auth-token` / `FRODO_MCP_AUTH_TOKEN`)

Every `POST /mcp` request must carry an `Authorization: Bearer <token>` header. When you give no token, frodo makes one at the first start, keeps it in the file `McpServerToken` of the frodo config directory (`~/.frodo`, or `FRODO_CONFIG_PATH`), readable by you only, and uses it again at every later start, so a client is configured once. The start prints the path of the file, never the token. Copy the content of the file into the header of your client, for example:

```console
claude mcp add --transport http frodo http://127.0.0.1:6277/mcp --header "Authorization: Bearer $(cat ~/.frodo/McpServerToken)"
```

To make a new token, delete the file and start the server again. To run without a token, pass `--allow-unauthenticated`: every program and every user of the machine that can reach the port can then use the server.

Pass `--mcp-auth-token <secret>` to give the token yourself: every `POST /mcp` request must then carry a matching `Authorization: Bearer <secret>` header; requests without (or with a wrong) token get `401` and a `WWW-Authenticate: Bearer` challenge. The comparison is timing-safe. `GET /health` stays unauthenticated. The token value is never printed in logs or the startup summary, which only reports `HTTP auth: on`:

```console
frodo mcp server start --transport http --bind-host 0.0.0.0 --port 6277 --mcp-auth-token <secret> my-tenant
```

`my-tenant` selects the saved [connection profile](../.github/README.md#connection-profiles) to connect with: a unique substring of, or the alias for, one profile's host URL. It can also come from the `FRODO_HOST` environment variable (same resolution rules; the command-line argument wins if both are set). Without a tenant the server still starts and `/health` answers -- but it is connected to nothing, and every tool call fails; always give it a profile (or explicit `--host`/credentials). The tenant credentials come from that profile, so its stored password must be decryptable on this machine (the `masterkey.key` from the machine that saved the profile).

The token can instead come from the `FRODO_MCP_AUTH_TOKEN` environment variable -- preferred for anything long-lived, since the environment keeps the secret out of process listings (`ps`). The CLI flag wins when both are set; the flag exists for parity and quick testing.

Refusing an exposed bind without a token: binding a non-loopback host (`0.0.0.0`, a LAN address, a hostname -- anything that is not `127.x.y.z`, `[::1]`, or `localhost`) without a token **refuses to start**, because anything that can reach the port could drive tenant operations with the startup credentials. Pass `--mcp-auth-token <secret>` (or set the env var), or `--allow-unauthenticated` to accept that risk explicitly. The token that frodo makes is for a loopback bind only.

### Host allow-list (`--allowed-hosts`)

The server validates the `Host` header against an allow-list to stay safe against DNS rebinding. The default set is `localhost`, `127.0.0.1`, and `[::1]`; `--allowed-hosts <host...>` *extends* it (it does not replace it), and `host.docker.internal` is added automatically whenever the bind host is non-loopback -- the standard Docker Desktop/Linux `host-gateway` alias a bridge-network container uses to reach a server on the host itself:

```console
frodo mcp server start --transport http --allowed-hosts mcp.example.internal
```

### Containerized gateway on the same machine

The setup this section exists for: an AI gateway (or other MCP client) running in a Docker container on the same host as frodo. A bridge-network container cannot reach the host's `127.0.0.1` -- inside the container that is the container's own loopback, so the connection is refused. Point the container at the host instead (via `host.docker.internal`, or `extra_hosts: host-gateway:host-gateway` on Linux where the alias does not exist by default), and run frodo bound to a non-loopback interface with a token:

```console
frodo mcp server start --transport http --bind-host 0.0.0.0 --port 6277 --mcp-auth-token <secret> my-tenant
```

```yaml
# docker-compose fragment for the gateway container
services:
  gateway:
    extra_hosts:
      - "host.docker.internal:host-gateway"   # Linux: create the alias; Docker Desktop has it natively
    environment:
      FRODO_MCP_URL: http://host.docker.internal:6277/mcp
      FRODO_MCP_AUTH_TOKEN: <secret>          # same secret as frodo's --mcp-auth-token
```

The gateway then connects to `http://host.docker.internal:6277/mcp` with `Authorization: Bearer <secret>` on every request. No change to the gateway's image or network model is needed: opening the three gates (non-loopback bind, the `host.docker.internal` Host alias -- automatic --, and the token) is all frodo-side configuration. Note what the automatic alias does and does not cover: it accepts the `Host: host.docker.internal:6277` header that a container dialing the HOST machine sends. It does not accept the hostname of another CONTAINER on a shared network -- see the next section.

### Running frodo's MCP server itself in Docker (`Dockerfile`, `docker/docker-compose.yml`)

The repository ships a `Dockerfile` (multi-stage: `node:24-slim` build stage running `npm run build:only`, then a slim runtime stage containing only the self-contained `dist/` bundle -- the bundle compiles every dependency in, so the runtime image needs no `node_modules`) and an example compose stack in `docker/docker-compose.yml`. Build and run:

```console
FRODO_MCP_AUTH_TOKEN=<secret> docker compose -f docker/docker-compose.yml up -d --build
```

The compose service mounts your saved `~/.frodo/Connections.json` -- **and the `masterkey.key` that decrypts its stored passwords** -- read-only, sets `FRODO_HOST` to select which profile to connect with (a saved profile's host URL, a unique substring, or its alias; without it the container starts healthy but connected to nothing), binds the server on `0.0.0.0:6277` inside a user-defined bridge network (`mcpnet`), and healthchecks `GET /health` with a node one-liner (the slim base image has no wget/curl). A gateway co-located on the same network dials frodo by service DNS name -- `http://frodo-mcp:6277/mcp` -- with no host-gateway alias and no published port needed; the commented-out `gateway` block in the compose file shows the shape. The image runs as the non-root `node` user, `ENTRYPOINT` is `dist/launch.cjs`, which runs the CLI in its own process (PID 1 of the container, no second process, nothing forwards signals), and the connection-profile volume is the only state. The image's default CMD carries no tenant -- override it with the profile name as the final positional argument, or set `FRODO_HOST`, or the server starts unconnected. `docker stop` sends SIGTERM to PID 1, and the HTTP server handles it itself: the graceful shutdown described below, the port released, exit status 0. PID 1 ignores a signal that the process has no handler for, so during start-up (before the server has registered its handlers) SIGTERM would wait for Docker's grace period (10 seconds by default) and then be followed by SIGKILL; with `init: true` (the compose file sets it) or `docker run --init` a small init process is PID 1 and forwards the signal, so `docker stop` ends frodo promptly then as well.

> **Co-location requires the service name in the Host allow-list.** When the gateway dials `http://frodo-mcp:6277/mcp`, the `Host` header it sends is `frodo-mcp:6277` -- and that name is NOT in the default allow-list, and NOT covered by the automatic `host.docker.internal` alias (that alias only covers containers dialing the host machine). Without it the server answers `403 Invalid Host` before the token is ever checked. This is why the compose file's command line carries `--allowed-hosts frodo-mcp`: the service's DNS name must be allowed explicitly. If you rename the service (or run frodo under a different container name), allow that name instead.

### Operational hygiene: stop, lockfile, port auto, body/concurrency limits

Both `start` and `stop` resolve the lockfile directory at invocation time from `FRODO_CONFIG_PATH` (default `~/.frodo`), so the two must run with the SAME value of that variable: a server started with `FRODO_CONFIG_PATH=/var/frodo` writes its lockfile there, and a `stop` that runs without the variable looks in `~/.frodo`, finds nothing, and reports "no lockfile for port". Run them in the same shell/profile, or set the variable in both.

- **`frodo mcp server stop`** stops a running HTTP server cleanly: SIGTERM first (the server's own graceful shutdown runs -- log line, lockfile removal, port release), then, after 10 seconds, `--force` sends SIGKILL. It finds the process through the PID lockfile (`~/.frodo/mcp-http-<port>.pid`, honoring `FRODO_CONFIG_PATH`), refuses to signal a process that demonstrably is not frodo (PID-reuse guard, best-effort: `/proc/<pid>/cmdline` on Linux, `ps` elsewhere), removes stale lockfiles (recorded PID no longer alive) as a success, and says that there is nothing to stop, with exit code 0, when there is no lockfile for the port.
- **PID lockfile**: after a successful `listen()`, the transport writes `~/.frodo/mcp-http-<port>.pid` (`{pid, port, bindHost, startedAt}`); it is removed on every shutdown signal and on the crash path. A start that finds an existing lockfile naming a live PID reports that PID in its `EADDRINUSE` message (`frodo mcp server stop --port <port>`), and a dead PID is logged as stale (`overwriting stale lockfile for port N (recorded pid P is not running)`) and overwritten. Additive: servers started before this change work exactly as before, just without the lockfile.
- **`--port auto`** binds an OS-assigned ephemeral port; the listening line, heartbeat, startup summary log, and lockfile all report the RESOLVED port (this also fixes the long-standing wrong-print where `--port 0` echoed `0`). A dry run still shows the literal option value (`"port": "auto"` in the JSON summary -- no port is bound or printed, since nothing starts). Note the `--port 0` change of meaning: before this, a literal `0` bound an ephemeral port; it now means the DEFAULT port (6277) like any other invalid value -- use `--port auto` when you want the OS to pick.
- **`--max-body-size <bytes>`** (default 1048576 = 1 MiB; env `FRODO_MCP_MAX_BODY_SIZE`) bounds the accepted request body -- the MCP SDK's request handler enforces it, as a `Content-Length` check (reject before reading a byte) and as a cap on the bytes read for chunked/unannounced bodies. Over-limit requests are answered `413` with a JSON-RPC error (`-32000`, `Payload Too Large: Request body must not exceed <bytes> bytes`), and the socket is closed so the unread remainder is dropped. The answer does not say how to raise the cap; the server's log does, at `--mcp-log-level debug` (`rejected: 413 request body over the limit of <bytes> bytes; raise it with --max-body-size <bytes> or FRODO_MCP_MAX_BODY_SIZE`). The SDK's own default is 4 MiB, so frodo always passes it the cap. This is frodo transport policy, not MCP protocol behavior; the default is ~2.5x the largest payload observed in QA gateway crawls.
- **`--max-concurrent-requests <n>`** (default 64; env `FRODO_MCP_MAX_CONCURRENT_REQUESTS`) caps concurrent MCP handler executions; over-cap requests get an immediate `429` with `Retry-After: 1` (queue-less reject -- the client's/gateway's retry policy is the queue). The cap counts handler executions, not held sockets: a slow SSE stream mid-write still occupies a slot until its handler resolves.
- **`FRODO_MCP_HEARTBEAT_INTERVAL_MS`** overrides the 15-minute liveness heartbeat (clamped to a minimum of 1000 ms; invalid values keep the default). No CLI flag by design -- the use case is making the interval verifiable from a container/service definition.

### Observability (PID, heartbeat, crash lines)

The HTTP server is long-lived and usually watched remotely, so its log carries the basics a remote operator needs:

- The startup line names the server PID: `MCP HTTP server (pid 12345) listening on http://...` -- pair it with `lsof -iTCP:<port> -sTCP:LISTEN` when sorting out who holds a port.
- A liveness heartbeat is logged every 15 minutes (`heartbeat: MCP HTTP server still listening on ...`) so a silent process can be told apart from a hung one.
- Signals are logged as they arrive (`shutdown: received SIGHUP, shutting down MCP HTTP server`), so a remotely triggered shutdown leaves a record of why the server went down.
- **The server ends the sessions it created when it stops** (SIGTERM, SIGINT, SIGHUP, SIGQUIT on either transport, and stdin reaching end-of-file on stdio), including a `--dry-run` and a start that finds its port taken. A server that is stopped in one of these ways has come to its normal end: exit code 0. Which sessions it may end is the library's rule (core 0021), not a setting of the server. With the token cache on (the default), the login went into the cache and another server of the same host and identity may be using it, so nothing is logged out and the session expires by itself. With `--no-cache` the server logs out the session of its own login, and the session of each realm-overridden request when that request is over. A logout never fails or holds up the shutdown: the port and the lockfile are released first, a refused logout is one `warning: shutdown: Could not end the server session: ...` line (the exit code stays 0), and the server stops waiting after 3 seconds (`Ending the sessions took more than 3000 ms; ...`). If AM accepts the logout request and never answers it, the process itself ends when the request times out (30 seconds). A server that crashes (uncaught exception) or is killed with SIGKILL ends nothing.
- If the port is already taken, the `EADDRINUSE` message probes the incumbent's `/health` endpoint: when something answers, the message says an MCP server is already serving on that port; otherwise it falls back to the generic "another process is likely listening" wording with the `lsof` discovery hint. Either way the process exits with code 1.
- Process-level crashes in server mode log one timestamped line each (event `crash`): an uncaught exception logs the error and first stack frame, releases the port best-effort, and exits with code 1 (a supervisor should restart it). Unhandled promise rejections are owned by `frodo`'s own global handler (shared by every CLI command): they are logged -- the "please report this unhandled error" block -- and set the shell's eventual exit code to 1, while the server keeps serving. There is no additional server-specific rejection handler.
- Every request's path through the gates is visible at `--mcp-log-level debug` (`http` event: arrival with method/route-path/remote address -- the path only, never the query string, so secret material in a query parameter cannot be echoed into the log --, the deciding gate and value on each rejection -- including which gate rejected an unauthorized POST, without ever logging the Authorization header's contents -- and one acceptance line before the SDK handler answers; a request that the SDK handler refuses, or fails to answer, adds one line starting `sdk:` with its words as one JSON string, and a request answered `500` to a client that is still connected is also one line at the default level, `MCP HTTP handler error: a request was answered 500`, whose cause is the `sdk:` line before it). At the default `info` level the other per-request lines stay quiet.

Test/debug-only hook: setting `FRODO_MCP_CRASH_TEST=1` in the environment makes the HTTP server throw an uncaught exception shortly after it starts listening, so the crash path above (crash line, port release, exit code 1) can be exercised in a real spawned process. Never set it in production.

Note for `frodo`'s own entry (`launch.cjs`): it runs the CLI in its own process, with no second process in between. A signal delivered to that process -- a closing SSH session sending SIGHUP to the session leader, or `kill <pid>` -- is handled by the server itself (the graceful shutdown above), and the pid in the lockfile is that process. There is no second process, so killing that pid with SIGKILL cannot leave the server running behind it. To stop a server, use `frodo mcp server stop`; `pkill -f app.cjs` no longer finds it, because the command line names `launch.cjs`. Known limit: `frodo mcp server stop` reads a server that has ended but that its parent has not waited for (a zombie process) as still running, and answers exit 1 after its 10 seconds; shells, supervisors and init processes wait for their children, so this needs a parent that never does.

### Protocol-era handling (request metadata and batches)

`POST /mcp` is served by the MCP SDK's own request handler. Frodo keeps its policy in front of it -- the route, the `Host` and `Origin` checks, the bearer token or the OAuth verification, and the concurrency cap -- and decides nothing about the protocol itself. For every request the handler decides the protocol era, builds an MCP server for it from the same service, answers, and lets the server go, so no state is shared between two requests (the session and the token cache stay in the process, as before). Older gateway stacks (LiteLLM defaults to protocol revision 2025-11-25; Kong shipped 2025-06-18) speak an earlier MCP protocol era without the 2026 request-metadata headers. A request of that era, which carries no per-request protocol-version claim in its `_meta`, is served without configuration. A request that does carry a claim is of the 2026 era, and is served only if the claim names a revision the server supports (see below). What a client sees are the SDK's answers, in its words:

- A 2025-era call is answered as one event stream, as it always was. A 2026-era call is answered as one JSON body (as an event stream only when the tool sends notices before its result), and it needs no particular `Accept` header. A 2025-era call whose `Accept` lacks one of `application/json` and `text/event-stream` is answered `406`.
- An `initialize` that names a protocol version the server does not know is answered `200` with the newest 2025-era version it supports, as the stdio server does. A 2025-era call whose `MCP-Protocol-Version` header names an unknown version is answered `400` (-32000), naming the versions that are supported.
- A POST whose `Content-Type` is not `application/json` is answered `415`, and a body that is empty or not JSON `400` (-32700); all of them as JSON-RPC errors (-32000 unless a code is named). No `Mcp-Session-Id` is ever issued, and `GET`, `DELETE`, `OPTIONS` and `PUT` on `/mcp` are answered `405` by frodo itself, before the token is checked. A `Host` header that carries credentials (`user@localhost`) is answered `400` by frodo, before the `Origin` and the token are checked.
- An invalid `_meta` envelope (400 -32602): a request claiming the 2026-07-28 per-request envelope must carry BOTH required envelope keys -- the protocol-version claim (a string) AND `io.modelcontextprotocol/clientCapabilities` (a present object). Missing keys are reported first (`io.modelcontextprotocol/clientCapabilities: missing` when only the claim key is present, whatever the claim's value), then schema violations inside present keys (a non-string claim value, a non-object capabilities value). The one carve-out: an `initialize` whose claim lacks the capabilities key is still treated as the legacy handshake and answered normally. Notifications are validated narrower: a notification that claims `2026-07-28` is served with or without the capabilities key, and the only envelope rejection of a notification is a claim whose value is not a string (`400 -32602`, the claim key's type error).
- A claim of a revision that the server does not support, an older one such as `2025-11-25` or `2025-06-18` included, on a request or on a notification, with or without an `MCP-Protocol-Version` header: `400` -32022 `Unsupported protocol version: <revision>`, with `data.supported` (`["2026-07-28"]`, the one revision that a claim may name) and `data.requested`. A client that is told this retries with a revision from `data.supported` and the headers of the 2026 era that go with it (`MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` where the method has a name; without them the answer is `400` -32020, naming the header), or, as a client of the 2025 era does, without a claim at all (it names its version in `initialize` and in the `MCP-Protocol-Version` header only). A gateway that puts a claim of an older revision into the requests it forwards is not served: that is the answer of the SDK, and frodo does not change it. An `initialize` that carries such a claim together with the client capabilities is still the handshake of the 2025 era.
- An empty JSON-RPC batch (`[]`) or a batch containing any element with an envelope claim (400 -32600) -- the 2026 per-request envelope has no batch semantics, and the SDK rejects on claim presence whatever the claim's validity or era.
- A modern `MCP-Protocol-Version` header on a request without a complete envelope (400 -32602, listing every missing envelope key). A request that lacks a header that it needs, or whose headers the body contradicts: 400 -32020, naming the header (`MCP-Protocol-Version`, `Mcp-Method` or `Mcp-Name`). A claimed notification is checked less: it is refused (400 -32020) only when a header that it carries contradicts its body, and accepted (`202`) when a header is missing.
- A 2026-era `subscriptions/listen` is acknowledged and ends at once. The tool list of the server never changes, so every server it builds announces `tools.listChanged: false`, and a client that asks to hear of a change of the list is told that nothing will come; otherwise the open stream would hold one of the `--max-concurrent-requests` slots, and the shutdown, for as long as the client kept it.
- At shutdown the listener is drained first: a request that is running (a 2026-era tool call too) is finished and answered, and only then are the sessions ended and the process ends.
