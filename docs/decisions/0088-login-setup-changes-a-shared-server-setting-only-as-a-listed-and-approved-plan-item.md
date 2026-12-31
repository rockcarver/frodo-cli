---
status: proposed
date: 2026-12-30
decision-makers:
  - maintainers
applies-to:
  - src/ops/LoginSetupOps.ts
issues:
  - rockcarver/frodo-cli#1315
---

# Login setup changes a shared server setting only as a listed and approved plan item

## Context and problem statement

`frodo login setup` creates an OAuth2 client and a session-capture script. On current releases the script engine refuses the script unless one Java class is on the script allow list of its context. The allow list is a server-wide setting: a change affects every script of that type, in every realm, and other people use the server.

## Decision

- A setup command changes a server-wide setting only when what it sets up cannot work without the change.
- The change is its own line in the plan, which names the value to add and says that the setting is server-wide. The confirmation of the plan approves it, and so does `-y`.
- The command only adds the one value that it needs. It keeps everything else of the setting, and it skips the change when the value is already there.
- After the change, the command says how to remove it.
- When the setting cannot be read or written, the command says what to add by hand.

## Consequences

Setup works without a manual step for a caller who may change global configuration. A caller who may not gets the manual step. The command does not remove the value again, because it cannot know who else relies on it.

## Alternatives considered

- Only document the manual step: setup then ends with a client that cannot issue tokens.
- A separate option for the change: one more thing to know, and the plan already asks.
