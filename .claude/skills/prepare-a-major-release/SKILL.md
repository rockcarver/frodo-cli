---
name: prepare-a-major-release
description: Use when a maintainer wants to prepare or publish a new major version of frodo-cli (and the frodo-lib major under it). Ordered checklists for the open items and decision records, the docs and link audit, the upgrade guide, the release highlights, hand-written release notes, dry runs with release type major, the release order, what a partial failure leaves, and the checks after the release.
disable-model-invocation: true
---

**Only run when a maintainer asks. If you are a coding agent without the needed access, stop and say so in the issue or pull request.**

# Prepare a major release of the CLI

This skill holds what a major release needs on top of an ordinary one. The dispatch, the verification and the recovery of one release are in [release-the-cli](../release-the-cli/SKILL.md), and how the jobs work is in [PIPELINE.md](../../../docs/PIPELINE.md). The library has its own half: [prepare-a-major-release in frodo-lib](https://github.com/rockcarver/frodo-lib/blob/main/.claude/skills/prepare-a-major-release/SKILL.md).

In the commands, `X.0.0` is the new version. Steps marked **[maintainer]** are a maintainer's alone: an agent prepares them, asks, and does not do them.

## 1. Open items and decision records

- [ ] List every open pull request, draft and issue of frodo-cli, frodo-lib and the Homebrew tap, and the open items of the maintainers' notes. Each one is fixed before the release, left for after it, or closed. **[maintainer]** decides which.
- [ ] Decide what waits for after the release, dependency updates and lockfile refreshes included. Set the point after which only docs and fixes are merged.
- [ ] Compare the decision records with what ships. A command that a record still calls hidden or experimental, or a behaviour that contradicts an accepted record, needs a new record in the pull request that changes it ([record-a-decision](../record-a-decision/SKILL.md)). **[maintainer]** accepts records.
- [ ] Drop or keep each experimental marker on purpose, and use the same word for it in the help, the README, `MIGRATION.md` and the release text.
- [ ] Every removed or renamed command, alias and option is in `MIGRATION.md`, and so is every changed default, exit code, prompt, file format and required Node.js version.
- [ ] Run a last prerelease with everything in it and use it. The final release should differ from it by documentation and release text only.

## 2. Docs and link audit

Do this late, and again after any later merge that touches docs or text: a last change makes pasted help output, anchors and links stale.

- [ ] Run the link check with the new tag, in this repository and in frodo-lib. Links to `v<version>` answer 404 until the release exists, so the script resolves them against the checkout:

  ```console
  python3 .claude/skills/prepare-a-major-release/check-links.py --tag vX.0.0 --also frodo-lib=../frodo-lib --absolute README.md
  ```

  The script is `check-links.py` in this folder. Add `--absolute <file>` for each draft of the release text, and `--external` once to request the other URLs.
- [ ] GitHub shows a markdown file of about 500 KB or more as raw text, so no anchor in it works. The script reports such files and anchors into them. Link a short document instead, and say next to a link to the big one that it opens as raw text.
- [ ] Check the GitHub links that the code prints, not only the docs: `git grep -n "github.com/rockcarver" -- src`.
- [ ] Check the places a reader arrives from: the release text (absolute links only, pinned to `vX.0.0`), the npm package page (`README.md`; the GitHub page is `.github/README.md`), and the README of the Homebrew tap, which needs the install and upgrade commands.
- [ ] Compare the `frodo help` output pasted into the READMEs with the built CLI, and check that every command and option the docs and the release text name exists.

## 3. Upgrade guide

- [ ] Write `docs/UPGRADING-<major>.md`, short, for users of the previous major. `MIGRATION.md` stays the full text.
- [ ] One heading per change, so each has its own anchor for the release text. Say what changed, what to do, and show an example. Put the changes most likely to hit people first.
- [ ] Where a change concerns a file the user writes (env file, policy, profile, custom check, configuration file), show its format and an example.
- [ ] Name only things the previous major really had. Names that existed only in prereleases are marked as such.
- [ ] Have someone who did not write it review it by running the examples, in the printed order, against **both** the last release of the previous major from npm and the build of the new one, on a fake tenant, without a terminal and on one. Look hardest at examples that delete and then import: if the first command does not ask or the second fails, a reader who copies the line loses configuration.
- [ ] Link it from `README.md`, `.github/README.md` and `MIGRATION.md`.

## 4. Release highlights

- [ ] Add the entry for `X.0.0` to `src/help/ReleaseHighlights.json`: an optional headline, the `New:` lines, then the `Breaking:` lines, about 13 short lines at most. Highlights are optional and never block a release: the `Build` job only notices a final release with none (`tools/check-release-highlights.mjs`); a major is worth writing them for.
- [ ] Check each line against the previous major. "New" is not a command the old major already had. The breaking lines cover what changes a script's result without an error. A qualifier such as "experimental" sits next to everything it applies to.
- [ ] The text is compiled into the release. **[maintainer]** approves it before the final release; afterwards it changes only with another release.

## 5. Release text, written by hand

Do not rely on the generated notes for a major. The changelog action of the `Release` job reads at most 50 merged pull requests, and drops every generated line that does not cite one of those or a commit since the last full release. A long prerelease cycle comes out as a few lines.

- [ ] Before the release, write the release text by hand from `MIGRATION.md`, the changelog entries of the prereleases and the merged pull requests: headline, highlights, security, new features, breaking changes with what to do, each with a link into the upgrade guide.
- [ ] Do the same for frodo-lib, with its own upgrade guide.
- [ ] Check both drafts with the link check, and check that no tenant, connection profile or person is named and nothing secret is quoted.
- [ ] **[maintainer]** approves both drafts. After each release, **[maintainer]** replaces the generated body:

  ```console
  gh release edit vX.0.0 -R rockcarver/frodo-cli --notes-file <file>
  ```

  Do not edit `CHANGELOG.md`; the pipeline owns it.

## 6. Dry runs

- [ ] Use release type `major`. The version is computed from the tags: while the latest stable release is of the previous major, `patch` or `minor` gives another version of the previous major.
- [ ] Dispatch from `main`; a dry run from another branch is always a `prerelease`.

  ```console
  gh workflow run pipeline.yml -R rockcarver/frodo-cli --ref main -f release-type=major -f dry-run=true
  ```

  **[maintainer]** dispatches (or approves the dispatch).
- [ ] Do a first dry run of both repositories well before the date. The CLI's `Build` job checks the highlights of step 4 in a dry run too, so a first `X.0.0` entry must be on `main` before the CLI dry run. The notes step runs in a dry run, and in a real release it runs **after** npm has the package, so a failure there (for example input over the model's limit) leaves a published package without a GitHub release.
- [ ] In the log, check the computed version (`X.0.0`), and read the generated notes under `--- Generated Unreleased content ---`.
- [ ] A dry run publishes nothing, pushes nothing and skips Homebrew, so the formula update is first proved by the real release.

