---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/McpServerOps.ts
  - src/ops/McpServerToken.ts
  - src/cli/mcp/**
issues:
  - rockcarver/frodo-cli#1851
supersedes:
  - 0021
seal: sha256-g1:8a88ff062d06cde4f2774059224ac1abbc09f8be011d75c578dc077078fd5204
---

# The MCP HTTP server requires a bearer token, on loopback too

## Context and problem statement

`frodo mcp server start --transport http` authenticates to the tenant once at startup, and every request it accepts then runs with those credentials. A listening port is therefore privileged, and a port on the loopback interface is reachable by every program and every user of the machine, not only by the person who started the server. Record 0021 asked for a token only when the server leaves loopback.

## Decision

- The server binds `127.0.0.1` on port 6277 by default. Nothing is exposed beyond the machine without deliberate configuration.
- `Host` and `Origin` headers are validated against the localhost set (a foreign `Host`, the shape of a DNS-rebinding attack, is answered with 403); `--allowed-hosts` extends the set.
- Every `POST /mcp` requires a bearer token, compared timing-safely; a failure gets 401 with a `WWW-Authenticate` challenge. `GET /health` stays open and answers only a fixed status.
- A token that the person who starts the server gives (`--mcp-auth-token`, else `FRODO_MCP_AUTH_TOKEN`) is the token.
- When none is given and the bind is a loopback one, the server makes a random token once, keeps it in `McpServerToken` of the frodo config directory, readable by its owner only, and uses it again at later starts.
- Binding a non-loopback address refuses to start unless a token is given, or `--oauth-resource-server` (each request then carries its own) or `--allow-unauthenticated` is passed.
- `--allow-unauthenticated` is the one, explicitly named, way to run without a token.
- A token is never printed or logged; the path of the file may be.
- Request bodies and concurrent requests are capped and over-limit requests are answered, not queued. The transport keeps no sessions.
- The shared-secret mode and the per-request OAuth resource-server mode (`--oauth-resource-server`) are mutually exclusive: a server is one or the other. The stdio transport opens no port and needs no token.

## Consequences

- A client of a local HTTP server has to be given the token once; deleting the file makes the next start make a new one.
- A script that starts the server without a token and calls it gets 401 until it sends the header or passes `--allow-unauthenticated`.
- Anyone widening the default bind or relaxing the token rule needs a new record.
