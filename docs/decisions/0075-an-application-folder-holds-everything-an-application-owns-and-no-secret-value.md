---
status: superseded by 0079
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/cli/config-manager/**
  - src/configManagerOps/**
  - src/ops/configManager/**
  - src/ops/ApplicationOps.ts
  - src/ops/ApplicationConfigOps.ts
  - src/ops/ApplicationConfigDeleteOps.ts
  - src/ops/ApplicationMigrateOps.ts
issues:
  - rockcarver/frodo-cli#1101
  - rockcarver/frodo-cli#1153
  - rockcarver/frodo-cli#1365
  - rockcarver/frodo-lib#965
  - rockcarver/frodo-lib#966
  - rockcarver/frodo-lib#1426
  - rockcarver/frodo-lib#1441
supersedes:
  - 0042
seal: sha256-g1:6af1c6b51c9cff326c8560a286235c2de2d0cc04f824b97a659f13032e5ef777
---

# An application folder holds everything an application owns, and no secret value

## Context and problem statement

On 2026-12-23 the maintainers decided how secrets are written into an application folder, whose files the library makes ([core 0028](core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)). That changes one rule of [everything an application owns is in one folder](0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md). An accepted record is not edited, so this record replaces that one and carries over every decision of it. It also states how a push writes an application, for the core record on file sets. Commands have the names of [the configuration command group](0068-one-object-or-one-type-is-deleted-by-the-delete-command-of-its-own-group-and-the-configuration-group-deletes-the-whole-configuration-circles-of-trust-included.md).

## Decision

- **Changed: no file of an application folder holds a secret value** (core 0013).
- **Changed: the secrets of connectors and SAML providers are ESV references,** named as `pull connectors` and `pull saml` name them. The name for a SAML provider carries the realm: `&{esv.saml.provider.<realm>.<entity id>.<place>.<checksum>}`. The ESV of that name holds the value on the target.
- **Changed: the OAuth2 client secret and a private key set are placeholders** filled from the environment on push: `APP_<REALM>_<NAME>_CLIENT_SECRET` and `APP_<REALM>_<NAME>_JWKSET`, from the realm and the application name in upper case, a hyphen as `_`. When the name holds anything but ASCII letters, digits and hyphens, the realm is not letters and digits, or the variable would be too long, it ends with a short checksum of the exact realm and name. A missing variable fails that application and names the variable.
- **Changed: two applications of a realm whose names differ only in case are refused** with a finding, and neither gets a variable.
- **Carried over, under the new name: the whole application.** `pull apps` writes the application and everything it needs, and a push creates everything, so a tree is complete. An application command never relies on the user running another command: shared pieces (scripts, circles of trust and the like) are pulled and pushed by it too, at the paths of their own kinds. The kind is part of `pull all`, and not of `pull all-static` until a promotion dry run settles it.
- **Carried over: one folder per application.** Under the realm, named by the application name, holding the application record and the objects it owns (the OAuth2 client, the SAML providers, the connector and its mappings), as the library's `owned` references say. Files use the diff-friendly formats of the other config-manager kinds.
- **Carried over: no duplicate artifacts.** In a tree that uses this layout the standalone kinds neither write nor push an object an application owns, also one that the config file of a kind lists. They report it as skipped and name the application; that is not a failure.
- **Carried over, stated more exactly: the name is the identity.** A push matches by application name: update in place under the target's id, else create. The application record carries no `_id` or `_rev`; the files of the owned objects have the formats of their kinds. The relationships to users (members, owners, roles) are never pulled or pushed.
- **Carried over: out of the first version** are glossary values and request forms (rockcarver/frodo-cli#1132). The help says so.
- **Carried over: the layout belongs to the tree.** A tree records which layout it uses (a marker at its root); the per-user settings only set the layout of a new tree. An existing tree is never switched silently.
- **Carried over: moving a tree is a deliberate step.** A migration command, with a preview, moves the owned objects into application folders and updates the marker. It is a breaking change for trees that hold them at their kind paths, so trees without the new kind keep working unchanged.
- **Carried over: a delete removes the application and what it owns.** The record goes first, then the owned objects, never the shared pieces; an owned object that another application still names is kept. It asks first and offers a preview ([bulk deletes](0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)), and each removal is one operation of the run. A provisioning application whose connector is active is not deleted: the refusal names the command that switches the application off, and there is no override option.
- **Carried over: other records apply.** Run all, one summary, `--allow-failures` ([fail late](0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)); a named application that does not exist fails the command whatever the flag says ([plain form](0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md)). New command code lives in `src/ops`.
- **New: a push reads and checks an application before its first write:** its files, the scripts and circles of trust that it shares and the ESVs that its objects name (the text of a script, when the script is written). A file that names another object than the record, the later of two folders with one name, and a name that two applications of the target have are refused; the other applications are pushed. One provider that both SAML ids of the record name needs `saml/idp.json` only.
- **New: the order of the writes** is scripts (libraries first), the connector, its mappings, the OAuth2 client, the SAML providers, the circles of trust and, last, the record. A step that fails ends the application, and its record is not written. Nothing is deleted, and a circle of trust only gains providers.
- **New: each object is written by its own type:** the OAuth2 client with the update of its type (an attribute that the server refuses as invalid is left out and the client sent again), the record with the create or update of an application, and every other object by the push of its type. A mapping of the `sync` configuration goes in without its other entries being written anew.
- **New: the client secret of the file** (`userpassword`) is sent as `coreOAuth2ClientConfig.userpassword`; a file with two different secrets is refused.

## Consequences

- One folder holds an application and an object has one writer. The cost is a second layout that the standalone kinds must know about.
- Before a push, the target needs the ESVs that the references name, and the environment needs the variables.
- This replaces what [key material in agent files](0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md) says about the name of the key set variable of an application, and about applications that share one. The rest of that record stands.
- To keep in sync: the help of the application commands and of the standalone kinds, the usage examples, the tests and `MIGRATION.md`.
- Not covered: the file names inside an application folder, the name of the migration command, glossary values and request forms, and a prompt on overwrite (rockcarver/frodo-cli#104).
