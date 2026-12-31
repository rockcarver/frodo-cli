# Upgrading from Frodo CLI 4.x to 5.0.0

A short guide to what 5.0.0 changes for 4.x users, one entry per change. The entries most likely to affect you come first, then three short topics, then everything else. In examples, `matrix` stands for your host or connection profile. The full text, with every detail, is in [MIGRATION.md](https://github.com/rockcarver/frodo-cli/blob/main/MIGRATION.md) (GitHub shows it as raw text because of its size).

## Before you upgrade

For scripts and pipelines check first: add `-y` where a command asks; handle the exit codes; add `--show-secrets` where a script reads a token; give values for the variables that pulls now write; and keep the key (`FRODO_EXPORT_KEY` or the master key) with export files. After installing, pull your configuration trees again, export again anything that a 5.0.0 prerelease encrypted, and do not import a 5.0.0 export with a 4.x version.

## Most likely to affect you

### The npm package needs Node.js 26

- **What changed**: 4.x needed Node.js 20 or later. The npm package (and a build from source) now needs Node.js 26. The release binaries embed it and need none.
- **What to do**: Upgrade Node.js, or install a release binary.

```console
$ node --version
v22.19.0          # enough for 4.x, too old for the 5.0.0 npm package (v26 or later)
```

### A command that would ask is refused without a terminal

- **What changed**: Without a terminal, or with `--no-prompt`/`FRODO_NO_PROMPT`, commands such as `esv apply`, `login setup`, `feature install` and schema changes no longer wait or take a piped `y`; they exit 1.
- **What to do**: Add `-y, --yes` to unattended runs. For a user with a second factor, use a service account.

```console
$ frodo esv apply matrix       # 4.x: asked, also in a pipeline
$ frodo esv apply -y matrix    # 5.0.0: without -y it exits 1 where nobody can answer
```

### Exit codes follow one rule

- **What changed**: 0 done, 1 not done (failed, refused, or you said no), 2 could not check everything, 130 interrupted.
- **What to do**: Handle exit code 1 where a script relied on 0 after a "no", a cancel or a delete that did not happen.

More: [Scripts and pipelines without a terminal](#scripts-and-pipelines-without-a-terminal).

```sh
frodo esv apply matrix && ./next-step.sh
# 4.x: answering "no" exited 0, so next-step.sh ran anyway
# 5.0.0: it exits 1, so next-step.sh does not run
```

### Extra arguments are refused

- **What changed**: An argument that a command does not take now ends the command with exit code 1 instead of a warning.
- **What to do**: Remove the extra argument.

```console
$ frodo conn list extra
error: too many arguments for 'list'. Expected 0 arguments but got 1.
```

4.x warned and ran the command.

### Options that cannot be combined are refused

- **What changed**: Command lines that silently ignored one of two options now exit 1.
- **What to do**: Drop the option that had no effect.

```console
$ frodo script describe -i <script-id> -n <name> matrix     # 4.x: one of the two was ignored
error: option '-i, --script-id <uuid>' cannot be used with option '-n, --script-name <name>'
```

### `config pull` writes variables in place of secrets

- **What changed**: Where an object holds a secret, the file holds `${NAME}`.
- **What to do**: Give each variable to the push with `-E`, `--env-file` or the environment. A push fails an object whose variable has no value.

The files hold the variable names; [Variables and secrets in pulled files](#variables-and-secrets-in-pulled-files) says how they are formed and how to give values.

```json
"userpassword": "${APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET}"
```

```console
$ frodo config push oauth-clients -D config --env-file dev.env matrix
```

### Exports encrypt secrets

- **What changed**: `export` commands write secrets as encrypted entries. They need the same `FRODO_EXPORT_KEY` or master key to import.
- **What to do**: Move the key with the files. A script that reads a secret out of an export now finds the entry. Do not import such a file with an older frodo.

In the export of the email provider:

```json
"password": {
  "$frodoSecret": { "algorithm": "scrypt-aes-256-gcm", "keyId": "5b7035aa", "value": "...", "version": 2 }
}
```

Give both machines the same key, for example:

```console
$ export FRODO_EXPORT_KEY="$(openssl rand -base64 32)"    # keep it in your secret manager
$ frodo idm export -i external.email matrix
```

### A push or import asks before it deletes list entries

- **What changed**: Some configurations hold a list that is written as a whole: managed object types, connector mappings (`sync`), themes, terms and conditions, security questions, connector servers and organization privileges. What the tenant holds and your data lacks is deleted, so frodo now asks, and refuses without a terminal.
- **What to do**: Look with `-d`, then add `-y` in pipelines.

```console
$ frodo config push connector-mappings -D config matrix
Refusing to delete 1 connector mapping that the tenant holds and the folder sync/mappings lacks (zion_matrix) without confirmation: ...
Nothing was sent.
$ frodo config push connector-mappings -D config -d matrix     # shows what would be replaced, added and deleted
$ frodo config push connector-mappings -D config -y matrix
```

### Deleting everything of a kind asks first

- **What changed**: `-a`/`--all` deletes ran without a question. They now show what they would delete and ask. Without a terminal they are refused.
- **What to do**: Add `-y` to scripts; look first with `-d`.

```console
$ frodo journey delete -a matrix alpha          # 4.x: deleted; 5.0.0: asks, or exits 1 without a terminal
$ frodo journey delete -a -d matrix alpha       # dry run
$ frodo journey delete -a -y matrix alpha
```

### `config-manager` is now `frodo config`

- **What changed**: `config-manager` moved into `frodo config`; the old name still works and prints a notice on stderr.
- **What to do**: Use `frodo config` when convenient. [Renamed commands and options](#renamed-commands-and-options) lists the main renames.

```console
$ frodo config-manager pull authentication -D config matrix
'config-manager' is now called 'config'. The old name still works and will be removed in a future major release.
'authentication' is now called 'authn'. The old name still works and will be removed in a future major release.
$ frodo config pull authn -D config matrix                      # 5.0.0
```

### `-d` is the dry run on the import commands

- **What changed**: `-d` no longer means `--default`: on `config import` it is the dry run, and `script import` and `server import` refuse it.
- **What to do**: Write `--default`.

```console
$ frodo config import -a -f all.json -d matrix           # 4.x: --default. 5.0.0: dry run
$ frodo config import -a -f all.json --default matrix    # 5.0.0: what -d meant
```

### `frodo info` hides the tokens

- **What changed**: The session token and bearer token are printed only with `--show-secrets`, also in `--json`.
- **What to do**: Add `--show-secrets` to scripts that read a token. Without it `jq -r .bearerToken` prints `null` and exits 0.

```console
$ frodo info --json matrix | jq -r .bearerToken                    # 5.0.0: null
$ frodo info --json --show-secrets matrix | jq -r .bearerToken     # the token
```

### Upper environment credentials and the master key

- **What changed**: For a Cloud tenant that is UAT, staging, production or cannot be determined, the password, service account key and log API keys are not saved while the master key is a file on this computer.
- **What to do**: Use `frodo login --browser --save`, give `FRODO_MASTER_KEY` or a key file in memory, or add `--allow-local-master-key` once.

```console
$ frodo login --save <host> <username> <password>                       # 4.x; 5.0.0 refuses on an upper environment
$ frodo login --browser --save <host>                                   # saves no password or key
$ frodo login --save --allow-local-master-key <host> <username> <password>   # or save it anyway; at a terminal you type the tenant URL
```

### A chosen sign-in is the only one

- **What changed**: 4.x could continue with another credential when the chosen one lacked a permission. A sign-in you choose (`--credential`, `--force-login-as-user`, a browser sign-in or a saved preference) is now the only one, and a saved preference beats a service account from the environment.
- **What to do**: Where a job needs the service account, say so.

```console
$ frodo journey list matrix                        # 5.0.0: uses the saved preference, for example the user
$ frodo journey list --credential svcacct matrix   # the service account
```

### A push never takes CI, cloud or registry credentials

- **What changed**: `${NAME}` is not filled from the environment for names such as `GITHUB_TOKEN`, `NPM_TOKEN` or `AWS_SECRET_ACCESS_KEY`.
- **What to do**: Pass it with `-E` or `--env-file`, or rename the placeholder.

```console
$ GITHUB_TOKEN=... frodo config push variables -D config matrix    # not read: the item fails
$ frodo config push variables -D config -E GITHUB_TOKEN="$GITHUB_TOKEN" matrix    # used
```

## Variables and secrets in pulled files

A pull writes `${NAME}` where an object holds a secret, and for the values of ESV variables and secrets. The file keeps no value; a push fills it. For a secret in an object, a warning names the variable.

| `${NAME}`                                                                                                  | `&{esv.name}`                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| frodo fills it when you push, from `-E`, `--env-file` or the environment, and the tenant stores the value. | The tenant fills it from an ESV. frodo sends the text as it is, in [static configuration only](https://docs.pingidentity.com/pingoneaic/tenants/configuration-placeholders.html). `&{esv.zion.password}` names the ESV `esv-zion-password`. |

**Names.** Take the name from the file or the warning of the pull; do not compose it by hand.

| What                                 | Pattern                                                                                             | Example                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| OAuth2 client secret                 | `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET`                                                             | `APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET` for `matrix-client` in `alpha`                                 |
| Private key set of a client or agent | `APP_<REALM>_<ID>_JWKSET`                                                                           | `APP_ALPHA_ZION_HR_JWKSET`                                                                             |
| SAML provider secret                 | `SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>`                                     | `SAML_PROVIDERS_ALPHA_HOSTED_ZION_IDP_CONFIG_SERVICEPROVIDER_SERVICES_BASICAUTHSETTINGS_BASI_90AB44B6` |
| Other objects                        | `<TYPE>_<REALM>_<OBJECT>_<MEMBER>` (no realm for a tenant-wide type, no object for a type with one) | `EMAIL_PROVIDER_AUTH_PASSWORD`                                                                         |
| `config pull raw`                    | `RAW_<PATH>_<MEMBER>`                                                                               | `RAW_OPENIDM_CONFIG_EXTERNAL_EMAIL_AUTH_PASSWORD_A3D42E8E`                                             |
| ESV variable                         | the id in capitals, `-` as `_`                                                                      | `ESV_ZION_URL` for `esv-zion-url`                                                                      |
| ESV secret version                   | the same, with the version                                                                          | `ESV_ZION_PASSWORD_1`                                                                                  |

**Odd characters and long names.** Where a name holds characters that the variable cannot say (a blank, a dot), they become `_` and the name ends with a checksum of 8 characters, so two objects never share a variable: the clients `zion-hr`, `Zion HR` and `zion.hr` get `APP_ALPHA_ZION_HR_CLIENT_SECRET`, `..._CLIENT_SECRET_2D8B7551` and `..._CLIENT_SECRET_A46809D3`. A name longer than 100 characters is cut and ends with a checksum too.

**Giving values.** `-E NAME=value` wins over `--env-file`, which wins over the environment variable `NAME`. The file format, with an example, and the variables that are never read from the environment are in [Giving values to a push](FRODO_IN_CI.md#giving-values-to-a-push). A push that took values from the environment lists their names on stderr. In a JSON file, a variable without a value fails that item (in a script or text file of `endpoints`, `schedules`, managed objects and terms and conditions, the text is sent as it is):

```console
$ frodo config push variables -D config matrix
  No value found for placeholder "ESV_ZION_URL"
$ frodo config push variables -D config -E ESV_ZION_URL=https://zion.example.com matrix
```

More: [Frodo in CI: Secrets](FRODO_IN_CI.md#secrets).

## Scripts and pipelines without a terminal

A terminal is missing in a pipeline, with `--no-prompt` and with `FRODO_NO_PROMPT`. A command that would ask then exits 1 instead.

| Exit code | Meaning                                                               |
| --------- | --------------------------------------------------------------------- |
| `0`       | Done, or nothing needed doing.                                        |
| `1`       | Not done: failed, refused, a "no" or a cancel.                        |
| `2`       | Could not check everything (`security scan`, where its help says so). |
| `130`     | Interrupted with Ctrl+C.                                              |

```sh
set -e                                          # stop at the first exit code that is not 0
frodo journey delete -a -d "$HOST" alpha        # look: a dry run
frodo journey delete -a -y "$HOST" alpha        # then delete without a question
frodo conn delete old-profile || true           # exit 1 when the profile is not there
```

For commands that run many items, `--allow-failures` turns most failures into exit code 0; it does not forgive one object that you named. More: [Exit codes and confirmations](FRODO_IN_CI.md#exit-codes-and-confirmations), [security scan exit codes](SECURITY_WORKFLOW.md#exit-codes).

## Renamed commands and options

`config-manager` is `config`, and these commands were renamed. The old names work and print a notice:

| Old                                     | New                          |
| --------------------------------------- | ---------------------------- |
| `pull` and `push authentication`        | `authn`                      |
| `pull` and `push custom-nodes`          | `nodes`                      |
| `pull` and `push connector-definitions` | `connectors`                 |
| `pull` and `push secret-mappings`       | `secretstore-mappings`       |
| `pull` and `push remote-servers`        | `connector-servers`          |
| `pull` and `push oauth2-agents`         | `oauth-clients` and `agents` |
| `agent ai`                              | `aiagent`                    |
| `settings theme show`                   | `describe`                   |

Only 5.0.0 prereleases had these names; 4.x did not:

| Old (prerelease)                                                       | New                             |
| ---------------------------------------------------------------------- | ------------------------------- |
| `pull` and `push applications`                                         | `apps`                          |
| `config promote check-locked-status`, `lock-tenants`, `unlock-tenants` | `lock-status`, `lock`, `unlock` |
| `config promote check-promotion-status`, `check-promotion-reports`     | `status`, `report`              |
| `config promote run-promotion`, `run-dryrun-promotion`                 | `run`, `dry-run`                |
| `settings airgap show`, `update-check show`                            | `describe`                      |

| Command                                          | Old option         | New option               |
| ------------------------------------------------ | ------------------ | ------------------------ |
| `idm delete`                                     | `--id`             | `--entity-id`            |
| `service delete`                                 | `--id`             | `--service-id`           |
| `config push csp`                                | `--name`           | `--policy-name`          |
| `config push scripts`                            | `--filenameFilter` | `--filename-filter`      |
| `conn service-account add`, `describe`, `remove` | `--name`           | `--service-account-name` |
| `info`                                           | `--scriptFriendly` | `--script-friendly`      |
| `config pull` and `push nodes`                   | `--name`           | `--node-name`            |
| `config pull` and `push internal-roles`          | `--name`           | `--role-name`            |
| `config pull` and `push iga-workflows`           | `--name`           | `--workflow-name`        |
| `config push scripts`                            | `--name`           | `--script-name`          |

These are gone, with no old name: the aliases `direct-configuration-control` (`dcc`), `logs` (`log`), `connection` and `connections` (`conn`), `policyset` (`authz set`), `details` (`realm describe`) and `ig` (`agent gateway`); `frodo promote`; the `test` and `direct-control` commands; and several short letters of the `config` commands, for example `-f` for `--config-file` and `-p` for `--prune`. All removed letters are listed under "Short forms of the `config-manager` options" in [MIGRATION.md](https://github.com/rockcarver/frodo-cli/blob/main/MIGRATION.md).

## Platform, installation and environment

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

- **What changed**: A few options got clearer names. The old names still work.
- **What to do**: Nothing. The names are in [Renamed commands and options](#renamed-commands-and-options).

### A missing id is reported before the login

- **What changed**: `describe` and `delete` commands that need an id fail before they connect.
- **What to do**: Nothing, unless a script reads the error text.

### A realm typed with slashes is the realm

- **What changed**: `/alpha` and `alpha/` mean `alpha`.
- **What to do**: Push again any theme that an earlier push stored under `/alpha`.

## Secrets, credentials and sign-in

### `config pull raw` writes variables too

- **What changed**: Secrets come out as `${RAW_...}`.
- **What to do**: Give them to `config push raw`. Pull again (and replace shared secrets) where an older file holds the value.

### The pulls treat more names as secrets

- **What changed**: Members such as `proxyPassword`, `passphrase`, `credentials` or `secretAccessKey` are not written in the clear.
- **What to do**: After the next pull, create the ESVs or set the variables that the files name.

### A push never takes Frodo's own credential variables

- **What changed**: `${NAME}` is not filled from `FRODO_PASSWORD`, `FRODO_SA_JWK`, `FRODO_MASTER_KEY` and the others.
- **What to do**: Pass the value under another name, or with `-E NAME=value`.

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

- **What changed**: A realm that is not there, or a realm list that cannot be read, exited 0. It now exits 1.
- **What to do**: Treat 1 as "not found", or add `|| true`.

### `log key describe` prints keys

- **What changed**: In 4.x it did nothing and exited 0. It now prints the key that `-i <key-id>` names, or every key without `-i`, and exits 1 for a key that is not there.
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

### Some config commands have new names

- **What changed**: Shorter names for some `config` commands. The old names work and print a notice on stderr.
- **What to do**: Use the new names, listed in [Renamed commands and options](#renamed-commands-and-options).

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

- **What changed**: `config pull all` no longer needs `-C` (the config folder is then the working directory), a `push` of a missing file or folder says so in plain words, `push apps` fails without a `realms` folder, and `push restart` asks first.
- **What to do**: Add `-y` to `push restart` in scripts. Keep no stray [config files](FRODO_IN_CI.md#config-files-of-a-pull-and-reset-presets) in the folder that `pull all` runs in.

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

- **What changed**: Where a secret label of the realm maps a secret (some OAuth2 clients, SAML basic authentication, journey nodes), the file gets no variable for it.
- **What to do**: Map the label to an ESV secret in every realm you push to. See [ESVs](https://docs.pingidentity.com/pingoneaic/tenants/esvs.html).

### OAuth2 client secrets are variables named after the client

- **What changed**: The library writes the client files now.
- **What to do**: After the next pull, give the values under the new names, and add `userpassword` to confidential clients that lack it.

### IGA workflow files include request forms

- **What changed**: `iga workflow export` and `import` carry the forms of request types.
- **What to do**: Import with `--no-deps` to keep the target's forms.

### Unreadable key sets are left out

- **What changed**: A `jwkSet` that is not JSON, or holds a private key in another form such as PEM, is not written: the file has a variable in its place.
- **What to do**: Give the key set as JSON text in that variable when you push.

### `push saml -i` pushes only the circles of trust of its provider

- **What changed**: It pushed every circle of trust of the realm. It now pushes only the ones that list the provider.
- **What to do**: Leave out `-i` to push every circle of trust.

### `service export` writes the services that it can read

- **What changed**: With `-a` or `-A`, one service that cannot be read no longer stops the whole export: the others are written, the failed one is named and the exit code is 1.
- **What to do**: Handle the exit code, or use `--allow-failures`.

### `connector delete -a` deletes nothing over an unsafe id

- **What changed**: A list with an id that is not a plain name asks nothing, deletes nothing and exits 1.
- **What to do**: Add `-y` to delete the other connectors.

### A misspelled folder fails a push

- **What changed**: A folder spelled in another case (`Realms` for `realms`) was taken for missing. The push now names both and fails.
- **What to do**: Rename the folder.

### Errors no longer repeat what you typed

- **What changed**: An unknown option, command or bad value is not printed, because it can be a password.
- **What to do**: Nothing, unless a script matches the text.

### Legacy mappings are written without derived fields

- **What changed**: Writes of connector mappings in the `sync` configuration (`mapping import`, `rename` and `delete`, `config import`, `config push connector-mappings`) leave out the `_id` and `syncAfter` that frodo derives for a mapping. Other entries stay as the tenant holds them.
- **What to do**: Nothing, unless something reads those two fields from the stored configuration. For backslashes and quotes in values, see [A value inside a string is filled as string content](#a-value-inside-a-string-is-filled-as-string-content).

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

- **What changed**: A push of an Identity Management file (such as `managed-objects`, `endpoints` or `email-provider`) fills `${NAME}` once. In a script or text file of `endpoints`, `schedules`, `managed-objects` and `terms-and-conditions`, `\${NAME}` is sent as written, backslash included.
- **What to do**: Write `${NAME}` where it must be filled.

### Application files are written by the library

- **What changed**: `pull apps`, `push apps` and `migrate apps` differ in the variables and ESVs the files name.
- **What to do**: After the next pull, set the variables, create the ESVs, and rename misspelled folders.

### A placeholder without quotes is one JSON value

- **What changed**: A placeholder outside quotes must fill to exactly one JSON value. A value that adds members, and a placeholder in a member name, fail the item.
- **What to do**: Put quotes around a placeholder whose value is text.

```text
"refreshTokenLifetime": ${LIFETIME}     // LIFETIME=600 is fine
"description": "${DESCRIPTION}"         // text needs the quotes
```

### `service-objects` runs on the library

- **What changed**: A secret that a pull of service objects finds, or that `overrides` puts in the config file, is a `${...}` variable in the file.
- **What to do**: Give the value at push. To name the variable yourself, use an [`overrides` entry](FRODO_IN_CI.md#config-files-of-a-pull-and-reset-presets) that is one whole placeholder.

### SAML pull and push run on the library

- **What changed**: A push checks the ESVs a provider refers to, and file contents changed.
- **What to do**: Create the ESVs first, delete old files of long entity ids, and fix files a push refuses.

### `iga-workflows` pull and push run on the library

- **What changed**: A `${` in a text of a workflow is written as `\${` and read back as `${`; output differs.
- **What to do**: Nothing, unless a script matches the output.

### `authz-policies` pull and push run on the library

- **What changed**: Output differs, and values are escaped by frodo.
- **What to do**: Give values as they are, not escaped by hand. Check scripts that match output.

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

- **What changed**: A value for a placeholder inside quotes is put into the string: a quote or a line break no longer breaks the file. A value that already reads as escaped (such as `ab\"cd`) is read as escaped.
- **What to do**: Write a backslash that must stay twice.

```console
$ frodo config push variables -E DIR='C:\temp' ...      # the tenant gets C:<tab>emp
$ frodo config push variables -E DIR='C:\\temp' ...     # the tenant gets C:\temp
```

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

- **What changed**: In a JSON file, a pull writes a `${` that the tenant holds as `\${`, so that it is not taken for a variable; every push turns it back into `${`. Script and text files are different, see [IDM placeholders are filled once](#idm-placeholders-are-filled-once).
- **What to do**: Nothing. Leave the backslash in the file.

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

- **What changed**: A `-i` or `-n` push of nodes, endpoints, schedules, locales, internal roles and email templates finds the file by the `_id` (a role: its `name`) that the file holds, with placeholders filled in, not by the name of the file. Two files that give the same one are a failure.
- **What to do**: Keep one file per `_id`, and check trees that hold placeholders in an `_id` or a `name`.

### Selectors of mappings, connectors and more match id or name

- **What changed**: The same for org privileges, secret mappings, remote proxies, connectors, connector mappings and managed objects: the library looks up the named object, and some failure messages are new.
- **What to do**: Nothing for a tree that a pull wrote. Check scripts that read failure text.
