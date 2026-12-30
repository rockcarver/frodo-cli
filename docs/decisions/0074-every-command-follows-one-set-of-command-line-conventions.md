---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/cli/**
  - src/app.ts
  - test/unit/CommandConventions.test.js
  - test/unit/CommandNames.test.js
  - test/unit/OptionConflicts.test.js
  - test/unit/PositionalArguments.test.js
supersedes:
  - 0008
  - 0016
  - 0032
  - 0070
seal: sha256-g1:537370dfd3109ae1befb5610bf0a9f009bf6d53114e72a4a963ebc998a4a2419
---

# Every command follows one set of command line conventions

## Context and problem statement

The shape of a command was decided one subject and one group at a time, and much of it was written nowhere. On 2026-12-25 the command tree held options that silently ignored each other, letters with two meanings, deletes of many without a dry run and commands that changed data without asking. Before 5.0.0 the maintainers set one set of rules for the whole command line. This record carries the rules of the records that it supersedes.

## Decision

- **File.** A command is one file in the folder of its group, copied from `src/cli/_template/` and named `<group>-<verb>.ts` (the files of `config`, `dcc session` and `mcp server` start with the name of their folder instead, such as `config-manager-push-saml.ts`, and keep it): a `FrodoCommand('frodo <group> <verb>')` that the file exports as `setup()`, registered by the group file (a new group in `src/app.ts`). Its action calls `handleDefaultArgsAndOpts`, logs in with `getTokens()` when it works on a tenant, calls an ops function and sets exit code 1 on failure ([layers](0007-layers-and-the-thin-wrapper-in-the-cli.md)).
- **Proof.** A command has a `-h` snapshot test and, when it talks to a tenant, an end-to-end test ([recorded tests](0011-tests-run-the-real-cli-against-recorded-traffic.md)). A removed or renamed command, alias or option is listed in `MIGRATION.md`.
- **Group names.** A group is singular at any depth (the last word of a hyphenated name decides). A plural name is one list command without sub-commands or required argument, named with its reason in `test/unit/CommandNames.test.js`, or a leaf of `config pull|push|migrate` that names a plural configuration type. The plural names that predate this stay, named in that test, until renamed; aliases are not checked.
- **Verbs.** One kind of artifact is one group with `list`, `describe`, `export`, `import` and `delete`. `describe` shows one thing, never `show`; `admin show-generic-extension-attributes` stays as the pair of `hide-generic-extension-attributes`.
- **Arguments.** `[host] [realm] [username] [password]`, the realm only where the command uses one. Only a command that changes nothing but local settings takes another positional value. An extra argument is refused before the login, and the refusal names no value.
- **Common options**, spelled as the neighbours spell them: `-i, --<kind>-id`, `-n, --<kind>-name`, `-a, --all`, `-A, --all-separate`, `-f, --file`, `-N, --no-metadata`, `-D, --directory`, `-d, --dry-run`, `-y, --yes`, `--json`.
- **Letters.** A letter has one meaning: `-d` is the dry run and `-f` the data file. An option that makes a command destructive (`--clean`, `--force`) has no letter. The other meanings that existed are listed in the test and only shrink.
- **Long names** are lower case words joined by hyphens. A renamed option keeps its old spelling as an alias.
- **Selectors.** No bare `--id` or `--name` picks an object (`config promote unlock --id` and `log key create --name` are the exceptions). A `describe` or `delete` that needs `-i` or `-n` declares it required or in a one-of group; one that works on all objects without it says so in its help. Values and pickers: [pickers](0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md), [no paths](0059-a-selector-is-an-id-or-a-name-never-a-path.md), [plain ids](0067-an-id-selector-is-a-plain-name-in-every-command.md).
- **Requirements** are declared with `requireOneOf` and `requireAllOf`, not coded: unmet, a terminal is asked, and without one the command fails with its help before the login. An action that keeps an "Unrecognized combination" branch carries a declaration, and a bare `else` that also handles a failed login stays.
- **Conflicts.** Options that cannot be combined, or of which a branch ignores one (read the branch), are declared with `.conflicts()` on both, by attribute name (`x` for `--no-x`), and the help says "Cannot be used with ...". `-i` and `-n`, `-a` and `-A`, `-f` and `-A` never combine.
- **A conflict never contradicts a requirement.** Required options conflict with nothing, every member of a one-of group stays usable, and a conflict or requirement names only options of the command. Interactive mode honours conflicts (an option that scopes a picker does not block its pick). A newly refused combination goes into `MIGRATION.md`.
- **Destroying.** A command that can destroy more than one object asks through the shared guard, `-y` skips the question, and `-d` shows what it would do where the command can list it ([asks first](0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md), [dry runs](0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md)). `journey prune` and `--clean` of an import are such commands (no dry run shows what `--clean` deletes), and so is a push or an import that writes a list of the tenant as a whole and so deletes what its data lacks, such as the managed object types, the connector mappings or the themes (the list is in `src/utils/operation/ReplacedConfig.ts`), and an import of workflows, which removes request form assignments that no longer fit. As `journey prune` takes `-y`, its usage examples no longer need the exception of [usage examples](0002-usage-examples-run-as-written-and-open-no-prompt.md). Many operations all run, then fail ([fail late](0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)).
- **Never wait for an answer that nobody can give.** A question for consent or for a choice goes through the gate of [interactive mode](0014-interactive-mode-is-ambient-and-gated.md): without a terminal, or with prompting turned off, the command refuses before it changes anything, names the option that answers in advance and takes no piped answer. The code of a second factor may be piped in unless prompting is turned off ([no user login then](0080-with-prompting-turned-off-no-command-goes-on-from-a-service-account-to-a-user-login.md)).
- **Exit codes.** 0: done, or nothing needed doing; quitting a viewer or stopping a server is its normal end. 1: not done: it failed, was refused, or the person said no or cancelled. 2: it could not check everything, only where the help says so. 130: interrupted with Ctrl+C. A delete of one object that does not delete it is not done, also with `--allow-failures`; a delete that takes several operations for the object it names keeps the option ([fail late](0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). A named object is not forgiven either: a `config pull` or `config push` that names one object, and `script import` or `iga event import` with `-i` or `-n`, end with 1 when the object, or something that it needs, is not delivered, with or without `--allow-failures`. Code sets the exit code and returns ([no exit](0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md)).
- **Help and output.** A description starts with a verb and ends with a period or a link. Usage examples follow [examples](0002-usage-examples-run-as-written-and-open-no-prompt.md) and [every command has them](0006-every-new-command-ships-usage-examples.md). The result goes to stdout and messages about the run to stderr; `list` and `describe` have `--json`; a describe lays out as [one layout](0071-a-command-that-describes-one-thing-prints-it-through-one-layout.md); a time span is in seconds ([core 0020](core/0020-time-spans-are-seconds-on-the-command-line-and-milliseconds-in-the-library.md)).
- **Compatibility** follows [major releases](0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md), [aliases](0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md) and [core 0019](core/0019-experimental-features-are-not-bound-by-compatibility-records.md).

## Consequences

- `&&` reads 0 as "that happened, carry on": after a no at `journey delete --all && journey import --all` the import must not run. A no comes only from a person at a terminal, so a code of its own for it would have no reader.
- Tests in `test/unit` (`CommandConventions`, `PositionalArguments`, `CommandNames`, `OptionConflicts` and others) hold what a program can check, and their exception lists only shrink. Not checked: the choice of a verb, what counts as destructive, and the stream of a message.
- Missing usage examples, `-h` snapshots and `--json` do not block a release: the tests list them, and the lists only shrink.
- [The options of the configuration commands](0057-options-of-the-configuration-commands.md) rejected one scheme for all of frodo. This record takes one for the rules above; the letters that record gives stay.

## Alternatives considered

- Keep a record per subject: a rule then stays where nobody looks for it.
- Rename every second meaning of a letter: it breaks scripts for letters that cannot mislead.
- Refuse an extra argument only without a terminal: the same line would run on one and not on another.
- Exit 0 for a no or a cancel: `&&` would carry on as if it had happened.
