---
status: accepted
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/cli/**
  - src/ops/**
  - src/configManagerOps/**
  - src/utils/PlainName.ts
  - src/utils/ListedId.ts
issues:
  - rockcarver/frodo-cli#1264
seal: sha256-g1:15183698c1b0f06b55b81a13833a1027ed53941455a0a2ce7ffa44a1e64dd418
---

# An id selector is a plain name in every command

## Context and problem statement

[A selector is an id or a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md) applied to the configuration commands and to the ids that four delete flows list. Every other command put the value of `-i` into a request as it was typed, and relied on the library to refuse a bad one. On 2026-12-04 frodo-lib replaced its checks in each function by [one check in its request layer](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md), which says what it leaves to the layers that know a value is an id: a `?` or a `;` in an id (the id `a?b=c` addresses `a`, so `frodo secretstore mapping delete -s 'a?b=c'` deleted `a`), a `/` on a route that has no row, an empty id and a value that is not text.

## Decision

- **One check for every command.** `refuseInvalidSelectors` in `src/cli/SelectorOption.ts` runs in the `preAction` hooks of `FrodoCommand`, once for what was typed, before anything prompts or logs in, and once for what the resolution pass set. It exits with code 1, names the option and the rule, and never prints the value. No option or environment variable turns it off.
- **An id selector is a plain name.** An option with `-i`, `--id` or `--<x>-id` and a value takes what `isPlainName` accepts: not blank (`isBlankText`: a text of blanks, format characters, the Hangul fillers and other default-ignorable code points, or the braille blank is blank), no blank at its ends, no `/`, `\`, `?`, `#`, `%`, `;` or `..`, no control character (`holdsControlCharacter`; U+2028 and U+2029 are one), lone surrogate, text direction control or invisible separator.
- **Ids that hold a slash by design** are rows of `SELECTORS_THAT_HOLD_A_SLASH`: the number of names that the route has, each a plain name, or a URL that is looked up or encoded and gets the check of a name. A row needs evidence from a recorded request, a recorded id or the documentation of the platform.
- **A name selector** (`-n`, `--name`, `--<x>-name`) is text that is not blank and holds no control character, and nothing else: a name may hold `?`, `/` and blanks, and is never a path segment, so a lone surrogate or a text direction control passes.
- **An empty or blank value has one message** on every command that is checked: it says the value must not be empty or blank, and names `-a` or `--all` where the command has it. The `selectorOption` delete commands print it too, not the older text of the parser: `emptySelectorParserOf` leaves the empty value to the check on every command that is checked.
- **An option that has the letters and names no object** (a filter, a credential, the client id of a token request) is a row of `OPTIONS_THAT_NAME_NO_OBJECT`, with the reason. `test/unit/SelectorOptionsOfTheTree.test.js` pins every selector option of the command tree, so a new one fails until it is looked at. This is the test that [an entity named by -i or -n gets its picker from the framework](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md) asks for in place of the letters, for a refusal instead of a picker, where a false match is visible.
- **An option that names an object and lacks the letters** is a row of `OPTIONS_THAT_NAME_AN_OBJECT`, keyed by command path and option, as an id, a name or a realm: the managed object type and the properties of `idm schema` and `idm count`, the type of a secret store, the version of a secret, the context of a script type, the type and version of a node type, the secret of a long-lived token, the authentication service of a feature repair, the target of an admin privilege, the aliases, domains, scripts, template versions and server URLs that are looked up, and the realm of a remote proxy. The legal values of each row are in its comment. A `false` that commander sets for a negation `--no-<name>` of the option (`--no-llt-esv`) is no typed value and passes; the function finds the negation in the options of the command that runs. The same test sorts every other option that takes a value into a closed set, this table or a list of options that name no object, each with the reason, so a new one fails until it is looked at.
- **`frodo config pull`, `push`, `promote` and `migrate` stay under [a selector is an id or a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md)**, which found a file by the derived name of a selector and rejected refusing one there.
- **A listed id is a plain name too.** A command that reads a list and deletes each id with a request of its own sends only plain names; any other id is a failed item of the run, named in the plan as in the run ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). The code that does it is `refuseListedId` in `src/utils/ListedId.ts`.

This record extends [a selector is an id or a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md) and supersedes none.

## Consequences

- A value with a `?`, `#`, `;`, `%`, `\` or an extra `/` no longer reaches a command that took it as an id. `MIGRATION.md` says so.
- A command added later is covered without a line of its own.
- Not covered: a delete that the library runs inside one call (the command never sees the ids), the loops of `role`, `agent`, `authz policy|set|type`, `log key` and `idm remote-proxy` `delete -a`, which list ids in the CLI and delete each with a request of its own and do not check the listed id, the arguments of the MCP server, raw requests (`frodo shell`, `config pull raw --path`, which the request layer refuses), and ids that an import reads from a file.
- Kept in sync: the three tables, the pins of the test, `MIGRATION.md`.

## Alternatives considered

- **Declare each selector with `selectorOption`:** respects [an entity named by -i or -n gets its picker from the framework](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md) to the letter and is a mass change of declarations, which a new declaration can still forget.
- **Key on the picker registry:** it covers only entities that exist, and misses create and import.
- **Refuse only `?`, `#` and `/`:** names may hold them, and `;`, `%` and a blank at the end change the object that a server finds.
