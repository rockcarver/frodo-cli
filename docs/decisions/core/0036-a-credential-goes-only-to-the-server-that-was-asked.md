---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/api/**
  - src/ops/**
  - src/utils/RedirectGuard.ts
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# A credential goes only to the server that the request was made for

## Context and problem statement

A request of frodo can carry a credential in a header that an HTTP client does not treat as one (an API key and secret, a session value under the name of a custom cookie, a header override), and a body that signs in or writes. An HTTP client that follows a redirect to another server takes these along.

## Decision

- **One request layer.** A request that carries a credential is sent by an instance of the request layer of the library (`src/api/BaseApi.ts`), which gives every instance the redirect rule, the masked curl output and the view of its errors. An api module uses one of its generators.
- **Another server gets nothing that says who asks.** On a redirect to another host or port, or to another protocol other than from plain http to https on the default ports, only the headers that say nothing about the caller go along. A request that writes or signs in (any method but `GET`, `HEAD` and `OPTIONS`) never takes its body or a credential there: it is refused, except where HTTP makes it a `GET` (a `POST` answered with 301 or 302, any write answered with 303), which goes on with neither.
- **Outside the request layer,** a request that carries a credential, a code or a key (a `fetch` that the command line makes to another server) follows no redirect (`redirect: 'error'`).
- **No option turns this off.**

## Consequences

- A write that is redirected to another server and would keep its method fails with an error that names that server.
- A new credential header needs no entry in a list to stay with its server: only the headers that are listed as saying nothing about the caller travel.
- Tests: `api/BaseApi.redirect` in frodo-lib, and in frodo-cli `test/unit/mcp-server-ops` (a relayed token request follows no redirect).
