# Baseline tools

Four small node scripts that turn what a read-only read of a Cloud tenant found into data that may be committed: the platform defaults of a set of settings objects, and the lists of objects that a new tenant is created with. They work on folders of files, offline. They do not log in, do not call a tenant and do not need the `frodo` binary.

**This folder holds tools and nothing else. No tenant data, no value read from a tenant, no recording and no list of platform defaults is committed with it.** The tests run on small synthetic trees that are made for them (`test/unit/baseline-trees/`).

The tools are `.mjs` scripts run by node. They are not part of the bundle (`dist/`), they import nothing from `src/`, and `npm run check` and `tsc` do not look at them. The tests are `test/unit/Baseline*.test.js`.

## Why they exist

`frodo config delete` removes what a customer created. To tell that from what the platform created, and to restore a settings object to what the platform ships, the CLI needs a dated record of what a fresh tenant holds. That record must hold platform defaults and nothing of any tenant. These tools produce it, and they stop when they cannot be sure of that.

## The flow

```text
tree of take 1 ──► baseline-extract ─┐
tree of take 2 ──► baseline-extract ─┼─► baseline-redact ──► rows of defaults ──► baseline-leakscan ──► commit
other tenant   ──► baseline-extract ─┘         (R1 to R8)                          (R8, again)
tree of take 1, take 2 and a development tenant ──► baseline-extract ──► baseline-classify ──► counts
```

A **take** is one read of the whole configuration of one tenant: the folders that `frodo config export -A -d -R -N --no-coords -D <dir>` and `frodo config pull all -D <dir>` write. A tree may be the folder of one command or a folder that holds each command's folder one level down. The first take and a second one made some time later are compared (R5); a second tenant is compared once (R6).

| Tool                    | Input                                                                                     | Output (below `--out`)                           | Exit codes    |
| ----------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------- |
| `baseline-extract.mjs`  | `--tree <dir> --out <dir> [--realms alpha,bravo]`                                         | `settings/`, `lists.json`, `extract-report.json` | 0, 2, 5       |
| `baseline-redact.mjs`   | `--take1 <dir> --take2 <dir> [--other <dir>] --deny <file> --out <dir> [--report <name>]` | `settings/<type>.json` rows, a report            | 0, 2, 3, 4, 5 |
| `baseline-leakscan.mjs` | `--in <dir> --deny <file>`                                                                | nothing (it writes no file)                      | 0, 2, 3, 5    |
| `baseline-classify.mjs` | `--take1 <dir> --take2 <dir> --dev <dir> --out <dir> [--setup <file>]`                    | `classification.json`, `counts.md`               | 0, 2, 5       |

`<dir>` of redact and classify is the `--out` folder of `baseline-extract` for that take. Every tool also takes `--help`.

Exit codes: **0** done. **2** a bad command line, or an input that cannot be used (a missing folder, a file that is not JSON, a link in a tree, an output folder that is not new or not empty). **3** a rule that stops the run: a leak, or a key that looks like a secret and holds a value. **4** take 1 differs from take 2 outside the fields named as volatile (redact only). **5** the input holds nothing the tool knows: a folder without a file (leak scan), a tree without a settings object or a list entry (extract), a take without a settings object (redact), a take that lists no object (classify). That is a wrong folder or a layout that the tool does not read, never a clean result; the line says which option and which rule (`NO-FILES`, `NOTHING-FOUND`, `EMPTY-TAKE`, `EMPTY-LISTS`). A rule that could not be applied says so in a line that starts with `NOTE`.

## What the tools promise

- **No value in any message.** An error line, a finding line and a report hold a rule id and a place (a file path, a JSON path, a line number) and nothing from inside a value. A path segment that itself trips a rule is printed as `<masked>`. A parse error never quotes the text it choked on. A path is still a path: a file or key that a customer named (a journey, a theme) is printed as it is unless the denylist or a pattern catches it, so treat the lines of the tools as private like the tree, and share the exit code and the counts only.
- **Read only what they were given.** They read the folders named by `--tree`, `--take1`, `--take2`, `--other`, `--dev` and `--in`, and the files named by `--deny`, `--allow`, `--platform-ids`, `--volatile`, `--keep` and `--setup`. A symbolic link or any file that is not a plain file or folder inside a tree is refused (exit 2), so a tree cannot make a tool read outside it.
- **Write only below `--out`.** The output folder must not exist or be empty, and must not lie inside an input folder or hold one. Nothing is created before those checks pass. File names below it are built by the tool from fixed names. The `--report` of redact must name a file inside `--out`.
- **Fail closed.** A rule that cannot be decided stops the run, and a run that found nothing to check does not end clean (exit 5). A denylist file without a string is refused (exit 2), because it would switch the rule off without a word. A run that ends with exit 3 or 4 writes its report and no row, and says `0 rows written`.

## `baseline-extract`

Picks the 13 settings objects and the list keys out of a tree.

