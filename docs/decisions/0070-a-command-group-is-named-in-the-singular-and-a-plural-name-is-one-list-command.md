---
status: proposed
date: 2026-12-17
decision-makers:
  - maintainers
applies-to:
  - src/cli/**
  - test/unit/CommandNames.test.js
issues:
  - rockcarver/frodo-cli#1716
---

# A command group is named in the singular and a plural name is one list command

## Context and problem statement

Nothing said how a command group is named. A user who learned `frodo journey list` met `frodo security checks list`, until the experimental `security` group renamed `checks` to `check` in rockcarver/frodo-cli#1716, the change that prompted this record. A few commands have plural names on purpose: `frodo mcp server policies`, `profiles`, `tools` and the list of capabilities each only list, and a maintainer accepted that inconsistency as the better compromise over mandating `frodo mcp server policy list`, a group that would hold one single leaf. The list of capabilities is named `skills` on `main`; the proposed vocabulary record ([a capability is an entry of the library catalog, a tool is an MCP tool and a skill is a folder with a SKILL.md](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md)) renames it `capabilities`. Measured on `main` (d6b79661d, 2026-12-17: 521 commands, of which 87 groups and 434 leaves; the last word of a name decides whether it is plural):

| Plural names | Count | Shape |
| - | - | - |
| `settings`, `idm terms-and-conditions` | 2 | groups, with sub-commands |
| `config pull <type>`, `config push <type>`, `config migrate <type>` | 65 | leaves named after one configuration type |
| nine `admin` verb phrases, e.g. `list-static-user-mappings` | 9 | leaves with a verb first and a plural object |
| `mcp server policies`, `profiles`, `skills`, `tools` | 4 | leaves that list |
| `settings defaults` | 1 | a leaf that shows, and with an option clears, saved defaults |

## Decision

- **A group is named in the singular.** A command that has sub-commands, at any depth, has a singular name: `frodo journey`, `frodo security check`, `frodo mcp server`. The last word of a hyphenated name decides.
- **A plural name belongs to one list command.** It is allowed only on a command that has no sub-commands, takes no required argument and lists the objects it is named after (`frodo mcp server policies`; `capabilities` once it replaces `skills`). A new list command is added to the list of list commands in `test/unit/CommandNames.test.js`, with its reason: a reviewer reads that line.
- **A leaf under `frodo config pull`, `push` and `migrate` names a configuration type** and is plural when the type is (`frodo config pull scripts`, `frodo config pull cors`). It is not a command name of its own.
- **Names that predate the rule stay.** The two plural groups of the table, the verb phrases of `frodo admin` and `frodo settings defaults` are not list commands. The test names them one by one, and only a rename shortens that list. A new command does not copy them.
- **Aliases are not checked.** A rename to the singular keeps the old name as a transition alias, and an experimental feature may rename without it ([an alias is named in the description and the old name of a renamed command stays as a transition alias](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md), [experimental features are not bound by compatibility records](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md)).

## Consequences

- `test/unit/CommandNames.test.js` walks the real command tree and fails for a plural group that is not one of the names that predate the rule, for a plural leaf with a required argument and for a plural leaf that is neither under those three verbs nor named in its two tables. It reads a final `s` as plural, so an irregular or mass plural passes unnoticed (none existed at the measurement) and no list of them is kept.
- The test does not fail for a name in its tables that no command has, so that a rename and a change of the test merge in either order. The pull request that renames a command deletes its line.
- No command is renamed by this record. `settings` and `idm terms-and-conditions` may be renamed later, each in its own pull request.
- `docs/CONTRIBUTE.md`, `.github/instructions/cli-commands.instructions.md` and the `add-a-cli-command` skill say how a group is named and link this record.
- Not decided: the names of verbs and options.

## Alternatives considered

- Plural groups (`frodo journeys list`): almost all groups are singular, so plural names would rename most of the tree and break the scripts that type the old names, for a rule that reads no better.
- A leaf `list` under a singular group everywhere, so that no plural name exists: it removes the exception, but for the `mcp server` list commands a maintainer judged a group of one leaf the worse compromise.
- A test that fails for a name in its tables that no command has: a rename could then not merge before or after a change of the test without a second pull request.
- A rule without a test: a plural group added later would pass unnoticed, as `checks` did.
