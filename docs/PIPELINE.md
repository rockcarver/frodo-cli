# Frodo CLI Release Pipeline

The Frodo CLI project uses an automated release pipeline defined in [../.github/workflows/pipeline.yml](../.github/workflows/pipeline.yml).

For the tools underneath the pipeline — bundler, binary packaging (native
Node.js SEA), macOS signing and notarization, Dependabot auto-merge, and the
maintenance history of the build environment — see [BUILD-ENV.md](BUILD-ENV.md).

The pipeline diagram below is rendered by GitHub from the Mermaid source in
this file — it updates with the workflow itself and never goes stale like a
screenshot. (In renderers without Mermaid support, the same layout is
described in the job sections that follow.)

```mermaid
flowchart TD
    PR["PR to main<br/>or push to main"] --> CH["Detect code changes<br/>(skips tests for docs-only PRs)"]
    CH -->|"guidance files, no code"| G["Validate guidance<br/>(decision records, skills, rule files, Record Keeper kit, Dependabot policy)"]
    PR --> B["Build<br/>(version bump, dist bundle)<br/>required check"]
    B --> T["Test (26, 1) to (26, 6)<br/>(the Jest suites, six shards in parallel)"]
    B --> X["Cross-Platform Tests<br/>(credential file permissions)"]
    T --> TG["Test gate<br/>required check"]
    B --> TR["Test (lockfile refresh)<br/>(that branch only, no secret)"]
    TR --> TG
    G --> TG
    PR -->|"workflow_dispatch only (release)"| RELPATH["Release path"]

    subgraph RELPATH ["Release path (manual workflow_dispatch only)"]
        B2["Build"] --> TL["Live Tenant Smoke Test"]
        B2 --> LX["linux-x64 binary"]
        B2 --> LA["linux-arm64 binary"]
        B2 --> MI["macos-intel binary"]
        B2 --> MA["macos-arm64 binary"]
        B2 --> WI["windows-x64 binary"]
        LX & LA & MI & MA & WI --> NR["npm-release<br/>(trusted publish)"]
        TL --> NR
        NR --> R["Release<br/>(changelog, tag, GitHub release)"]
        R2["Release"] --> HB["Update Homebrew formulas<br/>(prebuilt zips, frodo-cli + frodo-cli-next)"]
        NR --> R2
    end
```

## Release Model

### Triggers

The workflow runs on:

- **Pull requests to `main`** — validation only: Build, the Jest suites (six
  shards in parallel), cross-platform tests, and the linux-x64 binary build (it needs no secrets,
  so PRs exercise the whole binary path). Release jobs are skipped.
- **Pushes to `main`** — the same validation, plus the Live Tenant Smoke
  Test. No publishing, no release. A push that changes only files the
  classifier calls non-code (documentation, guidance files, `pipeline.yml`, the
  Issue Concierge's files) does not start the workflow (the `paths-ignore` of
  the push trigger, see below).