The settings objects: `access-config`, `audit`, `authn` (the authentication settings of a realm), `config-metadata`, `cookie-domains`, `cors` (the IDM filter), `csp`, `email-provider`, `idm-authentication`, `kba`, `org-privileges` (realm), `password-policy` (realm) and `ui-config`. Each has one or two places in a tree (the export and the pull layout); the table `SETTINGS` in the script lists them, and the first one that exists wins (the report names the others). An object that is in no place is reported as absent in `extract-report.json` and in the summary line, and is not an error: some objects do not exist on every tenant. Realm-scoped objects are read for the realms of `--realms` (default `alpha,bravo`).

`lists.json` holds, per type and scope, the ids and names of the objects of the export layout (`global/<type>/` and `realm/root-<realm>/<type>/`). It is the input of `baseline-classify`.

The output holds the values of the tenant, exactly as read. It is as private as the tree.

## `baseline-redact`

Turns the settings objects of two takes into rows of platform defaults. A value that is not a platform default is not committed: it is removed from `default` and its path is listed in `keep`, it is never replaced by a token.

| Rule | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1   | Structural keys are dropped at any depth: `_rev`, `_eTag`, `etag`, `lastChangeDate`, `lastModifiedDate`, `lastModifiedBy`, `creationDate`, `createdBy`, `modifiedBy`, `exportDate`, `exportedBy` (`DROP_KEYS`). No blanket word such as `origin`.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| R2   | A tenant-specific leaf is removed from `default` and its path goes to `keep`: a host (`forgeblocks.com`, `.id.forgerock.io`, `pingone.*`), an e-mail address, a UUID that is not a platform constant (`--platform-ids`), an IPv4 address, a certificate. A scalar element of an array takes the whole array with it, so the others keep their positions.                                                                                                                                                                                                                                                                                                                                |
| R3   | A key that looks like a secret (`password`, `secret`, `passphrase`, `privateKey`, `sharedKey`, `signingKey`, `encryptionKey`, `jwk`, `token`, `credential`, `apiKey`, `pwd`, `pem`, a key that is just `key`; any case, with or without `_`, `-` and `.`; also the `value` next to a `name` that is one of them) must hold only a reference without a default (`&{esv.name}`, `${NAME}`), a boolean, null or an empty string, at every depth below it. A placeholder with a default (`&{esv.name\|text}`) is not a reference, because the default is in the clear. Anything else fails the run (exit 3), unless the allow-list names that exact value. It is checked by the scan of R8. |
| R4   | In a realm-scoped object the realm names (`alpha`, `bravo`) become `{realm}` in keys and values, but only when the realms are equal afterwards, so that no realm name is left in a shared row. Otherwise there is one row per realm, with the names as they are (`settings/<type>.<realm>.json`).                                                                                                                                                                                                                                                                                                                                                                                       |
| R5   | Take 1 and take 2 must be equal. A leaf that differs and is named in `--volatile` is dropped and listed (path only). Any other difference, or an object that only one take holds, is exit 4 and no row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| R6   | With `--other`, every leaf that differs from the second tenant is listed in the report (paths only), including the ones that R2 removes. It never changes a row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R7   | One stable form: keys sorted at every depth, two spaces, a final newline, one sha256 per file in the report (`files`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R8   | The rows are read by the same scan as `baseline-leakscan` before anything is written; one finding is exit 3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

A row is `{ "type", "scope", "default", "keep" }` (and `"realm"` in a per-realm row). A JWT, a private key, a certificate that is not removable and a denylist string are never removed: they stop the run, because they should not be in a settings object at all.

Optional files (all JSON):

- `--volatile`: `[ { "type": "audit", "path": "a.b.0.c" } ]`. A path is dot separated (`\.` for a dot in a key); `*` stands for one key. Names a field that differs between takes for a reason that is not a change (a timestamp, a counter).
- `--keep`: `{ "<type>": [ "path", ... ] }`. Parts that belong to the customer: removed from `default`, listed in `keep`.
- `--allow`: more platform fields, see below.
- `--platform-ids`: `[ "<uuid>", ... ]`, UUIDs that are platform constants.

## The allow-list of platform fields

Some platform fields look like a secret or like tenant data and are none: the name of the attribute under a key called `...password...`, the address of the internal introspection endpoint under a key called `...token...`, the placeholder that the platform ships for the SMTP user, with its stock default address. `PLATFORM_FIELD_ALLOW` in `baseline-leakscan.mjs` lists them as data: the settings type, the key path below `default` (`*` stands for one key), the rules it exempts, the value it must hold and the reason. The value is either `exact`, the strings that the platform ships (each of them is in the repository's own public export fixtures), or a `value` shape (`number`, `placeholder`, `identifier`, `attribute-name`, `cluster-url`) for a file of your own. An entry exempts the field only while the value is that one, and only for `HOST`, `EMAIL`, `UUID`, `IPV4`, `BLOB` and `SECRET-KEY`: `JWT`, `PEM`, `CERT` and `DENY` can never be exempted. The built-in entries are the SMTP user placeholder (`email-provider`, `auth.username`), the introspection address and the stock client secret reference (`idm-authentication`, `rsFilter`), the attribute and storage scheme names and the length limits of the password policy, and the hidden field names of the audit log. A value that is not exactly the platform's stops the run with the path; add what you have read and judged with `--allow` (the same fields, `path` as `a.b.c`, one of `exact` or `value`, a reason). The scan and the redaction print which entries they used.

## `baseline-leakscan`

Scans every file below `--in` and fails on one finding. The denylist file (`--deny`) holds one string per line (blank lines and lines that start with `#` are ignored, at least four characters per string, matched case-insensitively): the names of the tenants, hosts, service accounts, cookie names, realm UUIDs. It lives in a private place, never in a repository. A file that holds no string is refused (exit 2). `--patterns-only` runs without a denylist and says so; it cannot be combined with `--deny`, and is for places where no private file can exist.

| Rule          | Finds                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT`         | `eyJ` followed by base64url text                                                                                                                                     |
| `PEM`         | a `-----BEGIN ...-----` block that is not a certificate                                                                                                              |
| `CERT`        | a certificate block                                                                                                                                                  |
| `DENY`        | a string of the denylist, in a value, a key or a file name                                                                                                           |
| `HOST`        | `forgeblocks.com`, `.id.forgerock.io`, `pingone.<tld>`                                                                                                               |
| `EMAIL`       | an e-mail address                                                                                                                                                    |
| `UUID`        | a UUID that is not in `platformIds` of a `manifest.json` in the folder, or in `--platform-ids`                                                                       |
| `IPV4`        | an IPv4 address (not `0.0.0.0` and `127.0.0.1`)                                                                                                                      |
| `BLOB`        | a whole string (white space left out) that is 32 or more hex digits, or 40 or more base64 characters of mixed case with digits: a key or a secret that has no header |
| `SECRET-KEY`  | R3, in the JSON files below a folder named `settings` (`--settings-dir` changes the name)                                                                            |
| `UNPARSEABLE` | a `.json` file that does not parse                                                                                                                                   |
| `NOT-TEXT`    | a file that is not UTF-8 text                                                                                                                                        |

JSON files are read as data (keys and leaves); other files line by line. R3 only applies to the JSON files below a folder named `settings`; when there is none the run says `NOTE SECRET-KEY not applied` and you should check that you pointed `--in` at the right folder. The output is `LEAK <rule> <file> <json path | line N>` per finding (at most 200 lines, then a count), the notes about allow-list entries that were used, and a summary line.

## `baseline-classify`

Compares the lists of take 1 and take 2 of a fresh tenant with those of a development tenant, per type and scope (`global` and each realm of `--realms`):

| Class            | Meaning                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `FRESH-STABLE`   | in both takes of the fresh tenant: a baseline key, unless it is `SETUP-CREATED`              |
| `FRESH-AND-DEV`  | `FRESH-STABLE` and also on the development tenant: the key is portable                       |
| `FRESH-ONLY`     | `FRESH-STABLE` and not on the development tenant                                             |
| `SETUP-CREATED`  | `FRESH-STABLE` and named in `--setup` (made by creating the account that reads the tenant)   |
| `DEV-ONLY`       | on the development tenant only: the customer's, or a default of an older platform generation |
| `FRESH-UNSTABLE` | in one take of the fresh tenant only: not a baseline key, look at it                         |

Two objects are the same when their ids are equal, or when their names are equal although their ids differ. A type where the second case happens (a theme gets a new id on each tenant) is keyed by name, any other type by id. `--setup` is a JSON list of `{ "type"?: "...", "key": "<id or name>" }` (or plain strings). `classification.json` holds names and ids and is private. `counts.md` holds type names and numbers only.

## What the scan does not catch

The patterns are the list above and nothing else. A secret that is plain text under a key that does not look like one, a host that is not on the list (`mycorp.example.org`, `*.pingidentity.cloud`), an IPv6 address, a base64 value shorter than 40 characters and any name of a tenant are found only by the denylist, which is why it is required and why it must be complete.

## Refreshing a baseline

1. Read the tenant twice, the second time at least half an hour after the first, with read-only commands (`config export`, `config pull`). Keep the trees private.
2. `baseline-extract` each take.
3. `baseline-redact` the takes with the private denylist. Read the report: what is `kept`, `volatile`, `unstable`, different on the other tenant, which allow-list entries were used, and the `NOTE` lines about a `--keep` or `--volatile` entry that matched nothing (a typo leaves a customer's value inside `default`).
4. `baseline-leakscan` the rows with the denylist.
5. `baseline-classify` the lists for the keys of the lists.
6. Commit only the files below `settings/` and the lists, with the date of the read. The report of redact stays private: it holds key paths, and with `--other` the paths of the second tenant.

Secrets are never exported in the clear and none are committed ([secrets are never exported in the clear](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md)); these tools are one of the ways that rule is kept for this data.
