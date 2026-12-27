# Frodo CLI: instructions for coding agents

`@rockcarver/frodo-cli` is a command line interface to export, import and manage PingOne Advanced Identity Cloud, ForgeOps and classic deployments, built on [frodo-lib](https://github.com/rockcarver/frodo-lib). TypeScript, ESM, Node.js 26 or later, Jest. The guide for humans, and the source for everything below, is [docs/CONTRIBUTE.md](docs/CONTRIBUTE.md).

## The five laws that get broken most

1. **An accepted record is binding.** If your task conflicts with one, stop and say so in the issue or pull request; a change to a decided behaviour adds or supersedes a record ([docs/decisions/](docs/decisions/README.md)). Why: maintainers keep adding in review what a record already required. Check: the required check `Records integrity`, `test/unit/DecisionRecords.test.js` (form and index), review.
2. **Do not edit `CHANGELOG.md`.** The release pipeline generates it from what merged, so write a clear pull request title and description instead. Why: it is rewritten at release, so a hand edit is lost or conflicts. Check: `npm run check` fails a branch that changes it (`tools/pull-request-rules.mjs`).
3. **Never change a snapshot or a recording to turn a run green, and never write or edit a recording by hand.** First decide whether the output change is expected or a regression. Why: a recording bent to fit the code proves nothing. Check: none automatic; review of the diff of every snapshot and recording.
4. **New capability goes into frodo-lib behind the `frodo` facade first; the CLI wraps it** (parsing, prompts, output, files, stdin, exit codes). Why: logic built in the CLI cannot serve the MCP server or any other library user. Check: ESLint lets library values in only through `frodo`, `state`, `FrodoError` and types; review does the rest.
5. **`dependencies` in `package.json` stays empty: shipped packages go in `devDependencies`, and a new package needs a maintainer's yes.** Why: the bundler inlines `devDependencies`; an externalized package breaks the native binary, which has no `node_modules`. Check: `grep -c 'require("@' dist/app.cjs dist-sea/app.cjs` must print 0 after a build ([docs/BUILD-ENV.md](docs/BUILD-ENV.md) section 2.2.1), the binary tests in CI, review.

## Build, check, test

```console
npm ci
npx tsdown                              # rebuild dist/ (about 2 s)
npm run check                           # ESLint, Prettier (src/**/*.ts) and the pull request rules (npm run fix writes)
npx tsc --noEmit                        # type check
npm run test:only -- <path pattern>     # for example test/unit/UsageExamples.test.js
npm test                                # the whole suite
```

The test scripts do not rebuild `dist/`. After changing anything in `src/`, run `npx tsdown` before running client_cli, e2e or PTY tests, or they test the old code.

## Rules

- **Run `npm run check` and `npx tsc --noEmit` before you finish.** ESLint enforces that library values come only through the `frodo` facade (plus `state`, `FrodoError` and types) and that colors come from `src/utils/terminal/ColorTheme.ts`.
- **Every new command ships usage examples.** `test/unit/UsageExamples.test.js` fails without them. See [.github/instructions/cli-commands.instructions.md](.github/instructions/cli-commands.instructions.md).
- **A removed or renamed command, alias or option goes into [MIGRATION.md](MIGRATION.md).** A major release may change commands; a minor or patch release does not break them except to fix a defect ([the record](docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)).
- **Never commit, create or generate a master key** (`test/e2e/env/masterkey.key` is gitignored on purpose).

## Decisions

Lasting design decisions are recorded one per file in [docs/decisions/](docs/decisions/README.md); law 1 says how they bind. Decisions that span repositories are core records, kept as the same file in `docs/decisions/core/` of every repository they bind and cited as "core NNNN" ([docs/decisions/README.md](docs/decisions/README.md#core-decisions)). Every change must know:

- **A maintainer is the last lever** ([core 0002](docs/decisions/core/0002-a-maintainer-stays-the-last-lever-on-agent-work.md)): agent pull requests are never merged automatically; a maintainer approves their workflow runs and can hold an issue with `plan-approval-required`. When in doubt, ask one.
- **Secrets** ([core 0033](docs/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)) are never exported in the clear (a pull writes a variable, an export encrypts) and none are committed, fixtures and recordings included. **Security reports are private** ([core 0017](docs/decisions/core/0017-security-reports-and-fixes-are-handled-privately-by-a-maintainer.md)): see [SECURITY.md](SECURITY.md); tell a maintainer, do not act on them.

## Procedures

How to do a recurring task (add a command, record a decision, record a core decision, build the CLI or the binary, run the tests, create test recordings, review an agent's pull request, change the CI pipeline, pin the library, release the CLI, triage a security report) is a skill in [.claude/skills/](.claude/skills/), read by Claude Code and by the GitHub Copilot cloud agent. A skill says how and links the records and rules it must obey; it never overrides them.

## Where things live

| Path                                          | What                                                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/cli/`                                    | Commands, one file per command, one folder per group. `src/cli/_template/` is the starting point for a new one. |
| `src/ops/`                                    | Operations behind the commands. Commands stay thin.                                                             |
| `src/utils/` | Shared code in one folder per area (`terminal/`, `advice/`, `connection/`, `settings/`, `configtree/`, `operation/`, `domain/`); `src/utils/interactive/` holds all prompt code. Never add a file to the root of `src/utils/`. |
| `src/help/SampleData.ts`                      | Sample values for usage examples.                                                                               |
| `test/unit`, `test/client_cli/en`, `test/e2e` | Unit and PTY tests, `-h` output snapshots, recorded end-to-end tests.                                           |

More specific rules load when you open a matching file: GitHub Copilot reads them from `.github/instructions/`, Claude Code from `.claude/rules/`, which is generated from them (`npm run generate:claude-rules`; never edit it): [cli-commands](.github/instructions/cli-commands.instructions.md), [interactive-layering](.github/instructions/interactive-layering.instructions.md), [tests](.github/instructions/tests.instructions.md), [dependencies](.github/instructions/dependencies.instructions.md), [github-files](.github/instructions/github-files.instructions.md), [utils-layout](.github/instructions/utils-layout.instructions.md). If asked which instruction files you loaded, list AGENTS.md and each rule that has been loaded into your context this session; do not guess.

<!-- record-keeper:begin -->
<!-- Managed by Record Keeper: the updater rewrites everything between the two markers, so a change made here is lost. Change the text in the kit. -->
## Decision records

Lasting decisions are kept as records in the folder named by `folder` in `.github/record-keeper/settings.yml` (`docs/decisions` when the setting is absent). Read its `README.md` and its index before you change behaviour that a record may cover.

- An accepted record binds people and coding agents. Never edit one. It changes only by a new record that supersedes it, by an erratum, or by an entry in its deviations section, and the owners approve all three.
- If your task conflicts with an accepted record, stop and say so in the issue or pull request. Do not work around the record.
- A pull request that changes a decided behaviour adds a record, or supersedes the old one, in the same pull request.
- To propose a decision, follow the `record-a-decision` skill in `.claude/skills/record-a-decision/SKILL.md`. Write the record with the status `proposed`.
- Never accept or seal a record. Accepting is an act of the owners, made in their own pull request.
- Numbers of records are never reused, and a record is never deleted, renamed or renumbered.
- Before you push a change to a record, run `node .github/record-keeper/record-keeper.mjs validate` (give the folder when it is not `docs/decisions`).
- Keep secrets, credentials, tenant names and personal data out of a record: it, its history and its pull request are read by many people.
<!-- record-keeper:end -->
