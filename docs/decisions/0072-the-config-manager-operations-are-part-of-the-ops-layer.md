---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/configManager/**
  - src/configManagerOps/**
  - src/cli/config-manager/**
issues:
  - rockcarver/frodo-cli#1365
  - rockcarver/frodo-lib#1114
supersedes:
  - 0023
  - 0024
seal: sha256-g1:3638d357a9b5b5bc2c67edc62e94b64e6fcb14166490fceb01e7499f2380b2d5
---

# The config-manager operations are part of the ops layer, and the library owns the file format

## Context and problem statement

Two records describe the config-manager commands, since renamed to the `frodo config` group, as they were on 2026-10-24: [their operations are a layer of their own outside src/ops](0023-config-manager-has-its-own-layer-outside-ops.md) and [their logic is in the command line instead of the library](0024-config-manager-logic-lives-in-the-cli.md). Both say what not to add, and neither says where the code belongs. Since then the library turns configuration into file sets itself ([core 0028](core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)), and the command line composes library functions into commands ([record 0036](0036-the-library-holds-common-functions-and-the-cli-composes-them.md)). On 2026-12-24 the operations moved into `src/ops/`, except those listed below.

## Decision

- **The operations of these commands are part of the ops layer, in `src/ops/configManager/`,** and follow the rules of `src/ops/`. There is no second layer.
- **The format of a configuration tree belongs to the library.** What the files of a type hold, their paths and how they are split and merged are the library's file-set functions of the type. Where a type has them, the ops module keeps only what is the command's: options, selection and its words, guards, the folder on disk, output, exit code, and the composition of a delete from library functions.
- **A new configuration type gets its file-set functions in the library first;** its module in `src/ops/configManager/` only wraps them.
- **A rule or a call that another consumer would also need is built in the library first** (record 0036). A command file holds no layout logic, and the layout and placeholder helpers are not copied into other commands.
- **`src/configManagerOps/` takes no new module and no new configuration type.** On 2026-12-24 four modules stayed there: `raw`, `config-metadata`, `restart` and the generic agents operations. A module leaves the folder only when no accepted record is left without a file by the move.
- **An accepted record that binds `src/configManagerOps/**` binds `src/ops/configManager/**` the same way,** for example those on [standard input](0003-synchronous-stdin-reads-go-through-one-helper.md), [the plain form](0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md), [application folders](0075-an-application-folder-holds-everything-an-application-owns-and-no-secret-value.md), [selectors](0059-a-selector-is-an-id-or-a-name-never-a-path.md), [file references](0061-a-file-reference-must-stay-inside-the-config-folder.md) and [names that a tenant gives](0063-a-name-that-a-tenant-gives-is-one-name-in-the-config-folder.md).

## Consequences

- One place holds the operations behind the commands, and the older records keep their reach without being replaced.
- A test that reads the source folder of these operations reads both folders.
- Kept in sync: `docs/CONTRIBUTE.md` and the skills that say where new code goes.
- Known deviation: the moved functions keep their `configManager<Verb><Type>` names, which do not follow [record 0009](0009-ops-functions-are-named-after-the-command-verb.md). They stay a deviation until a later change renames them.

## Alternatives considered

- Move every module and replace each record that binds the old folder: many accepted records superseded for a change of path.
- Keep the second layer: two places and two vocabularies for the same code.
