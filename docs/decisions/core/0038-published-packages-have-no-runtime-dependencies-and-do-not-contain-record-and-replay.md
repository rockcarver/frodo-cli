---
status: proposed
date: 2026-12-24
decision-makers:
  - maintainers
applies-to:
  - package.json
  - tsdown.config.*
  - tsdown.sea.config.*
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# Published packages have no runtime dependencies and do not contain record and replay

## Context and problem statement

[Core 0006](0006-published-packages-have-no-runtime-dependencies.md) keeps `dependencies` empty and has the bundler inline every package that shipped code imports. Record and replay (`FRODO_MOCK`) is a tool for testing, and inlining it put its packages, an HTTP server among them, into everything we publish. This record keeps the rules of core 0006 and makes record and replay their one exception.

## Decision

- `dependencies` in `package.json` stays empty in both repositories.
- A package imported by shipped code is a `devDependency`. The bundler (tsdown) inlines it into the build output.
- Build and test tooling is listed in the bundler's never-bundle list so it never enters the output.
- **Record and replay is the exception.** Its packages are `devDependencies` that the published packages and the release binaries do not contain. They are loaded only in a process that sets `FRODO_MOCK`, by an `import()` that runs on demand, never by a static import.
- A process that sets `FRODO_MOCK` and cannot load them is refused before any request is sent. Installing them restores record and replay; a single-file binary cannot load installed packages.
- A clone records and replays without installing anything more, and so does a binary built for testing. One build switch leaves record and replay out of a release binary, and CI checks that a release binary contains none of it and refuses.
- If something genuinely cannot be bundled, raise it in the pull request. Do not move it to `dependencies` or force-bundle it. Leaving another package out of the output is a new decision.

## Consequences

- Installs are small and `npm audit --omit=dev` stays empty.
- The npm convention "imported at runtime means `dependencies`" is wrong here: moving `@inquirer/*` to `dependencies` made the bundler leave bare requires, and the native binary failed at runtime.
- After changing the dependency graph, build fresh and check the bundles for a static import of a package (`require("@...")` or `from "@..."`): it breaks every program that does not have the package.
- Someone who records or replays with an installed package installs the packages of record and replay (`MIGRATION.md`); with a release binary that is not possible.
- CI tests replay in a build that contains record and replay, so the release form needs a check of its own.
