---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/cli/config-manager/**
  - src/configManagerOps/**
  - src/ops/FileSetRuns.ts
  - src/ops/ApplicationConfigOps.ts
  - src/utils/domain/PlaceholderValues.ts
issues:
  - rockcarver/frodo-cli#1355
  - rockcarver/frodo-cli#1363
  - rockcarver/frodo-lib#1506
supersedes:
  - 0055
seal: sha256-g1:d37b407411a283b2576335ee2a03b7d7931ced670c1e2fc8be0295f67c47047c
---

# A pull never writes private or secret key material, and the variable of a key set carries the realm and the id

## Context and problem statement

A trusted JWT issuer, a software publisher, a remote consent agent, an AI agent, a CIMD profile and an OAuth2 client can have a `jwkSet`: the key set of the other party, which the server uses to verify what that party signs. It is meant to hold public keys, but nothing stops a person from storing a private or a symmetric key in it, and the files of these objects are meant to be committed. [Key material in agent files](0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md) decided that such a key set is never written and named its variable after the id alone, so objects with one id in two realms shared a variable. On 2026-12-26 the maintainers decided that every variable of a key set holds the realm. An accepted record is not edited, so this record replaces that one and carries over its decisions.

## Decision

1. **Never written.** A pull does not write a key set that holds a private or a symmetric key (a JWK with a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k` or `priv`, or the PEM block of a private key), or one that cannot be read. A key set with public keys only is written as it is. One private key among public ones makes the whole key set private. `config pull raw` is apart: it replaces the private members one by one with variables of its own (`${RAW_...}`).
2. **A placeholder instead,** `${APP_<REALM>_<ID>_JWKSET}`: the realm and the id of the object in upper case, a hyphen as `_`; where either is not readable that way, or the name would be too long, it ends with a checksum of the exact realm and id. A second key set of one object adds `_2`. It is the same name for an object of every type, and for the OAuth2 client of an application (the client id). It is meant to be filled, so it is not escaped.
3. **Whatever the source.** The rule is applied after the overrides are merged: an override that is a placeholder of the user's own is kept, and a key in an overrides file is replaced like any other.
4. **One notice per key set.** It names the object, the place and the variable, and never a part of the key. It is not a failure and changes no exit code.
5. **One place says it.** The library writes these files ([core 0028](core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)) and says what a key set is; no command keeps a rule of its own, and the command line prints the library's notices.
6. **A push fills it from the variable it names,** as JSON text, from `-E`, `--env-file` or the environment of the process. A variable without a value fails that file, names the variable, sends nothing for it and never stores the placeholder.
7. **No flag writes the key.** There is no option that puts a private key into a file.

## Consequences

- A file that was pulled before keeps its names and is pushed with them; the next pull writes the new ones, and the values are set under those.
- Keep in sync: the help of the pull and push commands that name the placeholder, `MIGRATION.md` and the tests.

## Alternatives considered

- **Keep `<ID>_JWKSET`:** two realms with one id share a variable, so their pushes have to be run apart.
- **The prefix of the object type in the name:** the server keeps the agents of a realm, of every type, in one namespace, so realm and id name one object.
