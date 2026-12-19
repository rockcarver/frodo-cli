---
paths:
  - "src/utils/**/*.ts"
---
<!-- Generated: do not edit. Source: .github/instructions/utils-layout.instructions.md. Regenerate with: node tools/generate-claude-rules.mjs -->

# Where shared code lives

- **`src/utils` is grouped by area; never add a file to its root.** Put a shared module into the folder that names what it is for: `terminal/` (output, colours, text layout, standard input), `advice/` (advice printed with an error), `connection/` (the login and saved profiles), `settings/` (files under `~/.frodo`, the version), `configtree/` (the config tree on disk), `operation/` (commands that run several operations or delete), `interactive/` (all prompt code; it imports `ops` and `cli` only in the four places that `INTERACTIVE_REACHES_OUT` lists in `test/unit/UtilsLayout.test.js`, and no new one is added). Code that only one command area uses goes into `domain/`, and moves next to its command when that area gets its own folder. A folder imports only the folders listed in `test/unit/UtilsLayout.test.js`; the test fails on a new root file, a new folder, a folder inside a folder or a new import between folders.
- **A few files stay at the root for now, because an accepted decision record names them by exact path.** They are listed in `HELD_AT_THE_ROOT` in `test/unit/UtilsLayout.test.js`, each with the records that hold it. The list only shrinks: never add a file to it, and move a file out of it only in the pull request of the record that supersedes the holding one.
- **A decision record names a folder glob (`src/utils/terminal/**`) or a test in `applies-to`, never a single module that might move.** The Record Keeper fails a pull request that leaves a named path without a file, and a sealed record is never edited.
- **Only `src/utils/terminal/` imports `cli-table3`.** Everything else prints through `src/utils/terminal/Console.ts`.
