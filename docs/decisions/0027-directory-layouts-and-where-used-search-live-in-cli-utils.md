---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/Config.ts
  - src/ops/ConfigOps.ts
  - src/ops/IdmOps.ts
seal: sha256-g1:2b03aa1217eba377d0a4d74468f4e576a025a74e5c53334d56dd870c258115ba
---

# The where-used search moves to the library, and the directory layouts are designed with its file sets

## Context and problem statement

Several commands read or write a directory of configuration files and one searches a configuration export for where an id is used. When this was measured, on 2026-10-24 (`main` at 75c58f4c), the logic sat in `src/utils/Config.ts` and a few ops modules, and the library had no counterpart. Files are the CLI's business (umbrella 0001 lets the CLI own files), but the layouts and the search are knowledge about configuration that a script or the MCP server would also need.

## Decision

The where-used search moves to the library, because a common function is library first ([record 0036](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0036-the-library-holds-common-functions-and-the-cli-composes-them.md)). The layouts of a directory export are designed once, with the file sets of the library, which owns the format of a configuration tree ([record 0072](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0072-the-config-manager-operations-are-part-of-the-ops-layer.md)), because they have the same shape (entity data to a set of files and back). Neither move is scheduled.

### Evidence (measured on 2026-10-24)

| What | Where | Size | Library counterpart |
| - | - | - | - |
| rebuild a full export from a directory | `utils/Config.ts` `getFullExportConfigFromDirectory`, `getConfig` | 475 lines in the file; `getConfig` is 184 lines with 39 logic indicators, the highest of any function outside promote | none (the library exports and imports data objects) |
| write a full export as a directory | `ops/ConfigOps.ts` `exportItem` | 199 lines | none |
| IDM configuration directory | `ops/IdmOps.ts` `getIdmImportDataFromIdmDirectory`, `ops/MappingOps.ts` legacy mapping readers | about 100 lines | none |
| where-used search | `utils/Config.ts` `getIdLocations`; used by `script list`, `script describe`, `esv variable list` and `describe`, `esv secret list` and `describe` | 25 lines | none |

- `utils/Config.ts` imports eight ops modules (`ScriptOps`, `NodeOps`, `ThemeOps`, `MappingOps`, `IdmOps`, `classic/ServerOps`, `IgaWorkflowOps`, `ops/utils/OpsUtils`) while those modules use `Config.ts`: a utility importing the layer above it, and an eight-file runtime import cycle (record 0007, measured).

## Consequences

- Until the moves, the where-used commands cannot be offered to other consumers, and `config import` and `config export` are tied to the CLI's directory layout.
- The import cycle makes `Config.ts` hard to test on its own.

### Remediation

Direction only; not scheduled. (1) Move `getIdLocations` into the library: size S. (2) Break the cycle by moving the ops-specific readers out of `Config.ts` into their ops modules: size S. (3) Design the layouts of the directory export with the file sets of the library: size M.
