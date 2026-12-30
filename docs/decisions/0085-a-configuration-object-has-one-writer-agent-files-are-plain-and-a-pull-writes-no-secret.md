---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/DedicatedAgentKinds.ts
  - src/ops/ConfigManagerAgentKind.ts
  - src/ops/configManager/FrConfigOAuth2ClientOps.ts
  - src/configManagerOps/FrConfigOauth2AgentOps.ts
  - src/ops/ApplicationConfigOps.ts
  - src/cli/config-manager/**
  - test/unit/DedicatedAgentKinds.test.js
issues:
  - rockcarver/frodo-cli#1344
  - rockcarver/frodo-cli#1355
supersedes:
  - 0054
seal: sha256-g1:3445c15d39e5fa6e63066cdb04138eb981a06abc1a0f38c772c57fff8eda48d4
---

# A configuration object has one writer, agent files are plain, and a pull writes no secret

## Context and problem statement

[The record on agent files](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0054-a-config-manager-object-has-one-writer-and-agent-files-are-written-in-the-plain-shape.md) says that `pull oauth2-agents` and `push oauth2-agents` skip every type with a kind of its own, that a pull says how many properties it left out, and that an agent with a password gets a variable named after its id, with a warning when no override gives one. Since then the OAuth2 clients got commands of their own, and [the record that splits the agent types](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md) keeps `oauth2-agents` as a command that handles the clients and the agents. The files are written by the library now, which counts nothing that it leaves out and writes no variable for an agent password. This record replaces the older one as a whole, restates what stays, changes rules 1, 2, 5, 6 and 7 and adds rule 9.

## Decision

1. **One writer.** A type that has a command of its own is written by it; the deprecated `oauth2-agents` is the exception for the OAuth2 clients and the agents, which it handles as their two commands do. A command over several types leaves a type of the table of rule 2 to its command: nothing of it is read, written or imported and no file of the user changes, and where an entry of a config file that it reads, or a file that it would push, is of such a type, one warning per realm and type names that command. A skip is not an operation, so exit codes and `--allow-failures` do not change ([fail late](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)).
2. **Two families and a table.** The agents (`agents`) and the OAuth2 clients (`oauth-clients`) are types of their own. The other agent types with a command of their own are listed once, in `src/ops/DedicatedAgentKinds.ts`; OAuth2 clients are not in that table. A test fails when an entry has no `pull` and no `push` command of that name.
3. **A command per type**, opened when the maintainers order it. There is no single discovery kind for all agent types.
4. **Dynamic.** Agent types are dynamic configuration: they are in `pull all`, as a step each (`agents`, `oauth-clients` and one for each type of the table), and not in `pull all-static`. Changing that for a type is a decision of its own.
5. **Delete by the group of the type**, as [the record on deletes](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md) says.
6. **Plain shape.** Files under `realms/<realm>/realm-config/agents/**` are written in the plain shape: a property that is set as its value, an unset or inherited property left out, and a pull does not count or name what it left out. A push accepts the plain and the wrapped shape, and overrides apply to the plain value. OAuth2 clients stay in the folder `agents/OAuth2Client`.
7. **A pull writes no secret** ([core record](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)). Where the pull can write a variable it does, named after the realm and the id (the client secret `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET`, a key set `APP_<REALM>_<ID>_JWKSET`), and no variable where a secret label supplies the secret or the client uses none. A password that the server does not return, of an identity gateway, Java, web, 2.2 policy or shared agent, is not in the file: the pull writes no placeholder for it and gives no warning, and an override of the user puts one in its place. A placeholder without a value fails the push and names it.
8. **Availability.** An entry of a config file is a request: a type that the deployment lacks is a failed operation with the server's text. A command for a type that a deployment may lack treats its absence as a non-event.
9. **Config files and realms.** `pull all` reads `agents.json` and `oauth-clients.json` from the config folder; the older `oauth2-agents.json` is read for a family whose own file is absent, and a run that finds both warns. A realm that is given limits what a pull or push reads and writes, the entries of a config file included.

## Consequences

- A pipeline that reads the step names of `pull all` sees `agents` and `oauth-clients` in place of `oauth2-agents`, and `MIGRATION.md` says so.
- Kept in sync: the table and its test, the help of the commands, the usage examples, the snapshots and `MIGRATION.md`.
- Not covered: agent groups, which no command pulls; sorting of keys and other noise.

## Alternatives considered

- **Keep rules 1 and 2 as they are and add OAuth2 clients to the table:** the old command would stop handling clients, against the split that record 0077 keeps.
- **A variable for every agent password:** the pull would name a variable that no tenant value fills, and every pushed tree would need a value for it.
- **Deviation entries on the old record:** the reader would have to find what still holds.