- **Manual `workflow_dispatch`** — with the default release type `ci-only`,
  the validation of a push to `main` and nothing else (see
  [Full CI by hand](#full-ci-by-hand)). With an explicit release type, the
  full release path: `prerelease` | `premajor` | `patch` | `minor` | `major`,
  and a `dry-run` flag (off by default; see [Dry run](#dry-run)). `premajor`
  starts (or continues) an `X.0.0-1` prerelease train for the next major. A
  release is dispatched on `main`: a real one (neither `ci-only` nor a dry
  run) from any other ref is refused by the `Build` job before the checkout.

All releases are manual. There is no PR-label-based release-type logic.

**Superseded runs.** The `concurrency` block of `pipeline.yml` cancels a run
that a newer one has made obsolete: a new push to a pull request (a Dependabot
rebase too) cancels the run that is still going for the same ref, and so does a
new push to `main`. The one cost: a cancelled run for commit A on `main` leaves
A without a green check of its own. The newer run is for B, which contains A,
and it checks everything that A's run would have checked, so that is the run
to read. A push that starts no run (only files that the push trigger ignores)
cancels nothing. A `workflow_dispatch` run, a release or a `ci-only` run by
hand, is never cancelled: the group is `pipeline-<event>-<ref>`, so a dispatch
never shares a group with a push or a pull request, and its own
`cancel-in-progress` is false. A second dispatch on the same ref waits (pending)
behind the one that is running, so two releases never run side by side; a third
dispatch replaces the pending second, which is a run that has not started, not
a running release. `test/unit/PipelineClassification.test.js` fills in both
lines for the three events. `cancel-in-progress` is true for every event but a
dispatch, so a fourth event in `on:` (a schedule, a merge group) would be
cancelled by a newer run unless someone decides otherwise: the same test lists
the three events, and fails when a fourth appears until the group and
`cancel-in-progress` have been looked at.

### Branch protection

The `main-branch-protection` ruleset requires three checks before anything
merges to `main`:

- `Build`
- `Test gate`
- `linux-x64-binary-release`

Release bot commits to `main` (changelog/version updates) are covered by the
ruleset's bypass: the Release job authenticates with the org-wide
`FRODO_CI_PAT` fine-grained token (repository admin identity), whose pushes
the admin bypass admits. The GitHub Actions app cannot be a bypass actor —
`GITHUB_TOKEN` pushes to `main` are rejected by the required status checks.

## Lockfile refresh (scheduled)

`lockfile-refresh.yml` is not part of the pipeline: it runs every week and by
hand. It moves `package-lock.json` to the newest versions that the ranges of
`package.json` allow and that are at least 7 days old, and opens one pull
request from the branch `automated/lockfile-refresh`, or updates it. Dependabot
moves only what `package.json` names, so a package further down the tree
otherwise stays where it is until something else moves it.

- `package.json` is not changed and nothing is forced, so the exact pin of
  `@rockcarver/frodo-lib` stays. A version that came to `main` within the last 7
  days is not updated by name and is never moved back. A new version that is
  younger than 7 days is never proposed. npm exempts a held package from the age
  limit by name, so it can take a young version where it resolves that name
  anew. The script then runs npm again with the limit applied to that package.
  The run fails when a young version is left, or when a held version would be
  moved back or dropped.
- The branch is pushed and the pull request opened with `FRODO_CI_PAT`, because
  what `GITHUB_TOKEN` pushes starts no checks. The token needs
  `Contents` and `Pull requests` (read and write). Only the job that runs no
  npm gets it.
- It is never merged automatically
  ([core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)).
- A commit of a person on the open pull request stops the updates of it until
  it is merged or closed.

### What the CI of the refresh pull request gets

The pull request brings dependency versions that nobody has looked at yet, and
its checks run them. So `pipeline.yml` treats the branch
`automated/lockfile-refresh` as GitHub treats a Dependabot pull request: **no
secret, and a token that only reads**.

- `Test` (which gets `FRODO_MASTER_KEY`) is skipped for the branch and
  `Test (lockfile refresh)` runs the same suites in the same shards without it.
  Suites that need the master key skip, as on a Dependabot pull request. It is
  a job of its own because a job that is skipped is sent no secret, while a
  condition around the value of one step would still send it to the runner.
- `Test gate` expects the one of the two that belongs to the run to have passed
  and the other to be skipped.
- `linux-x64-binary-release` builds the binary without waiting for tests on
  this branch. It does not need the new job: a skipped job further up would
  skip the release jobs.
- `Build`, both test jobs and the binary job have `contents: read` and no
  `id-token` on every run.
- The other workflows of a pull request either run code of `main` only or do
  not start for a change of `package-lock.json`.
- A run on the branch that is not a pull request, a push or a dispatch of any
  kind, fails in the first step of the `Build` job: it would not be treated as
  above. Every job that gets a secret needs `Build`, directly or through
  another job, so all of them are skipped.

`test/unit/PipelineClassification.test.js` fails when a job that runs for the
branch refers to a secret, or runs `npm` with a token that can write, and when
a job with a secret could run after a failed `Build`.

## Actions are pinned to commits

Every `uses:` in the workflows that this repository writes names the full commit
SHA of the action, with its version in a comment (`@<sha> # v1.2.3`), our own
`gearsnlevers/*` actions included: a tag can be moved to other code, and some of
these jobs can publish packages and write to the repositories. Dependabot looks
weekly and proposes each new version as a pull request that moves the SHA and
the comment; a person merges it
([core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)).
Add a new action the same way. The pin covers the action itself, not what a
composite action uses inside. The Issue Concierge's and Record Keeper's files
are changed by their updaters, not here.

## Pipeline Jobs

### Detect code changes

`Detect code changes` runs first on every event. For pull requests it lists the
changed files through the API (for a renamed file, the new and the previous
name) and gives them to the classifier,
[../.github/scripts/classify-changes.sh](../.github/scripts/classify-changes.sh),
which answers two questions:

- `code`: is the long test matrix needed? `code=false` only when **every** file
  is on the non-code list: root `*.md`, `docs/`, `LICENSE`, `.claude/skills/`,
  `.claude/rules/`, `.github/instructions/`, issue and pull request templates
  (`.github/ISSUE_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE/`,
  `.github/PULL_REQUEST_TEMPLATE.md`), the Issue Concierge's folder
  `issue-concierge/` and pin `issue-concierge.yml`, the Record Keeper's pin
  `record-keeper.yml` and folder `record-keeper/`,
  scripts and every workflow file under `.github/workflows/` except
  `pipeline.yml` itself. Anything else counts as code, including
  `package.json`, the lockfile and `.gitattributes` (in frodo-lib it decides
  how golden files are checked out). The pipeline and the classifier
  (`.github/scripts/classify-changes*`) are on that list too but count as code,
  because they decide what judges a pull request. So do four documents that
  tests of the `Test` job read, in `ALWAYS_CODE` of the script: `MIGRATION.md`
  (fifteen test files read it, to check its entries for removed and renamed
  commands and options), `docs/BROWSER_LOGIN.md` (`AccessCommandAreas.test.js`),
  `docs/ESV_PLACEHOLDER_RECOVERY.md` (`EsvPlaceholderRecoveryGuide.test.js`,
  `UnresolvedEsvOption.test.js`) and `docs/SECURITY_WORKFLOW.md`
  (`SecurityWorkflowHelp.test.js`). `.github/README.md` is read by that last
  test too; it is code already, because the Markdown rule matches the root only.
  These tests start the binary or a fake tenant, so the guidance job cannot
  stand in for them. A document that a `Test` test starts to read goes into
  `ALWAYS_CODE`, with a row in `ClassifyChanges.test.js`. An empty list, API errors,
  more than 3000 changed files, pushes, `workflow_dispatch` and release runs
  all resolve to `code=true`, so the filter can only ever skip work, never hide
  it. To run everything for a change the filter skipped, see
  [Full CI by hand](#full-ci-by-hand).
- `guidance`: does a file change that a guidance test reads? Only meaningful
  with `code=false` (with code, `Test` runs the same tests). The list is
  `GUIDANCE` in the script: `docs/decisions/`, `AGENTS.md`, `CLAUDE.md`,
  `docs/CONTRIBUTE.md`, `.claude/skills/`, `.claude/rules/`,
  `.github/instructions/`, the Record Keeper's kit `.github/record-keeper/`
  (`test/unit/DecisionRecords.test.js` runs its `validate` and reads its
  settings) and the
  Dependabot policy of [core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md):
  `.github/dependabot.yml` and `.github/workflows/dependabot-auto-merge.yml`
  (the policy is decided by the shared action
  `gearsnlevers/dependabot-auto-merge-action`, pinned in that workflow;
  `test/unit/DependabotPolicy.test.js` reads both files).
  `test/unit/ClaudeRules.test.js` compares `.claude/rules/` with
  `.github/instructions/` ([core 0026](decisions/core/0026-agent-guidance-has-one-source-and-per-tool-copies-are-generated-from-it.md)),
  so both folders are guidance.

The script is read from the pull request's **base** commit (the contents API
at `base.sha`), never from its head: a pull request does not choose the rules
that judge it. A base without the script (the pull request that introduced it)
falls back to `code=true`, as does any answer that is not exactly
`true`/`false` for both outputs. The rules, their cases and the step's own
fallbacks are tested in `test/unit/ClassifyChanges.test.js` and
`test/unit/PipelineClassification.test.js`.

When `code=false`, `Test` and the PR `linux-x64-binary-release` job are skipped. `Build` still runs (it is a
required check and also lints and builds). Skipped required jobs count as
passing, and the gate job(s) accept a skip only when `code=false` and `Build`
succeeded. Filtering cannot use `paths-ignore` on the `pull_request` trigger,
because required checks would stay "expected" forever.

**The push trigger.** `Detect code changes` only looks at pull requests; a push
always counts as code. So a merge whose pull request skipped the tests would
start everything again, the Live Tenant Smoke Test included. The `paths-ignore`
of the push trigger (a pull request cannot use it, see above) avoids that for
the files the classifier calls non-code:

- documentation: `docs/`, `README.md`, `CODE_OF_CONDUCT.md`, and every other
  Markdown file in the repository root (`AGENTS.md`, `CLAUDE.md`, ...);
- `LICENSE`, `.claude/skills/` and `.claude/rules/`;
- under `.github/`: `instructions/`, `ISSUE_TEMPLATE/`, `PULL_REQUEST_TEMPLATE/`,
  `PULL_REQUEST_TEMPLATE.md` (and `pull_request_template.md`), `CODEOWNERS`,
  `dependabot.yml`, `copilot-instructions.md`, and the Record Keeper's pin
  `record-keeper.yml` and folder `record-keeper/`;
- the Issue Concierge's files: its pin `.github/issue-concierge.yml`, its folder
  `.github/issue-concierge/`, `.github/aw/`, and the scripts
  (`.github/scripts/*.mjs`) and workflow definitions (`.github/workflows/*.yml`
  and `*.md`) it installs.

Some of these are guidance files that a test reads (`docs/decisions/`,
`AGENTS.md`, `CLAUDE.md`, `.claude/skills/`, `.claude/rules/`,
`.github/instructions/`, `.github/record-keeper/`, `.github/dependabot.yml` and
the Dependabot auto-merge workflow). A pull
request that changes them runs the fast `Validate guidance` job; the push after
the merge does not repeat it, as it has never repeated it for `docs/decisions/`.
`pipeline.yml` is on the list too, although the classifier counts it as code: a
pull request that changes it runs everything, and the push after its merge does
not. The same holds for the four documents that tests read and for
`.github/README.md`. `*.md` and `docs/**` cannot leave the documents out
(`paths-ignore` takes no negation), and `**/README.md` covers the README of
`.github/`. Their pull request ran the long tests, and the push after the merge
does not repeat them. The classifier itself (`classify-changes.sh`) and files in
deeper folders (other than a nested `README.md`) are not on the list: their
push still runs everything. `test/unit/PipelineClassification.test.js` checks
that nothing else is ignored on push that the classifier counts as code, and
names these exceptions. Apart from the files named here, the list is allowed to
be narrower than the classifier's, never wider. To run everything for a push
that was skipped, see [Full CI by hand](#full-ci-by-hand).

A path that a guidance test starts to read goes into `GUIDANCE` in the script
(and a fixture into `ClassifyChanges.test.js`) in the same pull request. A
known limit: deleting or renaming a file that a record or skill only *cites*
(for example `docs/PIPELINE.md`) changes no guidance file, so the guidance
tests do not run for it; the next pull request with code catches the stale
citation. Change the citing record or skill in the same pull request to have
it checked. Another: `test/unit/ConfigDeleteRemoved.test.js` walks the whole of
`docs/` and `.github/` for the spelling of a removed command, so a documentation
page that names one fails it only in the next pull request with code.

### Validate guidance

`Validate guidance` runs when `code=false` and `guidance=true`: a pull request
that changes decision records, skills, the agent entry points, instruction
files, the rule files of Claude Code in `.claude/rules/`, the Record Keeper's
kit in `.github/record-keeper/`, `.github/dependabot.yml` or the Dependabot
auto-merge workflow and nothing else. It checks out the pull request head, runs `npm ci` and
`npm run test:guidance`
([../tools/run-guidance-tests.mjs](../tools/run-guidance-tests.mjs)), which runs
only `test/unit/DecisionRecords.test.js`, `test/unit/Skills.test.js`,
`test/unit/DependabotPolicy.test.js` and `test/unit/ClaudeRules.test.js` and
fails if any of them is missing. No build, no tenant, no binary: about a
minute, most of it `npm ci`. The same command runs locally.

### Build

- Uses deep checkout with tags (`fetch-depth: 0`, `fetch-tags: true`)
- Guards against version drift from the latest npm/tagged release
- Resolves the release type; computes the next version with
  `gearsnlevers/version-bump-action`; guards against duplicate tag/version
- Updates manifests with `gearsnlevers/manifest-version-update-action`
- Notices, but never refuses, a final release that has no highlights in
  `src/help/ReleaseHighlights.json` (`tools/check-release-highlights.mjs`).
  Changelog and release-notes generation (the `Release` job, below) is fully
  automatic and needs no curation; the highlights file is a separate,
  optional, hand-written enhancement a maintainer may add for a release
  worth calling out, baked into the build, never a requirement
  ([decision 0090](decisions/0090-release-pipeline-defaults-are-automatic-and-non-blocking.md))
- Runs the MCP SDK track check, the npm bundle build (`tsdown` + `tsc`),
  `npm run check` (ESLint 10 + Prettier, including import order — see
  [BUILD-ENV.md](BUILD-ENV.md) §5 — and the pull request rules, below), and a
  critical-level security audit (check only: it fails the build on a critical
  advisory and never rewrites the lockfile)
- Uploads `package.json`, `package-lock.json` and `dist/` as the `build`
  artifact that every downstream job consumes

Runs on Node 24 (the npm support floor; the Build job only produces the npm
bundle). Note this job intentionally does NOT build the SEA binary — that
requires Node 26 and is the binary jobs' product (see
[BUILD-ENV.md](BUILD-ENV.md) §6). The Test job pins Node 26; each of its
shards builds the SEA binary itself and runs its share of the suites against it.

### Pull request rules

`npm run check` ends with `npm run check:pull-request`
([../tools/check-pull-request.mjs](../tools/check-pull-request.mjs) reads git and
the event; the rules and their messages are the pure functions of
[../tools/pull-request-rules.mjs](../tools/pull-request-rules.mjs), tested by
`test/unit/PullRequestRules.test.js`). It runs in the `Lint` step of the `Build`
job because that job runs for every pull request whatever the classifier says,
checks out the whole history and has the event payload. One rule today: a pull
request does not change `CHANGELOG.md`, which the Release job writes from the
titles and descriptions of what merged.

- Compared with: in a `pull_request` event, the merge base of the event's base
  commit and `HEAD` (a three-dot comparison, so a branch that is behind a
  release commit is not blamed for it). A fork that is behind does not have the
  base commit; it is fetched from the base repository by its SHA. If the base
  cannot be resolved the check fails with exit code 2 (re-run the job), so the
  guard is never silently off in CI. At a terminal (no event) it compares with
  `origin/main`, and passes with a note when there is none; there a change that
  is staged or edited but not committed yet counts too, so "edit, run the check,
  commit" gets its warning before the commit. In CI only the commits count. On
  any other event (`push`, `workflow_dispatch`) it passes with a note.
- The net change decides: an edit that a later commit reverts is clean, and a
  rename or deletion of the file counts as a change.
- The one exemption is the shape of the release commit: the subject
  `Updated changelog and version for release v<version>` (with or without
  `[skip ci]`) and only `CHANGELOG.md`, `package.json` and `package-lock.json`.
  Any commit of that shape passes, whoever wrote it and whatever it puts into
  those three files; the name of the author never counts. The Release job
  pushes that commit straight to `main`, and a person who finishes a half-done
  release through a pull request uses the same subject. Any other correction of
  the file goes straight to `main` or merges with the administrator bypass of
  the ruleset. The failure message does not spell the subject out; it points
  here. The rule itself is
  [core 0005, releases are started through the pipeline and nobody edits `CHANGELOG.md` in a pull request](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0005-releases-are-started-by-a-maintainer-through-the-pipeline.md).
- It is code in the pull request it judges, so it stops accidents, not intent.

### Test

- **Test (26, 1) to Test (26, 6)**: the full jest suite (about 1,600 suites,
  32,000 tests and 18,000 snapshots on 29 December 2026) on Node 26 — the version
  the shipped SEA binary embeds, and the only one the CLI supports (engines
  ≥26 since #741). frodo-lib keeps the full 22/24/26 matrix in its own
  pipeline. The suites are split over **six shards**, one runner each, all
  six in parallel; inside a runner Jest runs its suites in parallel workers
  (one fewer than the cores). Uses Python 3.11 for the PTY-based shell tests.
  Every shard builds the freshly built SEA binary itself (about 15 seconds, pinned
  via `tools/with-frodo-bin.mjs`) and tests that one, not an npm install and
  not a binary handed over by another job: a built binary passed through an
  artifact could not be cheaper than building it, and it would let a shard test
  something other than its own checkout. The job is named `Test (26, <shard>)`;
  no ruleset names it (see [Test gate](#test-gate)).
- **Live Tenant Smoke Test** (push/release only): runs against a real
  tenant using service credentials (`FRODO_SA_ID`/`FRODO_SA_JWK`), through a
  squid proxy service container. Its `Proxy Tests` step runs `frodo conn save`
  and `frodo info` with `HTTPS_PROXY` set to squid, then a **negative
  control**: `frodo info` with `HTTPS_PROXY=http://127.0.0.1:9` (a port nobody
  listens on) must fail, and the step fails if it succeeds. Without it the two
  commands would also pass when the proxy setting is ignored. The check is an
  `if` condition, so the expected failure does not stop the step under
  `bash -e`; `test/unit/PipelineClassification.test.js` runs the step's shell
  against a stand-in for `frodo` for each outcome.
- **Proxy support of the bundle** (`test/unit/ProxySupport.test.js`, in the
  `Test` job, no secrets and no network beyond loopback): the built CLI
  (`dist/launch.cjs`, and `dist-sea/frodo` when it exists, which it does in the
  `Test` job) runs `frodo realm list` against a fake tenant with a forward
  proxy in the test process in between. It shows that `HTTP_PROXY` and
  `http_proxy` route the requests through the proxy, that `HTTPS_PROXY` opens a
  `CONNECT` tunnel to a self-signed https tenant (`--insecure`), with and
  without credentials in the proxy URL, that `NO_PROXY` keeps the proxy out of
  it, and that a proxy nobody listens on fails the command quickly with
  nothing reaching the tenant. The proxy agents that the library loads on demand
  are inlined into the bundle, so this is what notices a bundling change that
  drops one. The library tests its own agents from source (frodo-lib issue
  [#982](https://github.com/rockcarver/frodo-lib/issues/982)). It needs the
  `openssl` command for the https cases (skipped without it, a failure when
  `CI` is set) and sends no update check (`FRODO_NO_UPDATE_CHECK`).
- **Cross-Platform Tests (Credential File Permissions)**: verifies the CLI
  creates credential files with restrictive permissions on Windows, macOS
  and Linux.

#### The shards of the Test job

- **How many.** `SHARDS: 6` is the one number, in the workflow's `env`. The
  matrix of the job lists `shard: [1, 2, 3, 4, 5, 6]` by hand, because a matrix is
  built before any `env` exists, and the Jest step passes
  `--shard=${{ matrix.shard }}/${{ env.SHARDS }}`. A shard that no job runs
  would silently drop its share of the suites, so
  `test/unit/PipelineClassification.test.js` fails when the list is not 1 to
  `SHARDS`, when the step divides by anything else, when `fail-fast` is not
  `false` (every red shard is reported, and "Re-run failed jobs" repeats only
  the red ones), when anything is appended to the Jest command (a `|| true`
  would turn a red shard green), and when the gate or the binary jobs no longer
  wait for the job. To change the number, change both places and this page; no
  repository setting is involved.
- **How the suites are split.** Jest's own `--shard` cuts the list of suites,
  sorted by the hash of their path, into slices of equal *count*. A handful of
  suites of 100 to 600 seconds (most of them fake-tenant suites) decides how long a
  shard takes, so equal counts leave one shard longer than another (a
  simulation from five runs: the slowest shard of the hash split took 11 to 28 %
  longer than one of a split by duration). `tools/TimingSequencer.cjs` (`jest.testSequencer`
  in `package.json`, `@jest/test-sequencer` as an exact devDependency) replaces
  only `shard()`: longest suite first, each into the shard with the least load so
  far, ties by path. Every shard job computes the same split from the same
  list, so every suite is in exactly one shard for any shard count;
  `test/unit/TimingSequencer.test.js` checks that for 1 to 8 shards over a
  fixture and over the real list of suites. Without `--shard` (`npm test`) the
  sequencer changes nothing.
- **The timings file** `test/jest-timings.json` maps a suite (posix path from the
  repository root) to seconds, for the suites of 2 seconds or more (490 of
  1,590 on 29 December 2026). It is a **hint, never a fact**: a wrong, old or
  missing number costs balance, never correctness (a path that no longer exists
  is ignored, a file that cannot be read gives a warning and a split by file
  size). A suite that the file does not list is estimated at 1 second plus a
  quarter second per KB of its file, so about three quarters of the suites are
  estimated that way by design (the file lists only the slow ones). The
  estimate is a weak hint: a suite that is not listed took 0.85 seconds on
  average in the first runs, file size predicts the time of the fake-tenant and
  PTY suites (correlation about 0.7) and hardly of any other kind (0.2), and in
  a simulation over the CI runs every slope from 0 to 1.5 seconds per KB
  balanced the shards alike within the noise. What moves the balance is how old
  the file is. The quarter second is a choice, not a fit: it puts a large new
  suite ahead of the small ones, and it makes the printed loads (see "Reading
  the balance") larger than the suite time that a run measures. The file in
  the repository was made by the recipe below from the Jest results of five runs
  of 29 December 2026 (three of `main`, one of them with three of its four
  shards, and two of pull requests; 490 suites); its earlier versions, from
  five runs of 2 to 9 December on earlier code, from eight runs of 9 and 10
  December and from four runs of `main` on 18 December, listed 221, 343 and 357
  suites.
- **Refreshing it** is done by hand for now. A tool for it,
  `tools/update-test-timings.mjs`, is a follow-up: it does not exist yet.
  Use the median of **at least three runs**, never one: runners differ in
  speed (up to 1.6 times between two shards of one run, and the suite time of
  one shard moved by 1.45 times between two runs of the same split), and a
  file made from one run bakes that runner's speed in. The artifacts of a run
  live 14 days. For each run (a green run of `main`, or of a pull request, of
  the code that you want to balance), download them into a folder of their own:
  `gh run download <run id> -R rockcarver/frodo-cli -p 'jest-results-node-26-shard-*' -D run-<n>`.
  The Jest JSON has no `perfStats`: the time of a suite is `endTime - startTime`
  of its entry in `testResults`, and its `name` is an absolute path on the
  runner (`/home/runner/work/frodo-cli/frodo-cli/test/unit/X.test.js`), which
  must be made relative to the repository root. Per suite take the median over
  the runs, round it to 0.1 second, keep the suites of 2 seconds or more that
  were seen in at least three runs, and write the file with sorted keys through
  `JSON.stringify(timings, null, 2)` and a newline (the test checks that format,
  so that a refresh shows only what changed). This script, saved outside the
  repository and run from its root as
  `node refresh-timings.mjs run-*/jest-results-node-26-shard-*/jest-shard-?.json`,
  made the file that is in the repository:

  ```js
  import fs from 'node:fs';

  const runner = '/home/runner/work/frodo-cli/frodo-cli/'; // $GITHUB_WORKSPACE of the job
  const seconds = {};
  for (const file of process.argv.slice(2)) {
    for (const t of JSON.parse(fs.readFileSync(file, 'utf8')).testResults) {
      (seconds[t.name.replace(runner, '')] ??= []).push((t.endTime - t.startTime) / 1000);
    }
  }
  const median = (a) => {
    const s = [...a].sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const timings = {};
  for (const name of Object.keys(seconds).sort()) {
    const rounded = Math.round(median(seconds[name]) * 10) / 10;
    if (seconds[name].length >= 3 && rounded >= 2) timings[name] = rounded;
  }
  fs.writeFileSync('test/jest-timings.json', JSON.stringify(timings, null, 2) + '\n');
  console.log(`${Object.keys(timings).length} suites of ${Object.keys(seconds).length}`);
  ```

  Refresh it when the slowest shard took more than 25 % longer jest time than
  the mean of all shards in each of three runs in a row (the step summaries show
  the jest time of every shard), or when a suite of 30 seconds or more that the
  file does not list shows up in the uploaded Jest results (a pull request that
  adds a fake-tenant or PTY suite is the usual cause); at the latest monthly.
  Why these numbers: runner speed alone moves one shard by 20 % or more in some
  runs (two of the three runs of one and the same split: 9.6, 27.5 and 21.9 %),
  so one run never decides; none of the eight runs of this pull request had
  three in a row above 25 %, so the rule stays quiet on noise and fires when
  the split is bad run after run. 30 seconds is a suite that the
  estimate from the file size (a few seconds) gets wrong by a factor of ten;
  the 49-second PTY suite that came with `main` was the example before the refresh
  of 10 December, which lists it. The next run is
  the check: a refreshed file is in-sample for the runs it was made from.
- **Reading the balance.** Every shard writes one line to its step summary
  (`tools/jest-shard-summary.mjs`): its suites and tests, the jest time, the
  suite time (the sum of the time of its suites), and what the sequencer
  expected of it as seconds and as a share of all shards. Equal jest times
  mean a good balance. The expected seconds are the sequencer's own estimates
  added up: the split makes the expected loads equal by construction (they
  print as 16.7 % each with six shards), so the line states the plan and cannot
  show that it went wrong, and their sum is larger than the suite time that a run measures
  (the real suite time of a shard moves by up to 1.6 times from one runner to
  the next). Compare the jest times of the shards, not the expected shares.
  The same file, `jest-shard-<n>.json`, and the sequencer's report are uploaded
  as the artifact `jest-results-node-26-shard-<n>` (14 days). The Jest file
  holds the path, status, start and end time of every suite and the title,
  status and duration of every test (about 3 MB per shard, 200 KB zipped), and
  in a red shard the failure messages; nothing else. Unlike a log, an artifact
  is not masked, so no test may print a secret. The summary and the upload may
  fail without changing the result of the job.
- **A red shard.** `--json --outputFile` writes the result to a file and leaves
  the log as it was: the failing test is printed in the log of its shard, with
  its name and its message, and `Test gate` is red. The other shards run to the
  end.
- **A hung shard.** The `test` job has `timeout-minutes: 30`; the slowest shard
  jobs of 27 to 29 December 2026, with four shards, took up to 24.6 minutes; a
  run with six is expected to stay well below that. A shard that hangs (a PTY
  child that keeps Jest's worker open, a test that never ends) fails when the 30 minutes
  are over instead of after GitHub's default of 360, the gate goes red, and the
  other shards still run to the end because `fail-fast` is `false`. "Re-run
  failed jobs" repeats that one shard. Without the limit, `Test gate` and
  `linux-x64-binary-release` wait for the whole matrix and the pull request
  cannot merge for up to six hours, and on `main` the hung run stays until the
  next push to `main` cancels it. The limit is per job and covers every step:
  on 29 December 2026 a release run lost a shard to it because `Checkout
  repository` took 24.5 minutes and left the tests 5. It was the only checkout
  of more than a minute in the `Test`, `Build` and binary jobs of 120 runs.
  More shards do not prevent such a hang; "Re-run failed jobs" repeats it.
- **One shard on your machine:** `npm run test:only -- --shard=2/6` runs the
  second of the six sets of suites that CI runs (and prints the sequencer's
  line); the sets are balanced by time, not sixths of a list in path order.
  Give it no path pattern: the pattern is applied before the split, so a
  shard of the few suites that match can be empty and Jest then says "No tests
  found" and exits 1. The split does not depend on the test mode, so the set
  is the same for `npm run test:binary`, which builds `dist-sea/frodo` first
  when it is missing. Without `--shard` everything runs, as before.
- **What was measured, and what not.** Before the change the required wall of a
  pull request was 36.9 minutes (median, 90th percentile 44.7, 21 pull requests
  of 1 to 9 December 2026) and 98 % of the 34.5 minutes of the `Test (26)` job
  was the Jest step; the suite grew by about 4 minutes a week for six weeks. A
  model from five runs predicted about 13.6 minutes for four shards balanced by
  duration. Eight runs of the change on 9 and 10 December 2026 (seven of the pull
  request that introduced the shards, one a `ci-only` dispatch of it) took
  12.2, 14.2, 14.6, 13.4, 13.2, 15.3, 15.1 and 14.3 minutes from the start of
  the run to the last required check (mean 14.0), and 574 to 738 seconds of jest on
  their slowest shard. The unsharded run of the base commit
  on `main` took 34.5 minutes and 1,871 seconds of jest, and the unsharded run
  of `main` that ran beside the fifth of them (the same code, without the
  pull request) took 38.8 minutes (the `Test (26)` job 36.7 minutes, 2,160
  seconds of jest): the unsharded job varies with the runner it draws, and so
  does each shard. The suites, tests, snapshots, skipped and todo tests of the
  four shards add up to that run plus what the pull request added (1,342 suites
  = 1,340 + 2, 25,408 tests = 25,344 + 64).
  The slowest shard took 8.7 to 20.3 % more jest time than the mean of its four
  with the first timings file (four runs), and about 9.6, 27.5 and 21.9 % with
  the refreshed one (the last three runs: 0.29, 0.34 and 0.34 of the jest time
  of the unsharded run of the same code, where the model said 0.26). Runner
  speed is the main cause. The last three runs ran the same split (same code,
  same file); the suite time of their shards was 1,878, 1,644, 1,527 and 1,809
  seconds, then 1,919, 1,339, 2,210 and 1,464, then 1,712, 1,686, 2,195 and
  1,607: shard 3 took 1.45 times as long in the second run as in the first and
  shards 2 and 4 0.81 times, for every kind of suite alike. The suites that the
  file lists ran at 1.16, 1.03, 0.92 and 1.09 of their recorded seconds in the
  shards of the first of the three runs, at 1.19, 0.84, 1.33 and 0.89 in the
  second and at 1.06, 1.05, 1.32 and 0.97 in the third, so the slowest runner of
  a run was 1.26, 1.58 and 1.36 times as slow as its fastest. Divided by that
  speed, the shards of the three runs are within 1.6, 2.1 and 1.8 % of equal.
  So the split is as good as the simulation said, and what the 9.6, 27.5 and
  21.9 % measure is the runner, which a static plan cannot see. The second cause
  is new suites: all three runs included a PTY suite of 49 seconds that came
  with `main` and was not in the file then (it was estimated at a few seconds
  from its size; the refresh of 10 December lists it). A simulation (not a run) said that a file made from the first
  run splits the suite times of the next runs to within 2.5 to 5 % of equal; one
  run is not a distribution, and the refresh recipe above has to be repeated as
  the suite grows. Not measured: how the concurrency limit of the organization
  (20 jobs on the Free plan, shared by all repositories) behaves when several pull requests run at
  once (with four shards a run held four runners, and the four shard jobs added up to 38 to
  43 minutes of runner time against 32 to 37 for the one job, so throughput at the
  limit falls by that factor); how long the balance of a refreshed file holds
  as the suite grows; any effect on flaky PTY suites of drawing four runners
  instead of one; and the skipped matrix of a pull request that changes no
  code, which cannot be shown on `main` before this change is merged. The
  gate's reading of a skipped matrix is unchanged and covered by
  `test/unit/PipelineClassification.test.js`; GitHub's reporting of a skipped
  matrix is shown on runs that exist already: the CLI run
  [48111462709](https://github.com/rockcarver/frodo-cli/actions/runs/48111462709)
  (a pull request without code: `Test` skipped, `Test gate` green) and the
  frodo-lib run
  [48216062691](https://github.com/rockcarver/frodo-lib/actions/runs/48216062691)
  (three Node versions behind one skipped `Test`, `Test gate` green).
- **Six shards (29 December 2026).** With four shards the slowest shard job had
  grown to 24.6 minutes against a limit of 30, and the timings file did not list
  suites of up to 480 seconds. The measured suite times of five runs, split over
  the shards in a simulation, put 16 to 22 % more on the slowest of four shards
  than on the mean with the old file, and 1 to 5 % with the refreshed one. Six
  shards with the refreshed file put 1 to 5 % more on the slowest (4 to 9 % with
  a file that did not see the run it was judged on), and that shard holds about
  2,100 to 2,400 suite seconds where the slowest of four held 3,600 to 4,100.
  These are simulated figures, not run times: the shard times of real runs are
  in the pull request that made the change. A run now holds six test runners of
  the organization's 20 concurrent jobs, and every shard adds its own set-up (a
  checkout, `npm ci`, the binary).

### Test gate

`Test gate` is a tiny aggregator job that runs after the `Test` matrix and
fails if **any** matrix leg (any Node version, any shard) failed. It exists because of how branch
protection works: the ruleset must name required checks exactly, and the
required-check name of a matrix job includes its matrix values
(`Test (22)`, `Test (26, 1)` …). If the ruleset named those directly, every
Node version added or retired, and every shard added, would require a ruleset
edit. Instead the ruleset requires the single, stable name `Test gate`, whose
outcome is derived from the whole matrix — so the Node version list and the
number of shards can change freely without ever touching repository settings.

On the branch of the lockfile refresh the matrix is `Test (lockfile refresh)`
and the `Test` matrix is skipped (see [Lockfile refresh](#lockfile-refresh-scheduled)).

The job uses `if: ${{ !cancelled() }}` so it still runs (and fails) when a
matrix leg is cancelled or skipped, which a plain `needs` alone would
silently accept. A skip is only accepted when `Detect code changes` reported
`code=false` and `Build` succeeded; otherwise the gate expects `success`.
It also waits for `Validate guidance`: skipped is expected, except when no code
changed and guidance files did, where it must have succeeded. The required
checks stay `Build`, `Test gate` and `linux-x64-binary-release`.

### Binary Release Jobs

All five build a native [SEA binary](BUILD-ENV.md) with `node --build-sea`
(Node 26), smoke-test it (`-v`, `journey -h`, `journey export -h`), and
archive a per-platform zip named `frodo-<os>-<arch>-<version>.zip`:

- `linux-x64` — native build on `ubuntu-24.04`. **Runs on PRs** (no secrets
  needed) and is the required binary check. It also checks `dist/` of the build
  artifact, which `npm-release` publishes, before it builds `dist/` again.
- `linux-arm64` — native build on the `ubuntu-24.04-arm` runner (SEA needs
  glibc; containers/alpine are not used).
- `macos-arm64` — native build on `macos-15`; signed with the Developer ID
  certificate (`--options runtime`, `allow-jit` entitlements) and notarized.
- `macos-intel` — **cross-built on the arm64 runner**: the SEA config's
  `executable` field points at the official darwin-x64 Node binary, and the
  result is smoke-tested under Rosetta on the runner. This retired the
  `macos-15-intel` runner (GitHub retires it Aug 2027).
- `windows-x64` — native build on `windows-2022`; `frodo` is copied to
  `frodo.exe`; unsigned (unchanged policy).

macOS binaries are signed **immediately after** `--build-sea` (its output is
unsigned) and the ditto zip is notarized with `xcrun notarytool submit
--wait` before upload.

All five set `FRODO_RELEASE_BUILD=1`, so that the binary holds no record and
replay of HTTP traffic, and run `tools/check-release-build.mjs` on it
([BUILD-ENV.md](BUILD-ENV.md) section 2.2.1). The `Test` jobs build a binary
without the variable, which records and replays.

Each binary job writes `THIRD-PARTY-NOTICES.txt` with
`tools/third-party-notices.mjs --binary` and puts it into the zip beside the
executable. In the Linux and Windows zips it lies in the same folder, so that
the zip keeps one top folder, which the Homebrew formula relies on. The `Build`
job writes the file of the npm package into its artifact, and `npm-release`
fails before it publishes when the file is missing.

Outside a release a run that cannot write the file passes with a warning. In a
release the binary jobs fail for it (`NOTICES_REQUIRED`), and so does
`npm-release`.

### npm-release

`npm-release` runs for manual release executions and uses trusted publishing
via `gearsnlevers/npm-trusted-publish-action`. It deliberately runs **last**
among the publish-adjacent jobs (comment in the workflow: unpublishing npm
releases is inconvenient), after all binary jobs.

For stable release types (`patch`, `minor`, `major`), it performs dual
publish:

- Publishes companion prerelease `x.y.z-n` to `next`
- Publishes stable `x.y.z` to `latest`

For `prerelease`, it publishes to `next`.

The first step of `npm-release`, **Refuse to publish when the branch has
moved**, compares the head of the dispatched branch with the commit the run was
dispatched from and fails the run when they differ. The `Release` job commits
the version, the changelog and the docs on top of the dispatched commit and
pushes it. When the branch has moved since (a merge while the tests ran), that
push is rejected after the package is on npm, which refuses to publish a version
twice, and the release is left without its version commit, its tag and its
GitHub release. Failing before the publish leaves nothing to clean up: dispatch
again. A branch that cannot be read fails the step too. The step cannot cover a
merge in the minutes between it and the push of the release commit, so do not
merge into `main` while a release run is in progress.

### Release

Release job (needs build, live smoke, all five binary jobs):

- Generates changelog/release notes using `gearsnlevers/ai-changelog-action`,
  fully automatically at every release, with the action's own plain defaults
  (no release-specific prompt tuning left in place after its occasion
  passes: [decision 0090](decisions/0090-release-pipeline-defaults-are-automatic-and-non-blocking.md))
- Commits changelog and manifest updates to `main` (pushed as the
  `FRODO_CI_PAT` identity — the repository admin the ruleset's bypass
  covers; a plain `GITHUB_TOKEN` push would be rejected by the required
  status checks, since the Actions app cannot be a bypass actor)
- Creates the GitHub release with platform artifacts

Release assets include:

- [../CHANGELOG.md](../CHANGELOG.md)
- [../LICENSE](../LICENSE)
- `Release.txt`
- `frodo-linux-x64-<version>.zip`
- `frodo-linux-arm64-<version>.zip`
- `frodo-macos-intel-<version>.zip`
- `frodo-macos-arm64-<version>.zip`
- `frodo-windows-x64-<version>.zip`

### Full CI by hand

A pull request that changes no code skips the long test jobs, and a push that
changes only ignored files starts no run (see
[Detect code changes](#detect-code-changes)). To run the whole validation
anyway, for a pull request branch or for `main`, dispatch the workflow with the
release type `ci-only`, which is also the preselected choice:

```console
gh workflow run pipeline.yml -R rockcarver/frodo-cli --ref <branch> -f release-type=ci-only -f dry-run=false
gh run list -R rockcarver/frodo-cli --workflow pipeline.yml --event workflow_dispatch --limit 1
```

The run does what a push to `main` does: Build, the Node tests, the Live
Tenant Smoke Test, the linux-x64 binary build and the `Test gate`. It never
reaches `Release`, `npm-release`, the other four binary builds or the Homebrew
update: every job that exists only for a dispatch skips when the type is
`ci-only`, and `test/unit/PipelineClassification.test.js` fails if one loses
that guard. Because `ci-only` is the default, a dispatch that does not name a
release type publishes nothing; the release skill always passes the type.

### Dry run

Dispatching with `dry-run` on rehearses the whole release path and publishes
nothing. It builds, runs the live smoke test, builds, signs and notarizes the
five binaries, runs the npm publish action in its own dry-run mode and
generates the changelog, so a broken secret, certificate, action or version
computation shows up before a real release does. It does **not**:

- publish to npm (the action is handed `dry-run: true`),
- push the changelog and version commit,
- create the tag or the GitHub release,
- update the Homebrew tap (the `homebrew-formula-update` job is skipped: it
  reads the release zips that a dry run never creates).

A dry run can be dispatched from any branch (the release type is then
`prerelease`); only a dispatch from `main` uses the release type you choose.
The version it reports is the one the next real release would take.

A real release is the opposite: it publishes what the dispatched ref contains,
and [core 0005](decisions/core/0005-releases-are-started-by-a-maintainer-through-the-pipeline.md)
makes a release a dispatch on `main`. A step of the `Build` job in front of the
checkout, `Refuse a release that is not dispatched from main`, fails a dispatch
from any other ref that is neither `ci-only` nor a dry run. Every release job needs
`Build`, so the run stops after a few seconds with an error that says to
dispatch again with `--ref main`, and nothing is built or published. The
refusal makes `Build` and `Test gate` fail on that run; when the ref has a pull
request, those checks appear on its head commit next to the pull request's own
under the same names, so re-run the pull request's checks afterwards.
`test/unit/PipelineClassification.test.js` evaluates the condition for every
combination of event, ref, release type and dry run, and fails if another step
comes before it or a release job stops needing `Build`.
`test/unit/PipelineClassification.test.js` fails if a step that pushes, tags or
creates a release loses its `!inputs.dry-run` guard. A dry run needs a release
type: with `ci-only` no release job runs, so there is nothing to rehearse.

### Update Homebrew formulas

After a successful release + npm publish, the `homebrew-formula-update` job
regenerates the Homebrew tap formulas (`frodo-cli` and `frodo-cli-next`) and
pushes them to `rockcarver/homebrew-frodo-cli` (via the org-wide
`FRODO_CI_PAT` PAT — the same fine-grained token (Contents: read/write on
`frodo-cli`, `frodo-lib`, `homebrew-frodo-cli`, and Pull requests: read/write
for the [lockfile refresh](#lockfile-refresh-scheduled), stored as an
organization secret with selected-repository visibility) that the Release jobs
use to push their release commits).

The formulas install **prebuilt release binaries** (not source builds):
each formula carries per-OS/arch `url` + `sha256` blocks pointing at the
release zips (`frodo-macos-arm64` / `frodo-macos-intel` /
`frodo-linux-arm64` / `frodo-linux-x64`), so `brew install` hands the user
the exact CI-tested, Developer ID-signed, notarized binary — no local
Node.js toolchain needed. Both formulas are regenerated on every release
from `tools/update-homebrew-formula.mjs`, which downloads each zip to
compute its sha256 (the same bytes brew will download, so the pin is
verified twice) and skips the tap commit if nothing changed. The stable and
next formulas differ in their install-time collision guard (stable
refuses to clobber an installed `frodo-cli-next` pre-release and vice
versa; both install a binary named `frodo`) and in their version lines.

Homebrew orders `5.0.0-49` after `5.0.0`, and `frodo-cli-next` gets the stable
releases too, so its users would never be upgraded to a final release. In that
formula the generator therefore writes the release `X.Y.Z-N` as
`version "X.Y.Z-pre.N"` (a stable release stays `X.Y.Z`). Tags, asset names,
checksums and `frodo -v` keep `X.Y.Z-N`. The formula also says
`version_scheme 1`, so that an install of an `X.Y.Z-N` is upgraded although
`X.Y.Z-pre.M` orders before it. Homebrew needs that line in every later
`frodo-cli-next` formula: never remove or lower it
(`test/unit/HomebrewFormula.test.js`). The stable formula has neither.

## Shipped dependencies (scheduled)

`shipped-dependencies.yml` is not part of the pipeline: it runs every day and by
hand, never for a pull request, a push or a release, and blocks none of them.
It looks at two things:

- **Packages.** It builds `main` (`dist/`, the npm package, and `dist-sea/`,
  what the binaries are made of), lists the third party packages whose code is
  in those bundles (read from the source maps, so a `devDependency` that is
  bundled counts and tooling does not), adds what the bundled library brings
  (the source map of the installed `@rockcarver/frodo-lib` with the lockfile of
  its release tag), and asks https://osv.dev about those versions. Only public
  package names and versions are sent there.
- **Node.js.** It reads the version inside each executable of the latest
  release and compares it with the security releases of nodejs.org.

The list is attached to the run as `shipped-dependencies`: `shipped.cdx.json`
(CycloneDX 1.5) and `findings.json`. Findings are kept in one issue labelled
`no-auto-processing`, with a comment when a finding is new, closed when nothing
is left. A maintainer who closes it keeps it closed until a finding appears that
it does not list. A red run means that the check could not be made (the install,
the build, a download, OSV, or a package of a bundle that is not in the
lockfile); the issue then stays as it is. The job that installs and builds has
read access only; the job that writes the issue installs nothing and runs only
on `main`.

## Pipeline Maintenance

Pipeline behavior in forks can differ due to missing secrets/permissions. Validate release behavior in the main repository before relying on fork runs for release-path testing.

Keep this document in sync with `pipeline.yml` — including the Mermaid
diagram — as part of any pipeline change (same convention as
[BUILD-ENV.md](BUILD-ENV.md)).

## Recovering From A Bad Release

If a bad release occurs:

1. Delete the incorrect GitHub release.
2. Revert release changes in [../CHANGELOG.md](../CHANGELOG.md), [../package.json](../package.json), and [../package-lock.json](../package-lock.json).
3. Merge the corrective PR.
4. Remove incorrect npm version if necessary:

   ```console
   npm unpublish @rockcarver/frodo-cli@<version>
   ```

5. Remove incorrect tag if needed:

   ```console
   git push --delete origin v<version>
   ```

6. Re-run release with the intended release type via `workflow_dispatch`.

If `npm-release` succeeded and the `Release` job did not (for example because
the push of the release commit was rejected after `main` moved), the version is
on npm without its version commit, tag and GitHub release. Do not dispatch
again (the next version is computed from the latest tag, so the run would try
to publish the same version) and do not expect "Re-run failed jobs" to help
(the `Release` job starts from the dispatched commit again). frodo-lib's
[PIPELINE.md](https://github.com/rockcarver/frodo-lib/blob/main/PIPELINE.md)
describes how a half-finished release was completed by hand there; the CLI's
release also has the binaries and the Homebrew job, which that recipe does not
cover.
