---
name: pin-the-library
description: Use when frodo-cli has to move to a new exact version of frodo-lib, for example after a library prerelease that a CLI change needs. Covers when the pin may change, the exact install, the lockfile check against the registry, the checks to run, and the format of the pull request. Never merges.
---

# Pin the library

The CLI pins an exact version of `@rockcarver/frodo-lib` in `devDependencies` (a bundled package; `dependencies` stays empty, see `docs/BUILD-ENV.md` section 2.2.1). The pin is deliberate: CLI CI always validates against the library version it ships with. A CLI change that needs library behaviour waits for the library release and for this pin. Releasing the library is the `release-the-lib` skill of [frodo-lib](https://github.com/rockcarver/frodo-lib/blob/main/.claude/skills/release-the-lib/SKILL.md) (a maintainer's job); using the new version in a release of the CLI is [release-the-cli](../release-the-cli/SKILL.md).

The pin is the first commit of this pull request and changes two files, `package.json` and `package-lock.json`. When the new library forces an adaptation (step 5), it goes into the same pull request as one or more commits after the pin, so the number of files is not fixed at two; everything else stays out. **You open it and report; the maintainer merges** (core 0002, [a maintainer stays the last lever on agent work](../../../docs/decisions/core/0002-a-maintainer-stays-the-last-lever-on-agent-work.md)).

## Before you start

- **A maintainer asked for the pin** and named the version. Never pin a version nobody released: no range, no `file:` or git dependency, no prerelease that is not on npm.
- **The version is visible on npm.** After a publish npm can hold a new version in "Validating" for 25 minutes to about four hours: the publish log says `+ @rockcarver/frodo-lib@<version>`, but the registry answers 404 and the `next` tag does not move. Opening the pin earlier fails CI at `npm ci`. Check:

  ```console
  npm view @rockcarver/frodo-lib dist-tags --json
  npm view @rockcarver/frodo-lib@<version> version dist.integrity
  ```

  If it is not there yet, say so and wait; do not work around it.
- **The library release exists on GitHub** (`gh release view v<version> -R rockcarver/frodo-lib`): the pull request links it.
- **No other pull request moves the same pin.** Dependabot's weekly group can touch it (see `.github/dependabot.yml`): `gh pr list --search "frodo-lib in:title"`. Do not open a second one.

## Make the pin

1. Branch from `origin/main`: `chore/pin-frodo-lib-<version>`.
2. Install it exactly. `--ignore-scripts` keeps the install from running the install script of any package in your checkout. The library has none from 5.0.0-50 on (its axios type patch runs in `prepare`, which npm never runs for a registry dependency), so the `allowScripts` list in `package.json` has no key for it and a pin never adds one:

   ```console
   npm install --save-dev --save-exact --ignore-scripts @rockcarver/frodo-lib@<version>
   ```

3. `git diff --stat` of the pin commit must show `package.json` and `package-lock.json` and about five changed lines: the version in `devDependencies`, the same in the lockfile's root entry, and `version`, `resolved` and `integrity` of the library's own entry. The library's own lockfile entry can also change its `engines` or `hasInstallScript` when the new release changes them (the pin to 5.0.0-50 dropped `hasInstallScript` and raised `engines.node` to `>=22.12`). Anything more (another package moved, a different registry URL) means something is wrong: stop and look.
4. **The lockfile integrity is the registry's.** The `integrity` line in `package-lock.json` must equal `npm view @rockcarver/frodo-lib@<version> dist.integrity`.
5. Run the checks:

   ```console
   npx tsc --noEmit
   npm run check
   npm run test:only -- test/unit/ErrorCodeHints.test.js --ci
   npm run test:only -- test/unit --ci
   ```

   The third line is the guard test of the hints, the fourth the whole unit suite, where the other guard tests live; CI runs the whole test suite for a pin. A pin alone should pass all four. If one fails, find out which library change broke it.

   - **An adaptation may go into the pin pull request when it is the smallest change that makes the type check or a guard test of the new library pass again, cannot land before the pin (it would not compile against the old library), and changes no behaviour and no output for today's data.** Put each in a commit of its own after the pin commit. Two shapes have happened:
     - **A typed table gets one entry for each new item of the library.** When the new library adds an error code, `ERROR_CODE_HINTS` in `src/utils/terminal/ErrorCodeHints.ts` is typed by the library's codes: `tsc` fails (TS2741) and so does the test "there is a hint for every code of the library, and for no other". The adaptation is one hint line for each new code, in the style of its neighbours: one line of advice that names no option, command or environment variable that does not exist (the same test file checks that). The pin to 5.0.0-81 (https://github.com/rockcarver/frodo-cli/pull/1741) was this. So was the part of the pin to 5.0.0-79 (https://github.com/rockcarver/frodo-cli/pull/1724) for a new access area: one entry in `src/utils/AccessCommandAreas.ts` and the row of `docs/BROWSER_LOGIN.md` that its guard test reads.
     - **A call site follows a type that the library changed.** The same pin to 5.0.0-79 made the mitigation of a finding a list of plans, and `src/ops/SecurityOps.ts` had to read the plan of level 1, with the lines that `security describe` printed before.
   - **Everything else stays out of the pin pull request and is reported.** A behaviour or an output that differs, a snapshot or a recording, the entry of `MIGRATION.md` for what the library now does, a test that needs more than the adaptation: do not add it. If the pin is red without it, stop and say so; the maintainer decides whether it goes into this pull request or waits for one of its own (the pins to 5.0.0-67, 5.0.0-79 and 5.0.0-80 carried such changes together with the pin).
   - If the pin commit does not compile alone, say in the body that the pull request is meant to be squash-merged, as the pin to 5.0.0-79 did.

6. `npm ci` (npm 12) must not name `@rockcarver/frodo-lib` in its "install scripts blocked" warning. If it does, the library has an install script again: say so and do not add an `allowScripts` key without a maintainer.

## The pull request

- **Title:** `fix(deps): bump frodo-lib to <version>`. The title feeds the generated changelog. Do not edit `CHANGELOG.md`.
- **Label:** `no-auto-processing`.
- **Body:** which library release it pins, with the link; what the release brings and which open CLI pull requests need it (full links to the library pull requests); that the pin commit changes only `package.json` and `package-lock.json`; for each commit after it, which library change forced it, what fails without it (the `tsc` error or the guard test) and the full link to the library pull request that caused it; that the lockfile integrity was checked against `npm view`; that `tsc`, `npm run check`, the guard test and the `test/unit` suite pass. End it the way your other pull request bodies end.
- Wait for the checks. Report the link and the state. The maintainer merges, or tells you to.

## After the merge

Pull requests that waited for the pin get `main` merged into their branch (see [release-the-cli](../release-the-cli/SKILL.md)).
