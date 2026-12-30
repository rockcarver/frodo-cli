---
status: proposed
date: 2026-12-29
decision-makers:
  - maintainers
applies-to:
  - test/**
  - src/**/*.test.ts
  - package.json
  - tsdown.config.ts
  - tsdown.sea.config.mts
  - tools/check-release-build.mjs
  - .github/workflows/pipeline.yml
supersedes:
  - 0011
---

# Tests run the real CLI against recorded traffic, and what is published cannot record or replay

## Context and problem statement

This record keeps the rules of [0011](0011-tests-run-the-real-cli-against-recorded-traffic.md) and changes where record and replay come from. frodo-lib no longer holds the packages of record and replay in its build ([core 0038](core/0038-published-packages-have-no-runtime-dependencies-and-do-not-contain-record-and-replay.md)), so this repository has to bring them for its tests and keep them out of what it publishes.

## Decision

- Three layers. `test/e2e`: tests that shell out to `frodo` as a subprocess, with HTTP replayed from recordings in `test/e2e/mocks` through [frodo-lib's record and replay support](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0051-recorded-traffic-replays-against-any-host-and-a-program-installs-the-packages-of-the-framework.md). `test/client_cli/en`: a snapshot of `frodo ... -h` for every command. `test/unit`: Jest on the source for logic that needs no tenant, PTY-driven tests of prompts and terminals, and the usage-examples checks.
- Tests run this checkout's build, never a `frodo` found on `PATH`. The test scripts go through `tools/with-frodo-bin.mjs`, which builds the artifact if it is missing and pins it. `npm test` runs `node dist/launch.cjs` through shims; CI runs the same suite against the native binary (`npm run test:binary`).
- The packages of record and replay are development dependencies of this repository, so `npm ci` is all that a clone needs to record and replay, with `dist/` and with a binary built for testing.
- The npm package, the Docker image and the release binaries do not hold them: `FRODO_MOCK` there is refused. The npm package records and replays once the three packages are installed beside it; a binary cannot.
- A release binary is built with `FRODO_RELEASE_BUILD=1`. CI's tests run a binary that holds the recorder, so `tools/check-release-build.mjs` checks each release binary and the built `dist/`: no text of the packages, `FRODO_MOCK` refused with nothing sent, and without it a request reaches a local server.
- A failing snapshot is decided before it is touched: expected change or regression. Snapshots are updated (`npm run test:update`) only for an expected change, and the pull request says so.
- Do not run Prettier over `test/e2e/`: exports and recordings are byte-significant because replay matches request bodies exactly.
- Every e2e test sets its own `FRODO_TEST_NAME`, and the command it runs is the command it recorded.
- The master key for the committed connection fixture is never committed, created or generated. `test/e2e/env/masterkey.key` is gitignored on purpose, and suites that need a key skip unless `MasterKeyGate.js` finds a usable one.
- No credentials, keys or tokens in a test, fixture or recording.

## Consequences

- The tests do not run the very binary that is released: the release form differs by the packages left out, which only the check above covers.
- The versions of the Polly packages stand in the lockfiles of both repositories and are kept in step by two dependency updates.
- The library version that leaves record and replay out, and the development dependencies here, come in the same pull request: a pin alone breaks the replay tests.
