---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/configtree/**
  - src/utils/Config.ts
  - src/utils/ConfigTreePath.ts
  - src/ops/**
  - src/configManagerOps/**
seal: sha256-g1:e5d8faaf845c00883dcca34685fb7070ce28e8201e0cef64d8bc753060fa2d39
---

# Exports, pulls and pushes stay inside their folder, and follow no link out of it

## Context and problem statement

[Record 0061](0061-a-file-reference-must-stay-inside-the-config-folder.md) and [record 0063](0063-a-name-that-a-tenant-gives-is-one-name-in-the-config-folder.md) keep the files of the config-manager commands inside their folder by the text of a path. The older exports and imports also name files after what a tenant answers and follow `file://` references, and a folder under version control can hold a link that leads anywhere.

## Decision

- **An export writes no file outside its folder,** whatever the names of the tenant are: a name becomes one file or folder name.
- **An export is not written through a link.** Every file that the command line writes with a writer of the library goes through `src/utils/configtree/ExportFiles.ts`. It refuses a link at the place of the file, wherever it leads, and a folder link below the export folder that leads out. The export folder itself may be a link, and the paths that the system makes (`/dev/`, `/proc/`) are taken.
- **A pull that writes a file set** replaces a link at the place of a file with the file, and fails the files below a folder link that leads out.
- **An import reads a referenced file only inside** the folder of the file that holds the `file://` reference, after links are followed (`getExtractedData`).
- **A push follows a link only inside its folder, and so does an import of a folder (`-A`).** A push of a file set reads through the file-set reader. A link that leads out, nowhere or round in a loop is refused and named, never taken for something that is not there.
- **New code that writes or reads a file that data names** uses these functions.

## Consequences

- A folder link below the current directory that leads out is refused, also in a relative `-f` path of an export; `-D` names the folder to write to.
- Tests in `test/unit/`: `ExportWriteLinks` (every writer of the library goes through the module), `LegacyExportImportFolderFakeTenant`, `ConfigManagerPullWriteSites`, `ConfigManagerFileReferenceSites`, `FsFileSetWriter`, `PushPathLinks` and `ConfigPushLinksFakeTenant`.
