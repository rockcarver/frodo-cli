---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/terminal/**
  - src/utils/interactive/**
  - src/ops/**
  - src/cli/**
seal: sha256-g1:c39dc797cf1206a2d6aa262ac674741a868ab37ac6a83d61583e4f691fad0d32
---

# No control sequence of a value reaches the terminal

## Context and problem statement

A name, a description or a message of a tenant can hold control characters that move the cursor, erase lines, set the title of the window, write the clipboard or hide text. What a person reads on the terminal is then not what frodo said.

## Decision

- **A control character of a value is written out** as `\uXXXX` before it reaches a terminal (`terminalSafe` in `src/utils/terminal/TerminalSafe.ts`). Colors and text styles, line breaks and tabs stay.
- **It is applied where frodo writes:** the messages, errors, tables and progress lines of `src/utils/terminal/Console.ts` ([output goes through the console](0010-output-goes-through-console-and-colours-through-colortheme.md)), the prompts and framed boxes, the result and explore views of `frodo shell` and the log of the MCP server.
- **Data that goes into a pipe or a file is not changed,** but for the cells of a table.
- **New code that writes to the terminal** uses these functions. A direct write of a value that a tenant or a file gave passes `terminalSafe` first.

## Consequences

- A value that holds a control character is shown with the character written out.
- Test: `test/unit/TerminalSafe` (messages, errors, tables, progress lines and framed prompts).
