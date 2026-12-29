---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/AuthenticateOps.ts
  - src/cli/FrodoCommand.ts
  - src/utils/interactive/PromptOptOut.ts
  - src/cli/mcp/server/server-start.ts
seal: sha256-g1:95eda236731afb32c77a0e899fe6647f100c1d20de140eeaffef4a4b7af5c129
---

# With prompting turned off, no command goes on from a service account to a user login

## Context and problem statement

A command that needs more rights than its sign-in has may go on to another credential of the connection. A login with a user name and password can ask for a second factor. A pipeline that turned prompting off with `FRODO_NO_PROMPT`, as [interactive mode is ambient and gated](0014-interactive-mode-is-ambient-and-gated.md) asks it to, could still be asked for a code.

## Decision

- **`FRODO_NO_PROMPT` and `--no-prompt` reach the sign-in.** With either, a command does not go on from a service account or a browser session to the user name and password of the connection.
- **With either, no code for a second factor is asked for or read,** typed or piped, whatever credential the run was given. A login that needs one fails and says why. So the run never waits for one, also not on a pipe that stays open.
- **The command fails as the sign-in that it has fails,** and says that the user name and password were not used.
- **A server counts as turned off.** `frodo mcp server start`, on either transport, never goes on to a user login, also not for the instances that it makes for a request, and reads no code once it serves. Over stdio, whose standard input is the protocol channel, it reads none at all; over HTTP the person who starts it can type the code of the sign-in that they chose, unless they turned prompting off themselves.
- **The opt-out alone counts, not the terminal.** A run without a terminal that did not turn prompting off behaves as before, so that a code can be piped in.
- **A login with a user name and password from the start is made as before:** it is the credential that the run was given. It fails only where it needs a code and the opt-out is set.
- The rule of the ladder is the library's: the command line only says that nobody is to be asked.

## Consequences

- A pipeline whose service account lacks a permission fails where it went on to a user login before, also for a user without a second factor. This is a breaking change and is in `MIGRATION.md`.
- A new sign-in that the command line goes on to by itself reads the opt-out before it asks anything.
- A job that signs in as a user with a second factor pipes the code in without the opt-out, or uses a service account. `MIGRATION.md` says so.

## Alternatives considered

- Refusing only the code and still sending the user name and password: the login then ends at the question, and an account without a second factor is used by a job that did not ask for it.
- Treating a run without a terminal the same way: it would also stop the piped code of a script.
- Still asking for the code of a login with a user name and password from the start: the run waits for a person that the opt-out says is not there.
- With the opt-out, taking a code that is already in the pipe: whether it has arrived is a matter of timing, and a pipe that stays open gives no end to wait for.
