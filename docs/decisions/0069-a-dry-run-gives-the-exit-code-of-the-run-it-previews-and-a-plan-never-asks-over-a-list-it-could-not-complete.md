---
status: accepted
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/cli/**
  - src/ops/**
  - src/configManagerOps/**
issues:
  - rockcarver/frodo-cli#1698
seal: sha256-g1:64a12b8c9d5a165a4cea21aeb83e7b48837919737b2f48c944c399eb089b489f
---

# A dry run gives the exit code of the run it previews, and a plan never asks over a list it could not complete

## Context and problem statement

[A command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md) says that such a command exits 1 when any failed, and that `--allow-failures` keeps the exit code at 0 for the failures it lists. It says nothing about a dry run (`-d`) or about the plan that a command shows on a terminal before it asks a question. When `frodo service delete` was documented on 2026-12-16, its dry run and its plan were found to ignore `--allow-failures`: a service that could not be read gave exit code 1 in a dry run, while the same command without `-d` and with the option gave 0. The delete itself and the operations function behind the dry run honour the option. A pipeline that previews and then runs with the same flags therefore reads two different verdicts, and the text of that record allows an exception only through a new record.

## Decision

- A dry run (`-d`) performs the reads of the real run and no write. It reports every failure it meets and ends with the exit code that the real run would give for the same findings: with `--allow-failures` the failures it lists do not set the exit code, without it they set exit code 1.
- A plan that a command shows before it asks a question is a dry run made for the question. When something that the plan needs could not be read, the command prints the failure, asks nothing, deletes nothing and exits 1, whatever `--allow-failures` says: the question would be about a list that is known to be incomplete (the clause of that record for a failure that the next operations cannot run without).
- A plan that is complete is followed by the question as before. After a "yes" the delete honours `--allow-failures` as any run does.
- The rules apply to every command that has both `-d, --dry-run` and `--allow-failures`. The two options keep one meaning each: the first never writes, the second only decides whether listed failures set the exit code.
- The help of such a command says in one sentence that a dry run follows `--allow-failures` like the run it previews, and in one sentence that a plan with a failure asks nothing. A command does not word this differently from another.

## Consequences

- `frodo service delete -a -d --allow-failures` exits 0 for a service that could not be read, where it exited 1 before this record. The help sentences that describe the dry run and the plan, and the constants that a test pins, change with the code that implements it; when this was decided, no script that relied on exit code 1 from a dry run with the option was known.
- The contract test of that record gains a case per multi-op command that has `-d`: one operation fails, the dry run exits 1, and with `--allow-failures` it exits 0, the same as the real run.
- A command whose preview cannot tell a failed read from an absent object reports the failure and does not guess.
- Not covered: a command that names one object with `-i` or `-n` (it has no other operation to carry on with), previews that need no read, and the wording of the summary.

## Alternatives considered

Previews ignore `--allow-failures` (the behaviour of `frodo service delete` before this record): a preview never looks greener than a run, but a pipeline that previews with the flags of the run gets another verdict, the option has two meanings, and that record offers no exception. The plan also honours the option and asks over an incomplete list: the person answers "yes" to a list that hides what could not be read, which is what the plan exists to prevent. A new option for previews: one more option to learn for a case that one rule covers.
