---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/McpServerOps.ts
  - src/utils/domain/McpResultScrub.ts
  - src/cli/mcp/**
seal: sha256-g1:7272e4fffdf16f13f4c91195f14869902e061556605a0493d5b77fb5889d1ea3
---

# The MCP server keeps its credentials out of results, and sends a browser or a code only to its upstream

## Context and problem statement

`frodo mcp server start` gives an AI client what a tenant returns while it holds credentials of its own, and in OAuth mode it stands between a client and an authorization server.

## Decision

- **Every result of a tool is scrubbed last.** After the library has masked a result ([record 0039 of the library](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0039-an-mcp-result-masks-secrets-and-a-write-that-carries-the-mask-keeps-the-stored-value.md)), the command line replaces the values of the connection and of the request, the lines of sensitive headers and bearer tokens (`src/utils/domain/McpResultScrub.ts`). A new way out of the server passes this step.
- **With `--show-secrets`,** which only the person who starts the server gives, the data of a result keeps what the tenant holds. The values of the connection and of the request are still replaced, and errors are scrubbed as always.
- **The server takes no `--curlirize-secrets`.**
- **A browser goes only to the configured upstream.** `/oauth2/authorize` never redirects to an address that a request names; a client id that is not the registered one is answered by the server itself.
- **A code goes only to the configured token endpoint.** `/oauth2/token` passes the same `Host` and `Origin` check as `/mcp`, follows no redirect, and a successful answer is never logged.
- **An external identity provider is reached over https** (plain http for this computer only): its issuer, and the key set, authorization and token addresses of its discovery document. The document names the configured issuer (a slash at the end aside), and no redirect of the document or of the key set is followed; else the server does not start.
- **Who may call, and how the server signs in,** stand in [the token of the HTTP server](0073-the-mcp-http-server-requires-a-bearer-token-on-loopback-too.md) and [no user login by a server](0080-with-prompting-turned-off-no-command-goes-on-from-a-service-account-to-a-user-login.md).

## Consequences

- Tests in `test/unit/`: `McpResultScrub`, `mcp-server-ops` (the scrub of results, and the authorize and token proxy), `McpServerShowSecrets`, `McpServerHttpProcess` and `McpServerNoUserLogin`.
