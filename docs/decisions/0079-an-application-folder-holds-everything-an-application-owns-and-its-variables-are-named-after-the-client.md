---
status: accepted
date: 2026-12-28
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
  - rockcarver/frodo-lib#1506
supersedes:
  - 0075
seal: sha256-g1:10561bdd5da3e44c9feea13a606c069ee63ae6982f59d914bc00d31b1553f5e4
---

# An application folder holds everything an application owns, and its variables are named after the client

## Context and problem statement

On 2026-12-26 the maintainers decided that the variable of the client secret, and that of a key set, are named after the OAuth2 client id and not the application name, the same names that the pull of the OAuth2 clients gives: a client has one secret, and one variable, in whichever file set it is pulled. That changes two rules of [an application folder holds everything an application owns](0075-an-application-folder-holds-everything-an-application-owns-and-no-secret-value.md). On 2026-12-27 they decided that the secrets of SAML providers are variables too, and no longer ESV references, because AM substitutes no reference to an ESV in a SAML provider, which is dynamic configuration ([rockcarver/frodo-lib#1522](https://github.com/rockcarver/frodo-lib/pull/1522)). That changes a third rule of that record. An accepted record is not edited, so this record replaces that one and carries over every other decision of it. It also states how a push writes an application, for the core record on file sets. Commands have the names of [the configuration command group](0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md).

## Decision

- **No file of an application folder holds a secret value** ([core 0033](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)).
- **The secrets of connectors are ESV references,** named as `pull connectors` names them. The ESV of that name holds the value on the target.
- **Changed: the secrets of SAML providers are placeholders** filled from the environment on push, named as `pull saml` names them: `SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>`. A push refuses an application with a reference to an ESV at a secret of a provider. A missing variable fails that application and names the variable. The password of basic authentication of a remote provider that a secret label supplies gets no variable.
- **Changed: the OAuth2 client secret and a private key set are placeholders** filled from the environment on push: `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET` and `APP_<REALM>_<CLIENT ID>_JWKSET`, from the realm and the client id in upper case, a hyphen as `_`. When the id holds anything but ASCII letters, digits and hyphens, the realm is not letters and digits, or the variable would be too long, it ends with a short checksum of the exact realm and id. A missing variable fails that application and names the variable. A client that signs in with a private key or a certificate and uses its secret for nothing else, or whose secret a secret label supplies, gets no secret variable ([core 0032](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)).
- **Changed: client ids of a realm that differ only in case get no secret variable.** Two applications of a realm whose names differ only in case are refused with a finding, and neither gets a variable.
- **The whole application.** `pull apps` writes the application and everything it needs, and a push creates everything, so a tree is complete. An application command never relies on the user running another command: shared pieces (scripts, circles of trust and the like) are pulled and pushed by it too, at the paths of their own kinds. The kind is part of `pull all`, and not of `pull all-static` until a promotion dry run settles it.
- **One folder per application.** Under the realm, named by the application name, holding the application record and the objects it owns (the OAuth2 client, the SAML providers, the connector and its mappings), as the library's `owned` references say. Files use the diff-friendly formats of the other config-manager kinds.
- **No duplicate artifacts.** In a tree that uses this layout the standalone kinds neither write nor push an object an application owns, also one that the config file of a kind lists. They report it as skipped and name the application; that is not a failure.
- **The name is the identity.** A push matches by application name: update in place under the target's id, else create. The application record carries no `_id` or `_rev`; the files of the owned objects have the formats of their kinds. The relationships to users (members, owners, roles) are never pulled or pushed.
- **Out of the first version** are glossary values and request forms (rockcarver/frodo-cli#1132). The help says so.
- **The layout belongs to the tree.** A tree records which layout it uses (a marker at its root); the per-user settings only set the layout of a new tree. An existing tree is never switched silently.
- **Moving a tree is a deliberate step.** A migration command, with a preview, moves the owned objects into application folders and updates the marker. It is a breaking change for trees that hold them at their kind paths, so trees without the new kind keep working unchanged.
- **A delete removes the application and what it owns.** The record goes first, then the owned objects, never the shared pieces; an owned object that another application still names is kept. It asks first and offers a preview ([bulk deletes](0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)), and each removal is one operation of the run. A provisioning application whose connector is active is not deleted: the refusal names the command that switches the application off, and there is no override option. The one other form is `app delete --no-deep`, which deletes the application record alone, checks nothing and leaves what the application owns.
- **Other records apply.** Run all, one summary, `--allow-failures` ([fail late](0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)); a named application that does not exist fails the command whatever the flag says ([plain form](0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md)). New command code lives in `src/ops`.
- **A push reads and checks an application before its first write:** its files, the scripts and circles of trust that it shares and the ESVs that its objects name (the text of a script, when the script is written). A file that names another object than the record, the later of two folders with one name, and a name that two applications of the target have are refused; the other applications are pushed. One provider that both SAML ids of the record name needs `saml/idp.json` only.
- **The order of the writes** is scripts (libraries first), the connector, its mappings, the OAuth2 client, the SAML providers, the circles of trust and, last, the record. A step that fails ends the application, and its record is not written. Nothing is deleted, and a circle of trust only gains providers.
- **Each object is written by its own type:** the OAuth2 client with the update of its type (an attribute that the server refuses as invalid is left out and the client sent again), the record with the create or update of an application, and every other object by the push of its type. A mapping of the `sync` configuration goes in without its other entries being written anew.
- **The client secret of the file** (`userpassword`) is sent as `coreOAuth2ClientConfig.userpassword`; a file with two different secrets is refused.

## Consequences
- One folder holds an application and an object has one writer. The cost is a second layout that the standalone kinds must know about.
- Before a push, the target needs the ESVs that the references name, and the environment needs the variables. A tree that an earlier 5.0.0 prerelease pulled holds ESV references in its provider files, which a push refuses: pull it again, or write the variables in their place.
- A tree that was pulled before is pushed with the names that its files hold; the next pull writes the new ones. The name of a key set variable is that of [key material is never written](0078-a-pull-never-writes-private-or-secret-key-material-and-the-variable-of-a-key-set-carries-the-realm-and-the-id.md).
- To keep in sync: the help of the application commands and of the standalone kinds, the usage examples, the tests and `MIGRATION.md`.
- Not covered: the file names inside an application folder, the name of the migration command, glossary values and request forms, and a prompt on overwrite (rockcarver/frodo-cli#104).
