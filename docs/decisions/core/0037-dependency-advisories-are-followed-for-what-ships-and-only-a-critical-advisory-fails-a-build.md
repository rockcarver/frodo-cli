---
status: proposed
date: 2026-12-24
decision-makers:
  - maintainers
applies-to:
  - .github/workflows/pipeline.yml
  - .github/workflows/shipped-dependencies.yml
  - .github/workflows/lockfile-refresh.yml
  - scripts/shipped-dependencies.mjs
  - scripts/lockfile-refresh.mjs
  - tools/shipped-dependencies.mjs
  - tools/lockfile-refresh.mjs
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# Dependency advisories are followed for what ships, and only a critical advisory fails a build

## Context and problem statement

Every package that a published build holds is a development dependency ([core 0006](0006-published-packages-have-no-runtime-dependencies.md)), so the scopes of npm and of Dependabot do not tell shipped code from tooling. An advisory is also published against code that did not change, so a check of a pull request cannot see it. A list of everything in a lockfile is long and says little about what a user receives.

## Decision

- What counts is what ships: the third-party packages whose code is in the built files, what a bundled library brings with it, and the Node.js inside the release binaries. It is read from the build, not from `dependencies` or `devDependencies`.
- The workflow `shipped-dependencies.yml` checks that set against published advisories every day and keeps one issue, which closes when nothing is left. A maintainer accepts a finding by closing the issue; a finding that it does not list opens it again.
- The check runs on a schedule and by hand only. It is not a required check and it fails no pull request and no release.
- The only advisory that fails anything is a critical one. The `Security Audit` step of the `Build` job (`npm audit --audit-level critical`) fails a pull request and a release when any package of the lockfile, tooling included, has a critical advisory. That step stays. The `Test` job of the library also has an audit step, of runtime dependencies only (`npm audit --omit=dev --audit-level high`). A published package has none ([core 0006](0006-published-packages-have-no-runtime-dependencies.md)), so that step has nothing to fail on. No other check of advisories blocks a pull request or a release.
- An advisory below critical that concerns only tooling is left to the ordinary updates and holds nothing up.
- The workflow `lockfile-refresh.yml` proposes the newest versions that the declared ranges allow and that are old enough under [core 0023](0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md), in one pull request that a person merges. It forces nothing, changes no range and runs no `npm audit fix`. The checks of that pull request get no repository secret and a token that only reads, as those of a Dependabot pull request.

## Consequences

- A finding in what ships shows up within a day. Fixing it is an ordinary dependency update and release, and nothing forces when.
- An exact pin in `overrides` keeps Dependabot and the refresh from moving that package.
- Code that is copied into a repository has no version to look up and is not covered.
- A critical advisory, also one in tooling, still stops pull requests and releases until a dependency update or a maintainer deals with it; that is accepted.
