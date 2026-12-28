---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# A new command or data path keeps the hardening that the records say

## Context and problem statement

frodo holds the credentials of a tenant and moves its configuration through requests, files, terminals and servers. When this was decided, on 2026-12-27, the rules that protect a credential, and the computer that frodo runs on, had been built one path at a time, so a new command or data path could bring back a kind of problem that an older path no longer has.

## Decision

Before a change adds or changes a command, an option, a request, an output, a file that is read or written, a recording, a push or a server, its author checks it against the records below, and so does the reviewer. Each record holds its own rules.

- **What a person or a tool reads** (errors, messages, debug and curl output, recordings): [a secret is shown only where it was asked for](0035-a-secret-is-shown-only-where-it-was-asked-for.md), and what counts as a secret is [said in one module](0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md).
- **What goes into files:** [a pull or an export writes no secret in the clear](0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md), [an encrypted value of an export is bound to its place](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0048-an-encrypted-secret-of-an-export-is-bound-to-its-place-and-opens-only-where-an-export-writes-one.md), [private key material is never pulled](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0078-a-pull-never-writes-private-or-secret-key-material-and-the-variable-of-a-key-set-carries-the-realm-and-the-id.md).
- **What a push sends:** [secrets as the file and its variables give them, and no client secret dropped](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0049-a-push-sends-secrets-as-given-and-refuses-a-client-write-that-drops-one.md), [no credential variable of the process for a name that a file holds](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0046-a-name-that-a-file-holds-never-takes-a-credential-variable-of-the-process-and-the-names-that-were-taken-are-told.md), [a placeholder fills values and never member names](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0036-a-push-of-a-file-set-takes-a-placeholder-for-any-value-and-never-for-the-name-of-a-member.md), [an ESV placeholder names an ESV that exists](0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md).
- **Where a request goes:** [a credential goes only to the server that was asked](0036-a-credential-goes-only-to-the-server-that-was-asked.md), [a request path stays on its route](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md), [a listed id addresses its own object or nothing](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0032-an-id-from-a-tenant-listing-is-refused-when-it-holds-a-question-mark-a-semicolon-or-a-blank-at-an-end.md), [no proxy script is run](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0037-a-proxy-setting-names-a-proxy-server-and-no-proxy-auto-config-script-is-run.md).
- **Files and names:** [a selector is a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md), [a file reference stays in the config folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0061-a-file-reference-must-stay-inside-the-config-folder.md), [a name of a tenant is one name](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0063-a-name-that-a-tenant-gives-is-one-name-in-the-config-folder.md), [no export, pull or push of a file set follows a link out of its folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0082-exports-pulls-and-pushes-stay-inside-their-folder-and-follow-no-link-out.md).
- **The terminal:** [no control sequence of a value but color and style reaches it](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0083-no-control-sequence-of-a-value-reaches-the-terminal.md).
- **What is typed and saved:** [a typed secret is not kept, and a switch with an effect is not saved](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0081-a-typed-secret-is-not-kept-and-a-switch-with-an-effect-is-not-saved.md).
- **Servers and browsers:** [the MCP HTTP server needs a token](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0073-the-mcp-http-server-requires-a-bearer-token-on-loopback-too.md), [its results mask secrets](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0039-an-mcp-result-masks-secrets-and-a-write-that-carries-the-mask-keeps-the-stored-value.md) and [it keeps its own credentials](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0084-the-mcp-server-keeps-its-credentials-and-goes-only-to-its-upstream.md), [the web console is a privileged loopback server](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0064-a-web-console-engine-that-ends-is-described-replaced-and-made-known-to-its-tab.md).
- **Signing in:** [one place](0021-the-library-resolves-credentials-in-one-place-behind-gettokens.md), [a chosen sign-in is never exchanged](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0038-a-chosen-sign-in-is-never-exchanged-for-another-credential.md), and no step up to a user login once the caller says that nobody can answer ([library](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0047-a-caller-that-cannot-be-asked-keeps-the-ladder-of-credentials-from-a-user-login.md), [command line](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0080-with-prompting-turned-off-no-command-goes-on-from-a-service-account-to-a-user-login.md)).

The rules for the change:

- A rule with a test gets the new case added to that test in the same pull request. For a path that no test reads, the pull request says how it was checked.
- A change that needs an exception to one of these rules starts with a record that decides it.
- A record accepted after this one binds by its own `applies-to`, whether it is listed here or not.

## Consequences

- This list is where a new path starts, not a second copy of the rules: a rule is read, and changed, in its own record.
- A report that one of these rules can be broken is handled as [core 0017](0017-security-reports-and-fixes-are-handled-privately-by-a-maintainer.md) says.
