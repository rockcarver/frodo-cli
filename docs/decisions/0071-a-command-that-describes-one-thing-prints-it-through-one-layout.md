---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/utils/terminal/**
  - test/unit/PropertyLayoutGuard.test.js
issues:
  - rockcarver/frodo-cli#1737
seal: sha256-g1:4bc265aaf337a4843af14db2343a74a8b4fe277916848acdea3aefba6121326f
---

# A command that describes one thing prints it through one layout

## Context and problem statement

The output of a `describe` was laid out by hand or by table helpers that wrap nothing, share no label column between blocks and cannot be told the width of the terminal. On a terminal a long value ran past the edge, a nested object came out as numbered labels, and every command looked a little different. The record that [output goes through Console.ts and colours through ColorTheme.ts](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0010-output-goes-through-console-and-colours-through-colortheme.md) says where a command prints; it does not say how a command lays out what it describes. On 2026-12-18 three table helpers were still called by 22 files.

## Decision

- **A command that describes one thing prints a heading line, a block of label and value rows, then one headed section for each list or nested part, through `printDocument` of `src/utils/terminal/Console.ts`.** The parts are those of `src/utils/terminal/PropertyLayout.ts`. `renderDocument` returns the same text for code that does not print it.
- **The layout does the wrapping.** A command never builds `Label: value` lines with a hanging indent and never wraps a value by hand. The layout wraps a value to the terminal width without loss and prints it whole when stdout is not a terminal or goes to a file. It never cuts a URL or an id: such a word that does not fit runs past the edge of the terminal, so that it can be copied.
- **A value that a tenant gives is shown as text.** Control characters, escape sequences and invisible format characters are printed as `\xNN` or `\u{...}`, so that a value cannot move the cursor or colour the terminal. A tab is printed as a space, and a zero-width joiner between two emoji is kept, because it joins them into one picture.
- **`createKeyValueTable`, `createObjectTable` and `getTableRowsFromArray` are deprecated and stay as they are** until the last command that calls them has moved. `test/unit/PropertyLayoutGuard.test.js` fails for a new use, and its list of the files that still call them only shrinks. `createTable`, for lists with columns, is not covered.
- **`--json` prints the library's object and is not laid out.** A command that lays out its output another way says why in a comment.
- Only `src/utils/terminal/` imports `cli-table3`, as `test/unit/UtilsLayout.test.js` checks.

## Consequences

- A command moves to `printDocument` when it is touched, and its snapshots change in that pull request: trailing blanks go and a nested object reads as a group. No command moves because of this record.
- The names of the functions and of the file are a choice that a later record may change without changing the rule.
- Not decided: lists with columns, a way to rename the keys of an object, and the layout of the security commands, which is a pull request of its own.
- `.github/instructions/cli-commands.instructions.md`, `docs/CONTRIBUTE.md` and the command template say how a describe is printed.

## Alternatives considered

- Two functions that the caller composes: every command then spaces its own headings and chooses its own label width, the drift this record ends.
- A layout declared as data next to each command: a second language to learn, for a gain that shows only when many commands share one shape. It can be added on top of the parts later.
- Making the old helpers aware of the terminal width: it changes the output of a dozen commands at once, with no review of each, and a label column still cannot be shared between blocks.
