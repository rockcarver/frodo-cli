---
status: proposed
date: 2026-12-26
decision-makers:
  - maintainers
applies-to:
  - src/ops/**
  - src/utils/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# What counts as a secret is said in one library module, and every pull of a configuration type says what it does with one

## Context and problem statement

[core 0013](0013-secrets-are-never-exported-in-the-clear.md) says that secrets are never exported in the clear. When this was decided, on 2026-12-26, several parts of the library and of the command line each decided on their own which values are secrets, and a pull wrote many configuration types as the tenant answered them.

## Decision

- What counts as a secret (names, shapes, places and their exceptions) is data in `src/utils/secrets/` of frodo-lib, on the facade as `frodo.utils.secrets`. Every output and every pull reads it there, and neither repository adds a list of its own.
- Every configuration type that a pull writes says in its descriptor (`secrets`) what its pull does about secrets, and a type that says nothing does not compile. A type is declared to hold none only with evidence: its pull writes a fixed set of members, or objects with made-up secrets on them were read on a tenant. A type that is not decided yet says so, and is written as before.
- A classic export writes no secret in the clear either: what a pull would replace, and what no variable can stand for, it encrypts with frodo's key ([core 0033](0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)), by the same rules of `utils/secrets`.
- A type with a rule fails closed. At a name or a shape of a secret a file holds only nothing (`null`, an empty text, object or list), a boolean, a whole reference (`&{name}` or `${name}`), the stock reference of ForgeOps for the secret of its resource server, or an encrypted value; a reference with a default (`&{name|default}`) is not a reference, because the default is in the clear. Anything else becomes a variable that a push fills, with a warning. A secret that no variable can stand for, such as a private key inside a script, gives the object no file. No option writes a secret. A push still takes a value that a person wrote into a file.
- A type says so when the platform substitutes no reference to an ESV in its objects, because they are dynamic configuration, such as a SAML entity provider. At a secret of such an object a reference to an ESV is a value: a pull writes a variable for it, and a push refuses it.
- A value that a secret label supplies gets no variable, as there is nothing to supply. For the secret of an OAuth2 client the label that the client names is enough, and a pull says so when no secret store of the realm maps it. For a value of a journey node, or the password of basic authentication of a remote SAML provider, a pull leaves the value out only where a secret store of the realm maps the label; where none does, or the mappings cannot be read, the value is written as any other secret.
- Adding a missed secret name, shape or exception later is a security fix and may go into a minor release, although a pull then writes another file.

## Consequences

- A new type needs its rule. A type that gains one changes the files that its pull writes, which is an entry in `MIGRATION.md`, and a push of them needs the variables.
- A warning does not change an exit code; an object that gets no file does.

## Known deviations

- Written against frodo-lib `66f73ab6` and frodo-cli `2a1962cd`.
- frodo-lib: the connector definitions and the remote proxies write references to ESVs, `&{esv...}`, of their own for the secrets that they told before the common rule, so that no reference that is released is renamed; the common rule names a variable for what else they hold.
- frodo-lib: a pull of service objects writes no file for an object that holds an encrypted value (`$crypto`), wherever it stands: a found object is data of the tenant, and the value can be a password hash (`src/ops/ManagedObjectOps.ts`).
- frodo-lib: a list of the connector servers that is no list of objects refuses the entity, as a secret cannot be told in it (`src/ops/IdmConfigOps.ts`).
- frodo-lib: a push of the authentication settings takes a shared secret only from a variable or a reference, not from a value that a person wrote into the file (`src/ops/AuthenticationSettingsOps.ts`): it refused such a value before the pull wrote variables, and still does.
- frodo-cli still keeps rules of its own: the scrubbing of MCP results (`src/utils/domain/McpResultScrub.ts`), of the web shell (`src/ops/ShellWebServerOps.ts`), the key sets (`src/ops/AgentKeySets.ts`), the user info of a host (`src/ops/SecurityOps.ts`) and a copy of the recording rules (`test/utils/recordingSecrets.mjs`). Each is replaced by a call of the library when the command line takes a release that has the rule; what stays there is what only the command line knows, such as the values of the current connection.
