# Frodo CLI — Toolchain and Build Environment

This document explains every piece of the CLI's toolchain: what it does, why
it is the way it is, and the details you need when something breaks. It is
the companion to [PIPELINE.md](PIPELINE.md), which describes the release
pipeline's jobs and flow; here we go one level deeper — the tools themselves.

The library repo ([frodo-lib](https://github.com/rockcarver/frodo-lib)) shares
most of this toolchain and keeps its own copy of this document
(`BUILD-ENV.md` there) for the pieces that differ.

_Last updated: 2026-10-05 (Batch 2 npm majors + deep-import migration)._

---

## 1. The 30-second map

```
TypeScript sources (src/)
  │
  ├─ jest 30 .............. test (8,500 snapshots, Polly-recorded HTTP)
  │
  ├─ tsdown (rolldown) .... bundle src/{app,launch}.ts -> dist/*.cjs
  ├─ tsc .................. type check gate (no emit)
  │
  ├─ node --build-sea ..... dist-sea/app.cjs + Node 26 -> single binaries (5 platforms)
  │
  └─ eslint + prettier .... lint & format (currently ESLint 8/9 configs; a planned migration will move to ESLint 10 with Prettier owning import order)

Release automation:
  ├─ dependabot.yml ....... weekly dependency PRs: tooling grouped, bundled packages one PR each
  ├─ dependabot-auto-merge.yml  arms auto-merge on green tooling PRs (patch/minor) whose versions are 7 days old
  ├─ ruleset "main-branch-protection"  Build + Test gate + linux-x64-binary-release required
  └─ pipeline.yml ......... version bump -> build -> test -> 5 binaries -> npm publish -> GitHub release -> Homebrew
```

---

## 2. Bundler: tsdown (replaced tsup 2026-10)

**What it does**: bundles the TypeScript entries into CJS outputs:

| Entry           | Output            | Role                                                          |
| --------------- | ----------------- | ------------------------------------------------------------- |
| `src/launch.ts` | `dist/launch.cjs` | npm `bin` entry; runs `app.cjs` in the same process (see 2.4) |
| `src/app.ts`    | `dist/app.cjs`    | the CLI itself (~10 MB, self-contained)                       |

There is no module-resolution loader: the bundle resolves everything at build
time, so Node's own resolver is all that runs (the `--experimental-loader` hook
that older releases passed to the app process was removed on 2026-11-21).

**Why tsdown and not tsup**: tsup is unmaintained (last release Nov 2025) and
had a real defect we hit in production CI (see §2.1). tsdown is the
rolldown-based successor with the same authorship lineage, builds in ~1.5-2 s
(vs ~3 s), and fixed a long-standing bug in our ESM entry as a side effect.

### 2.1 The tsup defect (why the migration was not optional)

With tsup's default `splitting: true`, its CJS output was produced by building
ESM first and then converting it via **sucrase**. Sucrase's class-field
lowering corrupted comma-sequenced constructor bodies (in jose's error
classes) into syntactically invalid JavaScript — the bundle parsed fine until
loaded, then threw `SyntaxError: Unexpected token ','`. The workaround
(`splitting: false` for CJS) shipped in PR #672; the real fix is tsdown (#730).

### 2.2 tsdown configuration facts (the ones that bite)

- Config lives in `tsdown.config.ts`. In this repo (`"type": "module"`) plain
  `.ts` works; **frodo-lib needs `.mts`** because it is `"type": "commonjs"`
  (a Node 24 config-loader quirk).
- **Code splitting stays on** → `dist/app.cjs` requires the sibling
  `dist/rolldown-runtime-*.cjs` chunk. The chunk hash changes every build;
  the npm `files` allowlist therefore lists globs (`dist/**/*.cjs`), never
  chunk names. The SEA build config turns splitting **off** (single file).
- `shims: true` is required — `src/launch.ts` uses `import.meta.url`, which
  does not exist in CJS; tsdown shims it.
- `deps.neverBundle` lists every devDependency. tsdown (like tsup before it)
  otherwise bundles devDependencies — which is why our devDependencies are
  effectively the runtime dependency list of the binary.

#### 2.2.1 The dependency-placement rule (read before adding any package)

The published package is **zero-dep by design**: package.json's
`dependencies` field stays empty, and everything the binary needs at
runtime lives in **`devDependencies`** and is inlined into the bundle.
This is what keeps `npm install` weight minimal, keeps
`npm audit --omit=dev` empty (the audit surface we drove to zero in the
zero-audit push and want to keep empty), and is what makes the SEA binary
self-contained.

Bundling is driven entirely by which bucket a package sits in — not by
any explicit bundle list:

| Bucket            | tsdown behavior (tsup had the same default)                                          |
| ----------------- | ------------------------------------------------------------------------------------ |
| `devDependencies` | **inlined** into `dist/*.cjs` / SEA bundle                                           |
| `dependencies`    | **externalized** to a bare `require()` — unless forced back with `deps.alwaysBundle` |

So the npm-conventional instinct — "imported at runtime ⇒ declare as
`dependencies`" — is **wrong in this repo**. It happened with the
interactive-prompt feature (PR #772): moving the `@inquirer/*` packages
to `dependencies` made tsdown externalize them, and the SEA binary (a
single embedded file with no `node_modules` next to it) failed at runtime
with `ERR_UNKNOWN_BUILTIN_MODULE` — caught by CI's SEA e2e leg only,
because a stale locally built binary still contained the old inlined
code. Declared deps would also have reopened the npm audit surface and
made consumers install three packages whose code is inlined anyway.

**Rule: a package imported by shipped code goes in `devDependencies`,
and nothing ever goes in `dependencies`.** If a package genuinely cannot
be bundled, that is a design problem to raise — not something to paper
over with `alwaysBundle`.

**The one exception is record and replay** ([core 0038](decisions/core/0038-published-packages-have-no-runtime-dependencies-and-do-not-contain-record-and-replay.md)):
`@pollyjs/adapter-node-http`, `@pollyjs/core` and `@pollyjs/persister-fs` are
`devDependencies` that no published build holds. frodo-lib loads them with
`import()` only in a process that sets `FRODO_MOCK`, and both tsdown configs
name them in `recordReplayPackages`:

- `tsdown.config.ts` (the npm package and the Docker image) always leaves them
  out. A clone loads them from its `node_modules`, so `npm test` replays as
  before; an installed package refuses `FRODO_MOCK` until the three are
  installed beside it.
- `tsdown.sea.config.mts` leaves them out only with `FRODO_RELEASE_BUILD=1`,
  which the five release jobs set. Without it, a clone's binary and the one CI
  tests hold the recorder.

`tools/check-release-build.mjs` checks a release binary, or `dist/launch.cjs`:

```console
npm run build:only && node tools/check-release-build.mjs dist/launch.cjs
FRODO_RELEASE_BUILD=1 npm run build:binary && node tools/check-release-build.mjs dist-sea/frodo
```

It fails for a build that holds a text of the packages, that sends a request
with `FRODO_MOCK` set, or whose run without it reaches no server (a local one,
nothing leaves the machine). `npm run build:binary` without the variable writes
the recorder back into `dist-sea/`.

Verification one-liner after any dependency-graph change (both counts
must be 0):

```console
grep -c 'require("@' dist/app.cjs dist-sea/app.cjs
```

(Non-`node:` external requires in a fresh bundle mean something got
externalized; the SEA build is the one that breaks at runtime. Build the
binary fresh first — `npm run build:binary` — a stale `dist-sea/` masks
the problem exactly the way it did in #772.)

- JSON imports (`src/ops/templates/*.json`) are inlined at build time; no
  runtime file reads, nothing to ship as assets.
- `define: { __CLI_BUILD_TIMESTAMP__ }` stamps the build time that `-v` prints.

### 2.3 Side effect fixed: the ESM entry

tsup's `index.mjs` threw `Dynamic require of "util" is not supported` the
moment anyone imported it (unnoticed because consumers use CJS). tsdown's
output imports cleanly in both modes (verified: CJS require and ESM namespace
import both expose all 62 exports).

### 2.4 The entry runs the app in one process

`dist/launch.cjs` (the npm `bin` entry, `main`, the Docker entrypoint, and
what the dev-mode test shims run) is a short file (a test pins it under 4 KB)
and starts nothing: in this process, in this order, it (1) switches source maps
on when `FRODO_SOURCE_MAPS` is `1`, `true`, `yes` or `on`, (2) turns Node's
compile cache on, unless one of the switches below says not to, (3) sets
`process.argv[1]` to the path of `app.cjs`, and (4) `require`s `app.cjs`. It
leaves process warnings alone (see the bullet on process warnings below). Until
2026-11-21 it spawned a second Node process with `--no-warnings --enable-source-maps` and
forwarded signals to it; the second process cost about a quarter of every start
(`frodo -v`, `-h`, `conn list`: 25 to 26 percent less wall time on a quiet
machine) and, for an idle MCP HTTP server, about 170 MB (379 MB for the two
processes, 208 MB for one; measured on one machine). `FRODO_SOURCE_MAPS=1` takes
about 120 MB of that back (327 MB), because Node then loads the maps.

- **Source maps are off by default, and the opt-in is
  `FRODO_SOURCE_MAPS=1`.** The npm package ships the maps (`dist/*.map`), which
  hold the line and column mapping and no source text
  (`sourcemapExcludeSources` in `tsdown.config.ts`; the text was about half of
  the download), so a trace names file, line and column and quotes no source
  line. Node only reads them when asked, and reading the maps of a 10 MB bundle takes
  about 75 ms, a fifth of every start (and about 120 MB for an idle server).
  Without the opt-in a stack trace names lines of `dist/app.cjs` and the shared
  chunks, not the original TypeScript files; the issue template asks for a
  trace from a run with `FRODO_SOURCE_MAPS=1`. The opt-in works only in the npm
  package and the Docker image (the SEA binary has no maps and ignores it).
  Step (1) must come before step (4): Node applies the
  maps to the code that is loaded after the switch. `NODE_OPTIONS=--enable-source-maps`
  works too, with no help from the entry.
- **`process.argv[1]` is `app.cjs`, as it was in the child process.**
  frodo-lib tells the CLI from a jest run by that name
  (`getFrodoCommand`: `frodo`, `frodo.exe` or `app.cjs` mean the CLI), and
  the recordings of the e2e tests are found through it. Without step (3) every
  dev-mode e2e replay fails with `Recording ... not found` while CI, which runs the
  SEA binary, stays green. `test/unit/LauncherCommandLine.test.js` guards it.
- **The exit status is the one of the app.** A command that ends by a signal
  (Ctrl+C is 130, `kill` is 143) no longer exits 0, as the SEA binary never
  did. The old wrapper exited 0 whenever its child was killed by a signal, and
  a `SIGKILL` of the wrapper left the child running and holding its port.
- **The entry stays standalone**: it imports only Node built-ins and
  requires `./app.cjs` through a variable, so that the build emits one small
  file and does not bundle the app into it (`test/unit/LauncherCommandLine.test.js`
  pins the size and the `require` targets). The opt-in test is written out in
  it and is the same test as `isTruthyOptInValue` in `src/utils/settings/EnvFlags.ts`.
- **`require('@rockcarver/frodo-cli')`** (`main`; not a supported use) runs the
  CLI inside the importing program's process: the entry overwrites the
  importer's `process.argv[1]`.
- **Process warnings are Node's, and a normal start writes none.** Until
  2026-11-23 the entry removed the `warning` listeners (the effect of
  `node --no-warnings`, which the two-process launcher had passed), because
  frodo-lib loaded its test recorder (Polly) in production and Node 26.5 prints
  an `ExperimentalWarning` (`localStorage is not available ...`) when Polly's
  `debug` package loads. Since frodo-lib 5.0.0-51 the recorder is imported only
  when `FRODO_MOCK` is set (see `RECORD_REPLAY.md` of frodo-lib), so the line
  is gone and `frodo -v`, `-h`, `conn list` and a command that asks the tenant
  write no process warning to stderr on Node 26.5.0, without any flag
  (`test/unit/LauncherStderrFakeAm.test.js`). `NODE_OPTIONS=--no-warnings`
  still works as for any Node program. What keeps the rest quiet:
  `process.noDeprecation = true` in `src/app.ts` (DEP0169, `url.parse()` in the
  proxy agent of the library, printed on the first request; the engine of the
  web console sets it too), `execArgv: ["--no-warnings"]` in `sea-config.json`
  (the native binary starts `app.cjs` itself and never runs this entry), and
  `--no-warnings` in the `NODE_OPTIONS` of the `test:*` scripts (the e2e
  children inherit it). A `FRODO_MOCK` run (the e2e replays) loads the recorder
  and, without that flag, prints the `localStorage` line again on Node 26.5.
  The library's two `new Buffer(` sites do not run (one is a comment, one is
  `Buffer.from || new Buffer(0)` in `iconv-lite`), so there is no DEP0005.
- **Node's compile cache is on, in `compile-cache` of the config folder.**
  Step (2) calls `module.enableCompileCache` with `<config folder>/compile-cache`,
  where the config folder is `FRODO_CONFIG_PATH` or `~/.frodo` (as everywhere in
  the CLI), made with mode `0700`, before the app loads (Node applies it to the
  code that is loaded after the call, like the source maps). Node then keeps what
  V8 compiled for each file of the bundle and hands it back on the next start.
  Measured on 2026-11-26 on one quiet 8-core machine (1-minute load about 3),
  Node 26.5.0: the median CPU time (user plus system of the process) of 20 runs
  of `frodo -v` and 10 runs of `-h` and `conn list`, the variants run in random
  order, the minimum and maximum in brackets. "No cache" and "warm" ran in a
  home that had been used before, "cold" in a new, empty one (a new home alone
  changes the start by 1 to 3 ms):

  | Command           | No cache            | Cold (first start, empty cache) | Warm (cache filled) |
  | ----------------- | ------------------- | ------------------------------- | ------------------- |
  | `frodo -v`        | 282 ms [278 to 299] | 318 ms [315 to 347]             | 223 ms [220 to 244] |
  | `frodo -h`        | 308 ms [292 to 321] | 345 ms [332 to 393]             | 242 ms [234 to 251] |
  | `frodo conn list` | 303 ms [286 to 319] | 339 ms [327 to 346]             | 240 ms [234 to 250] |

  A warm start is about 59 to 66 ms of CPU time (about a fifth) cheaper, the first
  start after a Node or CLI update about 34 to 37 ms dearer, once; wall time moves
  by the same amount. On a busier machine all of these numbers are higher (about
  40 percent at a load of 10 to 12). The folder holds about 5.4 MB (14 files) for one Node
  version and one build of the CLI, whatever commands ran. On Node 26.5 the name
  of an entry follows the path of the module, so a module whose content changed
  gets its entry replaced in place; the chunks of a build carry a hash in their
  names, so a new build adds a set of entries, and Node does not remove the old
  ones. Removing the folder (`rm -rf ~/.frodo/compile-cache` on Linux and macOS)
  is always safe: the next start fills it again. There is no pruning code,
  because the destructive-sites guard keeps deletes out of `src`. A config folder
  inside a repository (an absolute `FRODO_CONFIG_PATH`) gets these files, so that
  repository should ignore `compile-cache`. The cache is **off**, and the folder
  is not made, when:
  - `CI` is set (not empty, not `0`, not `false`): a fresh runner or container
    would pay the first-start cost on every run and never get it back;
  - `FRODO_TEST` or `FRODO_MOCK` is set the same way: the tests start the CLI
    thousands of times with a new HOME (`global-jest-setup.js` sets
    `FRODO_NO_COMPILE_CACHE=1` for every child of the test run, which covers the
    tests that empty `FRODO_TEST` to get the real prompt gate);
  - `FRODO_NO_COMPILE_CACHE` is `1`, `true`, `yes` or `on` (the test of the
    source maps switch, written out in the entry). The Docker image sets it to
    `1`: its config folder is an anonymous volume that a new container does not
    share, so a container would fill a cache for nothing. `-e
    FRODO_NO_COMPILE_CACHE=0` turns the cache on again for a container that
    mounts its config folder;
  - `NODE_DISABLE_COMPILE_CACHE` is set (Node's own switch, any value, as Node
    reads it), or `NODE_COMPILE_CACHE` is not empty (the user chose a cache, Node
    has switched it on already, and the entry makes none beside it);
  - the config folder is not an absolute path: with `HOME` set but empty, or
    `FRODO_CONFIG_PATH=~/x` (a compose file or an env file does not expand `~`),
    a relative folder would be made in the current directory.

  An existing `compile-cache` is used only when it is the user's own: a real
  directory (not a link) of the current user that neither the group nor others
  can enter at all (mode `0700`, which is what the entry makes); the mode of an
  existing folder is never changed, and a missing config folder is made `0700`
  together with every missing folder above it (the app makes `~/.frodo` the same
  way). Otherwise the cache stays off, silently. The reason is that V8 runs a
  cache entry as code and Node checks an entry for corruption only, not for who
  wrote it, and that Node makes its version folder inside the cache folder with
  the umask of the process: in a folder that others can enter, a group-writable
  umask would leave that folder group-writable (a folder that the entry makes
  itself is `0700` and is not affected). The trust assumption is that the config
  folder is as trusted as `Connections.json` in it (whoever can write the config
  folder can already point that file at a host of their own), so the check is
  defence in depth: it covers the type, owner and mode of the cache folder, not
  the folders above it, it does not stop a swap between the check and the use,
  and Windows has neither owner nor mode bits to test. The name `compile-cache`
  is joined to the config folder as text, so a `..` that follows a link in
  `FRODO_CONFIG_PATH` is read as written and not as the link would resolve it
  (no security effect; the cache then sits beside the real config folder).

  It never changes a start: a read-only or missing home, a file where a folder
  should be and a folder that Node cannot use leave the CLI starting as it would
  without the cache, with nothing more on stderr. The folder is in the config
  folder and not in the temporary folder (Node's default) because the temporary
  folder is shared between the users of a Linux machine, so that another user
  could plant an entry that this user's process would load, and because the
  operating system cleans it; the config folder is private and is the folder
  that people mount into a container. The native binary is not affected: it
  starts `app.cjs` itself, never runs this entry, and carries a code cache of its
  own (`useCodeCache` in `sea-config.json`). `test/unit/LauncherCompileCache.test.js`
  pins all of this and the record is
  [the npm entry keeps Node's compile cache in the config folder and turns it off where it cannot pay](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0065-the-npm-entry-keeps-nodes-compile-cache-in-the-config-folder-and-turns-it-off-where-it-cannot-pay.md).

---

## 3. TypeScript

- CLI: `^5.9.3` (aligned with frodo-lib's 5.9 in PR #732).
- Policy: stay on the 5.9.x line. Do **not** adopt TS 6/7 until `typedoc`
  (≤6.0), `typescript-eslint` (<6.1) and `ts-jest` (<7) accept them.
- `npm run build:only` = `tsdown && tsc`: tsdown emits the bundle and the dts
  stubs; `tsc` runs as the **type gate only** (no emit).

---

## 4. Tests: jest 30 + Polly, binary-first runtime

- jest 30.5.2, `--experimental-vm-modules` (ESM-mode TS via ts-jest). Run by
  hand (`npx jest`), the replayed e2e tests also need `--no-warnings` in
  `NODE_OPTIONS`, as the `test:*` scripts set it: without it the `localStorage`
  warning of a `FRODO_MOCK` replay lands in stderr and the tests that snapshot
  stderr fail (2.4).
- `FRODO_TEST=1 NO_COLOR=1` normalize the environment; `testResults.json` is
  written by `test:debug` only. `global-jest-setup.js` also sets
  `FRODO_NO_COMPILE_CACHE=1`, which every CLI that a test starts inherits (2.4);
  a test that builds the environment of its child from nothing adds it itself.
- HTTP traffic is mocked with the Polly.js stack (`@pollyjs/*` +
  `setup-polly-jest` + cassettes under `test/`). Record new cassettes with
  `test:record:cloud`. NOTE (2026-10): the Polly stack is unmaintained (last
  release 2023). A nock/MSW spike (2026-10-03) proved replay fidelity but
  found deep Polly coupling in the record-mode harness; migration deferred
  until Node 28 or a real breakage forces it.
- Two stale assertions in `src/mcp/server/mcp-server.test.js` fail on `main`
  with jest 29 too — pre-existing, tracked, do not block on them.
- **Binary-first test runtime (since #741; dev/sea split since this PR): e2e
  tests always run THIS checkout's build, never a PATH-resolved npm
  install.** All `test:*` scripts run through `tools/with-frodo-bin.mjs`,
  which builds the artifact on demand (`test/e2e/utils/FrodoBinary.cjs`,
  lock-file-guarded) and prepends its directory to `PATH`.
  Two modes:
  - **dev (default; `npm test`)**: shims in `test/e2e/shims/` exec
    `node dist/launch.cjs` — the npm/Docker entry. On-demand build =
    `npm run build:only` (a few seconds). No SEA build, no macOS signing — the
    developer loop needs nothing but `npm test`.
  - **sea (`npm run test:binary`, what CI's Test job runs)**: the real SEA
    binary at `dist-sea/frodo[.exe]` — exactly the artifact the release
    jobs ship. Selected with `FRODO_TEST_BINARY=sea`; on-demand build =
    `npm run build:binary` (Node 26; the build script auto-signs on macOS
    with an ad-hoc cert so the binary runs immediately).
    Suites that build their own env (`session`, `login-errors`, `log-list`)
    pin the same resolution explicitly. The `npm-entry.smoke.e2e.test.js`
    suite additionally runs `node dist/launch.cjs` directly (it _is_ the dev
    mode entry, so it stays meaningful in both modes).
- Full suite: ~636 suites / ~1,950 tests / ~8,500 snapshots; CI runs the
  suite on Node 26 only (the CLI ships as a Node-26 SEA binary; frodo-lib
  keeps the full 22/24/26 matrix).

---

## 5. Lint and format (since 2026-10)

**ESLint 10** with native flat config in `eslint.config.mjs`
(`typescript-eslint` 8.x, no `FlatCompat` — 10 has no compat layer).
Plugins: `@typescript-eslint` (type-checked rules on `src/**/*.ts` via
`parserOptions.project`), `eslint-plugin-import-x` (successor of the
unmaintained `eslint-plugin-import`). `@eslint/js` recommended as the base.

**Prettier owns import order.** `@ianvs/prettier-plugin-sort-imports` runs as
a Prettier plugin (`plugins` in `.prettierrc`), with
`importOrder: ["^node:", "<BUILTIN_MODULES>", "<THIRD_PARTY_MODULES>", "^[./]"]`.
ESLint no longer checks import order (`import-x/first` and
`import-x/no-duplicates` are the only import rules) — the sorter and the
linter can no longer disagree. Note: in plugin ≥4.7 the old
`importOrderSeparation` / `importOrderSortSpecifiers` options no longer exist;
group separation and specifier sorting are always on.

**Removed plugins**: `eslint-plugin-prettier` (running Prettier as an ESLint
rule made lint slow and turned formatting errors into lint errors),
`eslint-plugin-simple-import-sort`, `eslint-plugin-jest`,
`eslint-plugin-jsx-a11y`, `eslint-plugin-import`.

**Scripts**: `npm run fix` = `eslint --fix && prettier --write "src/**/*.ts"`
(prettier last, so it wins), `npm run check` = `eslint && prettier --check`
and the pull request rules (`npm run check:pull-request`, see
[PIPELINE.md](PIPELINE.md)), and `lint` / `lint:fix` alias them. CI runs
`npm run check`.

**ESLint 10 findings fixed in the migration**: dead initializers on `let`
declarations (`no-useless-assignment`, including two real shadowing bugs
where an inner `const` hid an outer progress-indicator handle so an error
handler could stop an undefined spinner), `preserve-caught-error` (rethrown
errors now carry `{ cause }`), and empty catch blocks got comments.
TypeScript `lib` was bumped to `ES2022` so the two-argument `Error(message,
{ cause })` constructor type-checks (emit target stays ES2020; the CLI runs
on Node ≥ 24 where `cause` is runtime-supported).

---

## 6. Binary packaging: native Node.js SEA (since 2026-10)

`npm run build` = full build (npm bundle + platform binary) — the same
surface as the pkg era. `npm run build:only` = the npm bundle only (any
Node). `build:binary` = `build:only` + `build:sea`; `build:sea` is
`scripts/build-sea.mjs`, which guards the Node version up front (clear
message pointing at `build:only` instead of the cryptic
`node: bad option: --build-sea`).

1. `build:only` — the normal `dist/` bundle (npm package entry points).
2. `build:sea-bundle` — `tsdown --config tsdown.sea.config.mts`: single entry
   (`src/app.ts`), `outputOptions: { codeSplitting: false }` → one
   self-contained `dist-sea/app.cjs` (~10 MB).
3. `node --build-sea sea-config.json` → the `frodo` binary (Node ≥ 25.5;
   the script enforces ≥ 26).
4. Platform finish, inside `scripts/build-sea.mjs`:
   **macOS**: ad-hoc sign with the JIT entitlement (`com.apple.security.cs.
allow-jit`, `--options runtime`) so the binary runs immediately —
   `--build-sea` output is unsigned and an entitlement-less auto-signature
   at first exec kills the process (V8 CodeRange). CI release jobs replace
   the ad-hoc signature with Developer ID + notarization.
   **Windows**: copy `frodo` → `frodo.exe` (CreateProcess cannot execute an
   extensionless file). **Linux**: no finish step needed.

**sea-config.json**: `execArgv: ["--no-warnings"]` silences Node 26's
spurious `localStorage` ExperimentalWarning of `FRODO_MOCK` runs;
`execArgvExtension: "none"` makes user flags (`--inspect`, `--node-options`)
reach the app, not Node;
`useCodeCache: true` (saves ~50 ms of bundle compile at startup for +2.7 MB
uncompressed / ~1 MB zipped; host-arch-specific, so the macos-intel
cross-build forces it back to `false` in `sea-config.build.json`) +
`useSnapshot: false` (startup snapshots are not viable for this app:
`node:http`/`https` API objects cannot be serialized, and module-scope
state would bake at build time);
`output: "frodo"` (`scripts/build-sea.mjs` copies it to `frodo.exe` on
Windows — Version.ts
binary detection keys on `basename(process.execPath)` being `frodo`/
`frodo.exe`).

**The five targets** (same artifact names as the pkg era):

| Target      | Runner           | How                                                                                                                                                                                                                                                                                                                   |
| ----------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| linux-x64   | ubuntu-24.04     | native (`--build-sea` with its own Node 26)                                                                                                                                                                                                                                                                           |
| linux-arm64 | ubuntu-24.04-arm | native, not a container (SEA needs glibc; alpine unsupported)                                                                                                                                                                                                                                                         |
| macos-arm64 | macos-15         | native                                                                                                                                                                                                                                                                                                                |
| macos-intel | macos-15 (arm64) | **cross-build**: downloads the official darwin-x64 Node binary, points `executable` at it; smoke-tested under Rosetta on the runner. Retires `macos-15-intel` (EOL Aug 2027). Upstream caveat: `--build-sea` is broken on macOS x64 _hosts_ (nodejs/node#65479, open) — our arm64-host/x64-target path is unaffected. |
| windows-x64 | windows-2022     | native; `scripts/build-sea.mjs` copies `frodo` → `frodo.exe`; unsigned (as in the pkg era)                                                                                                                                                                                                                            |

**macOS signing (mandatory, sign LAST)**: `--build-sea` output is **unsigned**
(the injector strips the base Node signature and does not re-sign — verified
in node src/node_sea_bin.cc). Unsigned arm64 binaries are SIGKILLed (rc=137);
quarantined ones get the "Apple could not verify" dialog. `scripts/build-sea.mjs`
therefore ad-hoc signs with `--options runtime` + the JIT entitlement right
after the build, so a locally built binary runs immediately; **release**
signing happens in the pipeline: Developer ID + `--options runtime --timestamp`

- entitlements `com.apple.security.cs.allow-jit` **only** (no entitlements at
  all = V8 "Failed to reserve virtual memory for CodeRange" fatal under the
  hardened runtime; `allow-unsigned-executable-memory` also works but is the
  broader legacy exception Electron dropped). Then `codesign --verify
--strict`, `ditto -c -k` zip, `xcrun notarytool submit --wait` (zips cannot
  be stapled; Gatekeeper checks online). `cp` does NOT break a valid
  signature; re-signing does not clear the quarantine xattr.

**Size**: zipped SEA ~44 MB vs zipped pkg ~30 MB (+14 MB); uncompressed
~148 MB vs ~74 MB. Accepted (users download zips).

**Homebrew installs the prebuilt zips (since #742)**: the tap formulas
(`rockcarver/homebrew-frodo-cli`, both `frodo-cli` and `frodo-cli-next`) no
longer build from source — they download the release zip for the user's
OS/arch (`on_macos`/`on_linux` × `Hardware::CPU` blocks, sha256-pinned) and
install the exact CI-tested, signed, notarized binary. This also drops the
formula's `depends_on node@24`. The formulas are generated by
`tools/update-homebrew-formula.mjs <version> <tag>` (fetches each zip to
compute the sha256 — the same bytes brew will download, so the pin is
verified twice) and pushed to the tap by the `homebrew-formula-update`
pipeline job (replacing `mislav/bump-homebrew-formula-action`). The stable/
next install-time collision guard and the `frodo -v` regex checks are kept.
`frodo-cli-next` writes the release `X.Y.Z-N` as version `X.Y.Z-pre.N`, with
`version_scheme 1`, because Homebrew orders `X.Y.Z-N` after `X.Y.Z`
([PIPELINE.md](PIPELINE.md), "Update Homebrew formulas").

**Removed with the migration**: `@yao-pkg/pkg`, the `pkg` config block in
`package.json`, the `dist-pkg` script. The `files` allowlist is unaffected
(the runtime chunk only exists in the npm `dist/` build, not the single-file
SEA bundle).

**The web shell's tab engine in the binary**: `frodo shell --web` runs one engine
process per browser tab. With npm and in Docker that is `node` and the worker
file `dist/cli/shell/engine-worker.cjs`. The binary has no such file, and the
executable of a single executable application always runs its embedded program,
so a script path handed to it is read as a command. The binary therefore starts
itself with no argument and the private variable `FRODO_ENGINE_WORKER=1`, and
`src/app.ts` runs the engine in place of the command line parser when it sees
it and its standard input is not a terminal (on a terminal the variable is a
mistake, and the command line runs). The engine deletes the variable from its own environment first, so a
command that a script of the console starts is an ordinary command. The
variable is an internal switch, not an option; the decision record [A web console engine that ends is described, replaced and made known to its tab](decisions/0064-a-web-console-engine-that-ends-is-described-replaced-and-made-known-to-its-tab.md) has the rule and the reasoning.

---

## 7. npm package contents

`files` allowlist: `dist/**/*.cjs` and `dist/**/*.cjs.map` (every built
`.cjs` and its map, at any depth), LICENSE, README.md, CHANGELOG.md and
THIRD-PARTY-NOTICES.txt; npm adds `package.json`. Previously (2026-10) the tarball shipped `.eslintcache`,
`testResults.json`, `tools/reports/*.json` (~700 KB of MCP assessment output)
and a stray debug log. The allowlist matters even though consumers use
`dist/`: `npm pack` is the supply-chain surface, and junk in the tarball is
junk in every install.

`THIRD-PARTY-NOTICES.txt` holds the name, version and licence text of every
package whose code is in the bundle, read from the source maps as in the daily
check, followed by the notices file of the bundled library.
`tools/third-party-notices.mjs` writes it: the `Build` job for the npm package,
which `npm-release` refuses to publish without, and each binary job for the
zip of its binary, with the licence of the Node.js that the binary is made of.

The globs must reach below `dist/` because the web shell's worker is built to
`dist/cli/shell/engine-worker.cjs` (`frodo shell --web` spawns it). Until the
fix that introduced `dist/**`, the allowlist matched top-level files only and
the published tarballs had no worker. `test/e2e/npm-pack.smoke.e2e.test.js`
lists the tarball and fails when the worker, or any other built `.cjs` or map,
is missing, or when anything outside the allowlist is in it. It also fails when
a shipped map embeds source text or no longer maps a line of the bundle to its
line of the source.

---

## 8. CI/CD pipeline (summary; details in PIPELINE.md)

`pipeline.yml` — pull requests and pushes to `main` validate; releases are
manual `workflow_dispatch` only (prerelease/premajor/patch/minor/major, or `ci-only` for the
validation without a release).

Jobs: Build (version bump, manifest update, tsdown+tsc) → Test (Node 26, the
Jest suites in six shards in parallel; + cross-platform credential-file tests +
live-tenant smoke)
→ 5 binary-release jobs → npm trusted publish → GitHub release → Homebrew
prebuilt-formula push (generate + git push via `FRODO_CI_PAT`).

**npm publish review hold**: npm runs automated review on
not-yet-trusted version patterns — a _new major_ version's first publish
(5.0.0-1 was the first) can sit in "Validating" on the npmjs.com versions
tab for hours while the registry 404s it, even though the publish
transaction itself succeeded (npm CLI + action report success, provenance
lands in the sigstore/rekor log). It clears on its own when review
completes; don't re-run the npm-release job. Policy watch: npm restricts
2FA-bypass tokens for direct publishing (Jan 2027) — the pipeline uses
trusted publishing (OIDC provenance), which is the exempt path, but
re-verify that setup before a release day if the policy tightens.

**Branch protection**: ruleset `main-branch-protection` requires
`Build`, `Test gate`, `linux-x64-binary-release` (cli) / `Cross-Platform
Tests (Credential File Permissions)` (lib). The `Test gate` job is a
stable-named aggregator over the versioned and sharded test matrix, so Node
version or shard changes never touch the ruleset. Admin-role bypass exists for release bot
commits (`github-actions[bot]` cannot be a ruleset bypass actor — only
org-owned apps or repository roles qualify).

**paths-ignore**: deliberately absent from `pull_request` triggers — a PR
whose required checks never run could never merge. The `Detect code changes`
job skips the test jobs instead (classifier:
`.github/scripts/classify-changes.sh`); a PR that changes only guidance files
(decision records, skills, entry points) runs the fast `Validate guidance` job
in their place, and `Test gate` requires it ([PIPELINE.md](PIPELINE.md)).

The `push` trigger keeps its own `paths-ignore`: besides documentation and
`pipeline.yml` it lists the Issue Concierge's files (pin, `.github/issue-concierge/`,
`.github/aw/`, `.github/scripts/*.mjs`, `.github/workflows/*.yml` and `*.md`),
because a push is always code and would otherwise rerun everything, the live
tenant smoke test included, after an update pull request that skipped it.

---

## 9. Dependency automation

- `lockfile-refresh.yml` (weekly, and by hand) moves the lockfile within the
  declared ranges, with versions at least 7 days old, in one pull request that
  a person merges. The checks of that pull request get no secret and a token
  that only reads ([PIPELINE.md](PIPELINE.md), "Lockfile refresh").
- `dependabot.yml` (both repos): weekly npm + github-actions updates. Bundled
  packages (every package that shipped source imports, and the exact
  `@rockcarver/frodo-lib` pin) and the bundler (`tsdown`) are not grouped: each
  update is its own pull request, which a person merges after looking at what
  changed in the package.
  Tooling is the named list in the `tooling` group: one grouped PR for minor and
  patch updates, and the only thing that auto-merges (a security update of a
  tooling package too, once it passes the age test: it has no group, so the
  shared auto-merge action matches its package against the same list, which it
  reads from this `dependabot.yml`; there is no second copy of the list). A
  package in neither list
  arrives on its own too, so a person merges it until it is added;
  `test/unit/DependabotPolicy.test.js` fails when the list would match a bundled
  package, or a pattern matches nothing. prettier/typescript/eslint and their
  plugins stay individual (Prettier minors reformat; TS/ESLint majors need
  coordinated work); TS majors are ignored outright.
  `github/gh-aw-actions/setup` is ignored: it is pinned inside the Issue Concierge's generated `*.lock.yml` files, which a
  Concierge release moves by recompiling them. A `cooldown` of 7 days holds a
  version update back until its release is a week old; security updates are not
  delayed, and our own pin `@rockcarver/frodo-lib` and our own actions
  (`gearsnlevers/*`) are excluded from it ([core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)).
- `dependabot-auto-merge.yml`: calls the shared action
  [gearsnlevers/dependabot-auto-merge-action](https://github.com/gearsnlevers/dependabot-auto-merge-action)
  (the same code serves frodo-lib; its code, tests and a corpus of recorded real
  Dependabot pull requests live there, not in this repository), pinned by its
  full commit SHA. The action arms `gh pr merge --auto --squash` on a Dependabot
  pull request once the checks pass and the policy of core 0023 allows it: an
  npm pull request of the `tooling` group (a bundled package, the bundler and a
  GitHub Actions update are merged by a person; a security update is armed only
  for a tooling package), a patch or minor update of every dependency it touches
  (a security update has no type in its metadata, the action derives it from the
  lockfile), no name that stays manual (the whole word eslint, prettier or
  typescript in the scope or the name), and every package version that the
  lockfile adds or changes, direct or transitive, published at least 7 days
  ago. The cooldown only covers what Dependabot proposes, a bump also moves
  transitive packages to the newest version. A pull request that fails the age
  test is looked at again by the daily run (`schedule`, or `workflow_dispatch`
  by hand); a registry that cannot be read means not armed. The action reads the
  policy from the default branch's `dependabot.yml` through the API, so a pull
  request cannot change the rule that decides about itself.
  To see the verdicts without arming anything, run the workflow by hand with the
  dry-run input: `gh workflow run dependabot-auto-merge.yml -f dry-run=true`
  (every open Dependabot pull request gets a verdict in the run log). A new
  version of the action arrives as a GitHub Actions pull request that moves the
  SHA; a person reads what changed in the action and merges it (an Actions update
  is never armed). The job does not run for the pull requests from
  `dependabot/github_actions/` branches: the new, unread version of the action
  must not run with the write token; the daily sweep, which runs the workflow
  from the default branch, still looks at them. `test/unit/DependabotPolicy.test.js` also pins the properties
  of the workflow itself: the action pinned by a full SHA, no checkout, the
  actor guard, the two permissions and nothing more, and a dry run only by hand.
  GitHub Actions updates, majors and the manual names stay manual; a person may
  merge any pull request at any time.
  NOTE: Dependabot "rules" in repo settings only triage alerts — they cannot
  merge PRs; the workflow is the mechanism.
- `shipped-dependencies.yml` (daily, and by hand) lists what the CLI ships of
  other people's code, the bundled library included, and the Node.js of the
  released binaries, and keeps the findings in one issue; it blocks nothing
  ([PIPELINE.md](PIPELINE.md), "Shipped dependencies").
- Known GitHub quirk (hit 3× on 2026-10-03): the mergeability service lags
  behind green check-runs — combined commit status shows `pending` with 0
  statuses and `mergeStateStatus` is BLOCKED/UNKNOWN although every check
  run is success. Wait a few minutes and retry; if it persists, all-green is
  verifiable via the check-runs API and admin merge is legitimate.

---

## 10. Docker image

`Dockerfile` builds the MCP HTTP server image: stage 1 runs
`npm run build:only` on `node:24-slim` (needs `tsdown.config.ts` in COPY —
updated from the stale `tsup.config.ts` reference when the allowlist
landed); stage 2 copies only `dist/` and runs `node dist/launch.cjs` (one
process, PID 1: the MCP server handles `docker stop` itself and shuts down
gracefully; `docker run --init` or `init: true` in compose puts a small init
process in front so that SIGTERM also ends frodo while it starts up).
The image sets `FRODO_NO_COMPILE_CACHE=1`: its config folder is an anonymous
volume that a new container does not share, so the compile cache would never be
reused (2.4); `-e FRODO_NO_COMPILE_CACHE=0` turns it back on for a container
that mounts its config folder. The image does not use the release binaries and
is unaffected by the pkg→SEA migration (it builds `dist/` from source).

---

## 11. Maintenance history (what changed when)

| Date       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | PR                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| 2026-10-02 | Dependabot configs fixed (were empty template); security updates + secret scanning on                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | #712                         |
| 2026-10-02 | Unmaintained deps replaced: esprima→acorn, jwk-to-pem→node:crypto, replaceall→String.replaceAll, dead deps removed                                                                                                                                                                                                                                                                                                                                                                                                                                                  | #671 (lib)                   |
| 2026-10-02 | node-jose→jose; tsup sucrase workaround                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | #672 (lib)                   |
| 2026-10-02 | node-forge→@peculiar/x509 (test-only certs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | #673 (lib)                   |
| 2026-10-03 | jest 29→30 + snapshot header migration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | #729                         |
| 2026-10-03 | paths-ignore removed from PR trigger; Test gate aggregator added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | #728                         |
| 2026-10-03 | tsup→tsdown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | #730                         |
| 2026-10-03 | Branch protection rulesets active; admin bypass via repository role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | (repo settings)              |
| 2026-10-03 | Dependabot auto-merge workflow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | #731                         |
| 2026-10-03 | TypeScript aligned to ^5.9.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | #732                         |
| 2026-10-03 | npm `files` allowlist; Dockerfile tsup→tsdown fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | #733                         |
| 2026-10-03 | pkg → native Node.js SEA (all 5 targets; macos-intel cross-built on arm64; sign+jit entitlements+notarize; `@yao-pkg/pkg` removed)                                                                                                                                                                                                                                                                                                                                                                                                                                  | #734                         |
| 2026-10-03 | Remaining unmaintained CLI deps replaced: `yesno`→`@inquirer/confirm` (6 confirm-prompt sites; prompts now answer with Enter-as-default-false), `readline-sync`→native `fs.readSync` in `utils/Prompt.ts` (the MFA OTP handler needs a _synchronous_ prompt — frodo-lib's `CallbackHandler` is sync), `deep-diff`→a local `mergeOver` helper in `FrConfigCspOps.ts` (deep-diff's exact `applyDiff`-minus-deletions semantics; frodo-lib's `mergeDeep` was evaluated and rejected — it cannot overwrite a scalar with an object and throws)                          | this PR                      |
| 2026-10-03 | ESLint 8→10 (native flat config), Prettier-owns-imports via `@ianvs/prettier-plugin-sort-imports`; `eslint-plugin-prettier`, `simple-import-sort`, `jest`, `jsx-a11y`, `import` plugins removed; scripts `fix`/`check`; ~40 dead initializers, 1 `preserve-caught-error`, 2 real shadowing bugs fixed; `tsconfig.lib` → `ES2022` for `Error(cause)` typing                                                                                                                                                                                                          | this PR                      |
| 2026-10-04 | Binary-first test runtime: SEA output at `dist-sea/frodo[.exe]`, test scripts wrap `tools/with-frodo-bin.mjs` (on-demand binary build + PATH pin), npm-entry smoke suite, CLI test matrix → Node 26 only, engines ≥26, Docker node:26-slim                                                                                                                                                                                                                                                                                                                          | #741                         |
| 2026-10-04 | Homebrew formulas install prebuilt release zips (per-OS/arch sha256-pinned; `mislav/bump-homebrew-formula-action` replaced by `tools/update-homebrew-formula.mjs` + pipeline git push; `depends_on node@24` dropped; `brew test` implemented)                                                                                                                                                                                                                                                                                                                       | #742                         |
| 2026-10-04 | Developer surface restored to pkg-era shape: `npm run build` = full build incl. SEA binary (auto ad-hoc signed on macOS, frodo.exe copy on Windows, Node-26 guard with clear message via `scripts/build-sea.mjs`); `npm test` (dev mode) runs the suite against `node dist/launch.cjs` via committed shims (`test/e2e/shims/`) — no SEA build or signing needed locally; `npm run test:binary` = SEA mode (what CI's Test job runs); tsdown `deps.onlyBundle: false` silences the dep-bundle hint in both repos' configs; lib silences `INEFFECTIVE_DYNAMIC_IMPORT` | this PR                      |
| 2026-10-04 | Startup performance: theme settings + theme-definition reads cached with mtime validation (the per-command `FrodoStubCommand` re-activated the theme, re-reading `~/.frodo/themes/*.json` ~400× per invocation — 5,600 redundant sync reads, ~200 ms); SEA `useCodeCache: true` for native targets (+~50 ms compile saving); `frodo -v` 560 → ~355 ms. Fixed the Windows binary job missing its `--build-sea` invocation (would have shipped `Copy-Item` of a nonexistent file)                                                                                     | this PR                      |
| 2026-10-04 | Release job pushes via org-wide `FRODO_CI_PAT` (fine-grained PAT, org secret, selected-repo visibility) — required status checks reject `github-actions[bot]` pushes; PAT-as-repo-admin rides the ruleset bypass. `PAT_HOMEBREW_FORMULA_REPO` retired into it                                                                                                                                                                                                                                                                                                       | #746                         |
| 2026-10-05 | npm dev-dependency majors (Batch 2, merged sequentially with rebase discipline): @types/node 26, chokidar 5, uuid 14, commander 15 (SEA-validated on main before merge), properties-reader 3 (`propertiesReader({sourceFile})` object form; `.each` callback value widened to `Value` → env-file values coerced with `String()`)                                                                                                                                                                                                                                    | #740, #725, #720, #739, #738 |
| 2026-10-05 | frodo-lib pinned to exact versions (4.11.1 → 4.12.0-1) after each lib release; lib pin is deliberate (exact, not caret) so cli CI always validates against the version it will ship with                                                                                                                                                                                                                                                                                                                                                                            | #754                         |
| 2026-10-05 | Deep-import type migration: all 110 `@rockcarver/frodo-lib/types/*` statements (62 files) migrated to root-entry imports with inline `type` qualifiers — removes the node10-moduleResolution dependency (`./types/*` subpath is deprecated in TS 6, removed in TS 7) and gives IDEs the standard single-entry type surface. Requires frodo-lib ≥ 4.12 (#687 root type exports)                                                                                                                                                                                      | #755                         |
| 2026-10-10 | Dependency-placement rule documented (§2.2.1): all bundled runtime packages live in `devDependencies` (tsdown inlines those; `dependencies` entries are externalized and break the SEA binary + reopen the npm audit surface). The `@inquirer/*` move to `dependencies` in #772 was reverted on this rule — `dependencies` stays empty by design. tsdown's `deps.alwaysBundle` exists as the escape hatch but should never be needed here. tsup equivalent: `noExternal`/`external`                                                                                 | #772                         |
| 2026-10-24 | Change classification moved out of `pipeline.yml` into `.github/scripts/classify-changes.sh` (read from the PR base commit; the pipeline and the script count as code): `.claude/skills/` and `.github/instructions/` no longer start the test matrix, and a new `Validate guidance` job (`npm run test:guidance`) validates decision records, skills and entry points for PRs that change no code; `Test gate` requires it when needed. Required checks unchanged (core 0012, core 0016) |
| 2026-10-24 | Weekly `Core records drift` workflow (`.github/workflows/core-records-drift.yml`, logic and test in `tools/check-core-records-drift.mjs` and `test/unit/CoreRecordsDrift.test.js`) compares `docs/decisions/core/` with frodo-lib's `decisions/core/` and fails the run on a missing file or a difference; it opens no issue and adds no required check (core 0012). The cross-repository records moved here from the umbrella repository (core 0018) |
| 2026-10-28 | `pipeline.yml` gets a `dry-run` input on `workflow_dispatch` (as in frodo-lib): the release path runs with the npm publish action in dry-run mode and without the changelog commit, the tag, the GitHub release and the Homebrew tap update. `test/unit/PipelineClassification.test.js` guards the steps that publish. Required checks unchanged (core 0012) |
| 2026-10-30 | `npm-release` starts with a step that fails the run when the dispatched branch has moved, before anything is published (the frodo-lib release 5.0.0-18 had been left on npm without its version commit, tag and GitHub release by a merge during the tests); `test/unit/PipelineClassification.test.js` runs the step                                        | — |
| 2026-10-30 | `Security Audit` in the Build job is check only (`npm audit --audit-level critical`): `npm audit fix` there rewrote `package-lock.json` in the build artifact, the Release job committed it, and the locked version of a dependency flipped between versions from release to release; `test/unit/PipelineClassification.test.js` pins it                     | — |
| 2026-11-01 | The `push` trigger of `pipeline.yml` ignores the Issue Concierge's files (pin, `.github/issue-concierge/`, `.github/aw/`, `.github/scripts/*.mjs`, `.github/workflows/*.yml` and `*.md`): an update pull request was non-code and skipped the tests, but its merge started the whole pipeline, and the live tenant smoke test failed on a frodo-dev outage (502) and turned `main` red; `test/unit/PipelineClassification.test.js` pins the list against the classifier | — |
| 2026-11-01 | `workflow_dispatch` of `pipeline.yml` gets the release type `ci-only`, the new default: the validation of a push to `main` (build, tests, live smoke test, linux-x64 binary) without any release job, so a full CI run can be started by hand for a change the classifier skipped or for `main`, and a dispatch that names no type publishes nothing. The seven dispatch-only jobs skip on `ci-only`; the release skill passes its type explicitly. | — |
| 2026-11-01 | A real release dispatch (neither `ci-only` nor a dry run) from any ref but `main` is refused by the first step of the Build job of `pipeline.yml`: the release jobs had no condition on the ref, so a mistaken dispatch from a branch would have published a prerelease of that branch (core 0005 makes a release a dispatch on `main`). Dry runs and `ci-only` still run from a branch. `test/unit/PipelineClassification.test.js` evaluates the condition and pins that every release job needs Build. | — |
| 2026-11-01 | The `push` trigger of `pipeline.yml` ignores the rest of what the classifier calls non-code (the Markdown files of the root such as `AGENTS.md` and `CLAUDE.md`, `LICENSE`, `.claude/skills/`, `.github/instructions/`, `.github/ISSUE_TEMPLATE/`, `CODEOWNERS`, `dependabot.yml`, `copilot-instructions.md`): a merge of a pull request that changed only these started the whole pipeline, and the live tenant smoke test, for files no test builds. Guidance files are in it too, as `docs/decisions/` already was; their pull request ran `Validate guidance`. `test/unit/PipelineClassification.test.js` pins the list against the classifier | — |
| 2026-11-10 | Proof that proxy support works in the shipped bundle (frodo-lib#982): `test/unit/ProxySupport.test.js` runs `dist/launch.cjs` and, when it exists, `dist-sea/frodo` against a fake tenant with a forward proxy in the test process (`HTTP_PROXY`, a `CONNECT` tunnel for `HTTPS_PROXY`, `NO_PROXY`, credentials in the proxy URL, a proxy nobody listens on), and the `Proxy Tests` step of the live job ends with a negative control (`frodo info` with `HTTPS_PROXY=http://127.0.0.1:9` must fail); `test/unit/PipelineClassification.test.js` runs the step's shell for each outcome | — |
| 2026-11-14 | A pull request that changes only `.github/dependabot.yml` or `.github/workflows/dependabot-auto-merge.yml` runs `Validate guidance` instead of nothing: both are in `GUIDANCE` of the classifier (still non-code), and `tools/run-guidance-tests.mjs` lists `DependabotAutoMerge.test.js` and `DependabotPolicy.test.js` (core 0023). `scripts/dependabot-auto-merge.mjs` stays code, so `Test` runs its tests. Required checks unchanged | #1321 |
| 2026-11-15 | The Dependabot auto-merge policy of core 0023 is decided by the shared action `gearsnlevers/dependabot-auto-merge-action` (pinned by full SHA in `dependabot-auto-merge.yml`), the same one frodo-lib uses; `scripts/dependabot-auto-merge.mjs` and its test are gone. `test/unit/DependabotPolicy.test.js` stays, with its own matcher and manual-name rule, and now pins the workflow's properties; `tools/run-guidance-tests.mjs` lists it alone. The classifier's `GUIDANCE` is unchanged (`dependabot.yml` and the workflow are still read by that test). The workflow gets a `dry-run` input for `workflow_dispatch`. |
| 2026-11-21 | The ESM loader is removed (`src/loader.ts`, `dist/loader.cjs`, the `--experimental-loader` argument of `src/launch.ts`, the `resolve` devDependency): it was written in 2023 for unbundled ESM with extensionless imports, and the bundle has no runtime resolution left (the hook was asked about one specifier per run, the entry file, and Node's own resolver answers the same). `frodo -v` from the npm package starts about a third faster; the SEA binary never had a loader. The launcher, its flags and its second process are unchanged. |
| 2026-11-21 | The entry runs the app in one process (`src/launch.ts`): it no longer spawns `node --no-warnings --enable-source-maps app.cjs` and forwards signals, it removes the `warning` listeners, sets `process.argv[1]` to `app.cjs` and requires `app.cjs`. Starts about a quarter faster (25 to 26 percent less wall time for `frodo -v`, `-h` and `conn list`), and the process tree of an idle `mcp server start --transport http` takes about 170 MB less (379 MB to 208 MB; measured on one machine). Source maps are off by default in the npm package; `FRODO_SOURCE_MAPS=1` switches them on (see 2.4). The exit status after a signal is real (130, 143) instead of 0, `kill -9` of the entry leaves no orphan, and Ctrl+C on `mcp server start` shuts the server down gracefully again. The compose example gets `init: true`. The SEA binary is unchanged. `MIGRATION.md` lists the user-visible effects. |
| 2026-11-22 | Startup performance (#1416): the constructor of `FrodoStubCommand` no longer applies the saved colour theme. `app.ts` applies it once, before it builds the command tree, and the constructor repeated it for each of the 492 command objects of a start. Measured for `frodo --version`: 14,320 synchronous file-system calls, 14,282 of them on `~/.frodo/themes` and `Theme.json`, among them 492 `readdirSync` of the theme folder; now 81 calls, 43 on theme paths, one `readdirSync` (`test/unit/StartupThemeFiles.test.js`). Paired, interleaved runs of `node dist/launch.cjs --version` at machine load 18: median 300 ms before, 255 ms after. The coloured output is byte-equal for the saved themes and the values of `FRODO_COLOR_THEME` that were compared; the one difference is a theme folder that cannot be created: its error line was printed once per command object (492 times), now once. |
| 2026-11-22 | The console's REST calls (`$` of `frodo shell`) go through the library's request instances (`frodo.factory.generateIdmApi`, `generateAmApi` and `generateReleaseApi`) and the `axios` devDependency is removed with the 24 packages that only it needed (25 lockfile entries). `ShellRestOps.ts` had its own copy of the library's credential handling, one axios instance per call, and was the only importer of the package. Measured before and after on the same base (6297d16ed, before the lodash removal landed): `cat dist/*.cjs \| wc -c` 13,751,823 to 13,275,212 bytes (minus 476,611), `dist-sea/app.cjs` 13,857,363 to 13,379,123 (minus 478,240); the `// node_modules/axios/` markers of the bundle (62 in the shell chunk, 65 in the SEA bundle) are 0. Loading the shell chunk alone costs 234 ms of CPU instead of 273 ms at the minimum, 258 ms instead of 303 ms at the median (15 paired, interleaved runs, machine load about 100); `node dist/launch.cjs --version` (30 paired runs, same load) is 590 ms instead of 606 ms of CPU at the median and equal at the minimum (555 and 556 ms), too noisy at that load to resolve more. |
| 2026-11-23 | The rule files of Claude Code in `.claude/rules/` are generated from `.github/instructions/` by `tools/generate-claude-rules.mjs` (core 0026), and `test/unit/ClaudeRules.test.js` compares them; `tools/run-guidance-tests.mjs` lists it. `.claude/rules/` is on neither list of the classifier, so a pull request that changes it runs the whole matrix. Required checks unchanged | — |
| 2026-11-23 | The entry (`src/launch.ts`) no longer removes the `warning` listeners of the process. frodo-lib 5.0.0-51 imports its test recorder only when `FRODO_MOCK` is set, so the `localStorage` ExperimentalWarning that the removal hid on Node 26.5 is gone from a normal start. Measured on Node 26.5.0 with no flag: `frodo -v`, `-h`, `conn list` and a command that asks a fake tenant write the same bytes to stderr as before (no process warning; the one DEP0169 deprecation that a request prints stays silenced by `process.noDeprecation` in `src/app.ts`). `NODE_OPTIONS=--no-warnings` still silences warnings, the native binary keeps `--no-warnings` in `sea-config.json`, and a `FRODO_MOCK` run without that flag prints the `localStorage` line again. See 2.4. | — |
| 2026-11-26 | The entry (`src/launch.ts`) turns on Node's compile cache in `<config folder>/compile-cache` (`FRODO_CONFIG_PATH`, else `~/.frodo`, only an absolute path, and an existing folder only when it is the user's own), unless `CI`, `FRODO_TEST`, `FRODO_MOCK`, `FRODO_NO_COMPILE_CACHE`, `NODE_DISABLE_COMPILE_CACHE` or `NODE_COMPILE_CACHE` says not to. A warm start of `frodo -v`, `-h` and `conn list` takes about 59 to 66 ms less CPU time, the first start about 34 to 37 ms more, once; the folder holds about 5.4 MB for each Node version and CLI build. The global setup of the tests and the Docker image switch it off. The native binary is unchanged. See 2.4 and the proposed decision record. | #1489                        |
| 2026-12-09 | The `Test` job of `pipeline.yml` runs the Jest suites in four shards (`strategy.matrix.shard: [1, 2, 3, 4]`, `fail-fast: false`, `SHARDS: 4` in the workflow `env`, `--shard=<n>/4 --json --outputFile=jest-shard-<n>.json`), one runner each, instead of in one job: the `Test (26)` job had grown from 13 minutes (week of 2 November) to 35 (week of 7 December; median 34.5 since 1 December), 98 % of it the Jest step, and with the Build and binary jobs it made the required wall of a pull request 36.9 minutes (median). The shards are balanced by duration: `tools/TimingSequencer.cjs` (`jest.testSequencer`, replaces only `shard()`; `@jest/test-sequencer` is an exact devDependency) reads `test/jest-timings.json`, a hint of seconds per slow suite. Each shard writes a line to its step summary (`tools/jest-shard-summary.mjs`) and uploads its Jest result for 14 days. The jobs are now named `Test (26, 1)` to `Test (26, 4)`; no required check names them (`Test gate` reads their combined result), so the required checks are unchanged. `test/unit/PipelineClassification.test.js` fails when the matrix is not 1 to `SHARDS` or the Jest step divides by another number; `test/unit/TimingSequencer.test.js` checks that the shards are a partition of the suites for 1 to 8 shards | #1654                        |
| 2026-12-18 | The classifier treats more files as non-code and more as code. Non-code: the generated rule files in `.claude/rules/`, `.github/PULL_REQUEST_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/pull_request_template.md`, the Record Keeper's pin `.github/record-keeper.yml` and kit `.github/record-keeper/` (`.claude/rules/` and the kit are also guidance, so their pull request runs `Validate guidance`). Code, in `ALWAYS_CODE` although they are Markdown: `MIGRATION.md`, `docs/BROWSER_LOGIN.md`, `docs/ESV_PLACEHOLDER_RECOVERY.md` and `docs/SECURITY_WORKFLOW.md`, which tests of the `Test` job read (a pull request that changed only one of them ran no test); `.github/README.md` was code already. The `push` trigger ignores the new non-code paths. Required checks unchanged | — |
| 2026-12-18 | `pipeline.yml` cancels a superseded run for a push to `main` as well as for a pull request (`cancel-in-progress: ${{ github.event_name != 'workflow_dispatch' }}`, the group `pipeline-<event>-<ref>` is unchanged). A dispatch (a release, or `ci-only` by hand) is never cancelled and stays in a group of its own event: a second dispatch on one ref still waits behind the running one. `test/unit/PipelineClassification.test.js` pins the three events of `on:`, so that a fourth needs a decision about the group first. Required checks unchanged | — |
| 2026-12-20 | `@inquirer/core` 13.0.0 and `@inquirer/confirm` 7.0.0 replace the two Dependabot pull requests for them, so that one copy of the core is installed (`npm ls @inquirer/core`). Version 13 of the core no longer exports `usePagination`, the hook that the three pickers that page a list use (`EscapableSelectPrompt.ts`, `EscapableMultiSelectPrompt.ts`, `JourneyDebugPrompt.ts`), so `src/utils/interactive/Pagination.ts` is our own copy of the hook of version 12.1.2, with the MIT notice of the package in its header. The copy imports `fast-wrap-ansi`, which the core already carries: it is now a direct `devDependency` at the exact version `0.2.2` (inlined into the bundles like every package that shipped code imports; `dependencies` stays empty). It is not on the `tooling` list of `.github/dependabot.yml`, so Dependabot proposes each update of it as its own pull request and none of them is merged automatically: a person merges one after looking at what changed in its wrapping and after `test/unit/Pagination.test.js` and `test/unit/PickerScroll.pty.test.js` pass | #1757 |
| 2026-12-26 | `@inquirer/core` 14.0.1 and `@inquirer/confirm` 8.0.1, in one step (in place of the two Dependabot pull requests, #1745 and #1748, which each move one half of the pair): the newest releases that were at least 7 days old (core 0023). Version 14 of the core rewrites its hook engine and its screen manager and removes `cancel()` of a prompt, which nothing here called, so no source of the CLI changed. On a terminal, at a yes or no question the cursor now waits directly after `(y/N)` while nothing is typed, not one blank after it (`ConfirmPrompt.pty.test.js` records it), and the core no longer moves the cursor on the old drawing before it draws the new one. The paging hook stays our own copy (`Pagination.ts`)                                                                                                                                                                                                                                                                                                                                                                | #1859 |
| 2026-12-28 | Every action in the workflow that this repository writes and that still named a tag (`pipeline.yml`) is pinned by its full commit SHA with the version in a comment, our own `gearsnlevers/*` actions included, at the commits their tags named that day (`docs/PIPELINE.md`, "Actions are pinned to commits")                                                                                                                                                                                                                                                      |
| 2026-12-29 | The `Test` job of `pipeline.yml` (and `Test (lockfile refresh)`) runs the Jest suites in six shards instead of four (`SHARDS: 6`, `shard: [1, 2, 3, 4, 5, 6]`): with four the slowest shard job had grown to 24.6 minutes against a limit of 30. `test/jest-timings.json` is refreshed from five runs of 29 December (490 suites; it had not listed suites of up to 480 seconds). The required checks are unchanged, the jobs are `Test (26, 1)` to `Test (26, 6)`; a run holds two more runners. The release shard that was cancelled at the limit that day had spent 24.5 minutes in its checkout, which more shards do not prevent | #1917                        |
| 2026-12-29 | Homebrew formula versions: `tools/update-homebrew-formula.mjs` writes a prerelease `X.Y.Z-N` into `frodo-cli-next` as `X.Y.Z-pre.N` and gives that formula `version_scheme 1`. Homebrew orders `5.0.0-49` after `5.0.0`, so its users would not have been upgraded to the final release. Tags, asset names, checksums and the stable formula are unchanged; `test/unit/HomebrewFormula.test.js` pins both lines. The pipeline is unchanged                                                                                                                                                                                            | —                            |
| 2026-12-29 | Record and replay leaves what is published ([core 0038](decisions/core/0038-published-packages-have-no-runtime-dependencies-and-do-not-contain-record-and-replay.md)): `@pollyjs/core`, `adapter-node-http` and `persister-fs` become `devDependencies` of this repository, the npm bundle leaves them out, a release binary is built with `FRODO_RELEASE_BUILD=1` and `tools/check-release-build.mjs` checks each release binary and `dist/` (section 2.2.1) | this PR |
| planned    | Polly→nock (library repo) — DEFERRED 2026-10-04 (deep record-harness coupling; revisit on Node 28 or real breakage)                                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                            |
