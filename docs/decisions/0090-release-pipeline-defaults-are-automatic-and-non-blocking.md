---
status: proposed
date: 2027-01-01
decision-makers:
  - maintainers
applies-to:
  - tools/check-release-highlights.mjs
  - src/help/ReleaseHighlights.json
  - .github/workflows/pipeline.yml
issues:
  - rockcarver/frodo-cli#1264
---

# Release pipeline defaults are automatic and non-blocking

## Context and problem statement

The `Build` job failed a final release with no entry in
`src/help/ReleaseHighlights.json`, and the `Release` job's changelog step
carried a `prompt-extra` and `model` override written for the one long 5.0.0
prerelease cycle. Both outlived their occasion: every ordinary pull
request's `Build` job bumps `package.json` to the next dev prerelease, which
has no highlights entry, so the check and the test reading its output began
failing permanently, not only for 5.0.0.

## Decision

- **A generated release-process artifact defaults to automatic and
  non-blocking.** Changelog and release-notes generation
  (`gearsnlevers/ai-changelog-action`) always produces real, cited content
  at an actual dispatched release; no manual step is required.
- **`src/help/ReleaseHighlights.json` is optional**, a hand-written
  enhancement on top of that, baked into the build, never a requirement. A
  maintainer may add an entry for a release worth calling out. Its absence,
  covered version or not, never fails a build, a test or a release;
  `tools/check-release-highlights.mjs` only notices a final release with
  none.
- **A one-release override is temporary.** A prompt, a model choice or other
  tuning added for one release's particular shape is removed once that
  release ships, not left as a silent permanent default after it.

## Consequences

- A pull request's `Build` job and its tests no longer depend on the live,
  in-flight dev-prerelease version having a curated highlights entry.
- A maintainer who wants highlights for a release still writes them by
  hand; nobody else has to.
- Kept in sync: `docs/PIPELINE.md`, `README.md`, the `prepare-a-major-release`
  and `release-the-cli` skills, `test/unit/ReleaseNotes.test.js` and
  `test/unit/ReleaseNotes.pty.test.js`.
- Not covered: whether a future release-specific override is ever
  warranted; this only says it must not outlive its release.

## Alternatives considered

Keeping the highlights check blocking would need a maintainer to write an
entry for every patch release: the manual curation this record removes.
