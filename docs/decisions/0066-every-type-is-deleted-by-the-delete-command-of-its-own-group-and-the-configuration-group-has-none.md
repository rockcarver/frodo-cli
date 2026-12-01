---
status: proposed
date: 2026-12-01
decision-makers:
  - maintainers
applies-to:
  - src/cli/config/**
  - src/cli/config-manager/**
  - src/cli/dcc/**
  - src/app.ts
issues:
  - rockcarver/frodo-cli#1264
  - rockcarver/frodo-cli#1365
supersedes:
  - 0056
---

# Every type is deleted by the delete command of its own group, and the configuration group has none

## Context and problem statement

[The configuration command group](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0056-the-configuration-command-group.md) gave `frodo config` a `delete` verb with one command per type, and the regular `<group> delete` commands stayed beside it. On 2026-11-30 the maintainers decided not to ship two sets of delete commands in 5.0.0, one of them experimental. On 2026-12-01 each regular command that matches a `config delete` command took `-i`, `-a`, `-d, --dry-run`, `-y` and `--allow-failures`, and a test checks its bulk-delete guard. [Confirmation and the experimental label](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md) asks, before the label comes off, that every type with a pull and a push has a delete or a recorded reason. An accepted record is not edited, so removing `delete` from the group needs a record that supersedes it. This record replaces the old one as a whole and changes only the `delete` verb; the other rules are restated so that it stands alone.

## Decision

- **One group, `frodo config`.** It hosts `export` and `import` (nothing about them is deprecated or removed), `pull`, `push`, `migrate` and `promote`. It has no `delete`. `config-manager` stays a transition alias of the group ([alias rule](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md)), so `config-manager export|import` resolve too.
- **The experimental label sits on the leaves, not on the group** ([core 0019](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md)).
- **A type is deleted by the delete command of its own group** (`frodo journey delete`, `frodo esv secret delete`), under [the bulk-delete guard](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md) and [fail late](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md). A delete command acts in one realm; a script that needs every realm loops.
- **There is no root `promote`.** `config promote` is the platform promotion. `frodo dcc session` is the one implementation of direct control. There are no `test` commands: `frodo conn test` tests a connection.
- **Names are short and follow the rest of frodo:** `apps`, `authn`, `nodes`, `connectors`, `secretstore-mappings` and `connector-servers` in every verb that has them. An old name stays a transition alias until a major release removes it.
- **The agent types are split.** `oauth-clients` takes the OAuth2 clients and `agents` the agent types that have no command of their own ([one owner per type](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)). `oauth2-agents` stays a deprecated command that runs both. AI agents get a type of their own, `aiagents`, with `pull` and `push`, once a spike shows that the library supports it; `frodo aiagent delete` deletes them.
- **Every type with a pull and a push has a delete command or a reason recorded here.** Deleted by the command of its group: apps (`app`), connectors (`connector`), connector-mappings (`mapping`), connector-servers (`connector server`), journeys (`journey`), nodes (`node`), scripts (`script`), themes (`theme`), email-templates (`email template`), services (`service`), cors (`service cors`), secrets (`esv secret`), variables (`esv variable`), secretstore-mappings (`secretstore mapping`), oauth-cimd-profiles (`oauth cimd`), oauth-issuers (`oauth issuer`), oauth-software-publishers (`oauth publisher`), oauth-clients (`oauth client`), agents (`agent`), saml (`saml`, for entity providers), authz-policies (`authz policy`, `authz set`, `authz type`), iga-workflows (`iga workflow`), remote-proxies (`idm remote-proxy`), managed-objects (`idm schema object`), locales, schedules, endpoints and terms-and-conditions (`idm locale|schedule|endpoint|terms-and-conditions`), telemetry (`log exporter`), internal-roles (`role`).
- **A settings object has no delete command.** It is changed with `push`, and no command of its own removes it. This is the maintainers' decision. It is not a statement about the platform: whether a tenant would refuse a removal is not recorded. The types: access-config, audit, authn, config-metadata, cookie-domains, csp, email-provider, idm-authentication, kba, org-privileges, password-policy, ui-config. A circle of trust is changed, not deleted: `saml delete` removes entity providers.
- **Data and paths have none.** service-objects pulls managed objects that a search named in a file finds, which is data and not configuration. raw pulls any API path as it is; `idm delete -i` removes one IDM configuration entity by its id.
- **`tenant-config` is not a type.** `frodo esv secret delete -a` and `frodo esv variable delete -a` each ask once.

## Consequences

- `MIGRATION.md` lists each removed `config delete` command with its replacement. The commands existed in prereleases of 5.0.0 only.
- Item 5 of [the record on agent files](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0054-a-config-manager-object-has-one-writer-and-agent-files-are-written-in-the-plain-shape.md) ("Delete per kind") now means the delete command of the type's own group: `oauth cimd|issuer|publisher delete`.
- A pull request that adds a pull and a push for a type adds the type's row to the list above, or says why it has no delete.
- Kept in sync: the README command table, the help snapshots, `MIGRATION.md` and the tests that read the command tree.
- Not covered: the options of the delete commands ([options of the configuration commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md)), the label (condition 4 of [the label record](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md) is answered by the list above) and when a transition alias is removed.

## Alternatives considered

- **Keep both sets:** two ways to do one job, one of them experimental in a release that should carry no experimental delete.
- **A recorded reason instead of a command for locales, schedules and endpoints:** `idm delete -i` removes one object, but without `-a`, `-d`, a plan or any protection.
- **Keep `config delete` as the one set:** the regular commands are the ones users know and the pickers serve.
