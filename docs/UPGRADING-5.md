# Upgrading from Frodo CLI 4.x to 5.0.0

A short guide to what 5.0.0 changes for 4.x users, one entry per change. The full text, with every detail, is in [MIGRATION.md](https://github.com/rockcarver/frodo-cli/blob/main/MIGRATION.md) (GitHub shows it as raw text because of its size).

## Before you upgrade

For scripts and pipelines check first: add `-y` where a command asks; handle the exit codes; add `--show-secrets` where a script reads a token; give values for the variables that pulls now write; and keep the key (`FRODO_EXPORT_KEY` or the master key) with export files. After installing, pull your configuration trees again, export again anything that a 5.0.0 prerelease encrypted, and do not import a 5.0.0 export with a 4.x version.

## Platform, installation and environment

### The npm package needs Node.js 26

- **What changed**: 4.x needed Node.js 20 or later. The package (and a build from source) now needs Node.js 26. The release binaries embed it and need none.
- **What to do**: Upgrade Node.js, or install a release binary.

### Published builds cannot record or replay HTTP traffic

- **What changed**: The npm package, the Docker image and the binaries no longer hold the recorder. With `FRODO_MOCK` set, every request is refused.
- **What to do**: Unset `FRODO_MOCK`. To keep recording, install `@pollyjs/core@6`, `@pollyjs/adapter-node-http@6` and `@pollyjs/persister-fs@6` beside the npm package, or use a clone.

### Proxy auto-config scripts are not supported

- **What changed**: A `pac+...` value in the proxy variables no longer runs a script to choose the proxy.
- **What to do**: Put the proxy server's own address in `HTTPS_PROXY`/`HTTP_PROXY`, and the exceptions in `NO_PROXY`.

### The proxy settings of npm are ignored

- **What changed**: `npm_config_proxy`, `npm_config_https_proxy`, `npm_config_no_proxy` and the like are no longer read.
- **What to do**: Set `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`.

### The npm package runs in one process

- **What changed**: A signal now ends `frodo` with the signal's status (for example 143), no longer 0. A stopped MCP server or `log tail` exits 0.
- **What to do**: Check wrappers that read the exit status after a signal. Stop an MCP server with `frodo mcp server stop`, not `pkill -f app.cjs`.

### The npm package keeps a compile cache

- **What changed**: Node's compile cache lives in `~/.frodo/compile-cache`.
- **What to do**: Nothing. You can delete the folder, or set `FRODO_NO_COMPILE_CACHE=1`.

## Commands, arguments, prompts and exit codes

### A command that would ask is refused without a terminal

- **What changed**: Without a terminal, or with `--no-prompt`/`FRODO_NO_PROMPT`, commands such as `esv apply`, `login setup`, `feature install` and schema changes no longer wait or take a piped `y`; they exit 1.
- **What to do**: Add `-y, --yes` to unattended runs. For a user with a second factor, use a service account.

### Exit codes follow one rule

- **What changed**: 0 done, 1 not done (failed, refused, or you said no), 2 could not check everything, 130 interrupted.
- **What to do**: Handle exit code 1 where a script relied on 0 after a "no", a cancel or a delete that did not happen.

### Extra arguments are refused

- **What changed**: An argument that a command does not take now ends the command with exit code 1 instead of a warning.
- **What to do**: Remove the extra argument.

### Options that cannot be combined are refused

- **What changed**: Command lines that silently ignored one of two options now fail.
- **What to do**: Drop the option that had no effect.

### More ignored option combinations are rejected

- **What changed**: Options that the help called "Ignored with ..." are now mutually exclusive, for example `-i` with `-a`.
- **What to do**: Drop the ignored option. `frodo <command> -h` shows `Cannot be used with ...`.

### Options that need a value say so

- **What changed**: An option such as `--scope` or `--alias` given without a value used `true`. It now fails.
- **What to do**: Give the value.

### Secret options without a value are asked for

- **What changed**: `--log-api-secret`, `--client-secret` and `get-access-token -s` without a value are prompted or read from stdin, and fail if neither works.
- **What to do**: In scripts, give the value or pipe it in.

### RFC7523 commands require their inputs

- **What changed**: `--iss` and `--client-id` are required where the commands cannot work without them; nothing random or empty is made up.
- **What to do**: Give the options.

### Commands that cannot tell what to act on fail early

- **What changed**: A command line that does not say what to delete, export or create is rejected before it connects.
- **What to do**: Name the object, or use `-a`.

### `-d` is the dry run on the import commands

- **What changed**: `-d` no longer means `--default`: on `config import` it is the dry run, and `script import` and `server import` refuse it.
- **What to do**: Write `--default`.

### `-f` no longer means `--force`

- **What changed**: On `iga workflow delete` and `idm schema object delete`, `-f` is not `--force` any more.
- **What to do**: Write `--force`.

### Command aliases were removed

- **What changed**: `direct-configuration-control` (use `dcc`), `logs` (`log`), `connection` and `connections` (`conn`), `policyset` (`authz set`), `details` (`realm describe`), `ig` (`agent gateway`).
- **What to do**: Use the full names.

### `esv secret version delete` lost `-a`

- **What changed**: The option never did anything. A new command, `esv secret version prune`, removes old versions.
- **What to do**: Drop `-a`; use `prune`.

### Three unused options were removed

- **What changed**: `-l` of `esv secret version list` and `--no-deep` of `esv variable delete` and `oauth client delete` are now unknown options.
- **What to do**: Drop them.

### The `show` commands of settings are now `describe`

- **What changed**: `settings theme show`, `settings airgap show` and `settings update-check show` are called `describe`. `show` still works and prints a notice on stderr.
- **What to do**: Write `describe`.

### `agent ai` is deprecated

- **What changed**: AI agents have their own group, `frodo aiagent`. The old commands work through 5.x.
- **What to do**: Use `frodo aiagent`. Save saved defaults again for the new commands.

### Deleting everything of a kind asks first

- **What changed**: `-a`/`--all` deletes show what they would delete and ask. Without a terminal they are refused.
- **What to do**: Add `-y` to scripts; look first with `-d`.

### `journey prune` asks first

- **What changed**: It now takes `-y` and `-d`, and is refused without a terminal unless one of them is given.
- **What to do**: Add `-y`; `-d` shows the plan.

### Every delete of many has a dry run

- **What changed**: `-d` is the short form of `--dry-run` on all of them.
- **What to do**: Nothing.

### Some results moved to stdout

- **What changed**: `realm add-custom-domain`, `remove-custom-domain` and `admin create-oauth2-client-with-admin-privileges` print their table, client secret included, on stdout.
- **What to do**: Read stdout, and protect logs that now receive the secret.

### Some options have new names

- **What changed**: The old names still work.
- **What to do**: Nothing.

### A missing id is reported before the login

- **What changed**: `describe` and `delete` commands that need an id fail before they connect.
- **What to do**: Nothing, unless a script reads the error text.

### A realm typed with slashes is the realm

- **What changed**: `/alpha` and `alpha/` mean `alpha`.
- **What to do**: Push again any theme that an earlier push stored under `/alpha`.

## Secrets, credentials and sign-in

### `frodo info` hides the tokens

- **What changed**: The session token and bearer token are printed only with `--show-secrets`, also in `--json`.
- **What to do**: Add `--show-secrets` to scripts that read a token. Without it `jq -r .bearerToken` prints `null` and exits 0.

### Upper environment credentials and the master key

- **What changed**: For a Cloud tenant that is UAT, staging, production or cannot be determined, the password, service account key and log API keys are not saved while the master key is a file on this computer.
- **What to do**: Use `frodo login --browser --save`, give `FRODO_MASTER_KEY` or a key file in memory, or add `--allow-local-master-key` once.

### Exports encrypt secrets

- **What changed**: `export` commands write secrets as encrypted entries. They need the same `FRODO_EXPORT_KEY` or master key to import.
- **What to do**: Move the key with the files. A script that reads a secret out of an export now finds the entry. Do not import such a file with an older frodo.

### `config pull` writes variables in place of secrets

- **What changed**: Where an object holds a secret, the file holds `${NAME}`.
- **What to do**: Give each variable to the push with `-E`, `--env-file` or the environment. A push fails an object whose variable has no value.

### `config pull raw` writes variables too

- **What changed**: Secrets come out as `${RAW_...}`.
- **What to do**: Give them to `config push raw`. Pull again (and replace shared secrets) where an older file holds the value.

### The pulls treat more names as secrets

- **What changed**: Members such as `proxyPassword`, `passphrase`, `credentials` or `secretAccessKey` are not written in the clear.
- **What to do**: After the next pull, create the ESVs or set the variables that the files name.

### A push never takes Frodo's own credential variables

- **What changed**: `${NAME}` is not filled from `FRODO_PASSWORD`, `FRODO_SA_JWK`, `FRODO_MASTER_KEY` and the others.
- **What to do**: Pass the value under another name, or with `-E NAME=value`.

### A push never takes CI, cloud or registry credentials

- **What changed**: `${NAME}` is not filled from the environment for names such as `GITHUB_TOKEN`, `NPM_TOKEN` or `AWS_SECRET_ACCESS_KEY`.
- **What to do**: Pass it with `-E` or `--env-file`, or rename the placeholder.

### Frodo names the environment variables it used

- **What changed**: A command that took values from the environment lists the names on stderr.
- **What to do**: Nothing, unless a script fails on any stderr line.

### A host with a user name or password is refused

- **What changed**: `https://user:password@host/am` is rejected.
- **What to do**: Give the host alone, and the credentials as arguments or a connection profile.

### Profiles no longer save environment values by themselves

- **What changed**: A command that saves a profile on its own no longer writes values that only environment variables gave.
- **What to do**: Save them with `conn save`, `conn set` or `login --save`. Check `frodo conn describe <host>`.

### Header overrides from the environment are not saved

- **What changed**: Header overrides set by environment variables are no longer written into profiles; `'{}'` removes saved ones.
- **What to do**: Check `frodo conn describe`, and remove unwanted headers with `conn set --configuration-header-overrides '{}'`.

### Saved header overrides are encrypted

- **What changed**: Profiles store them with the master key. Older versions do not read them.
- **What to do**: Nothing. For an older version, set the override variables.

### No fallback from service account to user with prompting off

- **What changed**: With `--no-prompt` or `FRODO_NO_PROMPT` a command that lacks a permission fails instead of logging in as the user.
- **What to do**: Grant the permission, or use `--credential user`.

### A chosen sign-in is the only one

- **What changed**: `--credential`, `--force-login-as-user`, a browser sign-in or a saved preference are no longer exchanged for another credential. A saved preference beats a service account from the environment.
- **What to do**: Where a job needs the service account, use `--credential svcacct`.

### Secrets and write options are never saved as defaults

- **What changed**: Options such as `--passphrase`, `--value`, `--prune`, `--repair`, `--show-secrets` or `--no-validate` are not saved.
- **What to do**: Give them on the command line. Clear old entries with `frodo settings defaults --clear "<command>"`.

### Saved `-y`, `--force` and `-I` defaults are ignored

- **What changed**: They made later runs skip the question.
- **What to do**: Give the option on the command line.

### Saved unsafe defaults are ignored

- **What changed**: `-k`/`--insecure`, `--allow-insecure`, `--allow-failures`, `--allow-unauthenticated`, `--llt`, `--clean` and `--deep` are never applied from a saved default.
- **What to do**: Give the option on the command line.

### `login setup` writes more

- **What changed**: On ForgeOps and classic it sets more on the client and can add a class to the script allow list, a server-wide setting.
- **What to do**: Run it again and read the plan before approving.

### A redirect to another server takes no credential along

- **What changed**: Reads are followed without credentials; writes and sign-ins are refused.
- **What to do**: Name the host that the requests end up at.

### Files with secrets are readable by their owner only

- **What changed**: Exports and saved keys with secrets have mode 0600.
- **What to do**: Change the mode where a job reads them as another user.

### Control characters in tenant values are escaped

- **What changed**: On a terminal they show as `\u001b` and the like.
- **What to do**: Nothing, unless a script matches them.

### `--debug` output masks credentials

- **What changed**: They read `<redacted>`.
- **What to do**: Nothing, unless a script reads a value from the debug output.

### Error output masks secrets

- **What changed**: The lines of a failed request show `<redacted>` for secret members.
- **What to do**: Nothing, unless a script reads such a value.

### `--curlirize` redacts more

- **What changed**: More secret values read `<redacted>` in curl commands and failed requests.
- **What to do**: Nothing. Use `--curlirize-secrets` when you need the values.

### `--curlirize` redacts the `authId`

- **What changed**: A login's `authId` is printed as `<redacted>`.
- **What to do**: Add `--curlirize-secrets` if you need it.

### The shell masks secrets in its history

- **What changed**: Recognized secrets are kept as `<redacted>` in `frodo shell` history.
- **What to do**: Delete older history files if you ever typed a secret into the shell.

### `conn describe` hides IDM user information

- **What changed**: The IDM host is printed without user name and password.
- **What to do**: Add `--show-secrets` if you need them.

## MCP server (experimental)

### MCP over HTTP needs a bearer token

- **What changed**: Also on loopback. Without `--mcp-auth-token` the server creates one in `McpServerToken` in the Frodo config folder.
- **What to do**: Send `Authorization: Bearer <token>`, or start with `--allow-unauthenticated`.

### An external identity provider must use https

- **What changed**: Its issuer must match the discovery document exactly; plain http only works on this computer.
- **What to do**: Give the issuer as the discovery document writes it (Entra ID: with the tenant id).

### MCP results mask secrets

- **What changed**: Secrets read `<frodo:masked>`. A write that carries the mask keeps the stored value.
- **What to do**: Start with `--show-secrets` only if a client needs values.

### `mcp server start` uses the credential you ask for

- **What changed**: `--force-login-as-user`, `--credential` and their variables now apply to the server.
- **What to do**: Remove them from a server that should act as the service account.

### The server never logs in as the user by itself

- **What changed**: A tool call that needs a permission the service account lacks fails; no code is asked while serving.
- **What to do**: Grant the permission, or start the server with `--credential user`.

### The OAuth proxy checks who asks

- **What changed**: It does not redirect to addresses taken from the request, and refuses other host names.
- **What to do**: Add other server names to `--allowed-hosts`.

### MCP catalog entries are called capabilities

- **What changed**: `frodo_find_skills` and `frodo_describe_skill` are renamed, as are `skillId` and the result keys.
- **What to do**: Update client configurations, permission rules and saved prompts.

### MCP tool result text is scrubbed

- **What changed**: Values the connection holds are replaced by `<redacted>`.
- **What to do**: Nothing.

### MCP lists say whether they are complete

- **What changed**: List and search results have `truncated`, `returned` and `total`.
- **What to do**: Check clients that parse results or match the old warning sentence.

### `frodo_discover` names the server

- **What changed**: It returns the server version, the service policy and the auth mode.
- **What to do**: Nothing.

### A call that names another realm keeps the server's credential

- **What changed**: It no longer picks the first credential of the profile.
- **What to do**: Check the permissions of the account that the server logs in with.

## Deletes and destructive operations

### A push or import asks before it deletes list entries

- **What changed**: Lists written as a whole (managed object types, `sync`, themes and others) delete what the data lacks; frodo now asks.
- **What to do**: Look with `-d`, then add `-y` in pipelines.

### `--clean` asks first

- **What changed**: `config import` and `service import` with `--clean` ask before deleting.
- **What to do**: Add `-y` to scripts.

### A delete by id is exact

- **What changed**: Ids with `?`, `;` or, for most types, `/` are refused and nothing is sent.
- **What to do**: Remove such objects another way.

### `journey delete -a` skips odd ids

- **What changed**: A journey id with `?` or `;` is reported as failed and not sent.
- **What to do**: Remove it another way.

### `app delete -n` refuses an unsafe id

- **What changed**: An application id that is not a plain name is not deleted.
- **What to do**: Remove it another way.

### A delete by typed id or name needs an exact match

- **What changed**: Case and wildcards no longer match other objects.
- **What to do**: Type the id or name exactly.

### Selectors must be plain names

- **What changed**: Outside `config pull`, `push`, `promote` and `migrate`, ids (`-i`, `--...-id`) with `/`, `\`, `?`, `#`, `%`, `;` or `..` are refused (some IDM, mapping, service and feature ids may hold `/`). Names are refused only when blank or with control characters.
- **What to do**: Pass the plain id that the tenant lists. There is no override.

### `authz set delete -a` keeps a set with policies left

- **What changed**: A set whose policies could not be deleted is not deleted.
- **What to do**: Run it again once the policies can be deleted.

### `authz set delete` says it deletes the policies

- **What changed**: The help and question name them. The behavior is the same.
- **What to do**: Nothing, unless a script matches the text.

### Delete-all keeps Identity Governance objects

- **What changed**: Endpoints, schedules and email templates that IGA provides survive a delete of all.
- **What to do**: Delete them by name if you mean to.

### `connector server delete -i` uses the library

- **What changed**: Some failure messages differ.
- **What to do**: Nothing.

### Whole-type deletes keep built-in IDM configuration

- **What changed**: In `frodo shell` and MCP, deletes of a whole type leave the built-in entries.
- **What to do**: Nothing.

### `service delete` acts on one realm

- **What changed**: It has a dry run, deletes in the connection's realm only, and `-a` keeps `DataStoreService`.
- **What to do**: Run it for each realm you mean.

### `connector delete` checks references

- **What changed**: It takes `-d` and `--force` and refuses a connector that something still names.
- **What to do**: Remove the references first, or use `--force`.

### `mapping delete` checks references

- **What changed**: It takes `-d` and `--force`; the id must be `sync/<name>` or `mapping/<name>`.
- **What to do**: Remove the references first, or use `--force`.

### `journey delete` checks references

- **What changed**: It acts in one realm and refuses a journey that is still named; `-a` also removes orphaned nodes.
- **What to do**: Remove the references first, or use `--force`.

### `app delete` is more careful

- **What changed**: It acts in one realm, refuses an application with an active connector, keeps shared objects and no longer cleans up Identity Governance objects.
- **What to do**: Disable the connector first, and clean up IGA objects yourself.

## Export, import and agents

### `agent` commands no longer see software publishers

- **What changed**: `agent list`, `describe`, `export` and `delete` leave them out.
- **What to do**: Use `oauth publisher` and `config pull` or `push oauth-software-publishers`; read `softwarePublisher` in full exports.

### `agent` commands no longer see AI agents

- **What changed**: `frodo agent` leaves them to `frodo aiagent`, and `config pull` and `push agents` and `oauth2-agents` skip them.
- **What to do**: Use `aiagent`, read `aiAgent` in full exports, and also run `config pull aiagents` and `config push aiagents`.

### `agent` commands leave out JWT issuers and CIMD profiles

- **What changed**: `TrustedJwtIssuer` and `CIMDProfile` have their own commands.
- **What to do**: Use `oauth issuer` and `oauth cimd`.

### Full exports store issuers and CIMD profiles once

- **What changed**: Issuers are only under `trustedJwtIssuer`, profiles under `cimdProfile`.
- **What to do**: Update tools that read the export file.

### Built-in internal roles are not listed or exported

- **What changed**: The seven roles such as `openidm-admin` and `openidm-authorized` are left out.
- **What to do**: Nothing, unless a script reads them.

### A refused secret mapping fails `config import`

- **What changed**: The import reports it and exits 1.
- **What to do**: Fix the mapping, or use `--allow-failures`.

### Export and import stay inside their folder

- **What changed**: Exports write only inside their folder; a `file://` reference is read only from the folder of the file that holds it.
- **What to do**: Move shared files next to the file that refers to them.

### Journey imports validate references

- **What changed**: Journey imports, full imports and config journey pushes stop on broken references.
- **What to do**: Fix the journey, or pass `--no-validate`.

### `idm import` needs the `idm` wrapper

- **What changed**: A file without the wrapper is refused.
- **What to do**: Use `--raw` for unwrapped files.

### `aiagent import -f` imports the first agent only

- **What changed**: It used to import every agent in the file.
- **What to do**: Use `-a` to import all.

### `app import -f` and `role import -f` import the first item only

- **What changed**: They used to import everything in the file.
- **What to do**: Use `-a` to import all.

### `log tail` retries and can exit 1

- **What changed**: Failed polls are retried; after 5 failures in a row it exits 1 instead of ending with 0.
- **What to do**: Handle the exit code, or use `--keep-trying`.

### Three more properties count as modified

- **What changed**: `lastUpdated`, `updatedBy` and `updatedByFullName` are left out of exports and pulls.
- **What to do**: Add `-M` to keep them.

### `--allow-failures` does not forgive a named object

- **What changed**: A pull, import or push of one named object exits 1 when anything of it fails.
- **What to do**: Handle the failure.

### `oauth issuer import` fails a dropped attribute

- **What changed**: An issuer stored without an attribute the server refused is a failure.
- **What to do**: Remove the attribute, or use `--allow-failures` with `-a` or `-A`.

### An OAuth2 client is not written without its secret

- **What changed**: A client the server refuses is no longer sent again without `userpassword`.
- **What to do**: Provide the secret.

### A service entry is written with `enabled`

- **What changed**: Imports and pushes send the top-level `enabled` as the file holds it.
- **What to do**: Remove it from export files where you do not want to send it.

### Profiles record no IGA only when known

- **What changed**: `isIGA: false` is no longer written when nobody asked.
- **What to do**: Nothing.

### An unknown Identity Governance status keeps IGA items

- **What changed**: When a login cannot tell, what IGA provides is kept.
- **What to do**: Set `FRODO_IGA=false` if the environment has no Identity Governance.

## Health checks and exit codes of single commands

### A write that is not confirmed fails

- **What changed**: A write answered with a body the API does not send (such as a proxy's sign-in page), or an empty answer to a `PUT` to AM or IDM, is an error.
- **What to do**: Nothing, unless a proxy answers writes itself: let the server's answers through.

### `authn export` and `authn import` exit 1 on failure

- **What changed**: They used to exit 0.
- **What to do**: Handle the exit code.

### `agent describe` exits 1 when the agent is missing

- **What changed**: Also for gateway, java, web and AI agents.
- **What to do**: Treat 1 as "not found".

### `realm describe` exits 1 when there is nothing to describe

- **What changed**: `log key describe` also describes now.
- **What to do**: Treat 1 as "not found".

### `conn save` fails on an unusable service account key

- **What changed**: It exits 1 and saves nothing.
- **What to do**: Fix the key file, or save without `--sa-id` and add the account later.

### `feature install -i aiagent` can refuse

- **What changed**: It refuses when the feature definitions in the tenant differ from the original.
- **What to do**: Run `frodo feature validate -i aiagent --repair --backup-dir <dir>` first.

### `feature validate -i aiagent` exits 1 on problems

- **What changed**: It prints a diagnosis and fails when AI agents do not work.
- **What to do**: Handle the exit code.

### `config export` reports unreadable script types

- **What changed**: A script type that cannot be read is a failed item (exit 1).
- **What to do**: Fix it, or add `--allow-failures`.

### Multi-step commands fail if any step failed

- **What changed**: `config pull all` and `pull all-static` run every step, then exit 1 with a summary.
- **What to do**: Add `--allow-failures` if a job must continue.

### `journey validate` output changed

- **What changed**: Findings print as each journey is checked, with progress and a summary.
- **What to do**: Check scripts that read the output.

### `frodo feature` covers two kinds of features

- **What changed**: It lists IDM and environment features; `feature list` prints sorted ids only.
- **What to do**: Add `--source idm` for the old scope, or read `--json`.

## CI/CD: the former config-manager commands

### `config-manager` is now `frodo config`

- **What changed**: The old name still works.
- **What to do**: Use `frodo config` when convenient.

### Some config commands have new names

- **What changed**: The old names work and print a notice on stderr.
- **What to do**: Use the new names.

### `oauth2-agents` is split

- **What changed**: `pull` and `push oauth2-agents` are now `oauth-clients` and `agents`; the old name is deprecated.
- **What to do**: Use the two new commands.

### `dcc session` checks whether DCC applies

- **What changed**: `init`, `apply` and `abort` exit 1 where Direct Configuration Control does not apply.
- **What to do**: Leave these steps out for such tenants, or check `dcc session state --json`.

### `dcc session` judges by status

- **What changed**: It exits 1 when the tenant did not do what was asked.
- **What to do**: Check `--json` consumers and scripts that read the sentences.

### `dcc session` waits with a time limit

- **What changed**: With `-w, --wait`, `init`, `apply` and `abort` stop after 45 minutes, and every session status is known.
- **What to do**: Pass `--timeout` with `--wait` for longer waits, and read `--json` rather than matching text.

### `config pull all` pulls agents and clients as two steps

- **What changed**: The step `oauth2-agents` is now `agents` and `oauth-clients`.
- **What to do**: Update scripts that read step names.

### A realm limits what `config push` and `pull` write

- **What changed**: A realm argument or `FRODO_REALM` used to be ignored.
- **What to do**: To cover every realm, leave the realm out and unset `FRODO_REALM`.

### `frodo promote` is removed

- **What changed**: It never ran a platform promotion.
- **What to do**: Replace it with `frodo config import -A -D <dir>` or the `config push` commands, and delete removed objects with the `delete -i` command of each group; there is no automatic delete. `frodo config promote` is only the platform's own promotion.

### The `test` commands were removed

- **What changed**: `config-manager pull test`, `push test` and `delete test` are gone.
- **What to do**: Use `frodo conn test`.

### The `direct-control` commands were removed

- **What changed**: `config-manager push direct-control-*` are gone.
- **What to do**: Use `frodo dcc session`.

### `push secrets --prune` asks first

- **What changed**: The short form `-p` is gone.
- **What to do**: Write `--prune`, and add `-y` in scripts.

### Short option letters changed

- **What changed**: One rule for `config-manager` letters; several were removed or changed.
- **What to do**: Use the long forms. Split clusters such as `-cD` into `--clean -D`.

### The config file of a pull is `--config-file`

- **What changed**: `-f` no longer works for it.
- **What to do**: Write `--config-file`.

### Some pulls need no config file

- **What changed**: `pull saml`, `authz-policies` and `oauth2-agents` pull everything without one.
- **What to do**: Nothing.

### Journey pulls and pushes include dependencies

- **What changed**: `--pull-dependencies` and `--push-dependencies` are gone.
- **What to do**: Drop `--pull-dependencies` and `--push-dependencies`. Add `--no-deps` only where you passed neither and want the old scope.

### Selectors are `-i` and `-n`

- **What changed**: `-i, --<type>-id` and `-n, --<type>-name`; `--name` still works.
- **What to do**: Nothing.

### Pulls write only inside the config folder

- **What changed**: Names from the tenant cannot lead a pull out of it.
- **What to do**: Nothing.

### `oauth2-agents` leaves some kinds to their own commands

- **What changed**: CIMD profiles, trusted JWT issuers and software publishers are not in it.
- **What to do**: Run their commands too, or use `pull all`.

### Agent files are written without a wrapper

- **What changed**: No more `{ inherited, value }`; unset properties are left out.
- **What to do**: Update tools that read the files.

### A pull writes no private key sets

- **What changed**: A `jwkSet` with a private or secret key becomes `${APP_<REALM>_<ID>_JWKSET}`.
- **What to do**: Give the variable, the key set as JSON text, when you push.

### Application clients hold no private key set

- **What changed**: It becomes `${APP_<REALM>_<CLIENT ID>_JWKSET}`.
- **What to do**: Give the variable, the key set as JSON text, when you push.

### Several `config` commands changed their plain form

- **What changed**: `pull all` needs no `-C`; missing files are reported plainly; `push apps` fails without a `realms` folder; `push restart` asks first.
- **What to do**: Add `-y` to `push restart`.

### `push all-static` asks before replacing `sync`

- **What changed**: The `connector-mappings` step deletes mappings the folder lacks.
- **What to do**: Preview with `-d`. Add `-y` only when you mean it: it also agrees to deleting what the folder lacks from managed object types, security questions, terms and conditions, connector servers and organization privileges.

### A push fails on a broken symbolic link

- **What changed**: A link that leads nowhere or loops is a failed item.
- **What to do**: Copy the file into the tree.

## CI/CD: files and placeholders

### A SAML provider secret is a variable

- **What changed**: AM substitutes no ESV reference in a SAML provider, so pulls write a variable.
- **What to do**: Pull again, or write the variable, and give its value at push.

### A secret label can supply a secret

- **What changed**: Then no variable is written for it.
- **What to do**: Map the labels in every target realm before pushing.

### OAuth2 client secrets are variables named after the client

- **What changed**: The library writes the client files now.
- **What to do**: After the next pull, give the values under the new names, and add `userpassword` to confidential clients that lack it.

### IGA workflow files include request forms

- **What changed**: `iga workflow export` and `import` carry the forms of request types.
- **What to do**: Import with `--no-deps` to keep the target's forms.

### Unreadable key sets are left out

- **What changed**: A `jwkSet` that cannot be read becomes a variable.
- **What to do**: Supply it at push.

### Data fixes for `push saml -i`, `service export`, `connector delete`

- **What changed**: `push saml -i` pushes only the circles of trust that name the provider.
- **What to do**: Omit `-i` to push every circle of trust.

### Legacy mappings and escaped placeholders

- **What changed**: Legacy mappings are written without derived fields, and escaped placeholders follow one rule.
- **What to do**: Quote a placeholder whose value is not one JSON value, and write `\\` to keep a backslash.

### `pull endpoints` leaves out IGA endpoints

- **What changed**: Endpoints of Identity Governance are not written.
- **What to do**: Delete old folders of them if you do not want them pushed.

### `pull all` on ForgeOps pulls IDM authentication

- **What changed**: One step more; a clear secret in it fails the run.
- **What to do**: Move such a secret to an ESV.

### `pull all` on classic runs in a new order

- **What changed**: The files are the same.
- **What to do**: Nothing.

### IDM placeholders are filled once

- **What changed**: `\${NAME}` is not filled.
- **What to do**: Write `${NAME}` where it must be filled.

### Application files are written by the library

- **What changed**: `pull apps`, `push apps` and `migrate apps` differ in the variables and ESVs the files name.
- **What to do**: After the next pull, set the variables, create the ESVs, and rename misspelled folders.

### A placeholder without quotes is one JSON value

- **What changed**: A file that breaks the rule fails that item.
- **What to do**: Put quotes around a placeholder whose value is text.

### `service-objects` runs on the library

- **What changed**: Secrets come from placeholders.
- **What to do**: Give secrets through `overrides` placeholders.

### SAML pull and push run on the library

- **What changed**: A push checks the ESVs a provider refers to, and file contents changed.
- **What to do**: Create the ESVs first, delete old files of long entity ids, and fix files a push refuses.

### `iga-workflows` pull and push run on the library

- **What changed**: Output and text handling of `${` changed.
- **What to do**: Nothing, unless a script matches the output.

### `authz-policies` pull and push run on the library

- **What changed**: Output changed.
- **What to do**: Give values as they are, not escaped by hand; check scripts that match output.

### `push telemetry -i` takes the exporter id

- **What changed**: It no longer takes the file name.
- **What to do**: Pass the `id` that the file holds.

### Telemetry pull and push run on the library

- **What changed**: A pull writes no clear secrets; messages changed.
- **What to do**: Nothing, unless a script matches the output.

### Variables pull and push run on the library

- **What changed**: Output changed (the push prints a count), and `-i` selects by id.
- **What to do**: Check scripts that match the output or select by file name.

### Secrets pull and push run on the library

- **What changed**: Version numbers in the files can differ.
- **What to do**: Pull again and match your values to the new version numbers.

### A value inside a string is filled as string content

- **What changed**: An escaped value is read as escaped.
- **What to do**: Write a backslash that must stay twice (`C:\\temp`).

### Output of several commands changed

- **What changed**: Failure lines of commands that print, write or send differ, and more names are treated as secrets.
- **What to do**: Check scripts that match failure lines; move a clear secret to an ESV.

### Journey pull and push run on the library

- **What changed**: Scripts of every language are written; messages and `--clean` differ.
- **What to do**: Add `*.groovy` where scripts list only `*.js`.

### `pull scripts` writes every language

- **What changed**: Groovy scripts are now pulled too.
- **What to do**: Include `*.groovy` where you list script files.

### Agents and OAuth clients run on the library

- **What changed**: Messages and file handling changed.
- **What to do**: Give files that are copies their own `_id`.

### Managed objects and CORS run on the library

- **What changed**: Messages changed.
- **What to do**: Check scripts that match them.

### Script text naming a missing ESV is refused

- **What changed**: A script or custom node with `&{esv.name}` for an ESV the tenant lacks is not written.
- **What to do**: Create the ESV first, or pass `--allow-unresolved-esv`.

### Config pushes refuse a missing ESV

- **What changed**: A file-set push refuses configuration that names one.
- **What to do**: Create it, or pass `--allow-unresolved-esv`.

### Request paths that leave their route are refused

- **What changed**: `config pull raw --path` and `$` in `frodo shell` refuse `..`, backslashes and similar.
- **What to do**: Use a plain path.

### `config import --all` can count one item fewer

- **What changed**: A read that Cloud refuses is skipped.
- **What to do**: Nothing, unless a script matches the count.

### An escaped `\${` is read back in every file

- **What changed**: A pull's `\${` is pushed as `${`.
- **What to do**: Nothing.

### `kba` runs on the library

- **What changed**: Some messages differ.
- **What to do**: Nothing, unless a script matches the output.

### Access config, audit, email provider and UI config run on the library

- **What changed**: Some messages differ, and misspelled or linked folders are refused.
- **What to do**: Nothing, unless a script matches the output.

### `locales` runs on the library

- **What changed**: Some messages differ, and misspelled folders are refused.
- **What to do**: Nothing, unless a script matches the output.

### Connector servers, IDM authentication and cookie domains run on the library

- **What changed**: Some messages differ, and misspelled or linked folders are refused.
- **What to do**: Nothing, unless a script matches the output.

### `csp` runs on the library

- **What changed**: Some messages differ.
- **What to do**: Nothing, unless a script matches the output.

### `terms-and-conditions` runs on the library

- **What changed**: Some messages differ, and links leaving the folder are not read.
- **What to do**: Nothing, unless a script matches the output.

### `internal-roles` runs on the library

- **What changed**: Some messages differ, and links leaving the folder are not read.
- **What to do**: Nothing, unless a script matches the output.

### Nodes, endpoints and schedules run on the library

- **What changed**: Some messages and link handling differ.
- **What to do**: Nothing, unless a script matches the output.

### Connector, mapping and remote proxy pushes run on the library

- **What changed**: Some messages differ.
- **What to do**: Nothing, unless a script matches the output.

### `pull remote-proxies` runs on the library

- **What changed**: Links and read-only files are replaced, not followed.
- **What to do**: Nothing, unless a script matches the output.

### `themes` runs on the library

- **What changed**: Messages differ.
- **What to do**: Nothing, unless a script matches the output.

### `services` runs on the library

- **What changed**: Two names that give one file name are a failure.
- **What to do**: Give descendants that share an id different ids, then pull again.

### Authentication, password policy and more run on the library

- **What changed**: `authn`, `password-policy`, `org-privileges`, `secretstore-mappings` and `email-templates` refuse duplicate or wrong ids and clear shared secrets.
- **What to do**: Keep one file per id, and use an ESV reference for secrets.

### `scripts` runs on the library

- **What changed**: Duplicate or invalid script files fail.
- **What to do**: Keep one file per id and fix invalid files.

### Named pulls and pushes fail when anything fails

- **What changed**: For `scripts`, `themes` and `services`.
- **What to do**: Handle exit code 1.

### Selectors of nodes, roles and more match id or name

- **What changed**: Also endpoints, schedules, locales and email templates.
- **What to do**: Keep one file per `_id`, and check trees with placeholders in an `_id` or name.

### Selectors of mappings, connectors and more match id or name

- **What changed**: Also org privileges, remote proxies and managed objects.
- **What to do**: Check scripts that read failure text.
