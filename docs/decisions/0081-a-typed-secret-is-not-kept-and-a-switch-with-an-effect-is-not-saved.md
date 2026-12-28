---
status: proposed
date: 2026-12-27
decision-makers:
  - maintainers
applies-to:
  - src/cli/**
  - src/utils/interactive/**
  - src/utils/domain/SecretText.ts
  - src/ops/ShellHistoryOps.ts
  - src/ops/ShellWebServerOps.ts
---

# A typed secret is not kept, and a switch that changes what a run does to a tenant is not saved

## Context and problem statement

A command line keeps what is typed: saved defaults in a plain text file, the history of `frodo shell`, the preview of a command. A saved default also applies to later runs that nobody may be watching. [Core 0035](core/0035-a-secret-is-shown-only-where-it-was-asked-for.md) says what frodo shows; this record says what the command line keeps of what a person typed.

## Decision

- **An option that takes a secret is marked** (`markSecret`, `SecretOption`): it is masked in the preview of the command, asked for without echo, never saved as a default and never applied from one.
- **An option that changes what a run does to a tenant or its connection is decided at the run,** and is never saved as a default or applied from one: for example one that shows secrets, turns off a check, widens whom a server answers, lets a failed run pass, removes or rewrites more than the command says, or fills placeholders (`TENANT_EFFECT_ATTRIBUTES` in `src/utils/interactive/DefaultsStore.ts`; the confirmations have a list of their own).
- **The secrets of a saved connection are described only on request** (`--show-secrets`), for that run.
- **What is typed or written is masked before it is kept or shown.** The history of `frodo shell` and the lines of the web console pass `src/utils/domain/SecretText.ts`, which knows the marked options and uses the library's rules. History files are readable by their owner only.

## Consequences

- A new option with a password, a token or a key is marked, or the test lists why its value is none.
- A new option with an effect on a tenant or on the connection joins the list in the same pull request.
- Tests: in `test/unit/` `SecretOptionDefaults` (every command), `ConfirmationBypassDefaults` (finds the options whose words read like a switch with an effect), `SecretText` and `ConnDescribeSecrets`, and `src/ops/ShellHistoryOps.unit.test.ts`.
