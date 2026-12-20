---
paths:
  - "test/**"
---
<!-- Generated: do not edit. Source: .github/instructions/tests.instructions.md. Regenerate with: node tools/generate-claude-rules.mjs -->

# Tests

- **Three layers.** `test/unit`: Jest on the source (ops, utils, PTY-driven prompts, the usage-examples check). `test/client_cli/en`: snapshots of `frodo ... -h` for every command. `test/e2e`: tests that shell out to `frodo`, with HTTP replayed from recordings in `test/e2e/mocks`. How to write and record e2e tests: [test/e2e/README.md](../../test/e2e/README.md).
- **Run:** `npm run test:only -- <path pattern>` for a subset, `npm test` for everything.
- **The test scripts do not rebuild `dist/`.** CLI-level tests (client_cli, e2e, PTY) run `dist/launch.cjs`. After changing `src/`, run `npx tsdown` first. Otherwise they pass or fail against the old code. `npm run test:binary` (what CI runs) tests `dist-sea/frodo` instead, which `npm run build:binary` builds and the scripts do not refresh either. Do not edit `src/` or rebuild `dist/` or `dist-sea/` while a suite is running.
- **A failing snapshot is either an expected output change or a regression.** Decide which before touching it. Update a snapshot (`npm run test:update`) only for an expected change, and say so in the pull request. Never update snapshots just to turn CI green.
- **Do not run Prettier over `test/e2e/`.** `npm run fix` and `npm run check` only cover `src/**/*.ts`. Prettier would rewrite the exported fixtures (it does for `test/e2e/exports/all/allAlphaJourneys.journey.json`), and replay matches recorded requests exactly.
- **No key in a test file, comment or title.** `test/e2e/utils/TestConfig.js` makes throwaway keys when the test process starts; a recording pass that needs real values reads `FRODO_TEST_USER`, `FRODO_TEST_PASSWORD`, `FRODO_TEST_SA_ID` and `FRODO_TEST_SA_JWK` from the environment (see the e2e README). `test/unit/NoCredentialsInTests.test.js` fails on a private key in a test source.
- **Never commit, create or generate a master key.** `test/e2e/env/masterkey.key` is gitignored on purpose. Suites that need a key gate on `checkMasterKeyUsable()` and `testif()` from `test/e2e/utils/MasterKeyGate.js` and skip without a usable key; see the master key note in the e2e README.
- **A test file leaves `process.stdin`, `process.stdout` and `process.stderr` as it found them.** The streams are shared by every file of a Jest worker, and `tools/StreamGuardEnvironment.cjs` fails a file in `test/unit` (and the test files under `src/`, which this rule's `test/**` pattern does not cover) that leaves their `isTTY`, `columns`, `rows`, `write`, `isRaw` or `setRawMode` changed, or the stream closed to new properties. Restore the saved property descriptor (or delete the property when there was none) in `afterEach` or `afterAll`; Jest restores spies itself at the end of a file. Not measured: `test/e2e`, `test/client_cli`, a file that starts with a `@jest-environment` docblock, and on a real terminal the numbers in `columns` and `rows` (CI has pipes and catches them). See [CONTRIBUTE.md](../../docs/CONTRIBUTE.md).
