---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/cli/config/**
  - src/cli/config-manager/**
  - src/cli/dcc/**
  - src/cli/**/*-reset.ts
  - src/utils/BulkDeleteGuard.ts
issues:
  - rockcarver/frodo-cli#1264
supersedes:
  - 0058
seal: sha256-g1:177a5efa463438dc42fe206fef63a6f6b124703b33abda99b8e8348309ccb96d
---

# The CI/CD commands and dcc lose their stability label in 5.0.0

## Context and problem statement

[The record that this one supersedes](0058-confirmation-and-the-experimental-label.md), called the old record below, has the experimental label of the configuration group come off all its commands together, by one decision that names the release, once six conditions hold. On 2026-12-28 the maintainers decided that the commands that pipelines run are bound in 5.0.0, so that their documentation is not edited again at the release, while the delete, the reset and the presets of the whole configuration, which are new, stay experimental. The labels therefore no longer come off together. The old record also holds the rules on confirmation, which stay; an accepted record is not edited, so this one carries them over.

## Decision

- **5.0.0 is the release that drops the label.** From it, `config pull`, `push`, `migrate` and `promote` with every command under them, under the old word `config-manager` too, and every command of `frodo dcc` carry no stability label and are bound like any other ([core 0019](core/0019-experimental-features-are-not-bound-by-compatibility-records.md), [what a release may change](0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)). A 5.0.0 prerelease may still change them and lists the change in `MIGRATION.md`. The deprecated `oauth2-agents` pair stays deprecated, and the experimental options of the login stay experimental.
- **The promotion commands are bound under their short names:** `lock-status`, `lock`, `unlock`, `status`, `report`, `run` and `dry-run`, in place of `check-locked-status`, `lock-tenants`, `unlock-tenants`, `check-promotion-status`, `check-promotion-reports`, `run-promotion` and `run-dryrun-promotion`; `rollback` keeps its name. Each old name stays as [a transition alias](0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md).
- **`config delete`, `config reset` and `config preset` stay experimental.** Removing their label is a decision of its own that names a release.
- **The `reset` command of each settings type is experimental,** like `config reset`. These commands appeared in 5.0.0 prereleases without the label and are in no stable release. They are labelled before the release: an exception to the rule of core 0019 that a feature released without the label is bound like a stable one.
- **`dcc` loses the preview label.** No record says what preview means, so this changes no obligation.
- **The library functions that these commands use lose `@experimental`:** the pull, push and merge of the journeys as file sets.
- **`-w, --wait` stays opt-in:** a long operation returns at once unless the option is given.
- **`config-metadata` has no reset command:** a new tenant holds no such object, so there is no default to return it to. With this reason every type that has a pull and a push has a delete command, a reset command or a recorded reason.
- **`promote` is checked live first.** Its label comes off only after its commands, `--full` included, have been run against a disposable pair of tenants.
- **Carried over: these commands ask first:** `promote run`, `promote rollback` and `promote dry-run`, whose help says why a command that changes nothing asks. `push restart` asks wherever it would restart, and a restart never happens unasked: `-s, --status` never asks; without `-s` and `--check` it restarts, so it asks first; `--check` runs its check without a question and asks only if the check finds ESVs to load.
- **Carried over: one implementation, whether or not somebody can be asked.** The question and the refusal come from the shared helper of [the bulk-delete guard](0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md), not from a prompt of the command. At a terminal the command says what it is about to do and where, and the default answer is no; `-y, --yes` answers it. Where nobody can be asked (input or output is not a terminal, `--no-prompt` or `FRODO_NO_PROMPT`) and without `-y, --yes` it is refused before the login, with an error that names `-y, --yes` and [a failure code](0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md); `push restart --check` cannot know before its check whether it would restart, so it is refused at that point, before it restarts.
- **Carried over: this is an exception to [the plain form](0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md),** as the bulk-delete guard is: a pipeline adds `-y, --yes` once.

## Consequences

- From 5.0.0 a minor or patch release does not break these commands, except to fix a defect.
- The `config-manager` commands were experimental in 4.x and 5.0.0 is a major release, so no 4.x command line of them is owed.
- A pipeline that runs `push restart` (not `-s`), `promote run`, `promote rollback` or `promote dry-run` adds `-y, --yes` once. Usage examples of these commands carry `--yes`, except those of `push restart -s`, and their e2e tests pass `-y`.
- Kept in sync: the README command table, the help text and help snapshots, `MIGRATION.md`, `test/unit/StabilityLabels.test.js`, `test/unit/ConfigGroupAlias.test.js` and the inventory of confirmations in `test/unit/PromptsAreFramed.test.js`.
- Older records and help text that call the group experimental were written while it was.

## Alternatives considered

- **Keep the old rule, all labels together:** the commands that pipelines run would wait for the delete of the whole configuration, or that delete would be bound while it is new.
- **Wait by default:** it would change pipelines that return at once.
- **Drop the label after 5.0.0:** every document of the commands would be edited again, and the first stable release would bind none of them.
