---
status: accepted
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/mcp/**
  - src/ops/Mcp*.ts
  - src/cli/mcp/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# A capability is an entry of the library's catalog, a tool is an MCP tool, and a skill is a folder with a SKILL.md

## Context and problem statement

When this was decided, on 2026-11-18, the MCP server called the entries of the library's capability registry "skills" in its tool names, argument names, result fields and help text. In the same repositories "skill" already meant a folder with a SKILL.md (the contributor skills in each repository's `.claude/skills`), and the server may serve such skills to its clients. "Tool" was used loosely too, and the [MCP specification](https://modelcontextprotocol.io/specification) gives "tool" and "capabilities" meanings of its own: a tool is a function that a server registers for its client, and `capabilities` is what client and server declare to each other about what they support. One word for three things makes help text, errors and agent instructions ambiguous for the people and the models that read them.

## Decision

- A **capability** is an entry of the library's capability registry that an MCP server can expose, named by a dotted id such as `authn.journey.readJourney`. A capability is run through a tool; it is not a tool.
- A **tool** is only one of the tools that the MCP server registers with its client, for example `frodo_discover` and `frodo_dispatch`.
- A **skill** is only an agent skill, the format of Claude Code and Agent Skills: a folder with a SKILL.md, such as the contributor skills in `.claude/skills` and the skills that the MCP server may serve. A skill is a folder with a SKILL.md, not a capability.
- The `capabilities` object of the protocol is the protocol's. A capability of ours is always said as "capability of the library" or by its id, never as a bare "server capabilities".
- New tool names, argument names, result fields, command names, help text, docs and code comments follow these meanings: a catalog entry is called a capability, never a skill or a tool, and a skill or a tool is never called a capability. The target names are the tools `frodo_find_capabilities` and `frodo_describe_capability`, the arguments `capabilityId` and `capabilityIdPrefix`, the result fields `capabilities` and `capabilityCount`, and the command `frodo mcp server capabilities`.
- A word "skill" that means a contributor skill stays as it is.
- The old public names that call a capability a skill (`frodo_find_skills`, `frodo_describe_skill`, `skillId`, `skillIdPrefix`, `skills`, `skillCount` and `frodo mcp server skills`) are renamed in a separate step, decided as a clean break without aliases. That step is not part of this record and has not been done when the record is written; each repository records it in an entry of its `MIGRATION.md`.
- The record binds both repositories: the library and the CLI use the same words for the same things.

## Consequences

- A reviewer of a new tool, argument, field, command or help text checks its words against these meanings, and a word that breaks them is changed in the pull request that adds it.
- Until the separate step, the old names stay and keep working; they are the names to be replaced, not a reason to add more of them.
- The old names reached users in stable 4.x releases of both repositories, so that step is a visible break: its `MIGRATION.md` entries map every old name to its new name, and saved permission rules and prompts that name an old tool need the new names.
- Not covered: other uses of the word "capabilities", such as the `capabilities` field of an application template or ordinary English; and how the MCP server serves skills, which needs its own record.