## 7. Release order

Each step waits for the one before. Nobody merges into `main` of a repository while its release run is in progress.

1. [ ] **[maintainer]** Release frodo-lib with `release-type=major` ([release-the-lib](https://github.com/rockcarver/frodo-lib/blob/main/.claude/skills/release-the-lib/SKILL.md)), then replace its release text.
2. [ ] Wait until `npm view @rockcarver/frodo-lib dist-tags --json` shows `X.0.0` as `latest`.
3. [ ] Pin `X.0.0` exactly ([pin-the-library](../pin-the-library/SKILL.md)); merge when green. **[maintainer]** merges or says to.
4. [ ] Wait for the pipeline of the last commit on `main`, then run the CLI dry run of step 6 on that commit.
5. [ ] **[maintainer]** Release the CLI with `release-type=major`, then replace its release text.

## 8. Job order and what a partial failure leaves

CLI: `Build` (refuses a real release off `main`, checks the highlights), then tests, live smoke test and five binaries, then `npm-release`, then `Release` (changelog, version commit, GitHub release with tag and binaries), then the Homebrew update.

| Fails                                                  | What is left                                                                                                     | What to do                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Anything before `npm-release` publishes                | Nothing published                                                                                                | Fix, then dispatch again                                                                                                    |
| `npm-release` between the companion and the stable one | `next` has the companion prerelease `X.0.0-n`, `latest` still has the old major                                  | **[maintainer]** "Re-run failed jobs" (it publishes a further companion number). If `main` has moved, the re-run stops; check npm, then dispatch again |
| `Release`                                              | npm has `X.0.0`; no GitHub release, so no binaries, no Homebrew update, and every `vX.0.0` link is dead          | **Never dispatch again.** Follow "When the run fails" in [release-the-cli](../release-the-cli/SKILL.md). **[maintainer]**   |
| Homebrew update                                        | npm and GitHub are complete; the tap still has the old formulas                                                  | **[maintainer]** "Re-run failed jobs"                                                                                       |

"Re-run failed jobs" starts from the dispatched commit again, so a fix merged after the dispatch is not in it.

## 9. After the release

- [ ] `npm view @rockcarver/frodo-lib dist-tags --json` and `npm view @rockcarver/frodo-cli dist-tags --json`: `latest` is `X.0.0`, and `next` is the companion prerelease `X.0.0-n` of this run. A new version can sit in npm's "Validating" state for hours; that is not a failure.
- [ ] `gh release view vX.0.0 -R rockcarver/frodo-cli`: not a pre-release, five binary zips attached, the hand-written text in place.
- [ ] In the tap, `Formula/frodo-cli.rb` and `Formula/frodo-cli-next.rb` name `X.0.0`, and `frodo-cli-next` still has `version_scheme 1`. Then on a machine with the previous version installed, `brew update && brew upgrade` the installed formula and check `frodo -v`.
- [ ] Run the link check again with `--external`: the `vX.0.0` links must answer now. Open the release page and the npm package page and click through.
- [ ] A problem found now is fixed forward with a new release.

Stop and report when the maintainer's go is unclear. A go for a dry run or a prerelease is not a go for the final release.
