# Frodo CLI Migration Guide

**Upgrading from 4.x?** Start with the short [upgrade guide](docs/UPGRADING-5.md); this file holds the full detail.

This page summarizes the breaking changes between major versions of
`@rockcarver/frodo-cli` — everything you need to migrate scripts and
automation from one major version to the next without deciphering the full
[changelog](CHANGELOG.md). What a release may change, and what has to be
listed here, is decided by
[record 0048](docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md).

---

## Upgrading to 5.x

### From 4.x

**Added: `frodo security journal list`, and an undo command that runs as printed**. `frodo security` is an experimental feature. This changes 5.0.0.

- **What changed**: `frodo security journal list` shows what the journal file of `security mitigate` and `security revert` records, without a login and without showing the values that were changed. After a change, `mitigate` prints `frodo security revert -i <finding-id> <connection>` with your connection in place, and `frodo security journal list -l -f <journal file>`, both with the realm when the run had one; 5.0.0 printed `revert --run-id <id> <connection> <realm>` with `<connection>` to fill in, and named only one realm for a run that changed several. The commands that create a secret for HS256 name your connection too, and `mitigate` now says when a change of the run cannot be reverted.
- **What to change**: nothing. `security revert --run-id` works as before.

**Changed: `frodo security mitigate` no longer takes level 1 for you, and names the hard stop `hard-stop`**. `frodo security` is an experimental feature. This changes 5.0.0.

- **What changed**: without `--level`, a finding with one level has that one. A finding with several levels is asked about on a terminal, with no level preselected; without a terminal, or with `-y`, it is refused with the command for each level, where 5.0.0 applied level 1. `-a` without `--level` also leaves every finding with several levels as it is. Headings and lists that said `hard stop` say `hard-stop`, and `describe` prints a `Run:` command under each `assisted` level.
- **What to change**: a script that calls `security mitigate -i <id> -y` for a finding with several levels adds `--level 1`.

**Breaking change: `frodo info` prints the session token and the bearer token only with `--show-secrets`** ([a secret is shown only where it was asked for](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0035-a-secret-is-shown-only-where-it-was-asked-for.md)).

- **What changed**: 4.x and earlier 5.0.0 prereleases printed them on every run: below the table, and as `sessionToken` and `bearerToken` in `--json` and `-s, --script-friendly`. Without the option no form of the output holds them now. The other rows and members, and the exit codes, are unchanged. The option is never saved as a default.
- **What to change**: a script that reads a token adds the option: `frodo info --json --show-secrets <connection> | jq -r .bearerToken`. Check such scripts before you upgrade: without the option the member is missing, `jq -r` then prints the word `null` and ends with exit code 0 (`jq -er` ends with exit code 1).

**Breaking: the credentials of an upper environment are not saved on a computer that keeps the master key** ([core 0039](docs/decisions/core/0039-the-credentials-of-an-upper-environment-are-not-saved-next-to-the-master-key-that-encrypts-them.md), proposed). PingOne Advanced Identity Cloud only; ForgeOps and self-managed AM are not affected.

- **What changed**: for a tenant whose environment is not `development` or `other` (sandbox, demo), such as a UAT, staging or production tenant, and for one whose environment cannot be determined (as with `--no-validate` for a new connection), frodo does not save the admin password, the service account private key, the log API key and secret or the Amster private key while the master key is a file on this computer. `frodo conn save` (`add`), `conn set`, `conn service-account add`, `login --save`, `log key create --save` and the log commands that create a log API key (`log list`, `log fetch`, `log tail`, `debug`) refuse, say why, and create nothing in the tenant. The master key is held elsewhere, and nothing is refused, when `FRODO_MASTER_KEY` gives its value, or when the key file in use lies on a Linux file system in memory (tmpfs or ramfs), and in both cases no copy of the key is on this disk: not in `~/.frodo/masterkey.key`, and not in a file that `FRODO_MASTER_KEY_PATH` names on a disk. Another deployment type (`-m classic`, `-m forgeops`, or a detected one) does not lift the rule by itself: a saved connection that is a Cloud one stays one, and after a sign-in only a host that answers `/environment/info` with 404 (not found) is taken as not Cloud. Nothing is refused for a ForgeOps or self-managed host that answers so. One that answers the path with a refusal, an error or a page, as a proxy in front of it may, is treated as an upper environment when a credential is saved: keep the key elsewhere, or add `--allow-local-master-key` once.
- **Saved connections keep working with what they hold**: nothing is removed. They are given no new credential: the log commands no longer create a log API key for an old upper connection that has none, and `conn save` of one without a service account is refused unless `--no-sa` is given. A sign-in to an upper environment with saved credentials prints a one-line warning; `frodo conn delete <host>` removes the saved connection with them.
- **The environment**: `frodo info` shows its display name on the `Tier` line (a UAT showed `staging` before), and `frodo conn list -l` has a new `Tier` column, filled when a connection is saved.
- **What to change**: sign in with `frodo login --browser --save`, which saves no password or key; give the master key in `FRODO_MASTER_KEY` from a secret manager or as a mounted in-memory file, and remove its copies from the disk; or add `--allow-local-master-key`. At a terminal it asks for the tenant URL to be typed, without one the option alone is enough, and the connection records it so that later saves do not ask. A script that saves the credentials of an upper environment adds the option once. A `conn save --no-validate` of a new ForgeOps or self-managed connection names its type with `-m forgeops` or `-m classic`. A browser session reaches only AM, IDM, ESVs and monitoring; with `--device` it cannot reach AM either.

**Changed: `frodo login setup` writes more, and can change one server-wide setting** (ForgeOps and classic only; [browser login](docs/BROWSER_LOGIN.md)).

- **What changed**: the client that it sets up gets client-side tokens (`statelessTokensEnabled`) and may skip consent (`clientsCanSkipConsent`), and the session-capture script is a new one. When the class `com.iplanet.sso.providers.dpro.SSOTokenIDImpl` is missing from the script allow list of `OAUTH2_ACCESS_TOKEN_MODIFICATION` scripts, the plan lists it and the run adds it. That setting applies to every script of that type in every realm, and `-y` approves it with the rest of the plan. The command exits with code 1 when it cannot add the class (it then writes nothing) or cannot read the list (it then writes the script and the client).
- **What to change**: run `frodo login setup` again on a deployment that an earlier version set up, and read its plan before you approve it.

**Breaking: a published frodo cannot record or replay HTTP traffic (`FRODO_MOCK`)** ([core 0038](docs/decisions/core/0038-published-packages-have-no-runtime-dependencies-and-do-not-contain-record-and-replay.md), proposed):

- **What changed**: the npm package, the Docker image and the release binaries (Homebrew installs one) no longer hold the recorder. With `FRODO_MOCK` set, every request is refused with `FRODO_MOCK is set, but record and replay is not available ...`, nothing is sent and the command fails.
- **What did not change**: a clone of frodo-cli records and replays as before (`npm ci` brings the packages), and nothing changes when `FRODO_MOCK` is not set.
- **What to change**: unset `FRODO_MOCK`. To keep recording or replaying, use the npm package with the three packages installed beside it (`npm install -g @pollyjs/core@6 @pollyjs/adapter-node-http@6 @pollyjs/persister-fs@6` for a global install), or a clone. A binary cannot load installed packages.

**Changed: saving a saved connection again picks up scopes that its service account was granted since**: `frodo conn save <host or alias>`. A login of a saved service account asks only for the scopes the profile holds, so a scope granted to the account later was not in its token, also after the connection was saved again. When the service account signs in for `conn save`, it now asks for all default scopes of the account, without taking a cached token, saves what the platform grants and says which scopes were added or dropped. It does not sign in with `--no-validate`, with a user name and password on the command line, or when the profile prefers another credential (`--credential svcacct` makes it sign in): the saved scopes then stay as they are, and the command says so. Scopes that the account is refused are left out, as at any login, and every other command asks for the saved list as before.

- **What to change**: after granting a scope to the service account of a saved connection, run `frodo conn save` with its host or alias. A saved list that holds a scope outside the default list (a read-only variant added by hand, for example) loses it.

**Changed: a service account that frodo creates also gets `fr:idc:gateway:*`, where the tenant offers it (frodo-lib 5.0.0-107)**. It is in the default scopes now, so a login with the default list asks for it; an account that was not granted it costs one more token request for every fresh token, as for any default scope that an account lacks. A saved connection keeps its saved list until you save it again.

**Changed: `assisted` means that frodo can make the change, and `security mitigate` makes more of them (frodo-lib 5.0.0-110)** ([`assisted` only for what the library can apply](https://github.com/rockcarver/frodo-lib/pull/1546), [lockout, PKCE and HS256](https://github.com/rockcarver/frodo-lib/pull/1547), [two more detections](https://github.com/rockcarver/frodo-lib/pull/1548)). `frodo security` is an experimental feature.

- **What changed**: `Mitigation` of `check list`, `check describe` and `describe`, and `strategy` in `--json`, say `assisted` only for a change that frodo can make, and `manual` for every other one, also one that has a script. A check of your own is therefore always `manual`, and `check validate` says so. `security mitigate` says at once that it cannot make a `manual` change and shows no plan of it. On a Cloud tenant it also turns account lockout on, requires PKCE and signs access tokens with HS256, the last only with [a secret of your own](docs/SECURITY_WORKFLOW.md#a-secret-of-your-own-for-hs256): without one, `-i` fails for that finding and `-a` reports it as left as it is, without failing. Only a change that `mitigate` would make is shown as a plan: of any other, it prints why it is not made and no plan.
- **What to change**: `security mitigate -a` takes these three too. `-a -y` approves every one of them without asking: look at what `-a -d` shows first. A script that reads `strategy` reads `manual` where it read `assisted` for a change that frodo cannot make.

**Changed: `frodo security describe` and `frodo security check describe` say next to the risk whether the mitigation is `assisted` or `manual`**. `frodo security` is an experimental feature.

- **What changed**: a row `Mitigation` follows the row `Risk`, with the strategy of the first level: of the check, or, for a finding, the first level that it has a plan for. Before, the text said it only for a check with several levels, in the section of each level, which stays.
- **What did not change**: `--json` and the exit codes. The column `Mitigation` of `check list -l` still shows level 1, and a dash for a check that has none.
- **What to change**: nothing, unless a script reads the rows of the block by their position.

**Changed: a mitigation of `frodo security` is `assisted` or `manual`, and a check of your own needs no option (frodo-lib 5.0.0-105)** ([the strategies are `assisted` and `manual`](https://github.com/rockcarver/frodo-lib/pull/1537)). `frodo security` is an experimental feature.

- **What changed**: the option `--allow-custom-automatic` of `security scan`, `describe`, `check list`, `check describe`, `check status`, `baseline create`, `baseline diff` and `baseline update` is removed, with no replacement: a command line that gives it ends with `unknown option` and exit code 1. The key `allowCustomAutomatic` of `.frodo/security-scan/config.json` is not read any more, and neither is the member `allowAutomatic` of a layer. The mitigation of a check of your own is planned like that of a check that comes with frodo, with a warning.
- **Words**: the strategy `guarded` is now `assisted`, in the text and in `--json`, and the strategy `automatic` is removed. A check of your own that holds one of the old words is not loaded, while the other checks of its layer are: `security check validate` and the warnings of a run say which word to write. In `security describe` and `security check describe` the row `Strategy` is now called `Mitigation`.
- **Ids**: the id and the family of a check, the type and the id of its subject, the namespace of a layer and the entries of `disable` have to be texts. A check of your own whose id is a list, such as `["acme.x"]`, was loaded before and is not now.
- **Policy file**: a policy file that holds no JSON object (`null`, a list, a number, a text, a truth value) ends every command that reads it with exit code 1 (a file that holds `null` ran on the defaults before). `check list`, `check describe` and `check status` read a file that holds only some values as `scan` does.
- **What did not change**: `security mitigate` and `revert` change nothing for a check of your own.
- **What to change**: take `--allow-custom-automatic` out of scripts, write `assisted` in place of `guarded` or `automatic` in your layer files, and make a script that reads `strategy` in `--json` expect `assisted`.

**Changed: `frodo security check list` and `frodo security profile list` print ids only, and their table with `-l, --long`**, as the other list commands do. `frodo security` is an experimental feature. Earlier 5.0.0 prereleases printed the table without an option.

**Changed: `frodo security profile list -l` and `profile describe` say what a profile applies to, and that one profile is in force at a time**. `frodo security` is an experimental feature.

- **What changed**: the table of `profile list -l` has a column `Applies to` after `In force`, and a line `One profile is in force at a time.` under it. `profile describe` has a row `Applies to`, and its row `In force` reads `yes (one profile is in force at a time)` or `no (...)`. For a bundled profile it reads, for example, `cryptography (11 checks)`: the checks whose dates or risk it sets. For a profile of your own it gives the checks that this profile runs, the profile that it extends and what its file changes of it. `--json` of both commands has a member `appliesTo` with the ids of those checks (`cryptography` for the ones that follow dates, `other` for the rest).
- **What did not change**: `profile list` without `-l` prints the ids alone.
- **What to change**: nothing, unless a script reads the table or the rows by their position.

- **What changed**: without `-l` each command prints one id to a line on standard output, with no header, and each id once; `check list --skipped` adds the ids of the checks that were not loaded, and says on standard error when one has no id. Warnings, those about what a profile lowers or does not run among them, stay on standard error. With `-l, --long` they print the table and the lines above it, and in the table of `check list` the column `Strategy` is now called `Mitigation`, with the same values.
- **What did not change**: `--json` and the exit codes.
- **What to change**: a script or person that reads the table adds `-l`.

**Changed: `frodo config pull`, `push`, `migrate` and `promote`, and `frodo dcc`, are not experimental or preview commands from 5.0.0** ([the CI/CD commands and `dcc` lose their stability label](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0086-the-ci-cd-commands-and-dcc-lose-their-stability-label-in-5-0-0.md), a proposed decision).

- **What changed**: no command under these four verbs says `[Experimental]` in the help, and none under `frodo dcc` says `[Preview]`; a run prints no `Experimental feature in use: ...` or `Preview feature in use: ...` line on stderr, under the old group word `config-manager` neither. The deprecated `oauth2-agents` pair stays deprecated, and the options `--browser` and `--device` stay experimental.
- **What it means**: from the release 5.0.0 these commands are bound like any other: a minor or patch release does not break them except to fix a defect ([a major release may change commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)). A 5.0.0 prerelease may still change them, and such a change is listed in this guide.
- **What did not change**: the commands, their options, files, output and exit codes. `frodo config delete`, `config reset` and `config preset` stay experimental. `-w, --wait` stays opt-in: a long operation returns at once unless it is given.
- **Older entries of this guide** that call these commands experimental or preview were written while they were.
- **What to change**: nothing. A script that removes the notice line from stderr can stop doing so.

**Changed: the `reset` command of each settings type is experimental**: `admin cookie-domain reset`, `admin csp reset`, `authn reset`, `email provider reset`, `idm access-config reset`, `idm audit reset`, `idm authentication reset`, `idm kba reset`, `idm org-privilege reset`, `idm password-policy reset`, `idm ui-config reset` and `service cors reset` say `[Experimental]` in the help, and a run prints `Experimental feature in use: '...'` on stderr. What they do is unchanged. Earlier 5.0.0 prereleases had them without the label.

**Breaking change: a push or an import asks before it deletes from a list of the tenant** ([a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)): some configurations of Identity Management hold a list and are written as a whole, so what the tenant holds and the data lacks is deleted: managed object types (`managed`), connector mappings (`sync`), themes (`ui/themerealm`), versions of the terms and conditions (`selfservice.terms`), security questions (`selfservice.kba`), remote connector servers, clients and their groups (`provisioner.openicf.connectorinfoprovider`), and the privilege assignments and privileges of organizations (`privilegeAssignments`, `privileges`, `<realm>OrgPrivileges`). An import of IGA workflows also removes the request form assignments to workflow nodes that are gone after it. These commands deleted without a word:

- `config push managed-objects` without `-i`, `config push kba`, `config push terms-and-conditions`, `config push connector-servers`, `config push org-privileges`, the steps of these names of `config push all-static`, and `config push raw` of the files of these configurations;
- `idm import` in every form, `idm schema object import` with `-f` or `-D`, and `config import`, where the data holds one of them. A `config import` of a Frodo export holds all of them but `sync` and `ui/themerealm`, so an import into another environment deletes the connector servers and organization privileges that only that environment has; it writes them with the static configuration, so `--dynamic` writes none of them;
- `iga workflow import` in every form, and `config import` of an export with workflows in an Identity Governance tenant.

`config push themes` and `theme import` add and change themes and delete none, as before.

What they do now:

- **On a terminal** the command shows what it would replace, add and delete (or which assignments it would remove), and asks; the default is no, and the answer no sends nothing at all and exits 1. A command that would delete from several asks once for each, and `push all-static` asks before its first step writes.
- **Without a terminal, or with `FRODO_NO_PROMPT`,** it refuses, sends nothing and exits 1, naming what would be deleted, `-y` and `--dry-run`; `--allow-failures` does not change that. If what the tenant holds cannot be read and `-y` is not given, the command is refused too.
- **`-y, --yes`** goes ahead without a question and without a read for it, and the requests are the ones that were sent before. It is new on `push managed-objects`, `push kba`, `push terms-and-conditions`, `push connector-servers`, `push org-privileges`, `push raw`, `idm import` and `iga workflow import`. On `push all-static` it covers all of these steps as well as the connector mappings, on `config import` what `--clean` deletes as well as these, and on `idm schema object import` the schema question as well. **A script that already gave `-y` for one of those reasons now also agrees to these deletions.**
- **`-d, --dry-run`** sends nothing and shows the plan. It is new on `push managed-objects` (refused with `-i`), `push kba`, `push terms-and-conditions`, `push connector-servers`, `push org-privileges`, `push raw`, `idm import`, `idm schema object import`, `config import` and `iga workflow import`, and `push all-static -d` shows the plans of these steps too. A dry run does not check anything else that the data holds.
- **Without `-y`, a command that would delete nothing asks nothing, but reads first**: the configuration that it replaces (`GET config/managed` and the others), and for an import of workflows the request forms, their assignments and the workflows. These requests were not made before.
- **`idm schema object import` without `-y` and without a terminal** now also lists what it would delete when it refuses a file that defines a schema, and reads the configuration for that.
- **What to change**: a pipeline whose data lacks something that the tenant holds adds `-y` once; look at the plan with `-d` first. `push raw --stdin` of one of these configurations needs `-y` then, because no question can be asked when the data comes from standard input.

**Breaking change: the agent commands no longer see software publishers** ([a configuration type has one owner in every layer](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)). They are handled by `frodo oauth publisher`, `config pull|push oauth-software-publishers` and `config export|import`.

- **`frodo agent list`, `describe`, `export` and `delete`** leave the software publishers out: they are not in the list, the table, the JSON or the file of an export, and `frodo agent delete -a` does not delete them (`frodo oauth publisher delete -a` does). `agent delete -a` no longer names the publishers that it leaves, and its question reads `all agents`.
- **The id of a publisher given with `-i`** is not found: `frodo agent describe -i <id>`, `frodo agent export -i <id>` and `frodo agent delete -i <id>` end with exit code 1 and a message that says that the agent is not found, where they described, exported and deleted it. Use `frodo oauth publisher export -i <id>` or `delete -i <id>`; `frodo oauth publisher list --long` shows the issuer, the signing algorithm and the JWKS URI of each.
- **New commands: `frodo oauth publisher list`, `export` and `import`** work like those of `frodo oauth issuer`. `list` prints the ids, with `-l, --long` a table with the issuer, the signing algorithm and the JWKS URI. `export` takes `-i, --software-publisher-id`, `-a` or `-A`, with `-f` and `-N`, and writes `<id>.oauth2.publisher.json` or `all<Realm>Publishers.oauth2.publisher.json`, with the publishers under `softwarePublisher`; a secret that a publisher holds, such as private key material in its key set, is encrypted. `import` takes `-f` with `-i`, with `-a` or alone (the first publisher of the file), or `-A`, which reads `*.oauth2.publisher.json`, the `*.softwarePublisher.json` files of a full export and the `*.publisher.agent.json` files of `agent export` of earlier versions. A publisher that does not exist is created and one that does is replaced.
- **A full export holds them under their own key**: `frodo config export` writes them under `softwarePublisher` of the realm (before: under `agent`), and `--all-separate` writes `realm/<realm folder>/softwarePublisher/<id>.softwarePublisher.json` (before: `realm/<realm folder>/agent/<id>.agent.json`). The objects are the same, and the summary of the export counts one more item for each realm that has publishers.
- **Files of earlier versions still import**: `frodo config import` of a full export with publishers under `agent` imports each of them once, and `frodo agent import` of an agent export with publishers in it imports them as before. A full export of this version imported by an earlier version loses its publishers without a message, because that version does not know the key.
- **What to change**: a script that lists, describes, exports or deletes publishers with `frodo agent` uses the commands above; a script that reads the publishers from the `agent` section or the `agent` folder of a full export reads `softwarePublisher`.

**Breaking change: the MCP server requires https of an external identity provider, and the issuer that the provider names**: `frodo mcp server start --external-idp-issuer`.

- **What changed**: the issuer URL, and the `jwks_uri`, `authorization_endpoint` and `token_endpoint` of its discovery document, must use https. Plain http is accepted only for this computer (`localhost`, `127.0.0.1`, `[::1]`), for a provider that runs there to try things out. The `issuer` of the discovery document must be the one of `--external-idp-issuer` (a slash at the end does not count), and a redirect of the document or of the key set is not followed. The server does not start otherwise, and says which address or issuer it refused. A `--dry-run` refuses a plain http issuer URL too; it does not read the discovery document. An empty `--external-idp-issuer` is refused too; it started the server without the external provider. So are an issuer URL with a user name or a password, and the `common` and `organizations` addresses of Microsoft Entra ID, which name no single issuer.
- **What to change**: give the issuer with https, exactly as the discovery document of the provider (`<issuer>/.well-known/openid-configuration`) writes it. Microsoft Entra ID writes the tenant id there, also when the address was asked with a domain name of the tenant: give `https://login.microsoftonline.com/<tenant-id>/v2.0`.

**Breaking change: `config pull all` pulls the agents and the OAuth2 clients as two steps** ([OAuth2 clients as a type of their own](https://github.com/rockcarver/frodo-cli/issues/1344)). The files of the tree do not change.

- **What changed**: the step `oauth2-agents` of `frodo config pull all` is now two steps, `agents` and `oauth-clients`, so the output and the summary of failed steps name them, and the requests come in another order (the agents of every realm, then the OAuth2 clients). In the config folder (`-C`) they read `agents.json` and `oauth-clients.json`. `oauth2-agents.json` is still read for a step whose own file is not there; when a folder has both, a warning says that the old one is not read for that step. `config migrate apps` reads `oauth-clients.json`, else `oauth2-agents.json`. `config push oauth-clients` takes `-i, --client-id` to push one client, and no longer warns about the folders of the agent types that have a command of their own.
- **What to change**: a script that reads the step names looks for `agents` and `oauth-clients`. To have two config files, move the `OAuth2Client` entries of `oauth2-agents.json` to `oauth-clients.json` and the other entries to `agents.json`.

**Breaking change: a realm that `config push` or `config pull` is given limits what it writes** (`config-manager push` and `config-manager pull` are the same commands). The commands below took a realm argument, or `FRODO_REALM`, ignored it and covered every realm of the tree or of the config file.

- **What changed**: without a realm every realm is covered, as before. With one:
  - `config push agents`, `oauth-clients`, `oauth2-agents` and `authz-policies` push the files of that realm only, and fail when the tree has no folder for it. These, `config push org-privileges` and the `org-privileges` step of `config push all-static` name the realms of the tree whose files they leave alone.
  - `config push org-privileges` and the `org-privileges` step of `config push all-static` push the configuration of that realm and the global privilege assignments, and fail for a realm that the tenant does not have. An `-i` that names the configuration of another realm is refused.
  - `config push raw` and `config pull raw` leave the files and paths of other realms out (`/am/json/realms/root/realms/<realm>/...`, the older `/am/json/<realm>/...`, and `?realm=`); paths of no realm, such as `/openidm/...`, are kept. A `--path` of another realm is refused, and so is a realm that the tenant does not have, instead of leaving every file of a realm alone.
  - A config file lists what to pull for each realm, and only the entries of the given realm are used: `config pull agents`, `oauth-clients`, `oauth2-agents`, `authz-policies` and `saml` with `--config-file`, and the steps of `config pull all` that read a file of the config folder. A `--config-file` that lists nothing for the given realm fails.
  - On PingOne Advanced Identity Cloud, Frodo sends nothing to the root realm for agents, OAuth2 clients, AI agents, CIMD profiles, trusted JWT issuers, software publishers, applications, authentication settings, password policies, SAML, scripts, secret mappings, services and themes. So `/` or `root`, also from `FRODO_REALM`, is refused with exit code 1 by the `config push` command of each of these (`agents`, `aiagents`, `apps`, `authn`, `oauth-cimd-profiles`, `oauth-clients`, `oauth-issuers`, `oauth-software-publishers`, `oauth2-agents`, `password-policy`, `saml`, `scripts`, `secretstore-mappings`, `services`, `themes`), and by `config pull agents`, `oauth-clients`, `oauth2-agents` and `saml` with `--config-file`. Before, `config push agents`, `oauth-clients` and `oauth2-agents` covered every realm, and the other pushes did nothing for the root realm.
  - What belongs to the root realm or to the whole tenant is pushed with `/` and `root`: `config push authz-policies` and `raw` write the root realm (`raw` is refused only when every file of the folder is of another realm), `org-privileges` writes the global privilege assignments (the root realm has no organization privileges of its own, so `-i` of a realm's configuration is refused, and so is a folder without the global assignments), and `cors` and the other commands of tenant configuration take no notice of the realm. On ForgeOps and classic deployments, where the root realm is a realm like the others, nothing of this is refused.
- **What to change**: a command line that names a realm only to reach the user name and the password that follow it (`config push agents <host> alpha user password`, or `/`, which is the root realm) now covers that realm only, and is refused where that realm has nothing of the type. Leave the realm out and give the credential with `FRODO_USERNAME` and `FRODO_PASSWORD` or a connection profile. Unset `FRODO_REALM` where a run has to cover every realm.

**Breaking change: a command that would ask is refused where nobody can be asked**. Nobody can be asked when standard input or standard output is not a terminal, or with `--no-prompt` or `FRODO_NO_PROMPT`.

- **What changed**: `frodo esv apply` without `-y, --yes` asked its question in these cases too: with a pipe for input that stayed open it waited until it was killed, and a piped `y` applied. It is now refused with exit code 1 when its check finds updates to apply, and with `--force` before the login. `frodo login setup` without `-y, --yes` is refused before the login (it asked and waited). `frodo feature install` and the schema changes of `frodo idm schema` asked on a terminal although prompting was turned off; they are now refused. With a terminal for input and standard output piped or redirected, they used to ask and apply on `y`; they are now refused there too and need `-y, --yes`. `frodo settings theme` without a sub-command opened its picker and waited; it now names the sub-commands to use and exits with code 1. A login with a user name and password that needs a one-time code waited for the code with `FRODO_NO_PROMPT` or `--no-prompt`; it now fails with exit code 1, and no code is read, from a pipe either.
- **What to change**: add `-y, --yes` to an unattended `esv apply` (also in place of `echo y |`) and `login setup`, also where their output is piped on a terminal (`| tee`). For a user with a second factor, use a service account, or pipe the code in without `FRODO_NO_PROMPT` and `--no-prompt`.

**Breaking change: a secret of a SAML provider is a variable, not a reference to an ESV (frodo-lib 5.0.0-102)** ([variables for the secrets of a SAML provider](https://github.com/rockcarver/frodo-lib/pull/1522)). AM substitutes no reference to an ESV in a SAML provider, which is dynamic configuration. This entry replaces what the entries below say about references to ESVs in SAML providers.

- **What changed**: `config pull saml`, `config pull apps`, `config migrate apps` and the `saml` and `apps` steps of `config pull all` write every secret of a provider as `${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>}`, also where the tenant holds a reference to an ESV there, and the warning says so. `config push saml` and `config push apps` refuse a provider with a reference to an ESV at a secret, as the file holds it or as a placeholder filled it, also with `--allow-unresolved-esv`: the error names the place and the variable to write, nothing is sent for the provider, and an application is refused as a whole.
- **What to change**: in a tree that an earlier 5.0.0 prerelease pulled, pull the providers and applications again, or write the variable in place of each reference, and give its value to the push (`-E`, `--env-file` or the environment of the process).

**Changed, with breaking changes: a secret label can supply a secret, and then no variable is written (frodo-lib 5.0.0-102)** ([the secret label of an OAuth2 client](https://github.com/rockcarver/frodo-lib/pull/1521), [values that a secret label supplies](https://github.com/rockcarver/frodo-lib/pull/1523)).

- **OAuth2 clients**: a confidential client with a `secretLabelIdentifier` that signs in with `client_secret_basic` or `client_secret_post` and signs and encrypts nothing with its secret gets no `userpassword` in the files of `config pull oauth-clients`, `config pull oauth2-agents` and `config pull apps`, and a push sends `"userpassword": null` for it, where a file without a value was refused. The secret mapping of the realm supplies the secret, under the label `am.applications.oauth2.client.<identifier>.secret`. When no secret store of the realm maps the label, the pull and the push warn: AM then takes the password that the tenant holds for the client, and a new client has none. Global secret stores are not read. A file that holds the variable is pushed with its value, as before. On a server that refuses `secretLabelIdentifier`, a client without a secret is not written without its label: its write fails.
- **Journey nodes and remote SAML providers**: `config pull journeys`, `config pull saml` and `config pull apps` write no variable and leave the member out when a secret store of the realm maps the secret label of the object: the `secretKey` of a CAPTCHA node, the `password` of the OTP Email and OTP SMS Sender nodes, the `hmacSigningKey` of the persistent cookie nodes, and the password of basic authentication of a remote SAML provider. A push sends no such member and says nothing, so the target realm has to map the label too. Where no store maps the label, or the mappings cannot be read, the variable is written as before, and so it is for a hosted provider. Such a pull reads the secret stores of the realm and their mappings.
- **What to change**: map the secret labels in each target realm before you push.

**Breaking change: a secret mapping that the tenant refuses fails `config import` (frodo-lib 5.0.0-102)** ([a refused secret mapping is reported](https://github.com/rockcarver/frodo-lib/pull/1523)).

- **What changed**: `config import` did not report a secret mapping that the tenant refused, and ended with exit code 0. It reports each one now, by its secret label, goes on with the rest, and exits with 1 (`--allow-failures` keeps it at 0). It imports the secret stores and mappings after every other object, because a tenant refuses the mapping of the secret label of an OAuth2 client until a client names the label. `secretstore import` counts a secret store with refused mappings as one failed secret store and prints each of them; it counted each refused mapping.
- **What to change**: a pipeline that runs `config import` gets exit code 1 for a mapping that the tenant refuses: fix the mapping, or accept the failure with `--allow-failures`.

**Changed: `frodo dcc session` asks whether Direct Configuration Control applies before it sends anything to the session**:

- **What changed**: on a tenant that takes direct changes (`immutable` is `false` in `/environment/info`), and on an immutable environment that does not have the feature `customer-controlled-config` installed, `init`, `apply` and `abort` send nothing to the session, say why and exit with 1. `state` says the same and exits with 0; with `--json` it prints `{ "editable": false, "applicable": false, "reason": "direct-changes" }` (or `"not-enabled"`) with a `message`.
- **The check** reads `/environment/info` and, on an immutable environment, the environment features, which needs the scope `fr:idc:feature:read`; a service account that holds that scope and not `fr:idc:feature:*` is asked for it with a token of its own. When it cannot be told (a user or browser login cannot read the features), the command is sent as before, and a failure, or `--verbose`, names the missing scope.
- **A failure with `--json`** is now written to stderr as `{ "error": "..." }`; before, nothing was written.
- **What to change**: a pipeline that runs `init`, `apply` or `abort` against a tenant where Direct Configuration Control does not apply gets exit code 1 now; leave these steps out for such a tenant, or run `frodo dcc session state --json` first and skip them when the output holds `applicable`.

**Changed: `frodo dcc session` judges the session by its status**:

- **What changed**: a tenant answers these calls with `percentComplete` and `status` and no `editable`, so `init` exited with 1 while the session was starting, `state` said that there was no session when one was initialized, and `apply` said that the configuration was applied when the apply had only started. The commands now read the `status`: `state` says that the session is active and editable (`SESSION_INITIALISED`), that it is being initialized, applied or aborted, or that there is none (`NO_SESSION`, `SESSION_APPLIED`); `init` exits with 0 when the tenant is initializing or has initialized the session, `abort` when it is aborting or none is left, `apply` when it is applying or has applied, and each says to run `frodo dcc session state` where there is more to wait for. `apply --wait` ends when the session is applied, and with 1 when the apply did not start or did not go through; if the session is gone before it is reported as applied, it ends with 1 (see the next entry). With `--json` the answer is printed and the exit code is the same as without it: `init`, `apply` and `abort` exited with 0 whatever the answer said, and now exit with 1 when the tenant did not take the call.
- **What to change**: a script that runs `init`, `apply` or `abort` with `--json` gets exit code 1 where the tenant did not do what was asked; one that reads the sentences of these commands finds the new ones.

**Changed, with breaking changes: `frodo dcc session` knows every status of a Direct Configuration Control session, and `init`, `apply` and `abort` wait with a time limit**:

- **What changed, statuses**: besides the statuses above, the commands read `SESSION_INITIALISE_REQUESTED`, the steps of an apply (`MUTABLE_COMMIT_*`, `MUTABLE_RESTART_*`, `USERSTORE_COMMIT_*`, `SESSION_APPLY_REQUESTED`), `SESSION_ABORT_REQUESTED`, `SESSION_ABORT_PROGRESSING` and `MISSING_ESV`. `init`, `apply` and `abort` said that the tenant had not taken the call, and exited with 1, when it had only registered the request or was at a step of the apply.
- **What changed, waiting**: `init` and `abort` take `-w, --wait`, as `apply` does: `init` waits until the session takes changes, `abort` until it has ended. All three take `-T, --timeout <seconds>`, which needs `--wait`, as `config promote` does.
- **Breaking: a wait ends after 2700 seconds (45 minutes)**, with exit code 1, unless `--timeout` says otherwise. `apply --wait` had no time limit. The tenant is not told to stop: it goes on.
- **Breaking: `apply --wait` exits with 1 when the session is gone without being applied** (`NO_SESSION`): it was aborted. It said that the session had ended and exited with 0.
- **`apply --wait` ends at `MISSING_ESV`**, with exit code 1. It read the state for ever.
- **A failure says what to do next** and prints what the tenant sends besides the status, for example the names of the missing ESVs.
- **With `--json`** the four commands print JSON; they printed a JavaScript object, which a JSON parser refuses. With `--wait`, stdout holds one document, the last state that was read.
- **What to change**: give `--timeout` to a pipeline that may wait longer than 45 minutes. A script that matched the output of `--json` reads the JSON instead.

**Changed, with breaking changes: the OAuth2 client files are pulled and pushed by the library, and their secrets are variables named after the client (frodo-lib 5.0.0-100)** ([OAuth2 clients as a file set](https://github.com/rockcarver/frodo-lib/pull/1506)): `config pull oauth-clients`, `config push oauth-clients`, the OAuth2 clients of `config pull oauth2-agents` and `config push oauth2-agents`, and so the `oauth-clients` step of `config pull all` (it was part of the `oauth2-agents` step). The commands, their arguments, the config file and the layout are the same. This entry replaces what the entries below say about the names of these variables, and about these files holding no secret variable and being written without the ESV check.

- **Breaking, the names of the variables**: the client secret is `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET`, also in the files of `config pull apps` (it was named after the application). A key set that is not written is `APP_<REALM>_<ID>_JWKSET` for every type that has one (agents, AI agents, CIMD profiles, trusted JWT issuers, software publishers, OAuth2 clients and the clients of applications), where it was `<ID>_JWKSET`, or `APP_<REALM>_<NAME>_JWKSET` of an application ([records 0078](docs/decisions/0078-a-pull-never-writes-private-or-secret-key-material-and-the-variable-of-a-key-set-carries-the-realm-and-the-id.md) and [0079](docs/decisions/0079-an-application-folder-holds-everything-an-application-owns-and-its-variables-are-named-after-the-client.md), proposed). Files that were pulled before are pushed with the names that they hold.
- **Breaking, pull: a confidential client gets `${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}` as its `userpassword`** (also a public client that holds a password), with a warning that names the variable, unless it signs in with a key or a certificate (the next line) or a secret label supplies its secret (the entry on secret labels above). The file held no secret before. An override that gives `userpassword` as one placeholder or reference stays as it is. Any other secret of a client is a variable `${OAUTH_CLIENTS_<REALM>_<ID>_...}`.
- **No variable for a client that signs in with a key or a certificate** (frodo-lib 5.0.0-101, [leave the client secret alone for a client that does not sign in with one](https://github.com/rockcarver/frodo-lib/pull/1516)): a confidential client that authenticates with `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` and signs and encrypts no token with its secret gets no `userpassword`, also in the files of `config pull apps`. A `private_key_jwt` client whose token endpoint authentication signing algorithm is `HS256` or its like uses its secret and keeps the variable. What the client states decides, else what its agent group holds, else what it inherits; the agent groups of a realm are read once, when such a client names one, and when they cannot be read a warning says so and the client keeps the variable. AM applies the authentication method to OpenID Connect requests with the `openid` scope only: when a client uses its secret elsewhere, add the `userpassword` to its file, or a push that creates it creates it without one.
- **The list of the clients is read page by page**, at most 100 clients at a time, and each page of files is written as it arrives. A page that cannot be read fails the command, also with `--allow-failures`, and the other realms are pulled.
- **Breaking, pull: a client whose id is not one file name is a failed item**; it was skipped with a warning.
- **Breaking, push: a confidential client whose file holds no secret is refused** and nothing is written for it, because the write replaces the client and the tenant may not keep its secret. A client that authenticates with no secret needs none, and neither does one whose secret a secret label supplies (the entry on secret labels above); a `private_key_jwt` client with `HS256` or its like as the token endpoint authentication signing algorithm needs it. A file without a secret, of a client that needs none, is sent with `"userpassword": null` (frodo-lib 5.0.0-101), on which Cloud keeps the stored secret; a new client is created without one. A placeholder without a value, and an empty value of a secret or a key set, fail their file.
- **Breaking, push: a client that names an ESV that the tenant does not hold is refused**, and `--allow-unresolved-esv`, new on `config push oauth-clients`, writes it anyway.
- **Breaking, push: the files are read as the files of the agents are.** A link that leads out of the tree is refused (the OAuth2Client folder was followed), a link to nowhere or round in a loop fails the command (also one that is the agents folder), and of two files of a realm whose ids are one, or differ only in case, the second is a failed file (both were pushed).
- **The summary of a run names a client by its realm and its id**, `alpha/<client id>`, where it was `alpha/OAuth2Client/<client id>`.
- **What to change**: after the next pull, give the values under the names that the new files hold (`-E`, `--env-file` or the environment of the process). Add a `userpassword` to the files of confidential clients that need their secret and were pulled before or written by hand, for example `"userpassword": "${APP_ALPHA_MY_CLIENT_CLIENT_SECRET}"`.

**Changed: `frodo feature` lists and manages the features of IDM and of the environment (cloud)** (frodo-lib 5.0.0-79, [one list and install for the features of both frameworks](https://github.com/rockcarver/frodo-lib/pull/1349)). The features of the environment are the platform side of an Advanced Identity Cloud tenant, for example `remote-mcp`; reading them needs a service account with the scope `fr:idc:feature:read`, and installing or uninstalling one needs `fr:idc:feature:*`.

- **`feature list`** lists both sources. Without `-l, --long` it prints the ids and nothing else, one per line, sorted by id; an id that both sources hold is printed once. The ` (not installed)` that followed an id is gone. `-l, --long` prints one row for each feature of each source, in the same order, with the columns `Id`, `Source`, `Status`, `Installed Version` and `Available Version`, and `-` where no version is installed. A login that cannot read the cloud features lists the IDM features and says so in one line on stderr, with exit code 0. `--source idm` and `--source cloud` list one source and read no other. `--json` is new.
- **`uninstalled`** is the word where `feature` commands said `not installed`: in the picker and in the messages of `install`, `uninstall` and `validate`. `list --long` and `describe` show a status, and `-` for the installed version of a feature that has none. The platform gives an IDM feature no status, so the status that they print for one (`installed` or `uninstalled`) is read from its installed version; `--json` holds no status for it.
- **`feature describe`** prints a heading and label rows where it printed the object of IDM as JSON. `--json` prints JSON again, and its shape is new: `id` (was `_id`), `source`, `status` (cloud only), `installedVersion` (absent when uninstalled) and `availableVersions`.
- **`feature install`** and the new **`feature uninstall`** work for cloud features; `--wait` and `--timeout <seconds>` wait for the new status. `uninstall` refuses an IDM feature, whose install cannot be undone.
- **`feature validate`** checks IDM features only; for the id of a cloud feature it says so and exits with code 0.
- **What to change**: a script that reads the lines of `feature list` gets ids only, sorted: it adds `--source idm` to keep to the IDM features, and reads `--json` (an IDM row without `installedVersion`, or a cloud row with status `uninstalled`, is uninstalled) where it looked for ` (not installed)`. A script that parses `feature describe` adds `--json` and reads `id` instead of `_id`.

**Added: `--dcc`, to work in an open Direct Configuration Control session**, on every command of an Identity Cloud tenant: frodo then sends the header `X-Configuration-Type: mutable` with every request to static configuration, reads and writes, so that `journey import --dcc`, `script import --dcc`, `config push all-static --dcc` and the like take effect in the session. A read with `--dcc` shows the session's copy of the configuration; a read without it shows what the environment serves, which changes when the session is applied. Static configuration is AM global configuration, realm scripts and realm configuration (not agents, OAuth2 clients, SAML providers or circles of trust), custom node types, and IDM configuration and schema; no other request carries the header (ESVs and the rest of the environment API, managed objects, internal roles, policies, governance). Open the session first with `frodo dcc session init` and end it with `frodo dcc session apply` or `abort`. The option exists on Identity Cloud only (another deployment is refused), is not saved as a default, is not read from the environment, and frodo never looks for an open session. `frodo mcp server start --dcc` gives it to the tools of that server. When the tenant refuses a write of static configuration as not editable, frodo now says after the error how to go on with a session. `FRODO_CONFIGURATION_HEADER_OVERRIDES` and the header overrides of a connection profile work as before: they send their headers with every configuration request, dynamic ones too. Nothing that was removed or renamed.

**Added: `frodo security mitigate` and `frodo security revert`** change the tenant: `mitigate` makes findings go away, after you approve each change, and records it in a journal file; `revert` puts back what that journal records. `frodo security` is an experimental feature. On a Cloud tenant, frodo makes the sign-in cookie of a realm HttpOnly, and makes a journey of a journey finding inner tree only (level 1) or disables it (the hard stop); `revert` puts each back, and only from an entry of the journal that a mitigation could have written: its settings and values are ones that `mitigate` writes, and its finding id is that of what the entry names, in its realm. `mitigate -a` changes a journey only when `--level` is given, and otherwise lists the journey findings and leaves them. Every other change is shown and refused. The guide is [the security workflow](docs/SECURITY_WORKFLOW.md#fix-a-finding-with-mitigate-and-revert-it).

**Changed: a connection profile no longer saves header overrides that an environment variable gave, and `'{}'` removes saved ones**: `FRODO_AUTHENTICATION_HEADER_OVERRIDES` and `FRODO_CONFIGURATION_HEADER_OVERRIDES`.

- **What changed**: a command that logged in from a saved profile with one of these variables set could write the headers into the profile, and every later run of that profile then sent them without the variable. The variables now apply to the process that has them only. `conn save` and `conn set` save what is given to `--authentication-header-overrides` and `--configuration-header-overrides`, as before, and `'{}'` removes the saved headers of that kind; it used to leave them.
- **What to change**: look for headers that a profile holds without you meaning it to (`frodo conn describe <host>`, the lines `Authentication Header Overrides` and `Configuration Header Overrides`) and remove them with `frodo conn set --configuration-header-overrides '{}' <host>`. A saved `X-Configuration-Type: mutable` sends every configuration write of that profile to the Direct Configuration Control session that the tenant has open. To keep headers in a profile, save them with `conn set`; setting the variable no longer does it.

**Breaking change: a connection profile no longer saves what only an environment variable gives unless you ask to save it**: the save that a command does on its own.

- **What changed**: a command that signs in from a saved profile saves the profile again, and the `log` commands save a log API key that they create. In 4.x these saves also wrote the values of `FRODO_IDM_HOST`, `FRODO_USERNAME`, `FRODO_PASSWORD`, `FRODO_LOG_KEY`, `FRODO_LOG_SECRET`, `FRODO_SA_ID`, `FRODO_SA_JWK`, `FRODO_AMSTER_PRIVATE_KEY`, `FRODO_AUTHENTICATION_SERVICE`, `FRODO_LOGIN_CLIENT_ID`, `FRODO_LOGIN_REDIRECT_URI` and `FRODO_IGA`, so that what was set for one run stayed in the profile. They do not any more. `conn save`, `conn set`, `login --save` and `log key create --save` store these values as before, and so do options that are typed.
- **What to change**: if a profile is meant to keep such a value, save it with one of those commands. Look at your profiles for values that got there without you meaning it (`frodo conn describe <host>`).

**Breaking change: a push fails on a link that leads nowhere or round in a loop** ([a link is not a missing folder](https://github.com/rockcarver/frodo-cli/issues/1646)): `config push`, `config push all-static` and `config import -A` left such a folder or file out with exit code 0, or said that it was not there. They now name the link (`The link 'realms/alpha/realm-config/agents' leads nowhere.`), do the rest of the run, and exit with 1 (`--allow-failures` acts as for any failed item). A tree without links is pushed as before. What else changes for a tree with links:

- A realm folder that is a link to a folder inside the tree is pushed by every push; `push oauth-clients`, the OAuth2 clients of `push oauth2-agents` and `push saml` of every realm left it out without a word. One that leads out of the tree is a failure (`leads out of the folder of the file set`) of those and of `push agents`, `push aiagents`, `push oauth-cimd-profiles`, `push oauth-issuers` and `push oauth-software-publishers`, which all left it out with exit code 0. So is a journey folder or a telemetry category folder that leads out of the tree.
- A folder below `raw` that is a link is pushed by `push raw` when it stays inside the tree, and is a failure when it leads out of it or back to a folder above it; it was left out.
- A realm or application folder that is a link counts for what its applications own, so `push oauth-clients`, `push saml`, `push connector-definitions` and `push connector-mappings` leave such an object to `push applications`; they sent it.
- A marker `frodo-config-manager.json` that is a link to nowhere or round in a loop fails the command, also a pull: it was taken for no marker.
- **A link to a file that leads out of the tree is not followed either** (`leads out of the folder of the file set`): `push raw` fails such a file, and fails as a whole when the folder `raw` itself is such a link. What an application owns is not read through one: a marker `frodo-config-manager.json` that leads out fails the command (also a pull), and an `applications` folder, an application folder or its `application.json` that leads out fails the pushes that ask what is owned, as one that cannot be read does. `config import -A` writes nothing when `global`, `realm` or anything below them is a link that leads out of the folder. All of these were followed. **What to change**: copy the file or folder into the tree.
- **The import of one type from a folder (`import -A`) reads nothing through such a link either**, whether it is the link to a file or to a folder; a link that stays in the folder of the import (`-D`, else the current directory) is followed as before. The file is named as a failed file and the others are imported (`idm import -A`, `idm schema object import -D`, `mapping import -A` and `server import -A` read the whole folder, so they write nothing). All of these were followed. **What to change**: copy the file into the folder.

**Changed: `iga workflow export` writes the request forms of the workflow's request types, and `iga workflow import` writes them (frodo-lib 5.0.0-99)** ([request types are exported and imported with their request forms](https://github.com/rockcarver/frodo-lib/pull/1510)).

- **What changed**: with its dependencies (the default, not with `--no-deps`) an export held the request types that name the workflow without their forms. It now also holds the request forms that are assigned to those types or name them in their categories, and the request types of those forms, and `iga workflow describe` lists them.
- **On import**, `iga workflow import` of such a file writes these forms with their assignments. A request type has one form, so the form of the file takes the assignment of the type from the form that the environment had, also for the built-in request types of a built-in workflow. A form that the environment does not hold under the id of the file is written to the form of the same name that is assigned in the same way, where there is one, and is not created a second time; where there are several, the import of that form fails.
- **What to change**: a script that reads `requestForm` of the file finds more entries. To keep the forms of the target environment, import with `--no-deps` (which also leaves out email templates, events and the other dependencies) or remove the `requestForm` entries. A file written before this change holds no form that only a request type refers to.

**Changed: the journey checks of `frodo security` list guarded levels (frodo-lib 5.0.0-99)** ([three levels for the three journey checks](https://github.com/rockcarver/frodo-lib/pull/1509)): `security describe` and `security check describe` list up to three levels (inner tree only, no session, hard stop) where they listed one manual plan. A finding of `journey.session-not-gated` or `journey.gate-outcome-reaches-success` on a journey that no journey calls has no inner tree only level. In `--json`, `mitigation` holds these levels, with the strategy `guarded` (`assisted` from frodo-lib 5.0.0-105). `frodo security` is an experimental feature.

**Fixed: `frodo security mitigate -a --level 1` no longer takes `journey.session-not-gated-no-subject` on a journey that no journey calls**. `frodo security` is an experimental feature. This changes 5.0.0.

- **What changed**: unlike `journey.session-not-gated` and `journey.gate-outcome-reaches-success` above, `journey.session-not-gated-no-subject`'s own applicability already requires a journey with no callers, so its level 1 is still offered for such a finding. `-a --level 1` used to take it, which left the journey unstartable by name with nothing left to start it at all; it now leaves the finding as it is, with a reason that says so, and says to use `-i <finding-id> --level 1` instead, which still takes it after the usual question.
- **What to change**: a script that runs `-a --level 1` and expects every `journey.session-not-gated-no-subject` finding of a journey with no callers to be taken now finds it listed among what was left as it is; run `-i <finding-id> --level 1` for it directly if it still wants the change.

**Breaking change: an export encrypts the secrets it holds (frodo-lib 5.0.0-98)** ([exports encrypt secrets](https://github.com/rockcarver/frodo-lib/pull/1493), [secrets are never exported in the clear, exports encrypt them](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)). An `export` command wrote what a tenant answers in the clear.

- **What changed**: in the place of such a secret the file holds an entry `{ "$frodoSecret": { "version": 2, "algorithm": "scrypt-aes-256-gcm", "keyId": "...", "value": "..." } }`, and an `import` command opens it. Every `export` command does it, `agent export -A`, `service export -A` and the exports of `idm schema object`, `property` and `relationship` included. The export says how many secrets it encrypted and with which key.
- **An entry opens only where the export wrote it** (frodo-lib 5.0.0-102, [an encrypted secret is bound to its place](https://github.com/rockcarver/frodo-lib/pull/1518)): it is tied to the kind of object, the id that the object stands under and the path to the value, not to the realm or the host. An import refuses a file, and sends nothing of it, when an entry was moved or copied, or when the id, name or type of its object, or of an object on the way to it, was changed: put the secret itself in the place of the entry then. `config push raw` opens no entry. An entry of an earlier 5.0.0 prerelease (`"version": 1`) is not opened: the tenant keeps its value, a warning says so, and a new export writes the current form.
- **The key** is the value of the environment variable `FRODO_EXPORT_KEY` when it is set (export files only), else frodo's master key (`FRODO_MASTER_KEY`, else `~/.frodo/masterkey.key`). An export makes the master key file when there is none. An import never makes one.
- **An import without the key** writes everything else and keeps the secrets of the tenant: a value that the tenant does not have is left out, a new object is created without it, and an object whose file changes where a kept value would be sent (a host or URL, for example) is left unchanged, each with a warning. A new script or custom node whose source is encrypted is not created, which fails the command (`ENCRYPTED_SECRET_NOT_KEPT`).
- **Extracted files**: a script or source that holds a secret is encrypted and stays in its JSON file; `--extract` writes no file of its own for it, and says so.
- **`idm export --raw`** encrypts too, so a file with a secret is no longer one that can be copied into the `conf` directory of IDM.
- **Where used**: `-u, --usage` of `script` and `esv` opens the encrypted values in memory, so that a use inside one is found; without the key it says that it did not look there.
- **Two exports differ**: every export encrypts anew, so a file with secrets is not the same from one export to the next.
- **What to change**: move export files between machines with the same `FRODO_EXPORT_KEY`, or keep the master key of the machine that wrote them. A script that reads a secret out of an export file finds the entry there. Do not import such a file with a frodo that predates this change: where an object has no schema, such as IDM configuration, it stores the entry itself as the value.
- **Not changed**: `config pull` and `config push`, ESV secret values (encrypted with the keys of the tenant), ESV variables, and the MCP tools, which neither encrypt nor open.

**Changed: `frodo security` has security profiles, risks that rise on dates, and more checks (frodo-lib 5.0.0-98)** ([security profiles and date-bound risk](https://github.com/rockcarver/frodo-lib/pull/1494), [checks of published keys, SAML 2.0 entities and secret mappings](https://github.com/rockcarver/frodo-lib/pull/1504), [a check of mappings to a missing ESV secret](https://github.com/rockcarver/frodo-lib/pull/1507)). `frodo security` is an experimental feature. The guide is [the security workflow](docs/SECURITY_WORKFLOW.md).

- **What is new**: a profile is always in force, `nist` unless `--profile` or the `"profile"` of `.frodo/security-scan/config.json` names another; `security profile list` and `security profile describe -i <id>` show them. `--as-of <date>` of `scan`, `describe` and `baseline diff` previews a later day. New checks look at post-quantum algorithms (`info` today), published keys, SAML 2.0 entities, secret mappings (families `FED` and `KEY`), mappings that name an ESV secret that does not exist (`secrets.mapping-secret-missing`, high, Cloud only), the access rules of Identity Management and the certificates of a Cloud Environment. `security check validate -f` also takes a profile file.
- **What belongs to no realm** (Identity Management, Cloud Environment) is scanned once, after the realms, so the `--json` array of a scan of every realm has one more report, with `environment.realms` empty. A scan of a named realm includes it, and `baseline create` and `update` for a named realm write it only with `--include-none-realm`. `--realm-only` leaves it out.
- **Output**: the heading of a report names the day that it was evaluated on, a line `Cryptography deadlines` the days on which findings rise, and a line `Profile:` the profile when that is not `nist` (`--json` always holds `profile`, `evaluatedOn` and `upcoming`); the table of `check list` has a column `Next risk`, and it and `check status` print `Evaluated: <day>`, with a line `Profile:` above it only when the profile is not `nist`; `describe` says the next step in the `Risk` row. A run warns about every policy value that the profile or the policy file sets differently from the default, and names it.
- **A browser or device login** does not get the scope that certificates are read with, so a Cloud scan is now incomplete (exit code 2) and writes no baseline. Use a service account, or `--realm-only`.
- **A service account** needs the scope `fr:idc:esv:read` for the check of mappings to missing ESV secrets, which lists the secrets; a login with your own client or a login scope that leaves it out does not get it. Without it the scan is incomplete.
- **More is read** in each realm (published keys, SAML providers, secret stores); a source that cannot be read leaves the scan incomplete.
- **What to change**: a custom layer that uses the namespace `idm`, `env`, `saml` or `secrets` is refused now, and so is a policy file with a key that the library does not know. A script that reads the reports of a scan of every realm expects the one more report.

**Breaking change: `config pull raw` writes a variable in place of a secret**, as the other pulls do ([every pull says what it does with secrets](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)).

- **What changed**: a secret that the tenant answers in the clear, or that an `overrides` of the config file puts in, is `${RAW_...}` in the file and on `--stdout`, and the command names each variable with the place, never the value. A reference (`&{esv.name}`, `${NAME}`), an empty value and an encrypted value (`$crypto`) stay as they are. An object whose secret no variable can stand for (a number, or a private key or an address with a password inside a script) gets no file, and the command fails for it (exit code 1; `--allow-failures` keeps it at 0, but not with `--path`).
- **What to change**: give each variable to `config push raw` (`-E`, `--env-file` or the environment of the process); it fails a file that names a variable without a value and sends nothing for it, also with `--stdin`. A file that an earlier version pulled still holds the value: pull it again, or delete it, and replace the secret if the file was shared.

**Breaking change: the proxy settings of npm are no longer read (frodo-lib 5.0.0-98)** ([the proxy support takes the pending updates](https://github.com/rockcarver/frodo-lib/pull/1505)).

- **What changed**: besides `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` (upper or lower case), frodo also read `npm_config_proxy`, `npm_config_http_proxy`, `npm_config_https_proxy` and `npm_config_no_proxy`, which npm sets for the programs it starts (`npm run`, `npx`) from its own configuration. They are ignored now, so a proxy that only the configuration of npm named is no longer used.
- **What to change**: set `HTTPS_PROXY`, and `HTTP_PROXY` and `NO_PROXY` as needed.

**Breaking change: `config pull` writes a variable in place of a secret (frodo-lib 5.0.0-97)** ([pulls of thirteen types write variables](https://github.com/rockcarver/frodo-lib/pull/1489), [the pulls of the other types too](https://github.com/rockcarver/frodo-lib/pull/1490), [every pull says what it does with secrets](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)).

- **What changed**: where an object holds a secret that the tenant answers in the clear, the file holds `${TYPE_REALM_OBJECT_MEMBER}` in its place, and the pull warns with the place and the name of the variable, never the value. The exit code is not changed by the warning. A reference (`&{esv.name}`, `${NAME}`), an empty value, a boolean and an encrypted value (`$crypto`) stay as they are. The names that pulls wrote already stay: the `&{esv...}` references of `connectors` and `remote-proxies` (`saml` writes variables since, see the entry on SAML providers above), `${APP_..._CLIENT_SECRET}` and `${APP_..._JWKSET}` of `apps`, and `${<ID>_JWKSET}` of a key set.
- **The commands**: `config pull` `agents`, `aiagents`, `apps`, `audit`, `authn`, `connector-mappings`, `connector-servers`, `connectors`, `email-provider`, `endpoints`, `idm-authentication`, `iga-workflows`, `journeys`, `managed-objects`, `nodes`, `oauth-cimd-profiles`, `oauth-issuers`, `oauth-software-publishers`, `remote-proxies`, `saml`, `schedules`, `scripts`, `service-objects`, `services` and `telemetry`, the agents of `oauth2-agents`, and so `all` and `all-static`.
- **No file at all**: an object whose secret no variable can stand for (a number, or a private key or an address with a password inside a script) is left out with an error, and the command ends with exit code 1 (`--allow-failures` keeps it at 0). `connector-servers`, `idm-authentication`, `service-objects` and `telemetry` wrote no file for a secret in the clear before; they write the variable now.
- **What to change**: give each variable to the push (`-E`, `--env-file` or the environment of the process). A push fails the object that names a variable without a value, and sends nothing for it. A push still takes a value that you wrote into a file yourself, except for a secret of `authn`.
- **Not changed**: `export` and `import`, `config pull secrets` and `config pull variables` (`config pull raw` follows the same rule since, see its own entry). `config pull oauth-clients` and the OAuth2 client files of `oauth2-agents` are written as before, apart from their key sets (the entry below).

**Changed: `config pull oauth-clients` and `config pull oauth2-agents` also leave out a key set that cannot be read** ([a pull never writes private or secret key material](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md)): a `jwkSet` that is no JSON, or holds a private key in another form (PEM, for example), is replaced by `${<ID>_JWKSET}` with a warning, like a set with a private key. Before, it was written into the file.

**Breaking change: the results of the MCP tools show secrets as `<frodo:masked>` (frodo-lib 5.0.0-97)** ([secrets are masked in MCP results](https://github.com/rockcarver/frodo-lib/pull/1487)). The tools of `frodo mcp server start` showed what the tenant answered.

- **What changed**: a secret of an object reads `<frodo:masked>`. A write that carries `<frodo:masked>` keeps the stored value of the same object at the same destination (host, URL, address); where it cannot, nothing is sent and the error says why (`MASKED_VALUE_NOT_KEPT`). No command and no tool can store the text `<frodo:masked>` any more. A call that makes a new secret, such as a log API key, still returns it.
- **What to change**: a client that needs the values has the person who runs the server start it with `frodo mcp server start --show-secrets`. The option is new, is never a saved default, and no tool call can set it. With it, what a call that succeeded answers is written as the tenant holds it, headers such as `Authorization` included; only what the server holds for its own connection reads `<redacted>` there, and errors and logs are redacted as without it.

**Changed: security reports hide more (frodo-lib 5.0.0-97)** ([secrets are masked in security reports](https://github.com/rockcarver/frodo-lib/pull/1487)): a PEM private key, and the value of `name=value` or `"name":"value"` when the name is that of a secret, are written as `***`. A mitigation is not journaled, and so not applied, when a value that it would keep holds one of them.

**Changed: `frodo shell` masks the secrets that it recognizes in its history.** The history, in the terminal and in the web console, kept every line as it was typed.

- A recognized secret is kept as `<redacted>`, so a line that is recalled holds `<redacted>` too: what follows the name of a secret (`password: ...`, `token = ...`, also when that is the name of a variable), the values of the secret options of frodo (`--password`, `--value` and the others), and in a line that is typed as a command of frodo every word from the fourth on (option names not counted), which is where a password that is an argument stands. Anything else is kept as it is typed, for example a secret that is an argument of a function (`state.setPassword('x')`).
- Opening the shell makes every history file in `shell-history/` of the frodo config directory readable by its owner only (mode 600; Windows has no such modes), also the files of earlier versions. The lines of `shared-v2.txt`, the file that the shell writes, are masked when the shell next writes it. The files of earlier versions (`default.txt`, `shared.txt` and one for each host) are not rewritten: what was typed is still in them in the clear.
- **What to change**: delete those older files if you ever typed a secret into the shell.
- The web console shows the messages of its engine process without the secrets that are recognized. What a script prints or returns is shown as it is.

**Changed: `conn describe` prints the host of IDM without its user name and password**, as it prints the host of the connection; `--show-secrets` prints them.

**Breaking change: an argument that a command does not take is refused** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): `frodo conn list extra` printed a warning, ran and exited 0. It now exits 1 with `error: too many arguments for 'list'. Expected 0 arguments but got 1.` (the counts, never a value) before the command logs in, so a realm that is typed on a command that takes none can no longer be read as the user name.

- **What to change**: remove the extra argument.

**Breaking change: options that cannot be combined are refused** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): these command lines ran and silently ignored one of the two options. They now exit 1 with commander's `cannot be used with` error.

- `-i` with `-n`: `node describe`, `node type describe` (also `-t` with `-i` or `-n`, which it refused already with a message of its own) and `script describe`.
- `-f` with `-A`: `oauth client import`, `role import`, `saml import`, `saml cot export`, `saml cot import` and `script import` (also `-w` with `-f`, which never watched).
- `-i` with `-a`, `-a` with `-A`, and `-f` with `-A` on `journey validate` (the last one had a message of its own, `-f cannot be combined with -A`).
- `-i` with `-a` on `log key delete`: it deleted the one key and ignored `-a`. The help called `-i` a regular expression filter with `-a`, which was never read.
- `-x, --no-extract` with `-a` on `idm export` and `mapping export`, and with `-a` or `-A` on `idm schema object export`.
- `--no-deps` with `-a` or `-A` on `connector export` and `connector import`, which never include mappings for them.
- **What to change**: drop the option that had no effect.

**Breaking change: `frodo journey prune` asks as every delete of many does** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): it takes `-y, --yes` and `-d, --dry-run`. Without a terminal it is refused before the login unless one of them is given, and a no at the question is exit code 1.

- **What to change**: a script adds `-y`; `-d` shows what would be deleted.

**Breaking change: the exit codes follow one rule** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): 0 is done, or nothing needed doing (quitting a viewer or stopping a server is its normal end); 1 is not done: failed, refused, or you said no or cancelled; 2 is "could not check everything", where the help says so; 130 is interrupted with Ctrl+C. `&&` reads 0 as "that happened, carry on", so `frodo journey delete --all … && frodo journey import --all …` does not import after a no.

- A no at `esv apply` is exit code 1 (it was 0).
- `conn delete` of a profile that is not there is exit code 1 (it was 0).
- Leaving the pickers of `conn`, `settings` and `settings theme` with Escape is exit code 1 (it was 0). So is every other cancel: a double Escape, and Cancel or Escape at the "Ready to run?" step or on the connection page.
- Ctrl+C at a prompt is exit code 130 (it was 1), as Ctrl+C of a run with no prompt is.
- `log tail` that is stopped with Ctrl+C, SIGTERM or SIGHUP exits 0 (a shell saw 130, 143 or 129).
- A delete of one object that `-i` or `-n` names exits 1 when it does not delete it, also with `--allow-failures`, as a pull, an import and a push of one named object do. A delete that takes several operations for the object it names keeps the option: `app delete` (unless `--no-deep`), `authz set delete` (a set that is not there still exits 1), `connector delete --deep`, `esv secret version prune`, `idm remote-proxy teardown` and `journey delete --force` or `--deep`.
- `mcp server stop` with no server on the port exits 0: there is nothing to stop (it was 1).
- **What to change**: a script that reads 0 after a no, after `conn delete` of a profile that may be gone, or after `--allow-failures` with a delete of one named object has to handle exit code 1; one that took 1 from `mcp server stop` for "no server" has to look at the message; one that took 130 or 143 for the normal stop of `log tail` accepts 0.

**Behaviour change: `frodo authz set delete -a` keeps a policy set whose policies could not be deleted** ([a set with a policy that stays](https://github.com/rockcarver/frodo-cli/issues/1829)): the delete of such a set is not sent, also with `--allow-failures`, as with `-i`. Before, it was sent. **What to change**: nothing; run the delete again once the policies can be deleted.

**Breaking change: `--clean` of `config import` and of `service import -a` or `-A` asks first** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): it deletes every service that the import holds and writes it again, and asked nothing. Both commands take `-y, --yes`. Without a terminal and without it the import is refused before the login. `service import` of one service (`-i`, or a file without `-a`) does not ask.

- **What to change**: a script that passes `--clean` adds `-y`.

**Breaking change: `-d` is not `--default` on `config import`, `script import` and `server import` any more** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): `-d` is the dry run on every command that has one, so a person who expects one got an import. The exports keep `-d, --default`.

- **What to change**: write `--default`.

**Breaking change: `-f` is not `--force` on `iga workflow delete` and `idm schema object delete` any more** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): `-f` is the data file, and an option that makes a command destructive has no letter.

- **What to change**: write `--force`.

**Changed: every delete of many has a dry run, and every dry run has `-d`** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): `agent delete`, `agent gateway|java|web delete`, `agent ai delete`, `aiagent delete`, `authz policy|set|type delete`, `idm remote-proxy delete`, `iga workflow delete`, `log key delete`, `oauth client delete`, `saml delete`, `secretstore delete` and `secretstore mapping alias delete` take `-d, --dry-run`, also with `-i`. `-d` is a spelling of the `--dry-run` of `admin hide-generic-extension-attributes`, `admin show-generic-extension-attributes`, `admin repair-org-model`, `esv secret version prune`, `idm remote-proxy setup`, `idm remote-proxy teardown` and `mcp server start`, and `login setup` takes `-y` for `--yes`.

- **What to change**: nothing.

**Changed: some options have new names, and the old names still work** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): the help, the errors and the command that an interactive run prints use the new name.

| Command                                              | Old name                        | New name                              |
| ---------------------------------------------------- | ------------------------------- | ------------------------------------- |
| `idm delete`                                         | `-i, --id`                      | `-i, --entity-id`                     |
| `service delete`                                     | `-i, --id`                      | `-i, --service-id`                    |
| `config push csp`                                    | `-n, --name`                    | `-n, --policy-name`                   |
| `config push scripts`                                | `--filenameFilter`              | `--filename-filter`                   |
| `conn service-account add`, `describe` and `remove` | `--name`                        | `--service-account-name`              |
| `info`                                               | `-s, --scriptFriendly`          | `-s, --script-friendly`               |

- **What to change**: nothing.

**Changed: a `describe` or `delete` that needs an id says so before the login** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): `idm delete`, `saml describe`, `node describe`, `node type describe`, `agent ai describe`, `agent gateway|java|web describe` and `aiagent describe` logged in first and then failed, or sent a request without an id. Without the option they now exit 1 before the login, and on a terminal they offer a pick where they have one.

- **What to change**: nothing, unless a script reads the text of the error.

**Changed: three results are on stdout** ([one set of command line conventions](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md)): the table of `realm add-custom-domain`, of `realm remove-custom-domain` and of `admin create-oauth2-client-with-admin-privileges`, with its client id and secret, were written to stderr.

- **What to change**: a script that captured stderr for them reads stdout, and one that redirects stdout to a log now has the client secret in it.

**Breaking change: a host that holds a user name or a password is refused** ([a typed password is not printed](https://github.com/rockcarver/frodo-cli/issues/1659)): `https://user:password@host/am` as the host argument, in `FRODO_HOST`, `--idm-host`, `FRODO_IDM_HOST`, `--target` or `--source`, or typed at a prompt ends the command with exit code 1, before anything is sent. Messages that name the host would print the password. A text with an at sign is read as user information also without a scheme (`token@host`); the alias of a saved connection profile is accepted with one. A connection profile that an earlier version saved with user information is still found by its alias or a part of its host, and `conn list`, `conn describe`, `conn delete`, the `session` commands and the login lines print it without.

- **What to change**: give the host without user information, and log in with the username and password arguments or with a connection profile.

**Changed: `frodo security scan` and `frodo security baseline diff` print `[]` with `--json` whenever no realm was scanned**: also for a named realm, and for a run that a local file, the login or the baseline stopped. These runs printed nothing. The exit codes are unchanged. `frodo security` is an experimental feature.

- **What to change**: nothing, unless a script takes an empty output for a failed run: use the exit code.

**Breaking change: the `export` commands write only inside their folder, and the `import` commands read a `file://` reference only from the folder of the file that holds it.** `config push` and `config pull` did this already.

- **A reference that leaves its folder is refused**, and the command fails: one that goes above the folder of the file that holds it (`file://../x`), is absolute (`file:///x`), starts with a drive letter, holds `C:` or a control character, or leads out of the folder through a link. Before, the file was read and sent to the tenant. This is every `import` that follows `file://` references (`script`, `node`, `theme`, `server`, `mapping`, `idm`, `iga workflow` and `config import`).
- **A file that is named without a folder** (`-f sync.idm.json`, `-f managed.idm.json`) has its references resolved from the current directory by `idm import`, `mapping import` and `idm schema object import` too.
- **A name from the tenant that is not the name of one file or folder is written with `%XX`** (`a/b` is `a%2Fb`): the name of a theme, a mapping or a managed object, the id of a server or a workflow, and the key or the attribute names in the file name of an extracted script. The `/` of an IDM id (`endpoint/name`) stays a folder. Before, such a name made folders, and could place a file outside the folder of the export.
- **A name that is `.` or `..`, also as a part of an IDM id, is a failure** (exit code 1). `config export` then writes no further object of that kind.
- **A folder or a file in the export folder that is a link out of it is not written through**, and the export says which link (before, it wrote through it). This is for extracted scripts and HTML, and for the files of an IDM object, a mapping or a theme that are written into folders named after it.
- **No file is written through a link at its own place**, wherever the link leads, also inside the export folder: the JSON file of an export, the file that `-f` names, the files that are extracted from it, the files of `config pull raw`, and the file of `journey describe --output-file`. The command names the file, says that it is a link and fails (before, the file that the link led to was overwritten). A folder below the export folder (`-D`, or the current directory) that is a link out of it is not written into either; `-D` itself may be a link. `/dev/stdout` and the other links of `/dev` and `/proc` are written to as before.
- **What to change**: nothing for a tree that was exported from ordinary names. Copy a shared file that a reference takes from outside into the folder of the file that refers to it. A name with a `/` is exported to a new folder, so delete the old one. Remove a link that stands where an export writes, or name the folder that a linked folder leads to with `-D`.

**Changed: `frodo settings airgap show`, `frodo settings theme show` and `frodo settings update-check show` are now called `describe`**: the commands that print one of these local settings are named as on the other command groups. `show` keeps working as an alias until a major release removes it: it prints one notice on stderr that names the new command, and its output and exit code are unchanged.

- **What to change**: write `describe` instead of `show`. A script that fails on any line on stderr sees the notice until it does.

**Breaking change: `frodo security check describe` takes the check id as `-i, --check-id`, and `frodo security check validate` takes the layer files as `-f, --file`**: both commands are experimental, the positional forms are gone and have no alias. A command line that still uses them fails with `too many arguments for 'describe'` or `too many arguments for 'validate'`, exit code 1. Without the option a terminal is asked for the value (`describe` with a list of the checks, `validate` with the file picker), and without a terminal the command fails with `required option '-i, --check-id <id>' not specified` or `required option '-f, --file <file...>' not specified`, exit code 1.

- **What to change**: `frodo security check describe authn.lockout-disabled` becomes `frodo security check describe -i authn.lockout-disabled`, and `frodo security check validate layer.json` becomes `frodo security check validate -f layer.json` (several files: `-f first.json second.json`).

**Changed: `frodo security describe` shows the other ways of a journey finding that are as serious as its path (frodo-lib 5.0.0-95)** ([the other ways of a finding](https://github.com/rockcarver/frodo-lib/pull/1471)): the section `Journey path` showed one way. Where the library finds others, the sections are `Path 1`, `Path 2` and so on, at most five, followed by `and N more`, `and at least N more` or `there may be more` when not every way is shown. The evidence of such a finding, in `--json` of `describe` and `scan`, has `otherPaths` and `morePaths` beside `path`, and `morePathsIsMinimum` when there may be still more. A finding with one way is as before, and so are the ids, severities and fingerprints of findings and the baselines. `frodo security` is an experimental feature.

- **What to change**: nothing, unless a script reads the section `Journey path` from the text output, which is `Path 1` for a finding with other ways: read `evidence.path` and `evidence.otherPaths` of `--json` instead.

**Breaking change: the MCP server over HTTP requires a bearer token on loopback too**: `frodo mcp server start --transport http` without `--mcp-auth-token` or `FRODO_MCP_AUTH_TOKEN` makes a token at the first start, keeps it in the file `McpServerToken` of the frodo config directory (`~/.frodo`, or `FRODO_CONFIG_PATH`), readable by its owner only, names the file and answers a `POST /mcp` without the token with 401. Before, such a server on `127.0.0.1` asked for none. A token that you give is used as before, a bind on another host is refused without one as before, and stdio is unchanged. **What to change**: send the header `Authorization: Bearer <content of that file>` from the client, or start the server with `--allow-unauthenticated`.

**Breaking change: a push never fills a placeholder with a credential variable of Frodo**: `${NAME}` takes the value of `-E, --env`, else of `--env-file`, else of the environment variable of the process, but never of the environment for `FRODO_SA_JWK`, `FRODO_PASSWORD`, `FRODO_NEW_PASSWORD`, `FRODO_AMSTER_PRIVATE_KEY`, `FRODO_AMSTER_PASSPHRASE`, `FRODO_MASTER_KEY`, `FRODO_LOG_KEY`, `FRODO_LOG_SECRET`, `FRODO_AUTHENTICATION_HEADER_OVERRIDES`, `FRODO_CONFIGURATION_HEADER_OVERRIDES`, `FRODO_MCP_AUTH_TOKEN` or `FRODO_CI_PAT`. A file that names one fails to push and the variable is named. The same holds for the variable that `frodo esv secret import` looks a value up in. **What to change**: hand the value over under another variable name, or with `-E NAME=value`.

**Breaking change: a push never fills a placeholder with a credential variable of a CI system, a cloud provider or a package registry** (frodo-lib, see its `MIGRATION.md` for the whole list): with `frodo config push ...`, `${NAME}` is not read from the environment of the process for names such as `GITHUB_TOKEN`, `GH_TOKEN`, `ACTIONS_RUNTIME_TOKEN`, `CI_JOB_TOKEN`, `CI_REPOSITORY_URL`, `GITLAB_TOKEN`, `NPM_TOKEN`, `NODE_AUTH_TOKEN`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AZURE_CLIENT_SECRET`, `SYSTEM_ACCESSTOKEN`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CREDENTIALS`, `GCP_SA_KEY`, `DOCKER_PASSWORD` or `SSH_PRIVATE_KEY`, in any case of the letters. A file that names one fails to push and the variable is named. The names are exact: a variable that your pipeline names itself, such as `GOOGLE_CLIENT_SECRET` or `APP_ALPHA_MY_CLIENT_CLIENT_SECRET`, is read as before. The same holds for the variable that `frodo esv secret import` looks a value up in. A value from `-E, --env` or `--env-file` is your choice and is used whatever its name is. **What to change**: hand the value over with `-E NAME="$NAME"` or in an `--env-file`, or rename the placeholder.

**Changed: a command names the environment variables whose values it took**: when a `${NAME}` of a pushed file, or the value of a secret, was read from the environment of the process, the command ends with one line on stderr that lists the names, never a value. **What to change**: nothing, unless a script fails on any line on stderr.

**Breaking change: with `FRODO_NO_PROMPT` or `--no-prompt`, the login of a command to its environment does not go on from a service account to the user name and password**: a connection that holds a service account without a permission of a command, and also a user name and password, logged in as the user and could ask for a code, prompting turned off or not. Such a command now fails with the message that names the missing permission, and says that the user name and password were not used. A browser session is treated the same way. A login with a user name and password from the start, `--credential user` included, is made as before; one that needs a one-time code is refused, see the entry on commands that would ask. The same holds for the login to the receiving tenant of `frodo idm remote-proxy setup` and `teardown`, and for the tabs of `frodo shell --web --no-prompt`. A tab of `frodo shell --web` also reads no one-time code, with prompting on or off: a sign-in that needs one fails, where the tab stopped answering. **What to change**: give the service account the permission, or log in as the user from the start (`--credential user`).

**Breaking change: `frodo mcp server start` never logs in as the user by itself, and asks for no code once it serves**: on both transports, a tool call that needs a permission that the service account of the server lacks fails with the message that names it. Before, the server could log in with the user name and password of the connection and ask for a code on its standard input. A server over stdio whose own sign-in needs a code now ends with a message; a server over HTTP still reads the code of that first sign-in, unless `FRODO_NO_PROMPT` or `--no-prompt` is set. **What to change**: give the service account the permission, or start the server as the user (`--credential user`); a user that is asked for a code can do that over HTTP only.

**Changed: a write that is answered with a body the API does not send fails (frodo-lib 5.0.0-112)** ([a write that is not confirmed](https://github.com/rockcarver/frodo-lib/pull/1553)): a `PUT`, `POST`, `PATCH` or `DELETE` to a resource API that is answered with status 200 or 201 and a body that is not JSON, such as the sign-in page of a proxy, is an error (`the write is not confirmed`), and so is a `PUT` to AM or IDM that is answered with an empty body. Before, it was taken for a write that was made. The sign-in and OAuth 2.0 endpoints, and the install and uninstall of a cloud feature, are not checked. **What to change**: nothing, unless a proxy or gateway in front of the tenant answers writes itself: let the answers of the server through.

**Changed: a redirect to another server takes no credential along**: a redirect of the tenant or of the log API to another host or port is followed without any credential when the request only reads. A request that writes or signs in is refused, except where the HTTP client turns it into a read: a `POST` answered with 301, 302 or 303, and any request answered with 303, is followed as a `GET` without its body and without credentials. **What to change**: give the host that the requests end up at.

**Changed: a file with a secret in it is readable by its owner only**: an export or a saved key that holds private key material, an encrypted value or the value of a secret, such as the JWK file of `frodo admin generate-rfc7523-authz-grant-artefacts --save` or an export of secrets with `--include-active-values`, has the mode 0600. **What to change**: a job that reads such a file as another user changes the mode itself.

**Changed: control characters of tenant values are written out on a terminal**: a name, a description or a message of the tenant that holds a control sequence is shown with `\u001b` and the like in its place, in messages, tables, progress lines and prompts. Data that goes into a pipe or a file is unchanged, except the text of a table. **What to change**: nothing, unless a script reads such a character out of an error or a table.

**Changed: the OAuth proxy of the MCP server sends no browser to an address of the request, and checks who asks for a token**: with `--registered-client-id`, `/oauth2/authorize` answers a wrong `client_id` with 400 and no redirect, and `/oauth2/token` answers 403 to a request whose `Host` is not one of this server (see `--allowed-hosts`) or whose `Origin` is not local, as `/mcp` does. It does not follow a redirect of the upstream token endpoint. **What to change**: a client that reaches the server by another name needs that name in `--allowed-hosts`.

**Changed: a realm typed with slashes around it is that realm, so `/alpha` and `alpha/` are `alpha`** ([a realm typed as a path](https://github.com/rockcarver/frodo-cli/issues/1501)): the slashes at the start and the end come off the realm argument, `FRODO_REALM` and `--target-realm` of `frodo idm remote-proxy setup`, and a realm of slashes only is the root realm `/`. A sub-realm `/parent/child` is the same as `parent/child`. Before, the text went on as it was typed, and `/alpha` was not handled as `alpha`:

- `frodo config push themes /alpha`, `frodo config push all-static /alpha` and `frodo theme import` with `/alpha` wrote the themes under a new key `/alpha` of the theme document of the tenant (`ui/themerealm`) with exit code 0, and the realm `alpha` did not get them.
- `frodo config pull themes /alpha` wrote no file, with exit code 0.
- The password policy push and pull and `frodo config pull org-privileges` failed, and so did `frodo config pull all` and `pull all-static` with them.
- A pull did not apply what a `--config-file` holds for `alpha`.
- **What to change**: nothing in a command line or a script. A tenant that themes were pushed to with `/alpha` still holds that key, and no command removes it by itself. Push or import the themes again, so that the realm gets them. To remove the key, run `frodo idm export -i ui/themerealm <connection>`, delete the member `"/alpha"` below `realm` in `ui/themerealm.idm.json`, and run `frodo idm import -i ui/themerealm -f ui/themerealm.idm.json <connection>`.

**Breaking change: `frodo mcp server start` logs in with the credential that was asked for** ([the server ignored the asked credential](https://github.com/rockcarver/frodo-cli/issues/1765)): `--force-login-as-user`, `FRODO_FORCE_LOGIN_AS_USER`, `--credential` and `FRODO_CREDENTIAL` apply to the login of the server process, as to every other command. The server ignored them and logged in as the service account of the environment.

- **What to change**: remove the option or the variable from the command that starts a server which is meant to act as the service account.

**Breaking change: a chosen sign-in is the only one, and a saved preference beats a service account of the environment (frodo-lib 5.0.0-96)** ([a chosen sign-in is not exchanged](https://github.com/rockcarver/frodo-lib/pull/1486)): after `--force-login-as-user`, `--credential`, the browser or a preference of the connection profile, a command that needs more rights than that sign-in has fails and says that a held credential was not used, and a token refresh logs in with the same one again. Before, it went on to another one, typically the service account of the environment. A connection profile whose preferred sign-in is the user, the Amster key or the browser is used also when `FRODO_SA_ID` or `FRODO_SA_JWK` is set, where the service account logged in before; a service account given with `--sa-id` and `--sa-jwk-file` still comes first.

- **What to change**: where a job has to use the service account of its environment, run it with `--credential svcacct` or save the profile with `--preferred-credential svcacct`. Where a command needs more rights than the chosen sign-in has, choose one that has them.

**Changed: data fixes of `config push`, `service export` and `connector delete`, and refusals that name no typed value**:

- **`config push saml -i`** pushes, of the circles of trust, only the ones that list the named provider as a member (`<entity id>|saml2`), and none when no provider file holds the name. Before, it pushed every circle of trust of the realm ([push saml -i pushes every circle of trust](https://github.com/rockcarver/frodo-cli/issues/1776)).
- **`service export -a` and `-A`** write the services that can be read when one cannot (an id that is not a plain id, such as `a;b`), name that one in the summary and exit with code 1, or 0 with `--allow-failures`. Before, no file was written ([one service id stops the export](https://github.com/rockcarver/frodo-cli/issues/1780)).
- **`connector delete -a` asks nothing over a plan that lists an id that is not a plain name**: it says so, deletes nothing and exits with code 1, also with `--allow-failures`, as `service delete -a` and `service cors delete -a` do. Before, it asked, and a yes deleted the other connectors. `-a -y` still deletes the others.
- **A folder at the start of a path that is spelled otherwise** (`Realms` for `realms`, `Access-Config` for `access-config`) fails a push with a line that names both, on every disk. Before, a push took it for a folder that is not there.
- **A refused command line names no typed value**, because the typed word can be a password: an unknown option is named without what follows its name (`error: unknown option '--pasword'`; `-p` for `-pSecret`), an unknown command by the group that does not know it (`error: unknown command for 'frodo journey'.`), and a realm that is none as `error: command-argument value is invalid for argument 'realm'.` (`the value of FRODO_REALM` when it comes from the environment). A value that an option or argument refuses is not printed either; the words that say what is wanted stay (`error: option '--timeout <seconds>' argument is invalid. It must be a number of seconds, 0 or more.`). An empty value is shown as `''`. Before, each printed the typed word.
- **What to change**: nothing, unless a script relies on `push saml -i` for every circle of trust (leave out `-i`) or matches the text of one of these refusals. Rename a folder that is spelled otherwise.

**Changed: pushes, imports and exports follow frodo-lib 5.0.0-96** ([data bugs of the push, import and export paths](https://github.com/rockcarver/frodo-lib/pull/1485)):

- **Legacy mappings** are written without their derived `_id` and `syncAfter`, and every other entry of the `sync` configuration stays as the tenant holds it (`mapping import`, `rename` and `delete`, `config import`, `config push connector-mappings`).
- **A placeholder value inside a JSON string** is read as escaped when it can be (`ab\"cd`, `line1
line2`) and is otherwise taken as it is, and an export with `--env-file` writes `${NAME}` also for a value with a quote, a backslash or a line break. An import refuses a value without quotes that is not one JSON value, and a placeholder in a member name.
- **A SAML2 provider whose metadata names another entity id** is refused and nothing is written, and a full import writes the providers before the circles of trust.
- **A full export** leaves out only a service that cannot be read, and a journey export names every node that it cannot read.
- **A push names a folder that is spelled otherwise** (`sync/RCS` for `sync/rcs`) instead of taking it for one that is not there.
- **Sub-realms (ForgeOps and classic)** are addressed by their path, and the themes, the password policy and the organization privileges of a sub-realm are not written.
- **Debug output, curl output and error views** write `<redacted>` in more places, for example for a device code, the headers of a log exporter or a signature in a URL (`--curlirize-secrets` shows the curl output unmasked).

- **What to change**: nothing for most trees. Write `\\` where an env value that reads as escaped has to keep a backslash, and quote a placeholder whose value is not one JSON value.

**Changed: `frodo security describe` shows the path of a journey finding as a table**: the section `Journey path` was three columns (`Node`, `Node type`, `Outcome`) between a line `Start` and a line `Success: <how>`. It is a table in a box now, with the columns `#`, `Node type`, `Node` and `Outcome`: the first row is `Start` (node type `EntryNode`), the last `Success` (node type `SuccessOutcomeNode`) with how it is reached as its outcome. On a narrow terminal the cells wrap, and below that each node is two lines, numbered. `--json` is unchanged. `frodo security` is an experimental feature.

- **What to change**: nothing, unless a script reads that section from the text output: read `evidence.path` of `--json` instead.

**Breaking change: a secret, and an option with a write effect, is never saved as a default** ([secrets as defaults](https://github.com/rockcarver/frodo-cli/issues/1767), [options with a write effect](https://github.com/rockcarver/frodo-cli/issues/1769)): `--passphrase`, `--value` of `esv secret create` and `esv secret version create`, `--mcp-auth-token`, `-E, --env`, `--prune`, `--rotate-secret`, the `--re-uuid` options, `--repair`, `--no-validate`, `--not-validate`, `--include-active-values`, `--show-secrets`, `--allowed-hosts`, `--external-idp-issuer`, `--policy`, `--transport` and `--bind-host` of `mcp server start`, `-F, --force-update`, `--env-file`, and `--default` and `--no-deps` of the imports and pushes count on the command line of the run only. `--save-defaults` does not write them, one that an earlier version saved is not applied, and `frodo settings defaults` does not print the secrets among them.

- **What to change**: give the option on the command line, also in scripts that relied on a saved default. A command that fails now because another saved option needs one of these (for example `--dry-run` without `--prune`, or `--external-idp-audience` without `--external-idp-issuer`), and a saved secret that should leave the disk, are removed with `frodo settings defaults --clear "<command>"`.

**Changed: an unknown Identity Governance status keeps what Identity Governance provides, and a stored `isIGA: false` is not used any more (frodo-lib 5.0.0-94)** ([the status stays unknown unless a login found it out](https://github.com/rockcarver/frodo-lib/pull/1468)): when a login cannot find out whether a PingOne Advanced Identity Cloud environment has Identity Governance (the scopes of service accounts cannot be read, or it is a browser or device login, which does not read them, and the connection profile does not hold `isIGA: true`), a delete of all endpoints, schedules or email templates, and `frodo config delete`, keep the items of Identity Governance. A `false` that a connection profile holds is ignored and a service account login asks the environment again: one with Identity Governance that was recorded as without it has its parts in a full export and in the application commands again. The status, and a detected deployment type, are not carried over to another environment. **What to change**: if the environment has no Identity Governance and you want those items deleted or those parts left out, set `FRODO_IGA=false`.

**Changed: `--debug` output masks credentials**: the values of sensitive names, bearer values, passwords of URLs and the values of the current connection are written as `<redacted>` in debug lines. There is no option that shows them.

- **What to change**: nothing, unless a script reads a value from the debug output.

**Breaking change: a delete by id addresses exactly the object that the id names, or sends nothing (frodo-lib 5.0.0-94)** ([the delete by id](https://github.com/rockcarver/frodo-lib/pull/1469)): an id that holds a `?` or a `;`, and for most types one that holds a `/`, is refused; no delete is sent for it, it counts as failed, and the exit code is 1. The `-i` options refused such ids before, so this concerns ids that the environment gives, as in a delete of all or in `frodo app delete -n <name>`, which looks the id up by the name (see also the entry on `frodo app delete -n`, which refuses such an id itself, in the run and in its dry run). An id that holds a `%` is now sent so that the server reads that id and no other. `frodo config pull journeys` does not request a journey whose id holds a `/` any more: it reports `the journey could not be read` without `(HTTP 404)`. **What to change**: nothing, unless an environment has an object with such an id: Frodo does not delete it any more, so remove it another way.

**Breaking change: `frodo app delete -n` refuses an application whose id is not a plain name** ([the dry run of a named delete](https://github.com/rockcarver/frodo-cli/issues/1833)): the id that the environment gives for the name is checked like the ids of `frodo app delete -a` (no `/`, `\`, `?`, `#`, `%`, `;`, `..`, control or invisible characters). No delete is sent for it, the run and the dry run name the application and exit with 1. Before, the dry run said that it would be deleted. `--no-deep` is not changed. **What to change**: nothing, unless an environment has an application with such an id: remove it another way.

**Breaking change: `--allow-failures` does not forgive a pull, an import or a push of one named object** ([a named pull under the option](https://github.com/rockcarver/frodo-cli/issues/1691)): when a command names one object and that object, or something that it needs (a script or an inner journey of a journey, a part of an application, a library script, a custom relationship schema of a managed object), is not delivered, the exit code is 1 with or without the option. Every failure of such a run counts, also that of a second object of the same name, or of a realm that could not be searched. This concerns `frodo config pull <kind>` and `frodo config push <kind>` with `-i` or `-n`, `config pull` with `--set-id`, `--cot-id` or `raw --path`, `config push csp -n`, `config push raw --path` when the path is that of one file, `frodo script import -i` and `-n`, and `frodo iga event import -i` and `-n`. Before, many of them printed the failure and exited with 0 under the option. `-a`, `-A`, a `--config-file`, a `--filename-filter`, a `push raw --path` that is only a part of a path and a command that names no object honour the option as before. A named email template that the tenant protects is not delivered either: `config push email-templates -i` of it says so and exits 1, with or without the option, where it exited 0; a push of all the templates skips it as before. **What to change**: a script that relied on exit code 0 for a named object has to handle the failure.

**Breaking change: `frodo oauth issuer import` fails an issuer that the server stored without an attribute that it refused** ([the issuer import](https://github.com/rockcarver/frodo-cli/issues/1350)): the command names the refused attributes and exits with 1, as `config push oauth-issuers` does; the issuer stays stored without them. `--allow-failures` accepts it with `-a` and `-A` only, not with `-i` or for the first issuer of a file. Before, the command printed a warning and exited with 0. **What to change**: remove the refused attributes from the file, or add `--allow-failures` to an import with `-a` or `-A`.

**Changed: error output shows `<redacted>` where the answer of the server holds a secret (frodo-lib 5.0.0-94)** ([no secrets in what an error says](https://github.com/rockcarver/frodo-lib/pull/1466)): the lines of a failed request (`Detail:` and the others), debug messages that quote an answer and `--curlirize` output replace the value of a member that is named like a secret, such as a password, a client secret, a token or a member called `key`, with `<redacted>`. What is sent does not change, and `--curlirize-secrets` shows the curl output unmasked. **What to change**: nothing, unless a script reads such a value out of the error output.

**Changed: the help and the confirmation of `frodo authz set delete` say that the policies of a set are deleted with it**: `-i` and `-a` already deleted every policy of a policy set together with the set, and the help named the policy sets only. What is deleted is the same as before. **What to change**: nothing, unless a script matches the text: the warning and the question of `-a`, and its refusal without a terminal, say `all policy sets and their policies` where they said `all policy sets`.

**Breaking change: a delete of all endpoints, schedules or email templates keeps the ones of Identity Governance** ([the built-in IDM configuration](https://github.com/rockcarver/frodo-lib/pull/1452)): `frodo idm endpoint delete -a`, `frodo idm schedule delete -a`, `frodo email template delete -a` and the `endpoints`, `schedules` and `email-templates` steps of `frodo config delete --all` deleted what Identity Governance provides together with yours. In a PingOne Advanced Identity Cloud environment with Identity Governance they leave it now: its endpoints, schedules and email templates ([the migration guide of the library lists them](https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md)). Each one that is left is named in a line (`Keeping built-in schedule: RefreshAllItems`), also in a dry run and in the plan, and `config delete` names them in its `Never touched` line, where the environment has or may have Identity Governance. The exit codes are the same; when nothing else is there, the command says `No schedules found to delete.` and the like. Without Identity Governance, and on ForgeOps and classic deployments, nothing changes, and `FRODO_IGA=false` says that the environment has none. A delete by name (`-i`) deletes the one you name, one of Identity Governance included, and `frodo idm delete -i` is as before. **What to change**: a script that relied on `-a` to remove one of them deletes it by name.

**Changed: `frodo connector server delete -i` deletes through the library** ([the delete of a connector server](https://github.com/rockcarver/frodo-lib/pull/1453)): the requests, what is written, the exit codes and the lines of a delete that succeeds are as before. When a delete does not go as planned (the server clusters that list the connector server changed after they were looked up, or the configuration does not read back as it was written), the message is the library's, in nearly the same words, and a line of advice follows it; the message about a connector server that someone else removed after it was looked up is as before. The exit code is 1, also with `--allow-failures`, as before. The message of a request that failed starts `Error deleting connector server <name>`. `connector server delete -a` is as before.

**Breaking change: proxy auto-config (PAC) scripts are not supported any more (frodo-lib 5.0.0-93)** ([the library drops PAC support](https://github.com/rockcarver/frodo-lib/pull/1462)): a value of `HTTP_PROXY`, `HTTPS_PROXY` or `ALL_PROXY` (or their lower case forms), or of the npm setting `npm_config_proxy`, `npm_config_http_proxy` or `npm_config_https_proxy`, that starts with `pac+` (`pac+http://`, `pac+https://`, `pac+file://`, `pac+ftp://`, `pac+data://`) names a script, which was run to choose the proxy. A request that such a value applies to is refused now before anything is sent, with exit code 1 and a message that starts `Proxy auto-config (PAC) scripts are not supported`; it is not sent without a proxy instead. A host that `NO_PROXY` names is reached directly as before, and every other proxy setting works as before. The CLI no longer contains the script interpreter and the FTP client that served those scripts. **What to change**: set the variable to the address of the proxy server itself (the one that the script names) and list the hosts that need no proxy in `NO_PROXY`.

**Breaking change: `frodo config pull endpoints` does not write the endpoints of Identity Governance any more (frodo-lib 5.0.0-93)** ([the built-in IDM configuration](https://github.com/rockcarver/frodo-lib/pull/1452)): in an environment with Identity Governance, `iga-api`, `igaapi` and `igaScheduleHandler` are left out, as the other built-in endpoints were already, also by the `endpoints` step of `config pull all` and `config pull all-static`. `config pull endpoints -i iga-api` ends with `Endpoint 'iga-api' not found.` and exit code 1. Folders of the three that an earlier pull wrote stay in the tree, and `config push endpoints` sends them as before: delete them if you do not want that. Without Identity Governance nothing changes.

**Changed: a connection profile does not record `isIGA: false` any more when nobody asked (frodo-lib 5.0.0-93)** ([an unknown status stays unknown](https://github.com/rockcarver/frodo-lib/pull/1464)): `frodo conn save --no-validate` for a PingOne Advanced Identity Cloud environment wrote `isIGA: false` into the profile, and a later login did not ask again, so an environment with Identity Governance was taken not to have it. Now the profile holds no `isIGA` until it is found out. A profile that holds `false` already keeps it, but since frodo-lib 5.0.0-94 it is not used any more (see the entry on an unknown status above).

**Changed: the deletes of a whole type that the library offers leave the built-in configuration of IDM, in `frodo shell` and in the MCP server (frodo-lib 5.0.0-93)** ([the built-in IDM configuration](https://github.com/rockcarver/frodo-lib/pull/1452)): `frodo.idm.config.deleteConfigEntities`, `frodo.idm.config.deleteConfigEntitiesByType`, `frodo.email.template.deleteEmailTemplates` and the MCP capabilities of these names deleted every entity that the tenant listed. They now leave the endpoints that run a script file of the server, the endpoints whose context starts with `util` and `endpoint/linkedView`, and, in an environment with Identity Governance or where that is not known, the endpoints, schedules and email templates of Identity Governance ([the migration guide of the library lists them](https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md)). To delete them too, pass `includeBuiltIns` (`true`) as the last argument, or as the named argument of the capability. A listed id that holds a `?` or a `;` is not sent and counts as a failed delete. The delete commands of the CLI do not use these three functions; what their deletes of all keep is said in the entry on them above, and the rule on a listed id reaches `frodo journey delete -a` (the next entry). `frodo.cloud.telemetry.deleteTelemetry` and its MCP capability also refuse an empty exporter id now, which deleted every exporter: leave the id out to delete every one.

**Breaking change: `frodo journey delete -a` does not send a journey whose listed id holds a `?` or a `;` any more (frodo-lib 5.0.0-93)** ([the library refuses such a listed id](https://github.com/rockcarver/frodo-lib/pull/1452)): it is one failed journey, the other journeys are deleted, and the exit code is 1 unless `--allow-failures` is given. Before, it was sent as the tenant listed it, and `a?b` addresses `a`. The run names it with the line that other delete commands print for an id that they refuse (`Journey 'a;b' is listed in realm 'alpha' with an id that is not a plain name (...): it is not deleted, and no request was sent for it.`), and so it does for the ids that were never sent already: one that is blank, holds `#`, a backslash or a control character (the C0 block and DEL, not the C1 block), ends with a space, or has between its slashes a part that is `.` or `..`, and one whose `%` escapes, decoded up to three times, give a backslash, a control character, a slash or such a part (`%2e%2e`, `%252f`, `%00`). A dry run (`-d`) reports each of these as the run does, in the same `N of M deletions failed` summary and with the same exit code; it used to list them as `would delete` and to exit with code 0. On a terminal the plan before the question names them, and the question follows. The library function `frodo.authn.journey.deleteJourneys` does not send an id with `?` or `;` either, in `frodo shell` and in the MCP server.

**Changed: the security checks that come with Frodo give no console route any more (frodo-lib 5.0.0-93)** ([documentation instead of console routes](https://github.com/rockcarver/frodo-lib/pull/1456)): `frodo security describe` and `frodo security check describe` print no `In the console` row for them. The summary of a mitigation names the setting to change and the `Guides` section links the documentation, which the journey checks have now too. In `--json`, `manual.console` is not set for them. A check of a catalogue layer that gives a route shows it as before. `frodo security` is an experimental feature.

**Breaking change: `config pull all` on ForgeOps also pulls the IDM authentication configuration**: it writes `idm-authentication-config/authentication.json`, as `config pull all-static` and `config pull idm-authentication` do, and counts one step more. A step that fails fails the run, so a configuration that holds a secret in the clear (see the entry below on more member names) now ends the run with exit code 1 (`--allow-failures` keeps it at 0). `config push all-static` pushed the file before and still does.

**Changed: on a classic deployment `config pull all` runs its steps in the order of the library's list of configuration types**, as on the other deployment types: `agents`, `oauth-clients` (one step, `oauth2-agents`, before) and `saml` run after `services` and the OAuth steps, no longer early. The files and the exit code are the same. The requests, the lines of the output and the names in the summary of failed steps come in the new order. On a Cloud deployment the steps and their order are unchanged.

**Breaking change: the file-set pulls take more member names for secrets (frodo-lib 5.0.0-91)**: beside `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` and `token`, a member called `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`, `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` or `toolsInventoryUrl` counts now ([more member names are taken for secrets](https://github.com/rockcarver/frodo-lib/pull/1448)). A name is taken whole, in any case, with or without `_` or `-`: `headerPassword` is not one of them. A text in the clear under another name is written as the tenant holds it, so read a pulled file before you commit it. A line marked **Breaking** changes what a file holds, or the exit code of a run.

- **Breaking, pull: `config pull connectors`, `config pull apps` (`connector.json`) and `config pull remote-proxies` write a reference to an ESV** for a text at or below a member with one of these names, as they do at the older names (in a connector below `configurationProperties`), with one warning for each that names the place and the reference. `config pull saml` and the SAML providers of `config pull apps` write a variable there (the entry on SAML providers above). A number, a boolean, `null`, an empty text and a reference without a default stay in the file. `config migrate apps` writes an application as `pull apps` does, and the steps of `config pull all` and `config pull all-static` behave like the commands of their names.
- **Breaking, pull: `config pull connector-servers`, `config pull idm-authentication`, `config pull service-objects` and `config pull telemetry` refuse an object** in which a member with one of the added names holds a text or a number in the clear, at any depth: no file for it, exit code 1 (`--allow-failures` keeps it at 0). What these pulls take at the older names they take here too: a reference to a secret (`&{name}`) or an encrypted value for the connector servers and the IDM authentication configuration; also an empty text for telemetry; and for service objects a `${NAME}` placeholder that `overrides` give. A boolean, `null`, an empty text, and a list or an object that holds no text and no number are written as the tenant holds them.
- **`config pull connector-servers` and `config pull idm-authentication` no longer refuse `null` or an empty text** at a member with any of these names, older or added, such as `password: null`, or the `proxyPassword: null` of a server entry that was made from the template of IDM.
- **Push**: a push writes what the file holds. A push of a file that names an ESV that the tenant does not hold is refused, so create each new ESV and give it its value before you push (`--allow-unresolved-esv` writes the file anyway).
- **What to change**: after the next pull, create the ESVs that the new files name, in each target. Where a pull refuses an object, move the value into an ESV and reference it, or for a service object give the property a placeholder with `overrides`.

**Changed: `--curlirize` and the lines of a failed request replace more values with `<redacted>` (frodo-lib 5.0.0-91)** (part of the same [library change](https://github.com/rockcarver/frodo-lib/pull/1448)):

- In the body of a request it now also replaces the values of `sharedKey`, `customSensitiveConfiguration`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` and `toolsInventoryUrl`, and the `key` of an entry of `remoteConnectorServers`.
- A member `jwkSet` or `jwks` that holds a private or a symmetric key, a PEM private key or a text that cannot be read as a key set is replaced whole. A set of public keys, an empty set and a reference in the place of a set are shown.
- `--curlirize-secrets` shows the values in what `--curlirize` prints, not in the lines of the error of a failed request, and what is sent does not change.
- An error that you inspect in `frodo shell`, and its JSON, replace the same values in the request that it holds.
- The lines that a command prints for a failed request change too, with or without `--curlirize`: where the server repeats one of these values of the request in its answer, it is now `<redacted>`. With `--curlirize`, the headers of the answer to a request that holds one of these values are also printed as `<omitted>`, apart from a short list.

**Changed: `frodo security scan` and `frodo security baseline diff` can mark an accepted journey finding as changed (frodo-lib 5.0.0-91)**: of a node member called `adminApiKey`, `aicClientPrivateKey`, `customSensitiveConfiguration`, `jwtKey`, `jwtPem`, `oauthRefreshToken` or `toolsInventoryUrl`, a baseline now records only that it is there. An accepted finding of a journey with such a node, in a baseline that an earlier version wrote, is marked `(changed since you reviewed it)`. Nothing is reopened. To clear the mark, run `frodo security baseline update` and accept the finding again. `frodo security` is an experimental feature.

**Breaking change: a `config push` of an Identity Management configuration fills a placeholder once, where the file is read (frodo-lib 5.0.0-91)** ([a placeholder is filled once](https://github.com/rockcarver/frodo-lib/pull/1445)): `access-config`, `audit`, `connector-servers`, `cors` (its IDM filter), `email-provider`, `endpoints`, `kba`, `locales`, `managed-objects`, `org-privileges`, `password-policy`, `schedules`, `terms-and-conditions` and `ui-config`, and the steps of these names of `config push all-static`. Before, what was left after the read of the file was filled a second time.

- **Breaking: an escaped `\${NAME}` of a JSON file is sent as the text `${NAME}`, and a value that itself holds `${...}` is sent as it is**, also when `-E` or `--env-file` holds a value for the name. So a push of a JSON file that a pull wrote keeps the `${...}` of the tenant.
- **Breaking: in a script or text file of `endpoints`, `schedules`, `managed-objects` and `terms-and-conditions`, `\${NAME}` is sent as it is written**, with its backslash (before, it was filled). `${NAME}` is filled once, as before: a pull writes these files as they are, so a `${NAME}` of the tenant in one of them is filled by a push that holds a value for `NAME`.
- **An ESV name that a placeholder builds in such a file** (`&{esv.${PART}}`) is checked now: the object is refused and not sent when the tenant does not hold the ESV (`--allow-unresolved-esv` writes it).
- **`push managed-objects -i` no longer fails** when a value of `-E` or `--env-file` equals a `true` or a number of the configuration of the tenant.
- **What to change**: write `${NAME}` instead of `\${NAME}` where a name has to be filled.

**Changed, with breaking changes: `config pull apps`, `config push apps` and the pull of `config migrate apps` run on the library's file-set functions of the applications** (and so does the `apps` step of `config pull all`; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md), and what an application folder holds is proposed in [rockcarver/frodo-cli#1796](https://github.com/rockcarver/frodo-cli/pull/1796)). The commands, their options and the layout of the folders are the same, and `push apps` keeps `--allow-unresolved-esv` and `--allow-failures`. A line marked **Breaking** changes what a file holds, or the exit code of a run.

- **Breaking, pull: the secrets of connectors that are named here are references to ESVs, and those of SAML providers are variables** (the entry on SAML providers above). A pull writes a reference in the place of each encrypted value of a connector, and of each text at or below a member named `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` or `token`, or one of the names that the entry on more member names above adds (in any case, with or without `_` or `-`) in the `configurationProperties` of a connector (there also `key`). A number, a boolean, `null`, an empty text and a reference without a default stay in the file as they are. A reference of a connector is `&{esv.connector.<name>.<place>}`, as `pull connectors` names it. The ESV of each name has to hold the value on the target before a push. One warning names each place and its reference.
- **Breaking, pull: the variables of an OAuth2 client carry the realm**: `APP_<REALM>_<NAME>_CLIENT_SECRET` and `APP_<REALM>_<NAME>_JWKSET`, where they were `APP_<NAME>_CLIENT_SECRET` and `APP_<NAME>_JWKSET`. A realm of letters and digits and a name of letters, digits and hyphens stay readable (a hyphen is `_`); any other name, one with a space for example, ends with a checksum, so two names no longer share one variable (`APP_ALPHA_ZION_PORTAL_CLIENT_SECRET_91544D4E`). Two applications of a realm whose names differ only in case get no variable, and their clients are not written. A tree that was pulled before is pushed with the names that its files hold until it is pulled again; then set the variables that the new files name.
- **Breaking, push: a confidential client whose file holds no secret is refused**, unless it needs none (it authenticates with `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` or `none`, and signs and encrypts no token with its secret, nor, with `private_key_jwt`, the assertion of its sign-in). The write replaces the client, and the secret that the tenant holds may not survive it. The application is refused as a whole. A client that needs none is sent with `"userpassword": null` (frodo-lib 5.0.0-101), on which Cloud keeps the stored secret, and `config pull apps` writes no variable for one that signs in with a key or a certificate. A client whose secret a secret label supplies needs none either (the entry on secret labels above).
- **Breaking, push: everything of an application is read and checked before anything of it is written.** An application is refused, with nothing written for it, when a file that its record names is missing, a placeholder has no value, a file names another object than the record (the client, a provider, the connector; before, it was written), or the record or an object of it names an ESV that the tenant does not hold (`--allow-unresolved-esv` writes it). Of two folders whose records have one name the later one is refused (before, both were written, which made two applications of one name). The text of a script is checked when the script is written.
- **Breaking, push: `-n` fails when the list of applications cannot be read**, with exit code 1 also with `--allow-failures`, as `-i` and `pull apps -n` do: whether the tenant has the application is not known, and nothing of it is written. With the option, such a run ended with exit code 0 before.
- **Breaking, push: a link that leads out of the configuration folder, nowhere or in a loop is a failure** (exit code 1; `--allow-failures` keeps it at 0, but not with `-i` or `-n`): a folder of a realm, of the applications or of one application, and a file. Before, such a folder was left out without a word, also a link to a folder inside the tree, which is pushed now, and a file that was a link was read wherever it led.
- **Breaking: a folder or a file that is spelled otherwise than the push reads it is a failure that names it** (`Applications`, `Scripts-Config`, a folder `cot` of the circles of trust, `Application.json`). Before, the disks of macOS and Windows took such a name for the one that was read. A pull onto a folder of another spelling fails too, and so does a pull onto a link that leads out of the tree (before, the files were written into the folder outside). A file of the pull that is a link to another file inside the tree is replaced by a file, and what it led to is left alone (before, the pull wrote through the link).
- **Breaking, pull: a name of only dots (`.`, `..`) has no folder** and fails its application (before, `..` was written as `_`). A name that does not fit in a file name ends with `~` and a checksum of the whole name (before, it was cut). Of two names that share a folder the first in the order of their characters keeps it (before, the first in the order of the locale).
- **Breaking, push: what is sent differs.** The secret of a client is sent as `coreOAuth2ClientConfig.userpassword` (a file with two different secrets is refused); the client is written with the update of its type, which leaves out an attribute that the server calls invalid and sends the client again, never without its secret (the entry on OAuth2 clients below); a mapping of the `sync` configuration goes in without the other entries being changed; the order is scripts (libraries first), connector, mappings, client, providers, circles of trust, record, and a step that fails ends the application. One provider that both SAML ids of the record name needs `saml/idp.json` only (`saml/sp.json` was demanded, which a pull did not write).
- **Breaking, push: the files are filled by the rules of the other file-set pushes** (the entries below on placeholders without quotes and on values inside a string). The value of a placeholder inside a string is the content of that string, so a quote or a backslash no longer breaks the file; a value that was escaped by hand is still read as escaped (the entry on values inside a string below). A value without quotes (`"refreshTokenLifetime": ${LIFETIME}`) is one JSON value: one that would add a member, and a placeholder in the name of a member, fail the application (before, both went into the text of the file as they stood).
- **Breaking, pull: what is written differs.** A script that is not JavaScript (a Groovy script) is written (it was skipped with a warning), and a `${` in a text of a circle of trust is written as `\${`. A file of a circle of trust that an earlier pull wrote with such a text is refused by the push until it is pulled again. An application whose connector cannot be read by itself still fails, and its `connector.json` is written from the list of the connector definitions.
- **Requests and words.** `pull apps -n` and `-i` read the list of the applications and then the one that was asked for, where `-n` asked for the name. The scripts, circles of trust and connector definitions that a pull writes come from the lists of the realm, and not from a read of each object. A push reads the list of the applications only for a realm with an application that can be used, and `migrate apps` reads it once more than before. The messages about what failed are the library's.
- **`config migrate apps` writes the shared scripts and circles of trust of a realm as a pull does**: also those of an application that it cannot move, as soon as it moves one application of the realm. Such a run fails and writes no marker.
- **What to change**: after the next pull set the variables that the new files name, create the ESVs that they refer to in each target, and rename a folder that is spelled otherwise.

**Changed: a security baseline says what became of a finding, and reopens a journey finding for a new way only (frodo-lib 5.0.0-90)**: an accepted journey finding was reopened when its evidence changed, so a renamed step reopened it and a second way to Success beside the accepted one could go unseen, and every finding that was gone was `resolved`. The baseline now records the ways of a journey and digests of what each check read ([what a baseline records and what reopens a finding](https://github.com/rockcarver/frodo-lib/pull/1438)). `frodo security` is an experimental feature.

- **What reopens**: an accepted finding is reopened when its acceptance has ended, when its risk rises, or, for a journey, when a new way to Success that no gate stops appears, also inside an inner journey. A renamed step no longer reopens it. An edit of a script or a node that adds no way keeps the acceptance, and the finding is marked `(changed since you reviewed it)` until you run `frodo security baseline update` and accept it again. Ways that are gone keep it, marked `(reduced)`.
- **What is gone**: a record that no finding is about is `resolved`, `withdrawn` (nothing that the check read changed, so a newer catalogue or a changed policy reports it no more) or `superseded` (another journey check reports the journey now). `--prune` removes the resolved and the superseded records and keeps the withdrawn ones; before, it removed every resolved one.
- **What is printed**: the `Outcome:` line of `scan` and `baseline diff` and the overall line name `withdrawn` and `superseded` when there are any. A reopened journey finding lists its `new step:` lines, a finding that takes the place of a record says `supersedes:`, and a last line says how to accept a reopened finding again. `baseline diff` lists the records that are gone, `baseline update` prints what it reopened, and with `--prune` the records that it removed, before it says that it wrote the file, and `describe` has a `Baseline` section.
- **In `--json`**: the records that are gone are listed in `gone`, each with its `gone.outcome` (`resolved`, `withdrawn` or `superseded`); there is no list named `resolved`. `summary.byStatus.resolved`, which counted every such record, counts the resolved ones only, with `withdrawn` and `superseded` beside it. A report also has `multipleWays`, and a finding can have `reduced`, `changed`, `newSteps` and `supersedes`.
- **What to change**: nothing for an existing baseline. The first `baseline update` adds the ways and the digests as they are then, reopens nothing for that, and names once the accepted journey findings that have more than one way: read them, because their acceptance covers all of them. A script that counts `resolved` as everything that is gone adds `withdrawn` and `superseded`.

**Breaking change: every `config push` that pushes a file set takes a placeholder without quotes as one JSON value, and a placeholder can make an id (frodo-lib 5.0.0-90)**: the commands of the list in the entry on values inside a string (below) fill a file by the rules that `config push variables` has ([a placeholder without quotes and in an id in every file-set push](https://github.com/rockcarver/frodo-lib/pull/1436)). A file that breaks one of the rules is a failed item and nothing is sent for it; the message names the file, never a name or a value.

- **Breaking: a value without quotes is one JSON value** (`"count": ${COUNT}`, `"enabled": ${FLAG}`, `"list": ${LIST}`) and stands where a value stands. A text needs its quotes (`"a text"`), and a value such as `1, "other": 2`, which added a member, is refused. The pushes that refused every file with such a placeholder since they run on the library take it again: `agents`, `aiagents`, `authz-policies`, `connectors`, `endpoints` and `schedules` (a file that names a script), `internal-roles`, `locales`, `oauth-cimd-profiles`, `oauth-issuers`, `oauth-software-publishers`, the agent files of `oauth2-agents`, `org-privileges`, `remote-proxies`, `saml`, `scripts`, `secretstore-mappings`, `service-objects`, `telemetry`, `terms-and-conditions` and, for the file of a workflow, `iga-workflows`.
- **Breaking: a member name cannot hold a placeholder**, in quotes or not (an escaped `\${`, as a pull writes it, is not one).
- **Breaking: once its placeholders are filled, no object of a file may write a member name twice**, also when no placeholder wrote it. The later one was taken without a word.
- **A placeholder can make an id**, in quotes or without (`"_id": "provisioner.openicf/${NAME}"`). The filled id is checked as an id that is written out is: one that is not an id of its type, or that holds `${` once filled, fails its file, and of two files that fill to one id at most one is written: most types write the first (in the order of the paths) and fail the later one, while `connector-mappings`, `connectors`, `email-templates`, `managed-objects`, `org-privileges`, `remote-proxies`, `scripts`, `secretstore-mappings`, `services` and `themes` fail both and write neither. A policy set, and the `applicationName` of a policy, have to match their folder once filled. A push still reads its files by the names that they have, so a filled value names no file, and a placeholder never makes a reference to a file.
- **An id that a value made can be sent and printed**: an outcome or an error can name an object by its filled id, so do not make an id from a secret.
- **`config push secrets --prune` deletes versions of the secret that the filled `_id` names**, so your values decide whose versions are deleted.
- **What to change**: put quotes around a placeholder whose value is a text, or give a value that is JSON, and write each member name of an object once.

**Breaking change: an OAuth2 client is not written without its secret (frodo-lib 5.0.0-90)**: when the server refuses a client with `Invalid attribute specified.` and does not list `userpassword` among the attributes that it takes, `oauth client import` and the other commands that write a client this way (such as `app import` and `config import`) fail and say so ([the push of applications, which brought the rule](https://github.com/rockcarver/frodo-lib/pull/1441)). Before, the client was sent again without its `userpassword`, and the command succeeded.

**Changed, with breaking changes: `config pull service-objects`, `config push service-objects` and the `service-objects` step of `config pull all` run on the library (frodo-lib 5.0.0-86)**: the commands, their options except the new `--allow-unresolved-esv`, the config file and the layout `service-objects/<managed object type>/<search value>.json` are the same, and the files of an object that was pulled before and can still be pulled are the same. The library searches, writes and pushes now ([service objects as a library file set](https://github.com/rockcarver/frodo-lib/pull/1424)). Runs that succeeded before can fail now. The items marked **breaking** change what a run sends, writes or exits with.

- **Breaking, pull: no secret is written in the clear** (exit code 1; `--allow-failures` keeps it at 0). An object with a property whose name holds a secret (`password`, `secret`, `clientSecret`, `apiKey`, `token` and the other names of the library), at any depth, that is not absent, `null`, empty or one `${NAME}` placeholder, or with an encrypted value (`$crypto`), gets no file; before, it was written as the tenant answered it. Give such a property a placeholder with `overrides`. An entry without `fields` asks for every property, so a user record that holds hashed security answers is refused until `fields` leaves them out.
- **Breaking, pull: an entry is checked before anything is asked.** A `searchValue` that is not a text (a number was searched as its text), that is empty or that leaves no file name, a `searchField` or a field that is not the name of a property, `overrides` that are not an object, and a managed object type that is not one name or is a managed system object type (`svcacct`, `teammember`) are a failed object, and no request is sent for it. An entry that is not an object (`null`) is one failed object, where it failed the whole run. `--allow-failures` keeps the exit code at 0 for these.
- **Breaking, pull: a config file is checked as a whole and type by type.** A file that does not hold an object (a list, a text, a number, `true` or `null` at its top level) fails the command, also with `--allow-failures`, and nothing is searched; before, a number, `true` or an empty list succeeded without doing anything, and a text was read one character at a time. A type whose searches are not a list is one failed object, named by the type, and the other types are pulled; `--allow-failures` keeps the exit code at 0. Before, a number, `null`, `true` or an object in the place of a list failed the whole run at that type, also with `--allow-failures`, and the types after it were not pulled, and a text was searched one character at a time.
- **Breaking, pull: the value of a search is escaped in the query filter**, so a `"` or a `\` in it is part of the value. Before, it was pasted into the filter and changed it.
- **Breaking, pull: a search reads one page.** An answer that says more entries remain is a failed object (`1 or more entries found, expected 1`); before, every page was read and the entries were counted.
- **Breaking, pull: two entries of a type that give one file, or that find one object, are no longer both written.** The later one is a failed object. Before, one search value twice wrote the second object over the first with exit code 0, and one object that two searches found got two files.
- **Breaking, pull: an object whose `_id` a push would refuse gets no file**: an `_id` that is not a text (a number, `null`, an object), that is missing or empty, that is not one name of a request path (such as one with a slash, `?`, `#`, `%` or `;`) or that holds `${`. Before, it was written.
- **Breaking, pull: a pull replaces a read-only file, and a link, instead of writing through it**, and a folder that is a link that leads out of the configuration folder is a failure (exit code 1; before, the files were written into the folder outside). A folder of a type that cannot be written fails its objects, also one whose file is there already, because a file is written through a temporary file beside it (before, such a file was rewritten in place with exit code 0). A folder of a type that is a link to the folder of another type fails the object whose file would be a file of that other type (`is the same file as`, exit code 1); before, it was written over that file with exit code 0.
- **Breaking, pull: a working directory that cannot be made** (`-D` names a file, or a folder below one that cannot be written to) fails the pull whatever `--allow-failures` says, with `Error exporting service object` and the cause, and no summary. It used to fail every object on its own, and exit code 0 with `--allow-failures`.
- **Breaking, push: only the `.json` files in the folder of a type are pushed.** A file with another name (`kirk.JSON`, or one without an ending) was pushed and is now left out without a word, and `.DS_Store`, `notes.txt` or a folder in such a folder (and `.DS_Store` in `service-objects/` itself) is left alone, where it failed the run. A `.json` file directly in `service-objects/` is a failure.
- **Breaking, push: a file that cannot be used sends nothing and fails alone** (exit code 1; `--allow-failures` keeps it at 0). Such a file is: one without an `_id` of its own (before, it was written to `.../undefined`); one whose `_id`, once its placeholders are filled, is not a text, is not one name of a request path or holds `${` (before, what came out was put into the path of the request); one with the `_id` of a file of its folder whose name sorts earlier (before, both were sent, the later over the earlier, with exit code 0); one that breaks a rule on placeholders (the entry on placeholders without quotes above), such as `"count": ${COUNT}` with a value that is not one JSON value or a placeholder in a member name such as `"${K}"` (before, the values were filled in first and the file was sent); one whose name holds a backslash or a line break (before, it was sent); one that is not valid UTF-8 (before, it was sent with other characters in the place of the bad bytes); and every file of a folder of a type whose name is not one name.
- **Breaking, push: a value is the content of its string.** A `${NAME}` placeholder inside a string takes the value as it is, so a quote or a backslash no longer breaks the file; a value that was escaped by hand is still read as escaped (the entry on values inside a string below).
- **Breaking, push: an object that names an ESV that the tenant does not hold is refused**, and `--allow-unresolved-esv`, new on `config push service-objects`, writes it anyway (the entry on ESV placeholders below counts this command among its commands). A push whose files name no ESV reads no ESV list.
- **Breaking, push: a link that leads out of the configuration folder, nowhere or in a loop is a failure**: the `service-objects` folder (which fails the command also with `--allow-failures`), the folder of a type and a file. Before, a link that led out of it was followed and its files were pushed. A link to a folder inside the configuration folder is followed as before.
- **Breaking, on a disk that ignores case (the default disks of macOS and Windows): the folders are spelled as a pull writes them.** A push from a folder `Service-Objects` fails with a line that names it as spelled otherwise, where it pushed its files, and a pull into the folder of a type that is there in another case (`Alpha_User` for `alpha_user`) fails (exit code 1), where it wrote into it.
- **The order of a push** is the types by name, then the objects of a type by `_id` (before: the order of the file names).
- **Pull: requests.** One request for each entry, as before; an entry without `fields` asks for `_fields=*`, where it sent an empty `_fields`.
- **The words of the output are the library's.** A pull names a failed object `<type>/<search value>`, `<type>` alone for an entry without a text `searchValue` or for searches that are not a list, or by the path of its file when the file cannot be written. A push names it `<type>/<_id>`, or by the path of the file or folder that could not be used. A config file that is refused as a whole is said without a name and without a summary. Before, the names were `<type> - <search value>` and `<type>/<file name>`. A script that matches the text of a message needs a check.
- **What to change**: nothing, unless a config file or a tree holds one of the cases above, or a script matches the printed text. Give a secret a placeholder with `overrides`, write a placeholder inside quotes when its value is a text (without quotes its value has to be one JSON value).

**Breaking change: `frodo config pull saml` and `config push saml` run on the library's file-set functions, and so does the `saml` step of `config pull all`**: the commands, their arguments and options, the folders and files of a tree and the config file of `pull saml` (`fileName`, `replacements`, `circlesOfTrust`) are the same except as said here, and `push saml` gets `--allow-unresolved-esv`. A line marked **Breaking** changes what a file holds, or the exit code of a run.

- **Breaking: a secret of a provider is not written any more.** `pull saml` wrote it as the tenant gave it. A value at a member whose name is that of a secret (for example a `password` of basic authentication or a `secret` of secure attribute exchange) is now written as a variable, `${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>}`, and one warning for each names the place and the variable. `replacements` see the variable, not the value.
- **Breaking: `push saml` refuses a provider that names an ESV that the tenant does not hold**, and one whose ESVs cannot be read. A reference to an ESV at a secret of a provider is refused whatever the tenant holds (the entry on SAML providers above). It is one failed item; `--allow-unresolved-esv` writes it (see the entry about that option, below).
- **Breaking: `push saml` fills a value that stands inside a string as the content of that string**, as the entry about that below says, and a value without quotes (`"enabled": ${FLAG}`) as one JSON value, as the entry on placeholders without quotes above says.
- **Breaking: `push saml` refuses files that it sent before.** Each is one failed item, and the others are pushed:
  - a provider whose `config._id` is not the one of `config.entityId` (the update went to the provider of that `_id`); a `config._id` beside an entity id that is a placeholder is not sent;
  - an entity id that is not a text, or that holds `${` or a control character;
  - a remote provider without `metadata`;
  - a second provider file of a realm with the entity id of an earlier one, also in the other folder or in another case;
  - a circle of trust without `_id`, with the `_id` of an earlier file, also in another case (of two with one `_id` the one that was read last was written, and two that differed in case were both written), with an `_id` that is not one name (with `/`, `\`, `?`, `#`, `%`, `;` at the start or a blank at an end), or with `trustedProviders` that is not a list of texts;
  - a realm folder that is called `__default__realm__`.
- **Breaking: `push saml` writes files that failed before**: a provider file without `config._id`, a provider with the entity id `__proto__` (it was not sent, and the run succeeded) and a circle of trust without `trustedProviders`.
- **Breaking: `push saml -i` matches the entity id after the placeholders of a file are filled** (it matched the text of the file): `-i '${SP_ENTITY_ID}'` finds nothing now, and the filled id, which found nothing before, finds the file.
- **A folder that cannot be listed fails alone** on a push: the other folder of providers and the circles of trust are still pushed, where the whole push failed and sent nothing.
- **Breaking: a link that leads out of the configuration folder is not followed.** On a pull a linked folder is a failed item, and a file that is a link is replaced by the file that the pull writes (the pull wrote through it). On a push a linked folder or file is a failed item, and so is the folder of a realm that is named. A push of every realm pushes a realm folder that is a link to a folder inside the configuration folder, and fails one that is a link out of it.
- **Long entity ids get new file names**: a name that does not fit in a file name ends with a checksum of the whole entity id, so two long ids no longer share one name. A pull removes nothing.
  - **Breaking:** delete the file that an earlier pull wrote for such an id, or a push refuses the second file of that entity id.
- **Breaking: `pull saml` refuses some ids before it asks the tenant**: an entity id that holds `${` or a control character (it was written), and a circle of trust id with `;` at the start (it was written). A circle of trust id with `?`, `#`, `%` or a blank at an end failed before, at the request, and is refused now. An id with `/`, `\`, `.`, `..` or a control character is still skipped with the same warning in a pull of everything, and still fails when the config file names it.
- **A circle of trust whose id holds `C:` is written** by a pull of everything, under an encoded name (`ABC%3Acot.json`), where it was skipped (a config file that named it wrote it that way already). A `${` in the text of a circle of trust is written as `\${`, so that a push reads it as text.
- **Breaking: two providers of a config file that ask for one `fileName`**: the second is a failed item. It was written over the first, with exit code 0.
- **Breaking: `pull saml -i` and `--cot-id` read the named object without listing the realm**, so a failed list is no longer a case of its own. A named object that cannot be read ends with exit code 1 with or without `--allow-failures`, also where it was the list of the realm that failed. One that is not there, and an id that cannot be the name of a file, end with exit code 1 with or without the option. That is as before, except for an entity id that holds `${` or a control character, which was pulled (see the ids that a pull refuses, above). The message for one that is not there is the same.
- **A realm whose providers or circles of trust cannot be listed** still has the other of the two pulled. Before, nothing of the realm was written.
- **Breaking: a realm that the tenant says it does not offer** (HTTP 403, `This operation is not available in PingOne Advanced Identity Cloud.`) is a warning and exit code 0, on a pull of a realm and for the circles of trust of a push, as for the other types that run on the library. It was a failed item and exit code 1. A named object in such a realm (`-i`, `--cot-id`) is a read that fails.
- **The words of the output are the library's**: a failure names the object by its realm folder and its id (`alpha/urn:federation:MicrosoftOnline`) or its file, where it said `provider <id> in realm <realm>`, and the providers of a folder are pushed in the order of their entity ids, not of their file names (the circles of trust in the order of their ids).
- **What to change**: create the ESVs that a pulled provider refers to before you push it (or give `--allow-unresolved-esv` when you know that they will exist); delete the old file of a long entity id; and fix the files that a push now refuses. A script that matches the text of a failure needs a check.

**Changed: `frodo security scan` and `frodo security baseline` count a bound email link as a journey gate (frodo-lib 5.0.0-87)**: an Email Suspend node with the object lookup off was no gate; it is one now when its link goes to the address by which the account was found and nothing on the way can change that address or choose another account ([an email link bound to the looked-up address counts as a journey gate](https://github.com/rockcarver/frodo-lib/pull/1420)). `frodo security` is an experimental feature.

- **What changed**: a new check, `journey.email-link-not-bound` (risk `review`), reports a journey where the binding cannot be shown; a journey on which the requester chooses the account or the address keeps the finding that it had. Some journey findings drop and some rise. A journey that had a `critical` or `high` finding can have a lower one now, or none, so a run that failed for it can pass. The cases are listed in [the migration guide of frodo-lib 5.0.0-87](https://github.com/rockcarver/frodo-lib/blob/v5.0.0-87/MIGRATION.md) ([release](https://github.com/rockcarver/frodo-lib/releases/tag/v5.0.0-87)).
- **What to change**: look at the findings of the new check. With a saved baseline, run `frodo security baseline diff`: it can report findings as new, reopened or resolved, and an accepted finding of an old check does not cover one of the new check.

**Changed, with breaking changes: `config pull iga-workflows` and `config push iga-workflows` run on the library (frodo-lib 5.0.0-86)**: the commands, their arguments and options and the folder layout `iga/workflows/<name>/steps/<display name> - <step name>` are the same, and the files of a tenant whose names are plain are the same except for the `${` of a text (below). The library reads, writes and pushes the workflows now ([IGA workflows as a library file set](https://github.com/rockcarver/frodo-lib/pull/1419)). Runs that succeeded before can fail now. The items marked **breaking** change what a run sends, writes or exits with.

- **Breaking, pull: the published version of a workflow is written**, whatever the order in which the tenant lists its draft and its published version, and a warning says that the draft is left out. Before, the later entry of the list overwrote the files without a word. `-n` compares the name of the version that is written, so the name that only the draft has is not found (exit code 1).
- **Breaking, pull: a workflow that cannot be written as it is, is a failure** (exit code 1; `--allow-failures` keeps it at 0), and the others are written: one without a name (it was written as `undefined`), without an `id`, or with an id that is not one name such as `a/b` or `x?y` (it was written), with a step without a name (written as `undefined`), with a step whose display name is an object or a list (written under it as a text, such as `[object Object] - <name>`), with a script that is not a text (written as JSON), or with two steps of one folder name (the later one replaced the first without a word). An entry of the list that is not an object is a failure too (a `null` entry failed the whole pull). `-n` does not find an entry without a usable `id`: it says that the workflow is not found and ends with exit code 1, also with `--allow-failures` (before, the entry was written). A workflow without a list of steps is written now (it failed).
- **Breaking, pull: of two workflows with one folder name the one whose id sorts first is written**, and the other is a failure. That is so for two workflows of one name, for names that differ only in case or Unicode form, and for names that become one folder name once encoded or cleaned (`a/b` and `a%2Fb`, `a*b` and `ab`). Before, of two workflows of one name the later one of the list replaced the files of the first with exit code 0, and of the other pairs the later one of the list failed.
- **Breaking, pull: `-i` and `-n` fail when the folder of their workflow is that of another one that keeps it**, also when you did not name the other: when the one that was named is not the one whose id sorts first, nothing is written and the command ends with exit code 1, also with `--allow-failures`, and names the other by its id. Before, the named workflow was written with exit code 0. Rename one of the two in the tenant.
- **Breaking, pull: a version that the tenant lists twice is a failure** (two published versions, or two drafts, of one id), and the first of the two is written. Before, the later one was written with exit code 0.
- **Breaking, pull: a `${` in a JSON file is written as `\${`**, and an escaped `\${` as `\\${`, so that a push reads it as text and fills no placeholder. A script is written as it is.
- **Breaking, pull: a pull no longer writes through a link, and replaces a read-only file.** A file that is a link is replaced by the file of the workflow, wherever the link leads (before, the file at its end was overwritten); a folder on the way that is a link out of the working directory is a failure (before, the pull wrote through it); a read-only file is replaced (before, its workflow failed), and so is a link to a folder at the place of a file.
- **Breaking, push: links.** A workflow folder, a step folder, the folder `steps`, `iga`, `iga/workflows`, a workflow file, a step file or a script that is a link out of the working directory, leads nowhere or loops is now a failure (exit code 1). Before, a workflow folder or step folder that was a link was left out without a word, wherever it led, so that the workflow was not pushed, or was published without that step; `iga`, `iga/workflows`, the folder `steps` of a workflow and a file that was a link were followed, also out of the directory. A workflow folder or step folder that is a link inside the working directory is now part of the push when the link has the name of its target; with another name it fails (exit code 1), because its file is looked for under the name of the link.
- **Breaking, push: a file or folder that cannot be used fails its workflow, and nothing is sent for it**: a reference to a script that is not there or that names no file (before, the reference was published in the place of the script), a reference that a placeholder writes, such as `"file": "${REFERENCE}"` with `-E REFERENCE=...` (before, it was filled and the script was published), a workflow file that holds a list or another value that is no object (before, it was skipped as read only), a file that is not valid UTF-8 (before, it was sent with other characters in the place of the bad bytes), and a workflow folder or step folder whose name holds a `\`, a control character or `C:` (before, it was pushed). A pull writes no such name (it writes `%5C`, `%01` or `C%3A`), so that is about a tree made by hand or by another tool.
- **Breaking, push: the id of a workflow is checked.** A file without an `id`, or with one that is not one name (a `/`, a `?`, `..`) once its placeholders are filled, fails, and so does the later of two folders that hold one id, also in another case. Before, such a workflow was sent.
- **Breaking, push: a workflow that names an ESV that the tenant does not hold is refused**, and `--allow-unresolved-esv`, new on `config push iga-workflows`, writes it anyway (the entry on ESV placeholders below counts this command among its commands). A push whose files name no ESV reads no ESV list.
- **Breaking, push: a value is the content of its string.** A `${NAME}` placeholder inside a string takes the value as it is, so a quote, a backslash or a newline no longer breaks the file; a value that was escaped by hand is still read as escaped (the entry on values inside a string below).
- **Breaking, push: a folder of steps that is spelled another way fails its workflow** (`Steps`, `STEPS`, `ſteps`: any name that a disk which ignores case takes for `steps`), on every disk. Before, its steps were read on a disk that ignores case, and on a disk that does not the workflow was published without them, both with exit code 0.
- **Breaking: on a disk that ignores case (the default disks of macOS and Windows), a folder or file that is spelled in another case is not the one that is meant.** A push fails a file such as `Zion.json` in the folder `zion` (before, it was read) and does not find `iga/Workflows`. A pull into a tree with such a folder fails (exit code 1), where it wrote into it, and a file that is spelled in another case is replaced by the file under the name that a pull writes, where the pull wrote into it and kept its spelling (exit code 0 both times). Spell the folders and files as a pull writes them.
- **Breaking, push with `-i` or `-n`: a file that cannot be used no longer fails the run** when the workflow that was named is found in another folder: it is a warning. A second file that holds the named name and cannot be used is such a warning too, where it was published before. A workflow that no file holds still fails the run, also with `--allow-failures`.
- **The words of the output are the library's**: the line of a read-only workflow is the warning `the workflow is read only, so it is never written`, and a failure names the workflow by its id or by the path of its file where it named its folder or its name. A script that matches the text needs a check.
- **Requests**: a pull still sends one request, the list of the workflows, and a push one publish or one draft for each workflow, after a read of the ESVs only when a file names one.
- **What to change**: nothing, unless a tenant or a tree holds one of the names or files above, or a script matches the printed text.

**Changed, with breaking changes: `config pull authz-policies`, `config push authz-policies` and the `authz-policies` step of `config pull all` run on the library (frodo-lib 5.0.0-85)**: the commands, their arguments and options and the folder layout are the same, and the files of a tenant whose names are plain are the same except for the `${` of a text (below). The library reads, writes and pushes the policy sets, the policies and the resource types now ([policy sets as a library file set](https://github.com/rockcarver/frodo-lib/pull/1417)). Runs that succeeded before can fail now. The items marked **breaking** change what a run sends, writes or exits with.

- **Breaking, pull: names that cannot be used are failures, not warnings** (exit code 1; `--allow-failures` keeps it at 0). A policy set named `a/b` or `..` was skipped with a warning and the command succeeded. A policy whose name holds a `/`, a `\`, a `?`, a `#`, a `%`, a control character, a blank at either end or `${`, and a resource type that has no name a file can have, are not written; before, the first got a file and the command succeeded. A policy set named with `C:` was skipped and is now written under an encoded folder name (`C%3Azion`). `-i` of a policy that names no policy set fails also with `--allow-failures`. A policy set whose name holds `${` is a failure too; it was written.
- **Breaking, pull: two objects with one file are no longer written over each other.** Of two resource types with one name, or two sets or policies whose names differ only in case, the one whose id sorts first keeps the file and the other is a failed object; before, the later resource type replaced the first without a word, and the second name failed its whole set.
- **Breaking, pull: `-i` fails when the file of its policy, or of its resource type, is also the file of another one**, also when you did not name the other: of two policy names that differ only in case the one that sorts first keeps the file, and of two resource types with one name the one whose id sorts first does. When that is not the one of `-i`, the command ends with exit code 1 and names both (`... (the name is kept by ...)`). With two policy names nothing is written; with two resource types the policy and its set are written and the resource type is not. Before, the three files of the named policy were written with exit code 0. Rename one of the two in the tenant.
- **Breaking, pull: a `${` in a text is written as `\${`**, and an escaped `\${` as `\\${`, so that a push reads it as text and fills no placeholder.
- **Breaking, pull: one bad object no longer stops the others, so other files are written.** A policy whose resource type cannot be read is left out and the other policies of its set are written (before, that policy was written, its set failed and the later policies were not).
- **Breaking, pull: a `--config-file` that does not hold a list of policy set names for each realm is refused before any request**, and the command ends with exit code 1 also with `--allow-failures` (before, a text in the place of a list was read one character at a time).
- **Breaking, pull: two realms whose folders differ only in case are both refused** and nothing of them is written (exit code 1); before, the first was written and the second failed.
- **Breaking, pull: an answer of the tenant that does not fit is a failed object**: a policy set that is answered under another name, and a policy of a set that was not pulled. Before, a file of the other name, or the stray policy, was written.
- **Pull: requests.** Each realm lists its sets right before it reads them, a resource type is read once per realm, a set that a file names twice is read once, the realms and sets of a file are read in the order of their names, and `--set-id` reads that set by its name and lists nothing (a name that the realm does not hold now says `it could not be read from the tenant (HTTP 404)`; the exit code is 1 as before). `-i` also reads the policies of the set of the policy and their resource types, and writes the same three files.
- **Breaking, push: a value is the content of its string.** A `${NAME}` placeholder inside a string takes the value as it is, so a quote, a backslash or a newline no longer breaks the file; a value that was escaped by hand is still read as escaped (the entry on values inside a string above).
- **Breaking, push: a file is checked for what it names.** A resource type is the `uuid` that its file holds, a set and a policy the `name`, and the name of a file is not read. A file without that member, or with one that is not one name (a `/`, a `?`, `..`) once its placeholders are filled, is refused; before, it was sent (to `.../undefined` without one). Of two files with one `uuid` or `name` the later one is refused where it won. A set file in the folder of another set, and a policy whose `applicationName` does not name the set of its folder (both once filled), are refused.
- **Breaking, push: a file that cannot be used fails alone, and the rest of its realm is written.** Before, a file that was not JSON, held a placeholder without a value or a set folder without the file of its set failed the whole realm before anything was sent. Now the other resource types, sets and policies are written. The order is resource types, sets, policies, and when an object fails, the later steps of its realm are not tried.
- **Breaking, push: a policy set, policy or resource type that names an ESV that the tenant does not hold is refused**, and `--allow-unresolved-esv`, new on `config push authz-policies`, writes it anyway (the entry on ESV placeholders below counts this command among its commands). A push whose files name no ESV reads no ESV list.
- **Breaking, push: links and stray files.** A link that leads out of the working directory, or nowhere, is now a failure wherever it is met: a realm, `authorization`, `resource-types`, `policy-sets`, policy set or `policies` folder, and the file of a resource type, a policy set or a policy (exit code 1). Before, a link that led out of it was followed and its file was pushed (a realm folder was left out), and one that led nowhere failed its realm or was left out without a word. A resource type that fails this way stops the sets and policies of its realm. A realm folder that is a link inside the working directory is now pushed (it was left out without a word), and a file in `policy-sets` that is not a folder (`.DS_Store`) is left alone, where it failed the whole realm. The same is true of the `realms` folder itself and of a link that leads round in a loop. A realm folder whose name holds `${` is refused (before, its files were sent to a realm of that name), and a folder that is named like a file (`x.json`) in `resource-types` or `policies` is left alone, where it failed the realm.
- **Breaking: on a disk that ignores case (the default disks of macOS and Windows), a folder or file that is spelled in another case is not the one that is meant.** A push leaves a folder such as `Authorization`, `Resource-Types` or `Policy-Sets` out and exits with code 0 and `Imported 0 ...`, where it pushed its files; the file `Zion-set.json` in the folder `zion-set` fails as not there, and a folder `Zion-set` that holds the set `zion-set` is refused. A pull into a tree with such a folder fails (exit code 1), where it wrote into it. Spell the folders and files as a pull writes them.
- **Breaking, push: a file that is not valid UTF-8 fails** (exit code 1); before, it was sent with other characters in the place of the bad bytes.
- **Breaking, push: a policy set, policy or resource type named `__proto__` is sent**; before, it was left out without a word.
- **Breaking, push: the sentence `Imported N policy sets, N policies, and N resource types.` counts every object that the push dealt with**, also the ones that the tenant held as they are, where it counted only the ones that were written. It no longer says whether anything changed.
- **The words of the output are the library's**, and the summary counts and names objects (`1 of 4 objects failed`, `alpha/policies/<name>`, the path of a file) where it counted policy sets or realms. A script that matches the text of a message needs a check.
- **Breaking, pull: a pull replaces a read-only file, and a link that leads out of the tree, instead of writing through it**, and a folder that is a link that leads out of the tree is a failure (exit code 1; before, the pull wrote through it). A link to a folder at the place of a file is replaced by the file, where the pull failed. A realm folder that is a link to another realm folder of the tree fails the objects of the second realm (`is the same file as`, exit code 1); before, they were written over those of the first with exit code 0.
- **What to change**: nothing, unless a tenant or a tree holds one of the names or files above, or a script matches the printed text. Give a value as the text itself, not escaped by hand.

**Breaking change: `config push telemetry -i` takes the id of the exporter, not the name of its file**: `-i` (`--exporter-id`, `-n`, `--name`) used to push the file `telemetry/<category>/<name>.json` whose name is made from the value. It now reads the files of the category and pushes the exporter whose `id` is the value, whatever the file is called.

- **What to change**: give `-i` the `id` that the file holds. A file `telemetry/splunk/test.json` that holds `"id": "frodo-test-splunk-1"` is pushed with `-i frodo-test-splunk-1`; `-i test` now says `No matching telemetry exporter found for test` and ends with exit code 1, also with `--allow-failures`. For a tree that a pull wrote, `-i` with the id pushes the same exporter as before.

**Changed: `config pull telemetry` and `config push telemetry` run on the library (frodo-lib 5.0.0-85)**: the commands, their options and the layout `telemetry/<category>/<name>.json` with the placeholders `${TELEMETRY_HEADER_<CATEGORY>_<ID>_<HEADER>}` are the same. `-c` takes `otlp` or `splunk`. What you may notice:

- **A pull does not write a token, a password or another member that the library knows to hold a secret in the clear.** An exporter in which such a member (`token`, `basicAuth.password`, `apiKey` and the other names of the library) holds a value in the clear, or whose endpoint holds a user name or a password, gets no file: it is named as a failure (exit code 1, or 0 with `--allow-failures`). Before, the value was written to the file. A member under another name (`hecToken`, say) and a token in the query of an endpoint are written as before. A reference to a secret, an encrypted value and an empty value (which is how the tenant masks a secret) are written as before, and the value of every header is still replaced by its placeholder. A push sends what the file holds, secrets included.
- **A pull refuses what it cannot write, instead of writing it under another name**: an exporter without an `id` that is a text (it was written as `undefined.json`), an id that is not one name of a request path (empty, `.` or `..`, a slash, a backslash, `?`, `#`, `%`, `;`, a control character, a blank at an end or a lone surrogate) or that holds `${` (before, the empty id, `.` and `..` failed and the others were written, under a file name with `%XX` or a checksum where the id was not a file name), a header named `__proto__`, two headers with one placeholder name, a header name that a placeholder cannot hold, and headers that are not an object. The other exporters are written.
- **A category that is neither `otlp` nor `splunk`** in the answer of the tenant is a warning and the other exporters are written; before, the whole pull failed.
- **Two ids that differ only in case or in Unicode form** are one file on some file systems: the first in the order of the ids is written (before: the first of the answer), and the other is named as a failure.
- **A pull makes the folder of each category that the tenant lists**, also when the category holds no exporter. A file that the pull does not write stays where it is: nothing is removed.
- **A `${` of the tenant is written `\${`**, so that a push reads it as text.
- **`-c` with a value that is neither `otlp` nor `splunk` is refused** by a pull and by a push (exit code 1, nothing is read or sent; a pull with `--allow-failures` ends with exit code 0); before, it found nothing and ended with exit code 0.
- **A push refuses what it cannot send, and sends no request for it**: a folder below `telemetry` that is neither `otlp` nor `splunk` and holds a `.json` file (before, the tenant answered `404`), a file without an `id` (before, it was written to an exporter named `undefined`), and an id that, once its placeholders are filled, is not one name of a request path (the list of the pull above) or holds `${` (before, it was sent, unless the request itself refused it, as it did `..` and `#`). The other exporters are pushed.
- **A push checks the ESVs that a file names** (`&{esv.<name>}`): a file that names an ESV that the tenant does not hold is not written and is a failed item, and `--allow-unresolved-esv`, which is new on this command, writes it anyway ([a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md)). Reading the ESVs needs the scope `fr:idc:esv:read`, and only a file that names an ESV makes the command read them.
- **A `${NAME}` value inside a string is filled as the content of that string**, as in the other commands that push a file set (see the change below); a value that was escaped by hand for this command (`\"`, `\\`, a typed `
`) is still read as escaped.
- **A push reads every file, also with `-i`**: a file of another exporter that cannot be used is a warning when the exporter that was named is found in another file, and its error fails the run when no file holds the exporter.
- **Two files of one category that hold the same `id`** (a copy kept beside a file): the one whose file name sorts first is sent, and the other is named as a failed file that holds the same id, with exit code 1 (0 with `--allow-failures` in a push without `-i`). Before, `push telemetry -i` sent the file that is named after the id, and a push without `-i` sent both, the later file name over the earlier, with exit code 0. So the content that is sent can be that of the copy: remove the copy.
- **A link is no longer written through, and a link that leads out of the configuration folder fails.** A pull replaces a file that is a link with the file of the exporter, wherever the link leads (before, it wrote through the link and overwrote the file at its end), and it fails the exporters of a category folder, or of the `telemetry` folder, that is a link out of the configuration folder (before, it wrote into the folder outside). A push fails a file that is a link out of the configuration folder, and a `telemetry` folder that is such a link (before, both were read and sent). A category folder that is such a link is left out without a word, as before, and one that is a link to a folder inside the configuration folder is pushed (before, it was left out without a word).
- **A push sends the exporters in the order of the category and the id** (before: of the category and the file name).
- **The words of the output are the library's.** A pull no longer prints `Exported N telemetry exporters.`, a push no longer prints `Successfully read N telemetry exporter(s).`, a failure of a push names the file by its path (`telemetry/otlp/zion-otlp.json`) or the exporter by `<category>/<id>`, and the summary `N of M telemetry exporters failed:` stays. A script that matches the text needs a check.

**Changed: `config pull variables` and `config push variables` run on the library, and so does the `variables` step of `config pull all` (frodo-lib 5.0.0-88)**: the commands, their arguments and options and the files that they write and read are the same, except for the points below; `--report` is unchanged. A pull of a variable that the old command wrote gives the same bytes, except that a member that the tenant answers as `null` is left out (it was written as `null`).

- **The push prints a count**: the lines `Successfully read N variables.`, `Variable <id> updated`, `unchanged` and `pending restart`, `N variables imported.`, `Changes made to variables: ...`, `No changes, ...` and `No variable could be read, nothing is imported.` are gone, and `N variables pushed.` counts the variables that did not fail, also the ones that needed no change. The list of variables is not read after the push any more.
- **The words of the output are the library's**: a finding names a variable as `variables '<id>': <reason>`, a file that cannot be written is `Error exporting variables` and `Error writing <path>` (it was `Error saving <path>`), the summary of such a failure holds the error of the file system, and a variable that the tenant refuses is `Error processing <id>` before the cause. A script that matches the text needs a check.
- **`--allow-unresolved-esv` is new on `push variables`**: a variable that names an ESV that the tenant does not hold (in its description, say) is refused as one failed item unless the option is given; it was written. A variable of the same push counts as held (the entry on ESV placeholders below).
- **A value is the content of its string**: a placeholder inside a string is filled as the content of that string, so a value with a quote, a backslash or a newline works (it failed the file), and a value that was escaped by hand is still read as escaped (the entry on values inside a string below). A placeholder can still stand without quotes for a whole value (`"valueBase64": ${ESV_A}`) and make the `_id` (`esv-${ENV}-url`), and the filled `_id` is checked.
- **A value without quotes is one JSON value** (a text in quotes, a number, an object) and stands where a value stands. A member name cannot hold a placeholder, and once the placeholders are filled no object of a file may write a member name twice, at any depth. Before, any text was put into the file, so a value could add or replace a member (the `_id` too), and of a member that was written twice the later one was taken without a word. Such a file is a failed item of its own now and nothing is sent for it.
- **`push variables -i <id>` takes the `_id` that a file holds, not the name of the file**, so it finds the file that a pull named after a long id. The push reads every file, and leaves alone a file of another variable that cannot be used when the named variable is found. When none holds it, the command names the files that could not be used and exits with 1 whatever `--allow-failures` says: it says `No matching variable found for <id>`, or, when the file that is named after the id is the one that failed, `No variables pushed.`.
- **The order is the order of the ids** (`esv-a` before `esv-a-2`; it was the order of the file names).
- **A push refuses a file that it sent before**: a file without an `_id` (it was pushed to a variable named `undefined`), an `_id` that is not a text (a number was sent), an `_id` that is not one name of a request path (a slash, `?`, a control character, and so on; a slash and a query were sent), a `description`, `expressionType` or `valueBase64` that is not a text, and a link that leads out of the folder of the files (it was followed). The summary names such a file by its path (`esvs/variables/x.json`). A file whose `_id` is `__proto__` was left out without a word and is now sent like any other.
- **Two files of one variable**: of two files that hold one `_id` the first in the order of the paths is pushed and the later one fails (the later file won without a word). Two files whose names differ only in the letter case of `.json` both fail. A file is still read whatever the letter case of its ending is.
- **A folder whose name ends in `.json` is passed over without a word** (the push reported it as a file that it could not read and, without `--allow-failures`, exited with 1). When nothing else in the directory ends with `.json`, the push prints `0 variables pushed.` and succeeds.
- **A pull refuses what it wrote before**: an id that is not one name (empty, `.`, `..`, a slash, a backslash, `?`, `#`, `%`, a control character, a blank at either end; before it was written as `%XX`), an id that holds `${`, an id whose placeholder would not be made of capital letters, digits and underscores (a `.` or a space), and the second of two ids with one placeholder (`esv-a-b` and `esv_a_b`). Of two ids that differ only in case (`esv-a` and `ESV-A`) the one that sorts first, `ESV-A`, is written now; before, the first of the tenant's answer was written and the other failed. A description or a type that is not a text is refused (it was written), an entry that is not a variable is named and the others are written (the whole pull failed), the second of one id in the answer is named (the later one was written), and a list that says that more results remain fails the run although its variables are written. Each is named and ends the run with exit code 1, or 0 with `--allow-failures`.
- **A variable without a description gets a file** (the pull failed for it), and the folder `esvs/variables` is made also when the tenant holds no variable. A file of a pull that is a link is replaced, not written through, and a folder that is a link out of the working directory is refused.
- **`--dump` reads the list of variables twice** (once for the values, once for the files, which hold no value), and dumps the variables whose file was written.
- **What to change**: nothing, unless a script matches the old lines of the pull or the push, relies on one of the behaviours above (a file with a slash in its `_id`, a value without quotes that puts in several members, a description that names an ESV that does not exist) or selects with `-i` by the name of a file.

**Changed, with breaking changes: `config pull secrets`, `config push secrets` and the `secrets` step of `config pull all` run on the library (frodo-lib 5.0.0-89)**: their arguments, their options and the files `esvs/secrets/<id>.json` are the same except as said here, `config push secrets` gets `--allow-unresolved-esv`, and `pull secrets -r` and `config delete secrets` are unchanged. A file never holds a value, as before. The library reads, writes and pushes the secrets now ([ESV secrets as a library file set](https://github.com/rockcarver/frodo-lib/pull/1434)). Runs that succeeded before can fail now. The items marked **breaking** change what a run sends, writes or exits with.

- **Breaking, pull: the versions of a secret are numbered from the oldest (`1`) to the newest, and the version that the tenant has active comes last**, so the numbers in a file that was pulled before can differ from the numbers of a new pull. The placeholders `${ESV_<ID>_<n>}` follow these numbers. Pull again, and match the values that you hold under these names to the new numbers before the next push: a push writes the versions in the order of their numbers, as before. When the tenant names no active version among those that are not destroyed, the newest one that is not disabled is numbered last, and the pull prints a notice; when every one of them is disabled then, the secret fails (below).
- **Breaking, pull: a secret that cannot be written to a file is named and fails the run**, with exit code 1, or 0 with `--allow-failures`, and the others are written: a secret whose versions are all destroyed (before: a file with an empty list), an id that is not one name (empty, `.`, `..`, a slash, a backslash, `?`, `#`, `%`, a control character, a blank at either end), an id whose placeholder would not be made of capital letters, digits and underscores (a `.` or a space; before it was written), the second of two ids with one placeholder (of `esv-a` and `ESV-A` the one that sorts first, `ESV-A`, is written; before, `esv-a` was written and `ESV-A` failed), a secret whose answer cannot be used (a `description` or an `encoding` that is not a text, a `useInPlaceholders` that is not true or false, two versions with one number, a version without a number and a status that can be read, or no active version named while every version that is not destroyed is disabled), and a list that says that more results remain (the secrets that it holds are written). `-i` of such a secret fails in the same way.
- **Breaking, pull: a `${` in a description is written as `\${`**, so that a push reads it as text (before, a push filled it from your values, or failed the file).
- **Breaking, pull: a file that is a link is replaced, not written through**, and a folder that is a link out of the working directory is refused. On a disk that ignores case (the default disks of macOS and Windows), every secret fails when `esvs` or `esvs/secrets` is there in another case of the letters.
- **Pull: the folder `esvs/secrets` is made also when the tenant holds no secret**, and a versions read that fails says `its versions could not be read` without the error of the request.
- **Breaking, push: a file that cannot be used is refused before any request for it, and before `--prune` deletes a version**: a file with neither `valueBase64` nor `versions` (with `--prune` its versions were deleted first), an empty value (a secret with an empty value was created) or an empty list of versions (nothing was written and the command succeeded), a version without a number of its own or with the number of another, a `useInPlaceholders` that is not true or false, an `_id`, a `description` or an `encoding` that is not a text, a file without an `_id` (it was pushed to a secret named `undefined`), an `_id` that is not one name or whose placeholder is not made of capital letters, digits and underscores, and the later of two files with one `_id` or one placeholder.
- **Breaking, push: only files whose names end with `.json` are read** (`.JSON` was read too), a folder whose name ends with `.json` is passed over (it was a failure), a link that leads out of the folder of the files is not followed (it was), and the folder has to be named `esvs/secrets` in this case of the letters (a disk that ignores case read another one).
- **Breaking, push: `-i, --secret-id` selects by the `_id` that a file holds, not by the name of the file**, so it finds the file that a pull named after a long id. The push reads every file, and leaves alone a file of another secret that cannot be used when the selected secret is found. When no file that can be used holds it, the command names the files that could not be used and exits with 1 whatever `--allow-failures` says: it says `No matching secret found for <id>`, or, when the file that is named after the id is the one that failed, `No secrets pushed.` (before, a file of that name that could not be used was a failure that the option allowed).
- **Breaking, push: a value is filled as the content of its string**, so a value with a quote, a backslash or a newline arrives (it failed the file), and a value that was escaped by hand is still read as escaped (the entry on placeholder values below).
- **Breaking, push: a secret that the tenant does not hold is not created when the list of secrets says that more remain, or when another secret of the tenant has its placeholder** (before, the command tried to create it).
- **Breaking, push: a secret that is created and whose description names an ESV that the tenant does not hold is refused**, and `--allow-unresolved-esv`, new on `config push secrets`, writes it anyway (the entry on ESV placeholders below counts this command among its commands). Values are not checked.
- **Breaking, push `--prune`: the loaded version is kept, also when it is not the active one** (before it was deleted; a second prune after the secret was applied deletes it). Nothing is deleted or written for a secret whose versions cannot all be read, whose read names no active version among them, or whose answers do not say which version is loaded. The dry run and the question show the same versions.
- **Push: secrets are written in the order of their `_id`**, not of the file names.
- **Push: a write that fails after another version of the same secret was written says that the secret was partly written** (run the push again), and the error of a failed write no longer holds what the tenant answered, so the summary holds the status (`Request failed with status code 500`) instead of the message of the tenant.
- **The words of the output are the library's**: a failure of a push names the file by its path (`esvs/secrets/x.json`) or the secret by its id after `Error processing`, the lines of a secret (`created`, `pruned version`, `unchanged version`) are printed when all secrets have been pushed, and a finding of a pull names a secret as `secret '<id>': <reason>`. A script that matches the text needs a check.
- **What to change**: pull again and match your values to the new version numbers. Otherwise nothing, unless a script matches the old lines, selects with `-i` by the name of a file, relies on a `.JSON` file, or expects a loaded version to be deleted by `--prune`.

**Breaking change: `config push` fills a value inside a string as the content of that string, by the rule of the imports (frodo-lib 5.0.0-97)**: a `${NAME}` placeholder inside a string of a file is filled with the value as the content of that string ([a placeholder value inside a string is escaped when a file set is pushed](https://github.com/rockcarver/frodo-lib/pull/1412)), and a value that is escaped is read as escaped, as the imports read it ([a push reads an escaped value as the imports do](https://github.com/rockcarver/frodo-lib/pull/1491)).

- **What changed**: a value that is the content of a JSON string, as an env file holds a value that was escaped by hand (`ab\"cd`, `line1
line2`, `^\\d+$`, a key set with its quotes escaped), is read as escaped: the tenant receives `ab"cd`, a line break and `^\d+$`, as before. Every other value is taken as it is (`ab"cd`, a real line break, `C:\zion`). Before, such a value was put into the text of the file as it stood, so it failed the file (`not valid JSON`), arrived changed or added a member to the object.
- **What to change**: nothing for a value that was escaped by hand, and nothing for a value that does not read as escaped. A value that holds a backslash and reads as escaped as a whole is read so: `C:\temp` arrives as `C:`, a tab and `emp`, so write a backslash that is to stay twice (`C:\\temp`). A 5.0.0 prerelease with frodo-lib 5.0.0-84 to 5.0.0-96 took every value of a push literally; a value that was written for that and is to keep its backslash needs it written twice now.
- A script or text file that lies beside the JSON of a file set (of `endpoints`, `schedules`, `managed-objects` and `terms-and-conditions`) is no JSON: a value is put into it as it is written, escaped or not.
- A placeholder that stands for a whole value, written without quotes (`"count": ${COUNT}`), is one JSON value (the entry on placeholders without quotes above).
- **The commands**: `config push` `access-config`, `agents`, `aiagents`, `apps` (with the move of this command onto the library, the entry above), `audit`, `authn`, `authz-policies` and `iga-workflows` (with the moves of these two commands onto the library, the entries above), `connector-mappings`, `connector-servers`, `connectors`, `cookie-domains`, `cors`, `csp`, `email-provider`, `email-templates`, `endpoints`, `idm-authentication`, `internal-roles`, `journeys`, `kba`, `locales`, `managed-objects`, `nodes`, `oauth-cimd-profiles`, `oauth-issuers`, `oauth-software-publishers`, `org-privileges`, `password-policy`, `remote-proxies`, `saml`, `schedules`, `scripts`, `secretstore-mappings`, `service-objects` (with the move of this command onto the library, the entry above), `services`, `telemetry` (with the move of this command onto the library, the entry above), `terms-and-conditions`, `themes`, `ui-config`, `variables` (the same), `secrets` (with the move of this command onto the library, the entry above), the agent files of `oauth2-agents`, and the steps of these names in `config push all-static`.
- **Not changed**: `config push` `config-metadata` and `raw` fill a placeholder as before, so a value that was escaped by hand still has to stay escaped for them. `config push oauth-clients` and the OAuth2 client files of `oauth2-agents` follow the rule above since the library pushes them (the entry on the OAuth2 client files at the top).
- **A push that names one object** (`-i`, `-n`) and the question that `config push connector-mappings` asks before it deletes a mapping read the files as the push reads them. When the file of another object holds a value with a quote, a push that names one object writes that object and ends with exit code 0; before, such a file could fail the run.

**Added: `frodo mcp` offers three security capabilities that only read, and a profile `security` (frodo-lib 5.0.0-84)**: the library offers `security.find`, `security.checks.status` and `security.checks.load` on MCP ([the security find, status and load capabilities on MCP](https://github.com/rockcarver/frodo-lib/pull/1404)). `frodo mcp server start` offers them with the policies `agentic` (the default), `standard` and `admin`, not with `read-only`. `frodo mcp server profiles` lists ten profiles where it listed nine, and `frodo mcp server start --profile security` offers these capabilities alone. `--profile` of `frodo mcp server info`, `capabilities` and `tools` takes the same profiles as that of `start`, `security` among them.

**Changed: commands that print, write or send something different with frodo-lib 5.0.0-83**, because the library changed (https://github.com/rockcarver/frodo-lib/pull/1391 refuses ids that are not plain ids, https://github.com/rockcarver/frodo-lib/pull/1393 knows more names of secrets, https://github.com/rockcarver/frodo-lib/pull/1396 writes a host without its user information). No option or command is removed or renamed.

- **`service delete -a` refuses a listed service whose id is not a plain id while it reads the services.** An id that is empty, `.` or `..`, holds a slash, a backslash, `;`, `?`, `#`, `%` or a control character, or has a blank at either end is now a service that could not be read: the run prints `Unable to retrieve data for service '<id>'` with the library's sentence `The service id is not a plain id (...)`, names it in the summary (`4 of 5 services failed:`) and ends with exit code 1, as before (0 with `--allow-failures` in a run with `-y`, as before). Before, the command had a check of its own (`Service 'x/y' is listed in realm 'alpha' with an id that is not a plain name`) and the tenant was still asked to read a service whose id held a slash; now no request holds such an id, and the other services are deleted as before with `-y`. On a terminal the plan lists only the services that could be read, then the summary of the failures, and the question is not asked (a run that has a failure is not followed by a question); the sentence `Nothing was asked and nothing was deleted: ...` is no longer printed for these ids (the command still prints it for an id that only the command refuses, such as one with `..` inside or with a text direction control, and for a next descendent whose type or id is not a plain name). A delete that names such a service with `-i` prints the command's own line and ends with exit code 1, also with `--allow-failures`, as before.
- **`service export -a`, `service export -A` and `config export` leave out every service of a realm that lists one service whose id is not a plain id.** A listed id with `;`, a slash or a blank at the start used to be exported; now the services of that realm cannot be read: `service export -a` and `service export -A` write no file and end with exit code 1, also with `--allow-failures`, and `config export` (`-a` and `-A`) writes the other types, names `Error Exporting Services` and ends with exit code 1, or 0 with `--allow-failures`. No tenant is known to have such an id. The open items are in the library (https://github.com/rockcarver/frodo-lib/issues/1407, a full export leaves out every service of a realm) and in the command line (https://github.com/rockcarver/frodo-cli/issues/1780, `service export -a` and `-A` write no file).
- **`config pull services` does not send a read for such an id, and tells the failures in the order of the list.** The line for a listed id that is not a plain id is `services 'alpha/a/b': the service could not be read` (it was `its id is not an id of this type: it is not one name (...)` for an id with a slash, and the read of the service was sent first). A listed entry with an empty `_id` is `services 'alpha/': the service could not be read` where it was `an entry of the answer is not a service that holds the id of its type as a text`. With `-i`, an unrelated listed entry with an empty `_id` no longer fails the pull: the named service is pulled and the exit code is 0 where it was 1.
- **`script delete -n`, `node delete -n`, `mapping delete -a`, `role delete` and `role import` refuse an id that they sent before.** A listed id that holds `;` (for scripts, custom nodes and mappings also `?` or a blank at the start; for scripts and custom nodes also a slash) is one failed item: the delete, or the write of an import, is not sent and the exit code is 1, where it was sent before (`role delete --allow-failures` and `mapping delete -a --allow-failures` keep the exit code at 0). `role export` still writes a role with `;` in its id, and `role import` can no longer import that file. `node delete -a` checked the listed ids already and behaves as before.
- **`config pull connectors`, `config pull connector-servers` and `config pull idm-authentication` take seven more member names for secrets**: `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` and `token` (in any case, with or without `_` and `-`, the whole name and never a part of it, so `tokenEndpoint` and `privateKeyId` are not looked at). `config pull connectors` looks below `configurationProperties` only and writes a clear value at one of these names as a reference to an ESV, with the notice that every replaced value gets (`"token": "&{esv.connector.<name>.token}"` and one more line, where the clear value was written). `config pull connector-servers` and `config pull idm-authentication` refuse it (exit code 1, no file) like a `password`. The steps of the same names of `config pull all` and `config pull all-static` behave the same.
- **`security scan`, `security baseline create`, `security baseline diff` and `security baseline update` write the host without its user information.** When the host was typed as `https://user:password@host/am`, the host in the baseline file and in the `environment` of a report is `https://host/am`; it was `https://***@host/am`. A host without user information is written as before. The command still masks the user information of the host of the current run in its own text (`***@`). Every export file writes `meta.origin` without the user information as well, and so does the host that `frodo info` shows.
- **What to change**: nothing for a script that does not read these lines. A script that matches the text of the failure lines above, or counts on a pull of a named service failing because of another entry, has to follow the new text; a tenant that holds a clear value at one of the seven names has to move that value to an ESV (a pull of the connector servers and of the IDM authentication now refuses it); a tenant that lists a service whose id is not a plain id has to give it a plain id before its services can be exported.

**Changed: `config pull journeys` and `config push journeys` run on the library, and so do the `journeys` steps of `config pull all`, `config pull all-static` and `config push all-static` (frodo-lib 5.0.0-81)**: the commands, their arguments and options (`-i`/`-n`, `--no-deps`, `--clean`, `--no-validate`, `--allow-failures`), the files that they write and read and the exit code of a run with nothing to report are the same. The library reads, writes and pushes the journeys now, and the CLI no longer lists, exports and writes them itself; what you may notice is this:

- **The words of the output are the library's**: a message names a journey by its realm folder and its id (`alpha/ProgressiveProfile`), a failed file by its path, and a push prints `Error importing journeys` and `Error processing <realm>/<journey>` before the cause. The summary `N of M journeys failed:` and its entries `realm/journey` are the same. Three lines stay as they were: `Journey 'x' not found.` (once, after the summary, when no realm has the journey and nothing else failed), the hint at `--verbose` when the exported journeys have validation findings (once, not for each realm, and not when the output is verbose) and, on a push, the advice `Pull the dependency too, or push with --no-deps.`, one line after the cause of a journey that requires a script or a journey that no file holds (`The journey requires the script <id>, but no usable file of the scripts of its realm holds it.`). The advice is printed after a journey that needs a script that no file holds, and after a journey that needs an inner journey that has no folder when the push names a journey (`-i`). It is not printed when the dependencies are not pushed (`--no-deps`, and the `journeys` step of `push all-static`), nor for a push without `-i` of a journey whose inner journey has no folder and is not on the tenant (the library checks what a journey needs only for a journey that is named): such a journey fails with the words of the import (`Journey X requires Y, which is not installed and cannot be imported from the import data`), and the old advice of `push all-static`, `Pull the dependency too, or push the journey with -i.`, is gone. A realm that the tenant lists with a name that is a path (`..`, `../escape`) is named in one line, `journeys '..': it is not the name of a realm: a request is never sent for it`, where the old line said `is not '/', a name or a path of names. Its journeys are not pulled.` A script that matches the text of a message needs a check; the exit codes are the same for the same outcome, except where this list says so.
- **A named pull reads only the journey that it names, and what it needs**: `pull journeys -i <id>` no longer lists the journeys of the realm, reads none of the others, and cannot fail because of another journey whose nodes are missing. The line `Exported N alpha realm journeys.` is not printed for a named pull. A realm that is not there is not listed either: `pull journeys alpa -i <id>` says `Journey '<id>' not found.` (exit code 1) where it printed the failed request (`Error reading alpa realm journeys`, status 404, exit code 1); without `-i` the run names the realm (`journeys 'alpa': the realm could not be read (HTTP 404)`).
- **Inner journeys are also those that a Back Channel Initialization node starts**, not only those of an Inner Tree Evaluator node, and a needed journey that cannot be read is a failure (exit code 1). Before, such a journey was left out without a word.
- **The root realm of an Identity Cloud tenant, named, is a warning and exit code 0** (`the root realm of a Cloud deployment has no objects of this type`); before it printed that the journey was not found and exited with 1.
- **A journey whose nodes cannot be read** is one failure that names the ids of the nodes and the HTTP status (`a node of the journey could not be read (HTTP 404): <id>`). The node types and the text of the request are not in the message.
- **A realm that cannot be read does not stop the others**: the other realms are still pulled, the run names the realm, ends with exit code 1 and `--allow-failures` does not change that, as before. A list of realms that cannot be read is one failure named `realms`.
- **An id that is not one name is refused, and nothing is written or sent for it**: a journey whose id is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, `${`, a control character or a blank at either end is named in the summary and ends the run with exit code 1. Before, a pull wrote an id with `/`, `\`, `C:` or a control character as `%XX` and failed only the empty id, `.` and `..`, and a push sent such an id as it was. On a push the journey is found by the `_id` that its file holds, and `-i <name>` takes exactly that id: it no longer finds a journey by the shortened name of its folder. A named push with `-i .` or `-i ..` finds no journey and says `No journey files found to import.` (exit code 1, as before); the old push said `'..' does not name an object: an id or a name is not a path`.
- **A realm written with a slash at the end** (`alpha/`, `alpha//`) is the realm `alpha`, in a pull and in a push. A pull named it with an empty name in its messages (`Exported 3  realm journeys.`), and the library takes the empty text after the last slash for the name of the realm when it is given the slash.
- **Two ids that differ only in the case** (`Same` and `same`) are one file name on some file systems: the library names the journey that lost.
- **A text that holds `${` is written as `\${`** and a push reads `\${` as text; a file that an earlier pull wrote still reads `${` as a placeholder.
- **A node without a display name is written as `<id>.json`** (it was `undefined - <id>.json`), and the nodes inside a custom page node are written in the folder of the page, as for a page node.
- **Script files are written the way `config pull scripts` writes them** ([the scripts of every language in the file sets](https://github.com/rockcarver/frodo-lib/pull/1348)): a script file that exists is overwritten (it was kept), the `_rev` is not written, a final newline is added, and a Groovy script is written as `<name>.groovy` (the old pull wrote `.js` for every language).
- **`--clean` follows the library**: when a realm is pulled whole it removes what the pull did not write from the folder `realms/<realm>/journeys` (a stale journey, a stale node, a stray file), and only when every journey of the realm could be read (a script that cannot be read is counted with the journeys in the summary, but it is no journey of the realm: the stale files are removed, and the run fails); when a journey of a realm could not be read, `--clean` removes nothing from that realm and says so in one line for the realm (`journeys 'alpha': --clean removed nothing from the realm, because a journey of the realm could not be read.`), which needs a journey of the realm that was written or that could not be read, so a realm whose journeys are all refused for their ids has no such line and the summary names each of them; with `-i` it removes the `nodes` folder of each journey that was written, as before. Nothing outside the configuration folder is removed, and a realm that has no journeys leaves no empty folder unless the folder is there and `--clean` is given. The help of `--clean` says so.
- **Files are written atomically, links are never followed, and a failed file is named**: a file or a folder that is a link to a place outside the tree, or that cannot be written, is a failure of that journey with exit code 1, where the pull wrote through it. A journey file that is read-only is replaced (the old pull failed with `EACCES` and exit code 1; it exits with 0 now), and a node whose display name would make a file name longer than 255 bytes is written under a name that is cut and ends with `~` and a checksum (the old pull failed with `The file name ... is longer than 255 bytes`). In a push, a realm folder that is a link to a place outside the tree is a failure of that realm with exit code 1; the old push left it out without a word (exit code 0), or said `No journey files found to import.` when the realm was named.
- **The ESV check covers the whole journey**: a journey whose tree, nodes or scripts name an ESV that the tenant does not hold is refused as one journey, before anything of it is written (before, only the text of a script was checked, and a refused script still let the tree be written). `--allow-unresolved-esv` writes it, as for the other commands that push a file set, and the `journeys` step of `push all-static` is checked in full now.
- **A push goes on with the other journeys**: a journey that fails (a file that cannot be read, a validation error, a refusal of the tenant) fails alone and so does a journey that needs it; the others are pushed, one summary names them, and the exit code is 1 (0 with `--allow-failures` in a push without `-i`). A journey whose inner journey has no folder is pushed when the tenant holds the inner journey, and fails with the message of the import when it does not; with `-i`, a needed journey that has no folder is a failure that names it. `--no-validate` still skips the validation ([a switch for the validation of a push](https://github.com/rockcarver/frodo-lib/pull/1347)).
- **Scripts are read once for each realm**: the library reads every file of `scripts/scripts-config` of the realm, and a script file that cannot be used fails only the journeys that name the script (`The journey requires the script <id>, but no usable file of the scripts of its realm holds it.`). A script config that holds its text in the file itself, as a list of lines, is not usable now (the old push sent it as it was; a pull writes a content file, so only a tree written by hand is affected, and the message says that no usable file holds the script, not why); a plain text there, and a content file that is a link to a file outside the tree, failed before too.
- **Odd files fail the journey, and nothing is sent**: two folders that hold one `_id` (the second fails and names the first), a node file without an `_id` or a `_type`, or two node files that hold one `_id`.
- **`-i <id>` with several realm folders** pushes the journey wherever a folder holds it; a realm that does not hold it is left out of the summary, and a file of another journey in such a realm that cannot be used (a file that is not JSON, a placeholder that has no value, a tree file without `_id`) is a warning once another realm holds the journey (`journeys '<path>': the file cannot be used, and the journey that was named is in another realm, so this one is left alone`), as it is in the realm that holds it; the run fails only for the journey that was named and what it needs. A copy of the journey that was named that cannot be used (the name of its folder is the name that a pull gives it) is a failure, also when another realm pushed the journey, as before. `No journey files found to import.` is still printed, with exit code 1, when no realm holds it; when a file of such a realm cannot be used, that file is the failure instead, because nobody can tell whose it is. The same holds for a push that names a journey and a realm in which no folder holds it: the file of another journey that cannot be used is printed as the failure, in place of `No journey files found to import.`, and the exit code is 1, also with `--allow-failures`. A broken file in a folder whose name is a name that a pull cut and gave a checksum (`<start>~<8 hexadecimal digits>`) fails a push that names a journey and no realm too, in a realm that does not hold it, because a cut name could be the name of any journey. A realm folder or a folder of journeys of another realm that cannot be read fails it as well: that is the failure of a whole realm, and no file of a folder. The warning for a copy of the journey in a folder that a person renamed (its name is not the name that a pull gives it) names the folder and not the id, and says that the journey is in another realm although the file is a copy of it; only such a folder reaches it, and the exit code is 0, as it was.
- **The requests are fewer in a pull and a little different in a push**: a push lists the journeys that the realm has before it sends any, so a run that stops on a file before any request now sends one read; the scripts of a pull are read in the order of their ids and a pull of several realms starts with the root realm; a script that cannot be read is named by its id in the summary, counted with the journeys, and the journey that needs it is still written.
- **A realm below the root realm of a ForgeOps tree** (`realms/parent/realms/child`) is pushed; it printed `No journey files found to import.` before. A journey whose id is `__proto__` is pushed like any other.
- **What to change**: nothing, unless a script matches the text of these messages, lists the scripts of a pulled tree by the ending `.js`, relied on `pull journeys -i` listing the realm, on `--clean` removing only the `nodes` of a journey, on a pull writing through a link, or on the push of a script config that holds its text, or reads the order of the requests.

**Changed: the text output of `frodo security describe` and `frodo security check describe` is a heading, a block of rows and headed sections, and the routes are labelled `In the console` and `Via REST`**: both commands print what they describe through the one layout that [a command that describes one thing prints it through one layout](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0071-a-command-that-describes-one-thing-prints-it-through-one-layout.md) proposes, with the same label column and the same wrapping as every command that moves to it. `frodo security` is an experimental feature.

- **What changed**: the first line is the heading (`<finding id>: <title>`, or the name of the check), then a blank line. Below it a block of rows, each a label, a bar `│` and the value, all values starting in one column: `Check`, `Family`, `Risk`, `Definition`, `Subject`, `Severity` and `Impact` for a finding; `Check`, `Family`, `Risk`, `Definition`, `Configuration source`, `Deployments`, `Requires`, `Severity`, `Impact` and `Review note` for a check (the review note used to follow the mitigations). A label no longer ends in a colon. Each mitigation is a section titled `Mitigation`, `Mitigation (level 2)` or `Mitigation (hard stop)`, as before, with the rows `Summary`, `Strategy` (when levels are shown), `Steps`, `Preconditions`, `In the console` and `Via REST`; `Console route:` is now the row `In the console` and `REST route:` the row `Via REST`. The guides are a section `Guides`, a title with its URL on the line below it. A long value wraps at the width of the terminal, and is not wrapped at all when stdout is not a terminal or goes to a file (the old output wrapped at 80 columns then), so `frodo security describe ... | grep Impact` finds the whole value. The JSON of a step (the values of a `set` or `remove-values`, a condition of an `assert`) is written with a space after each comma and colon, so that it wraps. A warning of the mitigation of a finding stays on stderr, after the document, without being wrapped by hand, and when levels are shown it says which level it is for (`Warning (level 2): ...`).
- **The evidence of a finding** was one line of JSON (`Evidence: {...}`). It is a section `Evidence` now. When every key is 16 characters or shorter, each key is a label, in the one label column of the document: a list is one line for each item, an object or a list of objects is one JSON text, and the scalars and lists come before the objects, not in the order of the library. When a key is longer (9 of the 22 bundled checks have one, up to 50 characters), the keys are not labels, because they would widen the label column of every row or be cut: each key is a line of its own and its value is indented below it, in the order of the library. In both forms `false` and `0` are shown, a `null` or empty value has no text, a string and a number that look alike (`"5"`, `5`) read the same, and a finding with no evidence has no `Evidence` section (it printed `Evidence: {}`). `--json` is the way to tell them apart.
- **Colours**: the finding heading, the labels, the bar and the section titles are painted now (the heading was plain), the word of the risk keeps the colour that `scan` gives it, and the URL of a guide keeps the colour of a command.
- **Text of a tenant is written out**: control characters, escape sequences, a lone carriage return, line and paragraph separators and invisible characters (zero width, bidi) in a title, a key, a value, a route, a warning or a guide are printed as `\x1b`, `\x0d`, `\u{202e}` and the like, in the heading and in every row alike. They used to reach the terminal as they were.
- **Small details of the same output**: the label column is at least 14 columns wide (it was 12), so that on a terminal narrower than 35 columns `Configuration`, `Preconditions` and `In the console` are no longer cut inside a word; in the list form of the evidence the key has the colour of a label; an evidence key that starts with spaces is written with them as `\x20`, and an empty key as `""`, so that neither reads as an indentation or a gap; a list of plain values in the evidence does not print the items at its end that have no text (empty, blank or `null`), in either form, while a list that holds an object is still one JSON text with all its items; and when stderr is a terminal the line `Impact: No explanation supplied by this check's author...` and the warnings are broken at its width, at spaces, where they were one line that the terminal broke anywhere (a pipe or a file still gets one line each).
- **What did not change**: the words of the headings of the mitigation sections, the texts of the library that the rows show, `--json` (still the object of the library, byte for byte), the exit codes, the notice `Experimental feature in use`, and which lines go to stderr: the warnings and the line `Impact: No explanation supplied by this check's author...`.
- **What to change**: a script that reads the text output, for example by matching `Console route:`, `REST route:`, `Mitigation:` or `Impact:`, reads the rows now (the label, spaces, `│`, the value) or, better, reads `--json`. The text that follows `In the console` is written by frodo-lib. Since frodo-lib 5.0.0-93 the checks that come with Frodo give no console route (the entry above), so the row is there only for a check of a catalogue layer that gives one.

**Changed: `frodo config pull scripts` and the `scripts` steps of `config pull all` and `config pull all-static` write the scripts of every language (frodo-lib 5.0.0-79)**: the pull skipped every script that is not JavaScript, a Groovy script among them, also when it was named. The library now writes and reads the scripts of every language in the file sets ([the scripts of every language in the file sets](https://github.com/rockcarver/frodo-lib/pull/1348)), and the three commands write all of them.

- **What changed**: a Groovy script is written as `realms/<realm>/scripts/scripts-content/<context>/<name>.groovy` and every other script as `<name>.js`, each with its `scripts-config/<id>.json`, which names the file. A tree has more files than before, and a tree that was pulled before lacks the Groovy scripts until it is pulled again. `pull scripts -n <name>`, `-i <id>` and `-p <prefix>` take a Groovy script like any other: they write its two files and exit 0.
- **What did not change**: the options, the files of the JavaScript scripts, a pull that names a script that nobody has (it fails, exit code 1, as before), the other failures and their exit codes, and `config push scripts`, which reads the text file that the script config names, whatever its ending.
- **What to change**: nothing, unless a script lists the scripts of a pulled tree by the ending `.js` (`scripts-content/*/*.js`): add `.groovy`, or read the `scripts-config` files.

**Changed: the `mitigation` of a finding in the JSON of `frodo security scan`, `frodo security baseline diff` and `frodo security describe` is a list of plans (frodo-lib 5.0.0-79)**: the library lists the mitigation of a finding as a list of plans, one for each level that applies to it, lowest first, each plan with its `level` ([the mitigation of a security finding as a list of plans](https://github.com/rockcarver/frodo-lib/pull/1350)). Every bundled check has one level today, so the list holds one plan, of level 1. `frodo security` is an experimental feature.

- **What changed**: with `--json`, `mitigation` of a finding was one object and is a list of one object now. The object is the one of before with `level: 1` as its first member.
- **What did not change**: the text output of the three commands (`frodo security describe` prints the plan of level 1 with the lines that it always printed: `Mitigation:`, its steps, its preconditions, `Warning:` and the console and REST routes), the exit codes and the baseline file. The `mitigation` of a check changes in the next entry.
- **What to change**: a script that reads `mitigation.summary`, `.steps`, `.warning`, `.manual` or `.preconditions` of a finding in the JSON reads them from `mitigation[0]`, or from the plan whose `level` is 1.

**Changed: the `mitigation` of a check is a list of levels, and `frodo security check list`, `check describe` and `describe` show levels (frodo-lib 5.0.0-80)**: the library lists the mitigation of a check as one to five levels, lowest first, each with its own `level` and, on the level that is the hard stop of the check, `hardStop: true`, and no longer loads a check whose `mitigation` is one object ([the bundled security checks as lists of levels](https://github.com/rockcarver/frodo-lib/pull/1352)). Every bundled check has one level today. `frodo security` is an experimental feature.

- **What changed**: with `--json`, `mitigation` of a check (`check list`, `check describe`) was one object and is a list of objects, each with a `level`. A layer or check file of your own that holds `mitigation` as one object is not loaded: `check validate` reports the problem `mitigation must be a list` for the check, `check list --skipped` shows the check as not loaded with that reason, and a scan leaves the check out. In the text output, the Strategy column of `check list` is the strategy of level 1 (a dash for a check that has no level 1), and `check describe` and `describe` print every level one after the other, lowest first, each under `Mitigation (level 2):` with a `Strategy:` line below it; the hard stop is printed as `Mitigation (hard stop):`, without a number, and `describe` prints the sentence of the library for it as the library gives it.
- **What did not change**: the output of a check that has one level, in the text (`Mitigation:` and the lines under it, with no level and no `Strategy:` line), the exit codes, the baseline file and the options: no option chooses a level yet.
- **What to change**: a layer or check file of your own (`--catalogue`, or a file under `.frodo/security-scan/layers`): put the `mitigation` object in a list and give it `"level": 1`. A script that reads `mitigation.strategy`, `.summary` or `.manual` of a check in the JSON of `check list` or `check describe` reads them from `mitigation[0]`, or from the entry whose `level` is 1.

**Changed: the MCP server calls the entries of the catalog capabilities, not skills (frodo-lib 5.0.0-80)**: what the MCP server of the CLI called a skill is an entry of the capability catalog of frodo-lib, and it is now called a capability in every tool name, argument, result field, command, help text and log line. A skill is only an agent skill, a folder with a `SKILL.md`. The words are fixed by [a capability is an entry of the library's catalog, a tool is an MCP tool, and a skill is a folder with a SKILL.md](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md), and the library made the same change ([the rename in frodo-lib](https://github.com/rockcarver/frodo-lib/pull/1353)). It is a clean break: the old names are not kept as aliases, and nothing else changes. The capabilities, their ids, policies, trust tiers and risk classes are the same. `frodo mcp` is an experimental feature, but the old names shipped in the stable 4.x releases, so a client that was written against them needs the changes below.

| What | Before | Now |
| --- | --- | --- |
| tool that searches the catalog | `frodo_find_skills` | `frodo_find_capabilities` |
| tool that describes one entry | `frodo_describe_skill` | `frodo_describe_capability` |
| argument of the describe tool and of both dispatch tools | `skillId` | `capabilityId` |
| argument of the find tool that filters by id | `skillIdPrefix` | `capabilityIdPrefix` |
| array in the result of the find tool | `skills` | `capabilities` |
| id of one entry of that array | `skills[].skillId` | `capabilities[].capabilityId` |
| argument of the recommended dispatch of a find | `recommendedDispatch.arguments.skillId` | `recommendedDispatch.arguments.capabilityId` |
| count in the data of `frodo_discover` | `skillCount` | `capabilityCount` |
| tool names in `nextSteps` and in the guidance of `frodo_discover` | the old tool names | the new tool names |
| command that lists the entries | `frodo mcp server skills` | `frodo mcp server capabilities` |
| JSON of that command, and its first line in the text output | the key `skills`, `MCP skills inventory:` | the key `capabilities`, `MCP capability inventory:` |
| field of every entry in that JSON, and in the result of `frodo_describe_capability` | `toolName` (always `frodo.` plus the `id`) | removed: the `id` says the same |
| `frodo mcp server info`, text and `--json` | `Active skills: N (total: M)`, `Active special-kind skills: ...`, `service.skillCounts` | `Active capabilities: N (total: M)`, `Active special capabilities: ...`, `service.capabilityCounts` |
| `frodo mcp server start`, startup summary (`--dry-run --json` and text) | `skillCount`, `Backing skills: N` | `capabilityCount`, `Backing capabilities: N` |
| the log lines of a tool call, at `--mcp-log-level info` and `debug` | `skill=<id>`, `skillIdPrefix=<value>` | `capability=<id>`, `capabilityIdPrefix=<value>` |

- **What a client that still uses the old names sees**: an old tool name is refused by the protocol layer (`Tool frodo_find_skills not found`); the describe tool refuses a call that has only a `skillId` (`capabilityId: Invalid input: expected string, received undefined`); both dispatch tools refuse it (`dispatch tools require capabilityId or the selector tuple { operationType, domain, objectType }`); a call of the find tool with `skillIdPrefix` is not refused, but the key is not read, so the answer is not filtered by the prefix; `frodo mcp server skills` answers `error: unknown command for 'frodo mcp server'.` with exit code 1. No message names the old names.
- **What did not change**: the number and the other names of the tools (`frodo_discover`, `frodo_dispatch_read_only` and `frodo_dispatch` keep theirs), the other arguments, the policies, profiles and counts (`capabilityCounts` holds the numbers that `skillCounts` held), the options of the commands and their exit codes.
- **What to change**: the configuration of every MCP client and every saved permission rule that names `mcp__<server>__frodo_find_skills` or `mcp__<server>__frodo_describe_skill` (use the new tool names); saved prompts and instructions that tell an agent to call the old tools; your own calls with `skillId`, `skillIdPrefix` or the result keys `skills` and `skillCount`; a script that runs `frodo mcp server skills`, reads `info --json` at `service.skillCounts`, or matches the lines `Active skills:` or `Backing skills:`.

**Changed: the group `frodo security checks` is now `frodo security check`**: its four commands moved with it, so `frodo security checks list` is now `frodo security check list`, and the same for `describe`, `status` and `validate`. A group is named in the singular, as `frodo security baseline` is; the group had the one plural name among the groups of `frodo security`. The commands shipped in the prereleases since 5.0.0-39, and `frodo security` is an experimental feature, which may rename a command without keeping the old name ([the record on a renamed command and its transition alias](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md)), so the old name does not work any more: `frodo security checks list` answers `error: unknown command for 'frodo security'.` and `(Did you mean check?)`, with exit code 1.

- **What changed**: the name of the group, in the command line, in the help of the four commands and of `frodo security`, and in the notice `Experimental feature in use: 'frodo security check list'`.
- **What did not change**: the options, the output and the exit codes of the four commands, the other commands of `frodo security`, and the `--checks` option of `frodo security scan`.
- **What to change**: a script or a note that runs `frodo security checks <command>` runs `frodo security check <command>` instead.

**Changed: `frodo security scan` and `frodo security baseline diff` print the path of a CRITICAL journey finding under its line, and print names cleanly**: the text output shows `path:` with the steps that the finding rests on, in order: the name of each node and the outcome by which the path leaves it (`path: Collect Username -> Password check (false)`), leaving out the default `outcome` of a node that has no other (a configuration provider, a scripted decision and a custom node keep it), so that you can judge the finding without a second command ([frodo-cli#1773](https://github.com/rockcarver/frodo-cli/issues/1773)). A long path keeps its first and last steps and every step that left by another outcome than `true`, `outcome` or `success` (in any case, also with an `Outcome` suffix, such as `successOutcome`), even when that makes the line longer. Only steps with those ordinary outcomes are left out of the middle, and `...` stands for them. A line under it then names the `frodo security describe` command that shows the whole path, with the node types. A name of a journey or a realm that holds a line break or a control character is written out, as `describe` writes it, and a run of blanks in it is one space: in the line of a finding, in the heading of a realm and the commands under it, in the error that is printed for a realm that could not be scanned and in the summary of those realms. The title of a finding is cut after 200 characters. Apart from that, findings of any other risk, `--json` and the baseline file are as before. A script that reads the text output line by line has to expect the new lines.

**Changed: `frodo security scan` and `frodo security baseline diff` show the id of the check in the heading of each group of findings**: a heading read `Account lockout disabled — 1 finding`; it now reads `Account lockout disabled (authn.lockout-disabled) — 1 finding`. The id of a finding (`SEC-ATH-5A9D4C1D`) starts with the family of its check, which several checks share, and ends with a hash that differs for every finding and may differ between library versions, so a reader could not tell from it that two scans report the same check. The id of the check is the stable name of the check.

- **What changed**: only the heading line of each group, in the text output of the two commands. The id of the check follows the name in parentheses, before the dash and the count. A check that has no name (a definition in a layer of your own need not have one) is shown by its id alone, as before, and the id is not repeated. A name or an id that holds a control or format character (a definition in a layer of your own can) is shown with the character written out as `\uXXXX`, so that the heading stays one line and writes nothing to the terminal.
- **What did not change**: the order and the count of the groups, the lines of the findings under a heading (`SEC-ATH-5A9D4C1D [HIGH/new] <title>`), the id of a finding, the colours, the line `Outcome:`, the exit codes, and the output with `--json`, where each finding already carries its check as `check`. `frodo security describe` already printed `Check:`.
- **What to change**: nothing, unless a script matched the heading line of the text output, for example with a pattern that ends after the name (`^Account lockout disabled — 1 finding$`): match the id of the check in the parentheses, or read `--json`.

**Added: the security commands that scan the realms show their progress at a terminal**: `frodo security scan`, `frodo security baseline create`, `baseline update` and `baseline diff`, and `frodo security describe` ran for minutes without a sign of life on a tenant with many realms or many journeys. They now show on stderr which realm they are scanning ([frodo-cli#1378](https://github.com/rockcarver/frodo-cli/issues/1378)).

- **What changed**: at a terminal (stderr is the terminal, whatever stdout is) a progress bar on stderr shows the realms done out of all and the realm being scanned, `1/3 Scanning /bravo`; a run over one realm shows a spinner that names it. The report of each realm is printed above the bar as before. With `--verbose` there is no bar: the line that announces a realm ends with `(n of N)`, `Scanning security configuration in realm "/alpha" (1 of 3)...`, and a line `Scanned realm "/alpha" (1 of 3).` ends it. With `--debug` there is no bar either, because a bar on the same screen erases the debug lines above it, and nothing is added: the debug output is what it was. `frodo journey validate` follows the same rule and draws no bar under `--verbose` or `--debug` (it drew one under both).
- **What did not change**: the options, stdout (the reports and the JSON), the baseline file, the exit codes, the debug output, and what stderr holds when it is not a terminal and `--verbose` is not given: a pipe or a file never gets a bar or a screen control sequence.
- **What to change**: nothing.

**Added: `-M, --modified-properties` on `frodo idm export` and `frodo iga scope export`, and `frodo config export --all-separate -M` keeps them in the IDM files too**: the option that nine other export commands have is now on the two that lacked it, with the same name, letter and text. Without it nothing changes: an export leaves the modified properties out, as before.

- **New**: `frodo idm export -M` (with `-i`, `-a` and `-A`) and `frodo iga scope export -M` (with `-i`, `-n`, `-a` and `-A`) keep the modified properties that the tenant stamped into an object (`lastModifiedDate`, `lastModifiedBy`, `createdBy`, `creationDate` and the others of the list of the library). `frodo idm export --raw` has no way to keep them and refuses `-M`: its file is unchanged (no revision, no modified properties).
- **Fixed**: `frodo config export --all-separate -M`, with or without `-x`, wrote the sync mappings, the mappings and the other IDM configuration objects without their modified properties; it keeps them now, as `-M` says.
- **What to change**: nothing, unless a script compared the files of `config export --all-separate -M` and expects the sync mappings, the mappings and the other IDM configuration objects without modified properties: leave `-M` out.

**Three more names count as modified properties (frodo-lib 5.0.0-76)**: `lastUpdated`, `updatedBy` and `updatedByFullName`, which the IDM locales page writes under `_meta` (https://github.com/rockcarver/frodo-lib/pull/1326). An export or a pull that leaves the modified properties out now leaves these three out too, at every depth of an exported object, for every command and not only for `frodo idm export`; `-M` keeps them, where a command has it. `_meta` itself and its other members stay.

- **What to change**: nothing, unless a script reads one of the three names from an exported file: add `-M` to the export or the pull command, where it has the option.

**Changed: a saved `-y`/`--yes`, `--force` or `-I`/`--ignore-encrypted-secrets` is never applied, and `--prompt --save-defaults` no longer writes one**: until now the invocation editor offered `-y, --yes` like any other optional option and saved it, and every later run of that command on a terminal applied it as if it had been typed, so a delete or a replace that asks first (`frodo config push connector-mappings`, `frodo saml cot delete -a`, and every command that asks before it deletes) asked nothing, on every tenant, and said nothing about it; a saved `-I` did the same for the question that `frodo config promote run` and `dry-run` ask when the platform stops for encrypted secrets, which `-y` does not answer. A confirmation is for the person at the run, so a saved default can no longer answer it ([issue 1668](https://github.com/rockcarver/frodo-cli/issues/1668)).

- **What is never saved and never applied**: `-y, --yes` (65 commands) and `--force` (10 commands: `config delete`, `connector delete`, `connector server delete`, `esv apply`, `idm schema object delete`, `iga workflow delete`, `journey delete`, `mapping delete`, `mcp server stop`, `saml cot delete`), and `-I, --ignore-encrypted-secrets` (`config promote run`, `config promote dry-run`), by option name, for every command, also for one that a later version adds. Without a terminal nothing changes: a saved default was never applied there.
- **The editor**: `--prompt` still lists them, and one that is picked holds for that run; with `--save-defaults` it is not written, and the editor says `Not saved as a default, used for this run only: -y, --yes.` The other options of the same save are written as before.
- **A `yes`, `force` or `ignoreEncryptedSecrets` that an older version saved** stays in `~/.frodo/Defaults.json` and is ignored from now on. `frodo settings defaults` has no new option, and its description now says so; it still lists the entry, now with the note `(ignored: a confirmation bypass is never applied as a default)`, so that it does not read as active.
- **What to change**: nothing for the ignored entry to take effect. To remove it, `frodo settings defaults --clear 'frodo config push connector-mappings'` clears every saved default of that command (give the path that `frodo settings defaults` prints); save the other defaults of the command again if you want them. A script that relied on a saved `-y` (or `-I`) to run without a question on a terminal gives it on the command line.

**Changed: a saved `-k`/`--insecure`, `--allow-insecure`, `--allow-failures`, `--allow-unauthenticated`, `--llt`, `--clean` or `--deep` is never applied, and `--prompt --save-defaults` no longer writes one**: the invocation editor offered these like any other optional option and saved them, and every later run of that command on a terminal applied them as if they had been typed, so a saved `-k` turned off the check of the TLS certificate for every run of the command, a saved `--allow-failures` made operations that failed exit with code 0, a saved `--clean` removed what the command does not write, and a saved `--deep` deleted more than the named object, each against every tenant and without a word on the screen. None of them is a confirmation, but each changes what a run does to a tenant or to its connection, so it is decided on the command line of the run, as `-y` is in the entry above ([issue 1673](https://github.com/rockcarver/frodo-cli/issues/1673)).

- **What is never saved and never applied**: `-k, --insecure` (every command that logs in), `--allow-insecure` (`conn set`), `--allow-failures` (every command that runs many operations), `--allow-unauthenticated` (`mcp server start`), `--llt` (`admin create-oauth2-client-with-admin-privileges`), `--clean` (`config import`, `config pull journeys`, `service import`) and `--deep` (`connector delete`, `journey delete`, `service cors delete`; `--no-deep` of `app delete` and `journey delete` has the same option name, so it is not saved either), by option name, for every command, also for one that a later version adds. Without a terminal nothing changes: a saved default was never applied there.
- **The editor**: `--prompt` still lists them, and one that is picked holds for that run; with `--save-defaults` it is not written, and the editor says `Not saved as a default, used for this run only: -k, --insecure.` The other options of the same save are written as before.
- **An `insecure`, `allowInsecure`, `allowFailures`, `allowUnauthenticated`, `llt`, `clean` or `deep` that an older version saved** stays in `~/.frodo/Defaults.json` and is ignored from now on. `frodo settings defaults` has no new option, and its description now names them; it still lists the entry, now with the note `(ignored: an option that changes what a run does to a tenant or its connection is never applied as a default)`, so that it does not read as active.
- **What to change**: nothing for the ignored entry to take effect. To remove it, `frodo settings defaults --clear 'frodo journey delete'` clears every saved default of that command (give the path that `frodo settings defaults` prints); save the other defaults of the command again if you want them. A script that relied on a saved one on a terminal gives it on the command line, and none of the options has an environment variable. For a tenant with a self-signed or expired certificate that you reach often, `frodo conn set --allow-insecure <host>` keeps the switch `allowInsecureConnection` on the connection profile of that host, so that the profile says so and not every command.

**Changed: a service entry is written with its `enabled` switch**: `frodo service import`, `frodo config import`, `frodo config push services` and `frodo config push cors` write the entries of the services of Access Management through the library (`@rockcarver/frodo-lib` 5.0.0-69), which now sends the top-level `enabled` of an entry as the file holds it. Up to 5.0.0-68 the write removed the top-level `enabled` of every entry first, so the switch of an export file never reached the tenant. The notes of the library are in https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md.

- **An entry that holds `enabled`** is sent with it, `true` as `true` and `false` as `false`; an entry without the key is sent without it, and none is added. The `enabled` of a next descendent was sent as it is before and still is. This change adds and removes no command and no option.
- **A tenant may refuse a disabled entry**: in the check of the library on a Cloud development tenant, the global `CorsService` entry took `enabled: true` and left the stored entry unchanged, and the tenant refused `enabled: false` with HTTP 400, so the entry was reported as failed. What other entries and other deployments do with `false` is not known. `frodo service import` reports a refused entry as a failed service, ends with exit code 1 and still sends the entries after it.
- **What to change**: nothing, unless an export file holds an `enabled` that the import used to ignore and that you do not want to send now: take the key out of the file, or set it to the value that the tenant should have.

**Changed: the agent commands no longer see AI agents, which have `frodo aiagent` and their own key in a full export**: `@rockcarver/frodo-lib` 5.0.0-69 took the AI agents out of its agent functions, and `frodo agent` runs on them. AI agents are handled by `frodo aiagent` alone (`frodo agent ai` is its deprecated spelling).

- **`frodo agent list`, `describe`, `export` and `delete`** leave the AI agents out: they are not in the list, the table, the JSON or the file of an export, and `frodo agent delete --all` does not delete them (`frodo aiagent delete --all` does).
- **The id of an AI agent given with `-i`** is not found: `frodo agent describe -i <id>`, `frodo agent export -i <id>` and `frodo agent delete -i <id>` end with exit code 1 and a message that says that the agent is not found, where they described, exported and deleted it. Use `frodo aiagent describe`, `export` and `delete`.
- **A full export writes the AI agents under their own key**: `frodo config export --all-separate` writes them to `realm/<realm folder>/aiAgent/<id>.aiAgent.json`, where it wrote `realm/<realm folder>/agent/<id>.agent.json`; the object of each AI agent is the same, and the file holds it under the key `aiAgent` where it held it under `agent`. A single file holds them under the key `aiAgent` of the realm (before: under `agent`), as the notes of the library say. In an export that includes dynamic configuration, the summary counts one more item for each realm, the step of the AI agents (in the recorded exports of a tenant with two realms: 32 to 34 items and 58 to 60). `frodo config import` of an export of an earlier version, with the AI agents under `agent`, reads each AI agent first and then writes it, so it sends at least one more request for each; the notes of the library say that such an export imports completely.
- **What to change**: a script that lists, describes, exports or deletes AI agents with `frodo agent` uses `frodo aiagent`; a script that reads the AI agents from the `agent` section or the `agent` folder of a full export reads `aiAgent`.

**Added: `frodo config pull aiagents` and `frodo config push aiagents`, and a step `aiagents` of `config pull all`: AI agents have one command of their own, and `pull agents` and `pull oauth2-agents` no longer write them**: the files are `realms/<realm>/realm-config/agents/AIAgent/<id>.json`, one for each AI agent. On Identity Cloud and ForgeOps a file also holds the owners and the privileges of the identity of the AI agent (the member `_aiAgentIdentity`), with users and applications written by name, so that the file makes sense on another tenant; on a deployment without those identities a file holds the object of Access Management alone, as the files of `pull agents` did.

- **The new commands**: `config pull aiagents` takes the realm argument, `-i, --ai-agent-id` (with the permanent alias `-n, --name`; it needs a single realm), `--config-file` for an overrides file and `--allow-failures`. `config push aiagents` takes the realm argument, `-i, --ai-agent-id` (alias `-n, --name`) and `--allow-failures`. Both are listed in the two tables of the selectors further down; for these two commands the column `Still works` means that the alias is there from the first release. A key set that holds a private or secret key is never written: the file has `${<ID>_JWKSET}` in its place, as for the other agent types.
- **`pull agents` and `pull oauth2-agents` leave `AIAgent` out**: they used to write `agents/AIAgent/<id>.json` with the other agent types. An entry of that type in their config file is skipped with a warning that names `frodo config pull aiagents`. The files that they wrote before hold the object of Access Management only; a push of one still works with the new command.
- **`push agents`, `push oauth2-agents` and `push oauth-clients` skip an `AIAgent` folder** with a warning that names `frodo config push aiagents`; no file in it is read or changed. Push those files with `config push aiagents`. (`push oauth-clients` does not read that folder and no longer warns about it, see the entry on the two steps of `pull all` above.)
- **`pull all` has a step `aiagents`**, directly before `apps` on Identity Cloud and ForgeOps and last on a classic deployment: 40, 34 and 14 steps now. The step says nothing where a realm does not offer AI agents, and it reads no file of the config folder: AI agents are pulled unchanged, and `config pull aiagents --config-file` applies overrides to them. `pull all-static` does not have the step: AI agents are dynamic configuration.
- **What to change**: nothing, unless a script relied on `pull agents` or `pull oauth2-agents` to write the AI agent files, or on `push agents` to push them: add `config pull aiagents` or `config push aiagents`. `frodo agent list`, `describe`, `export` and `delete` and `frodo aiagent` are not changed by the commands of this entry; what the library of 5.0.0-69 changes for them is in the entry above on the agent commands.

**Changed: `config pull` and `config push` of agents, OAuth2 clients, CIMD profiles, trusted JWT issuers and software publishers run on the library**: the commands, their options, the files that they write and read and the steps of `config pull all` are the same. The library names, writes, reads and pushes the objects now; what you may notice is this:

- **The words of the output are the library's**: a message names an object by its realm folder and its id (`alpha/web-a`), a failed file by its path, and an agent whose key set holds a private key says that the file has the variable in its place and that a push fills it. A script that matches the text of a message needs a check; the exit code of a run is the same for the same outcome, except where this list says so.
- **An id that is not one name is refused, and nothing is sent for it**: an object whose id is empty, `.` or `..`, or holds a slash, a backslash or another character that cannot be in a file name, is not pulled and not pushed; the run names it, makes no request for it and ends with exit code 1. Before, `pull agents` and `pull oauth2-agents` skipped such an agent with a warning and exit code 0, the pull of CIMD profiles wrote the file as `a%2Fb.json`, the pull of trusted JWT issuers and of software publishers sent the request for it to the tenant and failed on the answer of the tenant (no file was written), and a push sent the request to the tenant and failed on its answer.
- **Two ids that differ only in the case** (`Collide` and `collide`) are one file name on some file systems: the one that sorts first keeps the name, the other is a failed object that names the first. Upper case sorts first, so `Collide` keeps the name now; the pulls of CIMD profiles, trusted JWT issuers and software publishers kept `collide` before. The pulls of trusted JWT issuers, software publishers, agents and `oauth2-agents` read the second id before they say so, which is one request more.
- **A pull leaves the folder of a type that the realm offers, also when the realm has no object of it** (`realms/<realm>/realm-config/agents/<type>`, empty), so that a later pull can tell its own files from stale ones. Such a folder does not make the tree an old-layout tree: `config pull apps` and `config migrate apps` take a tree whose `agents` folder holds nothing else for a new tree. The folders of CIMD profiles, trusted JWT issuers, software publishers and AI agents do not either when they hold files (before, only the folder of CIMD profiles did not, so the files of the trusted JWT issuers and software publishers made `config pull apps` refuse the tree); the folder of the OAuth2 clients, empty or not, and a folder of any other agent type that holds a file still do.
- **A push is stricter and tidier about files**: a file whose `_type` is another type than the folder it is in is refused, where `push agents` sent it to the other type; a file without a `_type` is pushed with the type of its folder, where it failed; a file or a folder that is not an agent, in the agents folder or in a type folder, is left alone, where a file in the agents folder stopped `push agents` with `ENOTDIR`; a link that cannot be followed is a failed file or folder that the run names, with exit code 1 and no request for it: `push agents`, `push oauth2-agents` (its agents, not its OAuth2 clients), `push oauth-cimd-profiles`, `push oauth-issuers` and `push oauth-software-publishers` followed a link that leads out of the folder of the file set, in a type folder (a file that is a link), as a type folder, or as the agents folder (`realms/<realm>/realm-config/agents`), and pushed what it pointed to (exit code 0), and refuse it now; a type folder that is a link to nowhere or round in a loop was taken for a folder without files by `push oauth-cimd-profiles`, `push oauth-issuers` and `push oauth-software-publishers` ("No ... files found", exit code 0) and is a failure now, where `push agents` and `push oauth2-agents` failed on it before too (exit code 1). The agents folder that is a link to nowhere or round in a loop, or `realm-config` that is a link to nowhere, was taken for a folder that is not there by `push agents`, `push oauth2-agents`, `push oauth-cimd-profiles`, `push oauth-issuers` and `push oauth-software-publishers` (exit code 0, nothing pushed) and is a failure for them now; `push oauth-clients` fails on such a link too (see the entry on links that cannot be followed, above); a file where `realm-config` should be is still taken for a folder that is not there, as by every command. A realm folder (`realms/<realm>`) that is a link to a folder inside the folder of the file set is followed by `push agents` and by the agents of `push oauth2-agents` now, where `main` skipped it (the OAuth2 clients of such a realm are pushed now too, see the entry on links that cannot be followed, above). The same holds for another entry of the agents folder that is a link that cannot be followed, a file name such as `notes.json` as well as the name of a type: `push agents` and `push oauth2-agents` failed on it before (exit code 1, `ENOENT`, `ELOOP` or `ENOTDIR` of listing it) and fail on it now. The message names the entry; its two lines of the library say "folder", because the library reads every entry of the agents folder as the folder of an agent type, and its last line says that the entry is a link and what is wrong with it (it leads out of the folder of the file set, nowhere or round in a loop). A link to a file or a folder inside the folder of the file set is followed as before; one that is a file directly in the agents folder is left alone, like any file there, where it failed before. A link to a file of a type folder that is not there or loops is a failed file as before. The new `push aiagents` treats links in the same way. `push oauth-clients`, and the OAuth2 clients of `push oauth2-agents`, which the CLI reads itself, follow a link that resolves below the folder of a realm, also out of the folder of the file set, and fail on a link to nowhere or round in a loop.
- **Two files of one type folder that hold the same `_id`** (a copy of a file kept beside it, a link to a file of the same folder) are a failed file: the one whose file name sorts first is pushed, and the second is named as a failed file that holds the same `_id` as the first, with exit code 1. `push agents` and `push oauth2-agents` pushed both, the second over the first, with exit code 0; the pushes of CIMD profiles, trusted JWT issuers and software publishers failed before too, with other words. `push oauth-clients`, and the OAuth2 clients of `push oauth2-agents`, still push both. What to change: remove the copy or the link, or give the copy an `_id` of its own.
- **Fewer and reordered requests**: a pull of agents lists the agent types that it pulls, one after the other, and reads the agents of a type before it lists the next one; it no longer lists `SoftwarePublisher` and `AIAgent` for them. A pull of software publishers lists only that type. `pull oauth2-agents` and `push oauth2-agents` run the library's agents first and the OAuth2 clients after, so the requests are in another order; each command still does everything that it can and then fails if something failed. An `OAuth2Client` folder that is a link to nowhere or round in a loop is one failed realm of `push oauth2-agents` and of `push oauth-clients`: the clients of the other realms are pushed.
- **An overrides file that cannot be read** stops the pull before any request, where the realm list was read first. A push of issuers writes a new issuer and writes it a second time before it goes on to the next one, in the order of the ids, where it wrote every issuer first and every new one a second time after that.
- **A config file of the wrong shape is refused before any request**: for `pull agents`, `pull oauth2-agents` and `pull oauth-clients`, a file that is not a JSON object, a realm that does not hold an object of agent types, an agent type that is not a list, an entry without an id and overrides of an entry that are not an object end with exit code 1 and a message that names the file, the realm and the agent type. What ended with exit code 0 before and ends with exit code 1 now: a file that is a list, a number or a boolean (all three commands) or a string (`pull oauth-clients`; the other two failed before); a realm that holds a list, a number or a boolean (all three) or a string (`pull oauth-clients`); and overrides of an entry that are a string, a list or null (`pull agents` and `pull oauth2-agents` for an entry of an agent type that these commands pull other than `OAuth2Client`, such as `WebAgent`; `pull oauth2-agents` and `pull oauth-clients` for an entry of `OAuth2Client`), where the file of the object was written. The other wrong shapes failed before too (exit code 1, other words). An agent type that another command pulls is not looked at: for `pull oauth-clients` every type but `OAuth2Client`, for `pull agents` the types that have a command of their own and `OAuth2Client`; of these only an `AIAgent` that does not hold a list (a string, a number, `true`, `false`, `null` or an object), or holds a list with an entry that is a string, failed `pull agents` and `pull oauth2-agents` before (exit code 1), and it no longer does (the other types, and `pull oauth-clients`, ended with exit code 0 before and still do).
- **What to change**: nothing, unless a script matches the text of these messages, relied on one of the behaviours above (a CIMD profile with a slash in its id written as `a%2Fb.json`, an agent folder with a stray file that stopped the push, a type folder that is a link to a folder outside the tree, two files that hold one `_id`) or reads the order of the requests, or relied on `config pull apps` refusing a tree that holds only trusted JWT issuer or software publisher files.

**Changed: `config pull` and `config push` of the managed objects and of the global CORS configuration run on the library**: the commands, their arguments, `-i`/`-n` and `--custom-relationships` of the managed objects, `--allow-failures` of `managed-objects`, the files that they write and read and the requests of the runs that the end-to-end tests replay are the same, and `push managed-objects` still deletes the managed object types that the folder lacks (below). The library names, writes, reads and pushes the types and the CORS file now (`@rockcarver/frodo-lib` 5.0.0-76); what you may notice is this:

- **The words of the output are the library's**: a message names a managed object by its name, a schema file or a CORS part by its path or id, and the summary counts the managed objects and the schema files together (`2 of 4 managed objects failed`). A script that matches the text of a message needs a check. The heritage sentences stay: `No managed objects found to export.`, `No managed objects to import: the folder 'managed-objects' does not exist.`, `Managed object 'foo' not found: ...`, `No CORS file found: cors/cors-config.json does not exist.`
- **`push managed-objects` without `-i` still replaces the whole configuration, and still deletes the types that the folder lacks**, and so does the `managed-objects` step of `config push all-static`; both ask first now (the entry on the question before a type is deleted, at the top of this section). What is new is that the replacement is all or nothing: when one folder or file cannot be used (a file that is not JSON or holds no name, a name that is not one name, two folders that hold one name, a script file that is not there, a placeholder without a value, a link that leads out of the tree, a schema file that holds no object or whose property name is not one name), nothing is sent, every other type is named in the summary as not sent, and the exit code is 1, also with `--allow-failures` (a failure that the others depend on, as a file that could not be read and a configuration that could not be written always were). In a push of the whole folder `--allow-failures` still keeps the exit code at 0 when only the write of a schema file failed, after the configuration was written. Before, a file that could not be read or parsed, or that held a placeholder without a value, ended the command before it sent anything (exit code 1), but a file that held a list or no name, two folders with one name, a name with a slash, a script file that was not there and a link that left the tree were sent as they were (exit code 0), and a schema file that could not be used failed alone after the configuration was written.
- **`-i`/`-n` finds the type by the `name` that its file holds**, not by the name of its folder (a pull writes both the same): a file whose `name` is not the one asked for is not found (exit 1). A name that is too long for a file name is found by its whole name; its folder holds the shortened name. Two folders that hold the same `name` are both refused (exit code 1, nothing from the pair sent) when that name is asked for, and so are two folders that hold one name in a push of the whole folder; the old push wrote the first of the two by path. A push of one type does not read the folders of the other types for their sake: a folder that holds no file of its name is left alone, with one line that says so, and so is a file of another folder that cannot be read when the named type is found (exit code 0, as before). A file that lies next to the folders of the types (`managed-objects/notes.txt`) is left alone, in a push of the whole folder and of one type; the old push failed it (`Error reading file managed-objects/notes.txt/notes.txt.json`, exit code 1, nothing sent). A schema file of the named type that cannot be used fails alone (the type and its other schema files are written; exit code 1, also with `--allow-failures`), where it stopped the command before anything was sent.
- **A script `file` is read from the folder of the type when it is a plain file name**; a reference with a path that stays inside the folder (`scripts/create.js`) is sent to the tenant as written and is not read, where the old push read it and sent its text. A reference that leaves the folder of the type (`../x.js`, `..\x.js`, `C:\x.js`, an absolute path, in a script, an action or the hook of a property) is refused as before: the command ends with exit code 1, also with `--allow-failures`, and sends nothing (in a push of the whole folder the words of the refusal are the old ones, `The file reference '...' must stay inside the config folder.`, and the lines around them are the run's; a push that names the type says it in the words of the library, see the block on the selector of six more types below). A script that holds both its `source` and a `file` is sent with both, where the file used to replace the source. A script file that is not there fails the type that names it (exit code 1, nothing of it sent), also when the type is named; the old push kept the reference as it was and wrote the type with exit code 0.
- **`--allow-unresolved-esv` is new on `push managed-objects` and `push cors`**: a type, a schema file or a CORS part that names an ESV that the tenant does not hold is refused as a failed item (the entry on ESV placeholders below counts these two among its commands; for the whole-folder push the refusal stops the replacement, and `--allow-failures` does not keep the exit code at 0, as above), and `push all-static` checks the files of its `cors` and `managed-objects` steps too, which it wrote without a check before. A push that reads no ESV list when no file names an ESV makes the same requests as before.
- **A pull is stricter about what it writes**: a managed object whose name is not a plain name (empty or blank, with a blank at either end, `.` or `..`, starting with `;` or with only `.`, `..` or blanks before a `;`, or holding a slash, a backslash, `?`, `#`, `%` or a control character; a `;` after other characters and a text direction control or a line separator are written, as before), a type without a name, a script whose `source` is not a text or a list of texts, a second type with the name of a first and a custom relationship whose schema cannot be read are failed objects that are named, not written and counted (exit code 1; `--allow-failures` keeps it at 0, but not for `pull managed-objects -i`, see the entry on a named pull at the top). Before, such a name was written as an encoded folder (`alpha%2Frole`), a type without a name as `undefined`, the second of two types over the first and the other files of a type whose relationship schema failed were kept. A script whose `source` is a list of lines is written as the lines joined by newlines (the old pull wrote the JSON text of the list into the file). A type without a `schema` member is written (it failed with a `TypeError`), a `${` in a text is written as `\${` and an escaped `\${` as `\\${`, and the tenant that holds no type leaves the empty folder `managed-objects`. A read-only file at the place of a file is replaced, and so is a file that is a link leading out of the tree (the old pull wrote through the link, outside of the tree); a folder that is a link leading out of the tree fails (exit code 1). The words that say that a named type was not found print a control character or a text direction control in the name as `\u001b`, `\u0007` or `\u202e`, where the old words printed it as it was, in the pull and in the push.
- **`pull managed-objects -i <name> --custom-relationships` reads the schema of the custom relationships of every type** before it keeps the named one: more requests for the same file.
- **`pull cors` reads the service `CorsService` (two requests) and the IDM configuration `servletfilter/cors`** (not on a classic deployment), where it listed every global service of Access Management and read each one: another global service that cannot be read no longer fails the pull. The entry is written without `location`. A `${` in a text of a configuration is written as `\${` and an escaped `\${` as `\\${`, as in the pull of the managed objects. A configuration whose id is not one name of a file is refused (exit code 1, nothing written).
- **`push cors` judges the three parts of the file one by one**: the IDM filter, the entry of the service and each configuration. A part that is refused (an `idmCorsConfig` that holds no `initParams` object, the id of another configuration, or `{}` for a Cloud deployment; an entry that holds `nextDescendents`; a configuration without an id, with an id that is not one name, or with the id of another one) is named and not sent, the other parts are still written, and the exit code is 1; before, a configuration without an id was sent to `.../configuration/undefined`, an IDM part of `{}` to `config/undefined`, and a file that held a list stopped with `Cannot read properties of undefined`. A part that cannot be written no longer stops the others (the service is written when the IDM filter cannot be). On a classic deployment the IDM filter of the file is not sent and a line says so.
- **What to change**: nothing, unless a script matches the text of these messages, relies on one of the behaviours above (a file reference with a path in a hand-written tree, a type folder whose name is not the `name` of its file, a name with a slash that was pulled as an encoded folder, a push that went through with a file that could not be used) or reads the order or the number of the requests of `pull cors` and of a named `pull managed-objects --custom-relationships`.

**Added: script text that names an ESV that does not exist is refused, and `--allow-unresolved-esv` writes it anyway**: a script, or the script of a custom node, that names an ESV with a placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold can stop AM from starting, and then nothing can log in to repair it ([a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md), a proposed decision). frodo-lib now checks the text before it writes it, and the commands that write script text take one shared option for a person who knows better. Nothing that was removed or renamed.

- **Refused by default, as a failed item**: the command runs every other item, prints one summary that names the placeholder and the ESV id it looked for, and exits with 1. A name with a `-` in it (not the documented form) and a secret that placeholders may not use are refused the same way. A Cloud tenant whose ESVs cannot be read refuses as well (the scope `fr:idc:esv:read`): the text could not be checked; a tenant that is not Advanced Identity Cloud only gets a notice. Scripts that name no ESV, a default (`&{esv.<name>|default}`) or a bare `esv.<name>` are not checked and make no request.
- **`--allow-unresolved-esv`** writes the text anyway. It is on `frodo script import`, `node import`, `journey import`, `config import`, `idp import`, `oauth client import`, `authz policy import`, `authz set import`, `saml import`, `app import` and on `frodo config push scripts`, `nodes`, `journeys`, `apps` and `all-static`: the 15 commands that can write script text. It is never saved as a default and never read from the environment.
- **It is not `--allow-failures`**: `--allow-failures` only keeps the exit code at 0 and never writes a refused script; the help of `--allow-failures` says so.
- **The MCP server** takes the same option on `frodo mcp server start`, for the person who starts it, and prints a warning at startup when it is set. No tool call can set it, and the server instructions tell an agent never to write such a placeholder.
- **Advice, not a rule**: the refusal prints the ways out (create the ESV, correct the name, take the placeholder out of the text, or the option), once for each command run, and any login or tool call that fails with a 503 prints a hint that an unresolved ESV placeholder in a script can be the reason, with a link to [the recovery guide](docs/ESV_PLACEHOLDER_RECOVERY.md). The help of each of these commands, and `frodo esv -h`, links the guide too.
- **What to change**: nothing, unless an import of script text that names an ESV that does not exist now fails: create the ESV first, or take the placeholder out of the text, or give the option when you know the ESV will exist.

**Added: configuration that names an ESV that does not exist is refused by the `config push` commands that push a file set, and `--allow-unresolved-esv` writes it anyway**: the check of the entry above, for script text, now covers a configuration object that a push of a file set writes ([a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md), a proposed decision). frodo-lib refuses an object, before it writes it, when a text value or a member name of it at any depth names an ESV with a placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or when the ESVs of a Cloud tenant cannot be read and the object could not be checked. Before, such an object was written. The commands that can be refused take the one shared option of the entry above. Nothing that was removed or renamed.

- **Refused by default, as a failed item**: the command pushes every other object, prints one summary that names the placeholder and the ESV id it looked for, and exits with 1, as for script text. `--allow-failures` only keeps the exit code at 0 and never writes a refused object. `push managed-objects` without `-i` is the exception: one refused type stops the whole replacement, nothing is sent, and `--allow-failures` does not keep the exit code at 0. It does not keep it at 0 for a push that names one object either (see the entry on a named object at the top).
- **`--allow-unresolved-esv`** writes it anyway. It is new on `frodo config push access-config`, `agents`, `aiagents`, `audit`, `authn`, `authz-policies`, `connector-mappings`, `connector-servers`, `connectors`, `cookie-domains`, `cors`, `csp`, `email-provider`, `email-templates`, `endpoints`, `idm-authentication`, `iga-workflows`, `internal-roles`, `kba`, `locales`, `managed-objects`, `oauth-cimd-profiles`, `oauth-clients`, `oauth-issuers`, `oauth-software-publishers`, `oauth2-agents`, `org-privileges`, `password-policy`, `remote-proxies`, `saml`, `schedules`, `secrets`, `secretstore-mappings`, `service-objects`, `services`, `telemetry`, `terms-and-conditions`, `themes`, `ui-config` and `variables`: the 40 commands that push a file set and had no way to write a refused object. `all-static`, `apps`, `nodes` and `journeys` had it for script text already. The 3 other `config push` commands do not go through this check and have no such option. It is never saved as a default and never read from the environment.
- **The help says what the library does on each command, and no more**: the 11 commands that write script text only (the ten imports `app import`, `authz policy import`, `authz set import`, `config import`, `idp import`, `journey import`, `node import`, `oauth client import`, `saml import` and `script import`, and `config push scripts`) keep exactly the help they had, because a configuration file that they write is not checked and their help does not say it is. The 44 commands that push a file set (the 40 above, `all-static`, `apps`, `nodes` and `journeys`) say "a script text or a configuration file" in the help of `--allow-unresolved-esv`, in the last paragraph of the description and, on the 33 of the 44 that have `--allow-failures`, in the sentence that tells the two options apart. The 11 that push one object have no `--allow-failures`, and their help says that the command refuses the object and exits with 1, not that other items still run. All 44 reach the check on every path they take. The option still writes what the check refused. The 30 of the 40 that had no usage examples have them now, with an example of the option. The list of the commands in `frodo config push -h` does not change.
- **The advice after a refusal changes its words**: it says "The script text or configuration object was not written" where it said "The script text was not written", and names the option of the command that was run, which every command that can be refused now has. A script that matches the old sentence has to match the new one. The advice that an MCP tool result carries says who can set the option: the person who starts the server, with `--allow-unresolved-esv` on `frodo mcp server start`, never a tool call.
- **What to change**: nothing, unless a push of files now refuses an object: create the ESV first, or take the placeholder out of the file, or give the option when you know the ESV will exist ([the recovery guide](docs/ESV_PLACEHOLDER_RECOVERY.md)).

**`frodo config-manager` is now `frodo config`: one group hosts the JSON export and import and the commands that work on a tree of files, one file per object**: `pull`, `push`, `migrate` and `promote`, with all their commands, moved from `frodo config-manager` to `frodo config`, next to `export` and `import`, as [the record of the configuration command group](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0056-the-configuration-command-group.md) decided. `config-manager` stays as a transition alias of `config` ([an alias is named in the description and the old name of a renamed command stays as a transition alias](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md)): a command line that starts with the old word runs the same command with the same options, the same output on stdout and the same exit code, and prints one line on stderr, once per process (`'config-manager' is now called 'config'. The old name still works and will be removed in a future major release.`). A command that was renamed as well, such as `frodo config-manager pull applications`, prints two lines, the one of the group first. The help of `frodo` and of `frodo config` ends the description of the group with `(formerly: config-manager)`.

| Old name                                | New name                           | The old name                    |
| --------------------------------------- | ---------------------------------- | ------------------------------- |
| `frodo config-manager pull <command>`    | `frodo config pull <command>`      | still accepted, prints a notice |
| `frodo config-manager push <command>`    | `frodo config push <command>`      | still accepted, prints a notice |
| `frodo config-manager migrate <command>` | `frodo config migrate <command>`   | still accepted, prints a notice |
| `frodo config-manager promote <command>` | `frodo config promote <command>`   | still accepted, prints a notice |

- **`frodo config export` and `frodo config import` do not change**: the options, the output, the exit codes and the stability are as before. Only help text differs. The group list (`frodo config -h`) shows a one-line summary of `export` instead of its whole description, and neither command is described as "full cloud configuration" any more. The `-h` page of `export` has a corrected description, which says what a default export holds and what `-R`, `--read-only` adds (a default export from Identity Cloud holds the policies, policy sets and resource types of the root realm), and a corrected `-R` option text. `-hhh` prints corrected "Realms on Identity Cloud" notes for both commands, which no longer say that only `-R` exports the root realm, and a corrected `-dR` example. In `-hh` and `-hhh`, and on every command that has the option, `script import` and `journey import` too, the description of the shared `-F, --force-update` says "the config push equivalents of previous commands" where it said "the config-manager equivalents". Because the old group word is an alias of the whole group, `frodo config-manager export` and `frodo config-manager import` now reach them too and print the notice; that is a side effect of the join, not a way to type them.
- **No stability label on the four verbs from 5.0.0** (the entry at the top of this guide): a run of a command under `pull`, `push`, `migrate` or `promote` prints no `Experimental feature in use` line, the deprecated `oauth2-agents` pair stays deprecated, and `export` and `import` of `config` are stable as before.
- **Where the group is listed**: `frodo -h` lists `config` under `Continuous integration:`, next to `dcc`, and no longer under `Commands:`; the JSON export and import appear under that heading too. The `config-manager` row is gone.
- **What a script sees on stderr of the old word**: the notice of the group first, then the notice of a renamed command if there is one. Both name the new spelling.
- **Saved defaults are not carried over**: defaults saved with `--prompt --save-defaults` are kept per command path, so those saved for `config-manager pull ...` do not apply to `config pull ...`; save them again (`frodo settings defaults --clear 'frodo config-manager pull all'` removes an old one).
- **The older entries of this guide** say `frodo config-manager <verb>`: read `frodo config <verb>`. So does the notice of the removed `frodo promote` that one of their bullets quotes (it named `frodo config promote run` before the command was removed).
- **Not renamed**: the folders and files on disk, `frodo settings config-manager-layout`, the layout file `frodo-config-manager.json`, and `fr-config-manager`, the tool whose format the commands write.
- **What to change**: type `frodo config <verb> ...` in scripts, pipelines and documentation; nothing has to change before a major release removes the old word.

**The per-type `frodo config delete` commands are removed: every type is deleted by the delete command of its own group**: `frodo config delete apps`, `journeys`, `scripts` and the other 20 commands existed in prereleases of 5.0.0 only, and no stable release has them (4.x had one command below `config-manager delete`, `test`, which is `frodo conn test`, see the table of the renamed commands below). The name `frodo config delete` is now the delete of the whole configuration of a tenant (the next entry), which needs `--all`, so a script that still runs a removed command fails before the login with `error: one of '--all' is required to choose what to delete` and exit code 1 (on a terminal the framework offers the choice `--all` first, and nothing is sent before it is answered, so nothing is deleted), and `frodo config-manager delete ...` reaches the same command through the old group word. The delete command of a group has `-d, --dry-run`, a plan before it asks, `-y, --yes`, `--allow-failures`, and the same check of what still names the object. To replace a removed command:

| Removed command                                 | Use instead                                                     | What differs                                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `frodo config delete apps`                      | `frodo app delete`                                              | `--no-deep` deletes the application record alone                                                                                              |
| `frodo config delete connectors`                | `frodo connector delete`                                        | `--deep` also deletes the mappings of the connector                                                                                           |
| `frodo config delete connector-mappings`        | `frodo mapping delete`                                          | `-i, --mapping-id` takes the full id, `sync/<name>` or `mapping/<name>`                                                                       |
| `frodo config delete connector-servers`         | `frodo connector server delete`                                 | `-i, --server-id`; `--keep-links` goes with `--force`                                                                                         |
| `frodo config delete cors`                      | `frodo service cors delete`                                     | `--deep`, which also resets the IDM CORS filter, goes with `-a` only                                                                          |
| `frodo config delete nodes`                     | `frodo node delete`                                             | `-i, --node-id` or `-n, --node-name`, the display name                                                                                        |
| `frodo config delete email-templates`           | `frodo email template delete`                                   | `-i, --template-id`                                                                                                                           |
| `frodo config delete endpoints`                 | `frodo idm endpoint delete`                                     | `-i, --endpoint-id`, the name without a prefix                                                                                                |
| `frodo config delete locales`                   | `frodo idm locale delete`                                       | `-i, --locale-id`, the locale without the `uilocale/` prefix, for example `en`                                                                |
| `frodo config delete schedules`                 | `frodo idm schedule delete`                                     | `-i, --schedule-id`, the name without a prefix                                                                                                |
| `frodo config delete terms-and-conditions`      | `frodo idm terms-and-conditions delete`                         | `-i, --version-id`, the version, for example `0.1`                                                                                            |
| `frodo config delete journeys`                  | `frodo journey delete`                                          | `--force` and `--keep-links` go with `-i`; `-a` deletes the orphaned nodes of the realm after the journeys                                    |
| `frodo config delete oauth-cimd-profiles`       | `frodo oauth cimd delete`                                       | one realm per run                                                                                                                             |
| `frodo config delete oauth-issuers`             | `frodo oauth issuer delete`                                     | one realm per run                                                                                                                             |
| `frodo config delete oauth-software-publishers` | `frodo oauth publisher delete`                                  | one realm per run                                                                                                                             |
| `frodo config delete scripts`                   | `frodo script delete`                                           | `-p, --prefix` goes with `-a`; `-a` also deletes the Groovy scripts, `--language javascript` limits it to the JavaScript ones                |
| `frodo config delete secretstore-mappings`      | `frodo secretstore mapping delete`                              | `-i` is the id of the secret store and the mapping is `-s, --secret-id`; `-a -i ESV` deletes all mappings of the store                        |
| `frodo config delete secrets`                   | `frodo esv secret delete`                                       | `-i, --secret-id`                                                                                                                             |
| `frodo config delete variables`                 | `frodo esv variable delete`                                     | `-i, --variable-id`                                                                                                                           |
| `frodo config delete services`                  | `frodo service delete`                                          | `-i, --service-id`; `-a` keeps `DataStoreService`; one realm per run |
| `frodo config delete telemetry`                 | `frodo log exporter delete`                                     | `-c otlp` or `-c splunk` limits `-a` to a category; `-i` alone finds the category of the exporter, and is refused when the id exists in both |
| `frodo config delete themes`                    | `frodo theme delete`                                            | `-i, --theme-id` or `-n, --theme-name`                                                                                                        |
| `frodo config delete tenant-config`             | `frodo esv secret delete -a` and `frodo esv variable delete -a` | two questions instead of one that covered both                                                                                                |

- **What stays the same**: `-i` still names the object, and `-d`, `-y`, `--allow-failures`, `--force` and `--keep-links` keep their names.
- **Delete all is `-a`**: the removed commands deleted everything when `-i` was left out. The delete commands of the groups need `-a`; a delete of all asks first on a terminal, and needs `-y` without one.
- **One realm per run**: when no realm was given, the removed commands for apps, journeys, scripts, themes, services, CIMD profiles, trusted JWT issuers, software publishers and secret store mappings went through every realm. The delete commands of the groups act in the realm of the run, the realm argument or the default of the deployment; a script that needs every realm runs the command once for each.
- **No `-n` alias**: the removed commands took `-n, --name` as another spelling of `-i`. The delete commands of the groups have `-n` only where it names something of its own (`app delete`, `node delete`, `script delete` and `theme delete`).
- **The old spellings are gone with the commands**: `applications`, `connector-definitions`, `custom-nodes`, `remote-servers` and `secret-mappings`, which the removed commands answered to with a notice.

**New command, experimental: `frodo config delete --all` deletes the whole configuration of a tenant**: it takes the scope words of `frodo config export`, visits every realm except the root realm and then the configuration of the tenant, and runs every step even after one failed.

- **`--all` is required**, and it is long only, as are `--static`, `--dynamic`, `--realm-only`, `--global-only`, `--force`, `--include` and `--reset`; only `-d, --dry-run` and `-y, --yes` have a letter. A word of a removed per-type command in the place of the host (`frodo config delete journeys --all conn`) is refused before the login, with the command that replaces it (`frodo journey delete`).
- **The scope**: by default the static and the dynamic configuration of every realm except the root realm, and of the tenant. `--static` and `--dynamic` limit it as they limit `config export`; `--realm-only` limits it to the one realm that is named after the host, and a realm after the host is refused without it, because it would delete more than was typed (a bare `/`, the default realm of a ForgeOps or classic deployment that a person types to reach the user name and the password, is accepted as the placeholder it is and changes nothing); `--global-only` leaves the realms out, and both together are the realm plus the tenant configuration.
- **The order**: what names an object is deleted before that object, every realm first, then the configuration of the tenant (the reset of its settings types included), and the environment variables last, followed by the environment secrets when `--include secrets` is given. The log exporters are deleted only with `--include telemetry`. `-d, --dry-run` prints that order and deletes nothing; its exit code is 1 for what it already shows as kept or refused (an id that is not a plain name is refused in a plan as in a run), and it cannot know that a delete will fail (a delete that fails, an id that the library refuses, a name that IDM cannot address), so a real run can exit 1 where the plan exits 0. The 29 steps are: applications; policies, policy sets and resource types (in that order, because a policy names its set and its type and a set names its types); OAuth2 clients; agents and AI agents; SAML providers and, after them, the circles of trust; CIMD profiles; trusted JWT issuers; software publishers; themes; services; journeys; scripts; secret store mappings; then, for the tenant, IGA workflows; schedules; connector mappings; connectors; connector servers; remote proxies; custom nodes; email templates; endpoints; locales; terms and conditions; CORS configurations; log exporters; internal roles; and the environment variables and secrets (the log exporters only with `--include telemetry` and the secrets only with `--include secrets`, so a run without either plans 27 of them). A step that the deployment type does not offer is not planned: Identity Cloud has all 29 (27 without `--include telemetry` and `--include secrets`), ForgeOps has 23 (not the secret store mappings, IGA workflows, remote proxies, log exporters, and environment variables and secrets), and a classic deployment has 12 (policies, OAuth2 clients, agents, SAML providers and circles of trust, CIMD profiles, trusted JWT issuers, software publishers, services, journeys, scripts, custom nodes and CORS configurations). A tenant that has no IGA has no workflows: the plan says so in one line.
- **An ESV that something left in place still uses is kept** (a change to the earlier prereleases of this command, which deleted every variable, and could leave a tenant whose AM does not start): before the steps of the variables and of the secrets, the command reads the whole tenant (every realm, whatever the scope), and keeps each variable or secret whose id (`esv-a-b`) or placeholder name (`esv.a.b`) stands in what is left, and in the value of a variable that is kept. A line names each one and what uses it. A dry run and the plan count what the run will neither delete nor reset; the run reads again after its deletes and resets, and decides then. Where something cannot be read, the ESVs that could be used there are kept (a secret store mapping can use secrets only), the lines name what could not be read, and the exit code is 1, which `--allow-failures` does not change. The admin federation providers are not looked at with a service account, which may not read them: the run says so before it deletes anything, also with `-y`, and keeps nothing for them, so an ESV that only they use is deleted. A name that a script builds at run time without a literal start cannot be seen. A step that deletes ESVs reads much of the tenant, so it takes longer than before. **What to change**: a script that relied on every variable being deleted deletes the rest by name with `frodo esv variable delete -i`, or all of them with `frodo esv variable delete -a`, which deletes without this look.
- **It asks for the host name of the tenant, typed**, and without a terminal it is refused before the login unless `-y` or `-d` is given. The text of the question says what the plan deletes: when the ESV variables are in the plan, that their values cannot be recovered from the tenant; when the ESV secrets are in it too (`--include secrets`), that the values of the secrets and variables cannot be recovered and that an export never holds the values of secrets; and nothing about them when neither is in the plan. The identity that the run logs in as is named before the first step, in the plan and also in a run with `-y`, which has no plan. A tenant that answers an empty list of realms (every tenant has the root realm in it) stops the run before anything is deleted, with exit code 1, whatever the scope.
- **The values of the ESV secrets are deleted only with `--include secrets`**: a run without it leaves them in place (a whole run on Identity Cloud has 27 steps without `--include telemetry` as well, and one more for each of the two that is named) and, when its scope could have reached them, says in the line of what is never touched that `--include secrets` adds them; the ESV variables are deleted as before, except those that are still used. In the earlier prereleases of this command a run that reached the dynamic configuration of the tenant deleted the secrets without being asked, so a script that relied on that adds `--include secrets` now; the command is experimental, and [an experimental feature is not bound by compatibility records](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md). `--include <type>` is long only, takes one value each time it is given (so the host after it is still the host), can be repeated (a name that is given twice counts once), and is never saved as a default, because a saved name would delete secret values on every later run. The names are `secrets`, `telemetry` (the log exporters, the next entry) and the guarded settings types that `--reset` can return to their default (`access-config`, `audit`, `authn`, `cookie-domains`, `csp`, `email-provider`, `idm-authentication`, `org-privileges`, `password-policy`); a guarded type needs `--reset` too. Any other value, an empty one, and the name of a type that `--reset` alone returns (the next paragraph) is refused before the login with exit code 1 and nothing deleted. With `--include secrets`, a run that cannot reach the ESV secrets (`--static`, `--realm-only` without `--global-only`, or a ForgeOps or classic deployment, which have none) says so in one line, deletes none of them and exits with code 0. The line that the question gives to copy has `--reset` and every `--include` when the run had them, so that a copy does what the plan shows.
- **The log exporters are deleted only with `--include telemetry`**: `config delete --all` alone keeps them, so that a tenant that is emptied to be used again stays connected to where its logs are kept, and the line of what is never touched says that `--include telemetry` adds them. In the earlier prereleases of this command a run that reached the dynamic configuration of the tenant deleted them without being asked, so a script that relied on that adds `--include telemetry` now. A run that cannot reach them (`--static`, `--realm-only` without `--global-only`, or a ForgeOps or classic deployment) says so in one line, and exits with code 0. `frodo log exporter delete` is unchanged.
- **`--reset` returns settings objects to their verified default** (experimental, like the command, and on Identity Cloud only: on a ForgeOps or classic deployment it is refused after the login and before anything is written, also with `-d`, with exit code 1). It is an addition to `--all`: after the delete steps of each realm, and after those of the tenant except the ESVs, the run goes through the settings types of its table. `--reset` alone returns the types that are safe to return (the IDM CORS filter, the knowledge-based authentication settings and the UI configuration). A guarded type (`access-config`, `audit`, `authn`, `cookie-domains`, `csp`, `email-provider`, `idm-authentication`, `org-privileges`, `password-policy`) is spared, with a line that says so, unless `--include <type>` names it; the content security policy and the password policy are guarded because a reset of either can leave a tenant less protected than it was. A type with no verified default (`config-metadata`) is left as it is, and its line says `no verified default: kept`. The defaults of the eleven types that are written from a default row ship with the CLI, read from a new Identity Cloud tenant on 2026-12-17; such an object is replaced whole, so anything added to it is gone. The IDM CORS filter is reset by the CORS step (what `frodo service cors delete -a --deep` does): its `initParams` and `urlPatterns` are written back to their defaults and every other key stays. A plan (`-d`) says what a run would reset with key paths only, never with a value, and sends no request that changes the tenant; a type that is already at its default says so, and a second run writes nothing. `--reset` returns settings; it does not recreate anything that a step deleted, and it never touches custom domains, admin federation, certificates, service accounts, log keys or the identity that the run logs in as. The settings types are static configuration: `--dynamic` with `--reset` resets none, and says so in one line. `--reset` is long only, takes no value, is never saved as a default and can be combined with `--force`. A reset that fails (the read of the current value, the write, or a type that has a row and no writer) is a failed item, the other items still run, the exit code is 1, and `--allow-failures` forgives only a write that failed, not a missing writer. The question names the settings objects that the run overwrites, and the guarded types that were included. A name of `--include` that this paragraph does not allow is refused before the login: an unknown name, the name of a type that `--reset` alone returns, the name of a type without a default, and a guarded type without `--reset`.
- **What it keeps**: the root realm itself (its configuration is deleted only when the realm is named with `--realm-only` on a ForgeOps or classic deployment, never on Identity Cloud), system objects, the settings objects (unless `--reset` returns them to their default, see above), managed object types, the identity that the run logs in as (the OAuth2 clients, agents and AI agents of a realm that it logs in with, which the plan names with `Keeping`), the internal system roles (`role delete` keeps them and says so), the read-only workflows of an IGA tenant, the endpoints, schedules and email templates of Identity Governance where the tenant has it, the delegation policy set and resource type, and what the regular delete command of each type keeps (default scripts, `DataStoreService`, and the like). A software publisher is deleted by its own step, and the step of the agents says that it leaves it to that step. The objects that the platform ships cannot be told from yours yet, because no baseline of platform defaults has been harvested: the plan says so in a framed warning that names what is true for the deployment type, and its list of what is spared is incomplete. What the regular delete commands do not spare (for example the default theme, the schedules and email templates that the platform ships besides those of Identity Governance and the locale `en` on Identity Cloud, and what a ForgeOps or classic installation ships of the same types) is deleted together with yours.
- **`--preset <built-in|file>` says what a run keeps** ([the proposed record](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md)): it takes the name of a built-in preset or the file of one (a file called `sandbox` is `./sandbox`), one per run, long only and never saved as a default, with or without `--reset`. `standard`, which is also what a run without `--preset` does, changes nothing. `sandbox` empties the tenant and keeps its plumbing: it leaves the log exporters, CORS (the CORS configurations and the IDM CORS filter), the cookie domains and the email provider alone and keeps the `baseurl` service of every realm. A preset file is JSON with `"kind": "preset"` and `"schema": 1`, and optionally `title`, `extends` (a built-in; default `standard`), `include` and `exclude` (type names, as `--include` and `config pull` spell them), `keep` (`objects` by type, a name or a pattern with `*` as the only wildcard; `values` of a settings type as key paths, kept on a reset; `realms.<realm>` for one realm) and `require` (the shape of `keep.objects`, with `realms.<realm>`: kept, and it must be there). `--include` adds to what a preset includes, and is refused (before the login) for a type that the preset leaves alone. A preset keeps what it names: a type that it leaves alone is not deleted and not reset, also not as a part of an application; a journey that an object of such a type names stays, with exit code 0, and `--force` neither deletes nor clears it. What a preset names that the tenant does not have (an object, a realm, a value, a type of another deployment type) is listed as not found here, with a hint for a near miss of case, dashes and underscores, before the question and in a plan, and the run goes on; a mistake in the file (not JSON, an unknown member or type name, a path that is no key path) refuses the run before the login, and what `require` names and the tenant lacks, or a check that cannot be read, refuses it before the first write. `keep.objects` and `require` name objects of any type of the delete, by id or by name as the type has them: OAuth2 clients, agents and AI agents, CIMD profiles, trusted issuers, software publishers, IGA workflows, CORS configurations, log exporters, services, secret store mappings, variables and secrets by id; applications, journeys, schedules, endpoints, locales, connectors, mappings, connector servers, remote proxies and email templates by name; scripts, themes, custom nodes and internal roles by either; SAML providers by entity id and circles of trust by name; policies, policy sets and resource types; terms and conditions by version. What a kept object holds or needs stays with it: the OAuth2 client, providers, mappings and connector of a kept application, the policy set and resource type of a kept policy, the circle of trust of a kept SAML provider, and the journey that a kept client, provider or AI agent names. It stays also when the run does not cover the kept object's own type (`--static`, `--dynamic`, `--global-only`): the kept object is then still looked up, and `require` is checked. A type that `exclude` leaves alone keeps what its objects own or name in the same way: with `apps` left alone, the OAuth2 clients, providers, mappings and connector of every application stay. `--force` neither deletes nor edits a kept object. What a kept object needs that the run deletes (for example a script, a journey, its application) is listed as a warning before the first step; this is best effort, and a name that is built at run time cannot be seen. This differs on purpose from a journey that is kept because a default that `--reset` writes, or a value that a preset keeps, names it: that one keeps what it needs as well, so that the sign-in that names it works. The command that the question gives to copy carries `--preset`.
- **New: `frodo config preset` helps to write a preset** (experimental, like the delete, and not listed in the help): `list` (the built-in presets), `describe -i <built-in>` or `describe -f <file>` (with what it extends put under it), `type list` (every type, what a delete does with it and what a pattern is matched against), `object list -i <type>` and `value list -i <setting>` (what `keep.objects` and `keep.values` can name on a tenant, secrets masked; `--json` prints a keep block) and `check -f <file> [host]` (mistakes in the file, and with a tenant what each entry matches and what is not found). A preset file may have a `$schema` member, and `schemas/config-preset.schema.json` in the repository is its JSON Schema.
- **A kept object is not proof that it is unused**: a journey that an OAuth2 client, a SAML provider or an AI agent still names is kept and the command exits with code 1; `--allow-failures` forgives failed deletes only, never a kept object. A run that deletes the OAuth2 clients, the SAML providers and the AI agents of a realm deletes them before the journeys, so it keeps no journey for them, unless one of them is still there: an object whose delete failed, and the client or the AI agent that is the identity of the run, which the run spares, still names its journey, so that journey, and no other, is kept (in a plan and in a run) and the command exits with code 1 even when `--allow-failures` forgave the failed delete; `--static` leaves them out of the run and keeps the journeys that they name. The same holds inside the authorization step: when a policy cannot be deleted, the policy sets and resource types of that realm are not touched, because the policy still names them, and when a policy set cannot be deleted the resource types are not touched; that is a kept object too, with exit code 1 whatever `--allow-failures` says. The circles of trust of a realm are deleted by `frodo saml cot delete` and by this command, which deletes them after the SAML providers by the rule of that command: the maintainers decided on 2026-12-02 and 2026-12-03 that [the whole-configuration delete deletes circles of trust too](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0068-one-object-or-one-type-is-deleted-by-the-delete-command-of-its-own-group-and-the-configuration-group-deletes-the-whole-configuration-circles-of-trust-included.md), and that record is proposed. A circle that still lists a SAML provider that was not deleted (its delete failed) is kept and named, with the provider, and that is a kept object as well; so is a circle that lists a provider that is not SAML 2.0 (an entry such as `<id>|wsfed`, or one with no ending, on a classic deployment): the command can only look up SAML 2.0 providers, so such an entry counts as a provider that exists, in a plan and in a run; `--force` deletes such a circle anyway (the provider stays, and the line of the circle names the providers that it lists). When the providers cannot be read, no circle is touched, also with `--force`. The root realm is visited only when it is named (never on Identity Cloud), so its circles stay otherwise. A kept journey is not kept together with what it uses: the journeys inside it and its scripts are deleted by the same run. `--force` acts on journeys and on circles of trust, the two things that something can still name, and never on the identity that the run logs in as (a journey that an OAuth2 client or an AI agent of the run names is kept also with `--force`, with exit code 1): it clears the holder of a journey as `frodo journey delete --force` does and then deletes the journey, and it deletes a circle of trust that still lists a provider that was not deleted. It differs from `frodo journey delete -i <id> --force` in one case: a journey whose holders could not be read is kept also with `--force`, and the command exits with code 1, where the regular command deletes the one journey it was given without that check. This command deletes every journey of a realm, so it does not delete one that it could not check, and for the same reason it does not delete the circles of trust of a realm whose SAML providers it could not read.
- **A step that cannot read what it deletes fails**, deletes nothing of its type, and the steps after it run: the exit code is 1 and `--allow-failures` does not forgive it. A realm that holds nothing of a type is no failure.

**New: a `reset` command in the group of each settings type** (experimental, like `config delete --reset`): a settings type is one object that every tenant holds, so it has no delete; `reset` returns it to the verified default that ships with the CLI, the same default and the same write as `config delete --all --reset`. On Identity Cloud (`service cors reset` also on ForgeOps):

| Settings type        | Command                           | `config delete --all --reset` returns it |
| -------------------- | --------------------------------- | ---------------------------------------- |
| `cors`               | `frodo service cors reset`        | yes                                      |
| `csp`                | `frodo admin csp reset`           | with `--include csp`                     |
| `kba`                | `frodo idm kba reset`             | yes                                      |
| `password-policy`    | `frodo idm password-policy reset` | with `--include password-policy`         |
| `ui-config`          | `frodo idm ui-config reset`       | yes                                      |
| `access-config`      | `frodo idm access-config reset`   | with `--include access-config`           |
| `audit`              | `frodo idm audit reset`           | with `--include audit`                   |
| `authn`              | `frodo authn reset`               | with `--include authn`                   |
| `cookie-domains`     | `frodo admin cookie-domain reset` | with `--include cookie-domains`          |
| `email-provider`     | `frodo email provider reset`      | with `--include email-provider`          |
| `idm-authentication` | `frodo idm authentication reset`  | with `--include idm-authentication`      |
| `org-privileges`     | `frodo idm org-privilege reset`   | with `--include org-privileges`          |

Each command takes `-d, --dry-run`, which lists the key paths that would change, never a value, and writes nothing. It writes only if something differs, reads back what it wrote (`service cors reset` does not read back), and never makes an object that the tenant does not have. It asks no question, because it names the one object that it overwrites: run it with `-d` first, and export what you want to keep. The exit code is 0 when the settings are at their default, and 1 when they are not (the tenant does not hold them, a read or a write failed, or no default is verified). The commands of a realm type (`password-policy`, `authn`, `org-privileges`) act in one realm. `config-metadata` has no command: a new tenant has no such object, so there is no default to return it to, and `config delete --all --reset` keeps it as it is.

**New command, experimental: `frodo config reset --all` returns the settings to their default and deletes nothing**: it is the reset of `config delete --all --reset` without the delete, with the same settings types, defaults and lines, on Identity Cloud. `-a, --all` is required (unlike `config delete`, it has the letter that `--all` has everywhere else). It takes `--preset <built-in|file>` too: a settings type that the preset leaves alone is not reset, the values that it keeps stay, a guarded type that it includes is reset and what it `require`s must be there; what it says about keeping named objects has no effect, as nothing is deleted. `--all` alone returns the safe types (the IDM CORS filter, the knowledge-based authentication settings and the UI configuration); `--include <type>`, once for each, adds the guarded ones, and takes no `secrets` or `telemetry`, which name what `config delete` deletes. `--realm-only` limits it to one realm and leaves the tenant settings alone, `--global-only` limits it to the tenant settings, and a realm after the host is refused without `--realm-only`. `-d, --dry-run` writes nothing; on a terminal the plan comes first and the host name of the tenant is typed, without a terminal `-y, --yes` is required, and a plan with a failure asks nothing. The exit code is 0 when every settings object of the run is at its default or was left alone on purpose, and 1 otherwise; `--allow-failures` forgives a failed read or write, never a refused type. `config-manager reset` reaches it too.

**Changed: a reset that would write a default which names a stock object checks that the object exists** (`frodo config reset --all`, `config delete --all --reset`, `frodo authn reset` and `frodo idm ui-config reset`): the authentication settings of a realm name the sign-in journey `Login`, and the UI configuration names the OAuth2 client `idmAdminClient` of the root realm. A type whose object is missing, or cannot be verified, or whose journey is disabled, is refused with a line that names it, nothing is written for it, and the exit code is 1; a plan says the same. The check is made only when the reset would write. **What to change**: create, import or enable the named object, or leave the type out.

**Changed: `config delete --all --reset` keeps what a default that it writes names**: with `--include authn` the journey `Login` of each realm of the run is not deleted, and neither is what its export lists (its inner journeys, scripts and the library scripts that they require, custom node types, email templates, themes, social identity providers, SAML providers and circles of trust); the OAuth2 client `idmAdminClient`, which the UI configuration names, is kept in every realm. The run and the plan (`-d`) say what is kept, keeping is not an error, and the exit code is not changed by it. A run that cannot read what has to be kept deletes nothing and exits 1. Before, such a run wrote `Login` as the default journey and then deleted it, and exited 0, so that nobody could sign in. What a journey needs and no export lists, such as a service that one of its nodes uses, is deleted as before. **What to change**: nothing; delete the journey afterwards with `frodo journey delete` if you do not want it.

**The `config-manager` commands for applications, authentication, custom nodes, connector definitions, secret mappings, connector servers and the promotion have new names, and the old names print a notice**: the new names are shorter and say what the command does. The old name of each command still works: it runs the same command with the same options, the same output on stdout and the same exit code, and it prints one line on stderr, once per process (`'applications' is now called 'apps'. The old name still works and will be removed in a future major release.`). The help of the new name ends with `(formerly: <old name>)`, and `-h` of the old name shows the page of the new name. The old names are transition aliases ([the old name of a renamed command stays as a transition alias](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md)), and a future major release removes them ([a major release may change commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)).

| Old name                                               | New name                                           | The old name                    |
| ------------------------------------------------------ | -------------------------------------------------- | ------------------------------- |
| `frodo config-manager pull applications`               | `frodo config-manager pull apps`                   | still accepted, prints a notice |
| `frodo config-manager push applications`               | `frodo config-manager push apps`                   | still accepted, prints a notice |
| `frodo config-manager migrate applications`            | `frodo config-manager migrate apps`                | still accepted, prints a notice |
| `frodo config-manager pull authentication`             | `frodo config-manager pull authn`                  | still accepted, prints a notice |
| `frodo config-manager push authentication`             | `frodo config-manager push authn`                  | still accepted, prints a notice |
| `frodo config-manager pull custom-nodes`               | `frodo config-manager pull nodes`                  | still accepted, prints a notice |
| `frodo config-manager push custom-nodes`               | `frodo config-manager push nodes`                  | still accepted, prints a notice |
| `frodo config-manager pull connector-definitions`      | `frodo config-manager pull connectors`             | still accepted, prints a notice |
| `frodo config-manager push connector-definitions`      | `frodo config-manager push connectors`             | still accepted, prints a notice |
| `frodo config-manager pull secret-mappings`            | `frodo config-manager pull secretstore-mappings`   | still accepted, prints a notice |
| `frodo config-manager push secret-mappings`            | `frodo config-manager push secretstore-mappings`   | still accepted, prints a notice |
| `frodo config-manager pull remote-servers`             | `frodo config-manager pull connector-servers`      | still accepted, prints a notice |
| `frodo config-manager push remote-servers`             | `frodo config-manager push connector-servers`      | still accepted, prints a notice |
| `frodo config-manager promote check-locked-status`     | `frodo config-manager promote lock-status`         | still accepted, prints a notice |
| `frodo config-manager promote lock-tenants`            | `frodo config-manager promote lock`                | still accepted, prints a notice |
| `frodo config-manager promote unlock-tenants`          | `frodo config-manager promote unlock`              | still accepted, prints a notice |
| `frodo config-manager promote check-promotion-status`  | `frodo config-manager promote status`              | still accepted, prints a notice |
| `frodo config-manager promote check-promotion-reports` | `frodo config-manager promote report`              | still accepted, prints a notice |
| `frodo config-manager promote run-promotion`           | `frodo config-manager promote run`                 | still accepted, prints a notice |
| `frodo config-manager promote run-dryrun-promotion`    | `frodo config-manager promote dry-run`             | still accepted, prints a notice |

- **Nothing else changes on these commands**: the options (`-i, --app-id`, `-n, --app-name`, `-i, --node-id`, and the others), the output and the exit codes are as before. `rollback` keeps its name.
- **The seven promotion commands are renamed like the others**: each old name (`check-locked-status`, `lock-tenants`, `unlock-tenants`, `check-promotion-status`, `check-promotion-reports`, `run-promotion`, `run-dryrun-promotion`) still works and prints the notice once per process, and a future major release removes it.
- **What a script sees on stderr of an old name**: the notice, which names both names. The `Experimental feature in use` line that these prereleases printed after it is gone from 5.0.0.
- **The steps of `pull all`, `pull all-static` and `push all-static` carry the new names**: the warnings that name a step that was skipped and the summary of the steps that failed name the step by the name of its command, so `Skipping nodes: ...` replaces `Skipping custom-nodes: ...`. A script that reads those lines has to read the new names.
- **The files on disk are not renamed**: the commands read and write the same folders and files as before (`custom-nodes/nodes/`, `realms/<realm>/secret-mappings/`, `realms/<realm>/applications/<name>/`, `sync/connectors/`, `realm-config/authentication.json`, and the layout marker with its `applications` entry), so a tree that was pulled with an old name can be pushed with the new one and the other way round.
- **The notice of the removed `frodo promote`** names `frodo config-manager promote run` as the command that replaces it for the platform promotion.
- **What to change**: type the new names in scripts, pipelines and documentation; nothing has to change before a major release removes the old names.

**`frodo config-manager pull oauth2-agents` and `push oauth2-agents` are split into `oauth-clients` and `agents`, and stay as deprecated commands that run both**: the OAuth2 clients have a pair of commands and the agents have another, so that a pipeline can pull or push the one without the other, and each pair has its own selector and help. The old commands keep working as they did, in the same order of requests, with the same options, files and exit codes; the only difference a run shows is the notice on stderr, `Deprecated feature in use: 'frodo config-manager pull oauth2-agents'. ...` (it said `Experimental feature in use` before), which names the two new commands and says that a future major release removes the old one ([a major release may change commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)). `frodo config-manager pull all` pulls both in two steps, `agents` and `oauth-clients` (see the entry on the two steps of `pull all` above).

| Command                           | Handles                                                                                                                                                      | Takes                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `pull oauth-clients`, `push oauth-clients` | the OAuth2 clients (`realms/<realm>/realm-config/agents/OAuth2Client/<id>.json`)                                                                       | `-i, --client-id`; `pull`: `--config-file`; `--allow-failures`       |
| `pull agents`, `push agents`      | the eight other agent types: `IdentityGatewayAgent`, `J2EEAgent`, `WebAgent`, `2.2_Agent`, `SharedAgent`, `RemoteConsentAgent`, `SoapSTSAgent`, `OAuth2Thing` | `pull`: `-i, --agent-id`, `--config-file`; `--allow-failures`        |
| `pull oauth2-agents`, `push oauth2-agents` (deprecated) | both of the above                                                                                                                                      | as before                                                            |

`CIMDProfile`, `TrustedJwtIssuer` and `SoftwarePublisher` have a command of their own (`oauth-cimd-profiles`, `oauth-issuers`, `oauth-software-publishers`) and belong to neither: all three commands skip them with a warning, as `oauth2-agents` did ([a configuration object has one writer](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0054-a-config-manager-object-has-one-writer-and-agent-files-are-written-in-the-plain-shape.md)). The files on disk do not change: `realms/<realm>/realm-config/agents/<type>/<id>.json` in the plain shape, and the config file `oauth2-agents.json`, whose entries are `{ "<realm>": { "<type>": [ { "id": ..., "overrides": ... } ] } }`. Pulling with `oauth-clients` and then with `agents` leaves the files, byte for byte, that `oauth2-agents` leaves, and asks the tenant for the same objects; a command asks only for its own (`oauth-clients` sends no request for agents, and `agents` none for OAuth2 clients, and reads no application).

- **`--config-file` is shared**: one `oauth2-agents.json` can serve `pull all`, `pull oauth-clients` and `pull agents`. An entry of a type that the command does not pull is skipped with one warning for each realm and type, which names the entries and the command that pulls them (`Skipping 1 WebAgent entry of realm 'alpha' (web-a): agents are pulled by "frodo config-manager pull agents".`), and says that the overrides of the entry are not applied; it is not a failure, and the file is never changed. `pull oauth2-agents` skips neither the OAuth2 clients nor the other agent types.
- **The selectors**: `pull oauth-clients -i, --client-id <id>` and `pull agents -i, --agent-id <id>` need a single realm (the realm argument) and cannot be combined with `--config-file`; neither has `-n`. An id that the realm does not hold fails the command whatever `--allow-failures` says; the message names the id and the realm, and that of `pull agents -i` also names the three commands of the types that are not looked up.
- **The push commands read their own folders only**: `push oauth-clients` pushes the files of `OAuth2Client` and `push agents` the files of the other types; neither reads, names or changes the folders of the other (`push oauth2-agents` pushes both). In a tree that uses one folder per application, an OAuth2 client that an application owns is skipped by `oauth-clients`, as `oauth2-agents` skipped it, and `agents` never reads the application folders.
- **A failed object** is named in one summary of the command that ran it, in its own words (`1 of 3 OAuth2 clients failed`, `1 of 5 agents failed`), and fails the command unless `--allow-failures` is given ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)).
- **What to change**: use `pull oauth-clients` and `pull agents` (and the two `push` commands) where a script types `oauth2-agents`; nothing has to change before the old name is removed.

**`frodo config-manager promote run-promotion`, `run-dryrun-promotion` and `rollback` ask before they start, and have `--full`**: the three commands now ask for confirmation first, as the other commands of the group that change an environment do ([confirmation and the experimental label](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md)). At a terminal they say what they are about to do and where, and the default answer is no. Without a terminal and without `-y, --yes` they are refused before the login, with an error that names `-y, --yes` and exit code 1, so a pipeline that runs them adds `-y` once (an older build of the CLI fails on `-y` as an unknown option). A dry-run promotion asks too: it changes nothing, but it runs for several minutes.

`--full` (long form only) is new on the same three commands. It runs the whole lifecycle in one command: it refuses to start unless both environments are unlocked and no operation is running (it checks both before it locks anything), locks them, runs the promotion, dry-run promotion or rollback and waits for it (`--wait` and `--unlock-after` are implied, and the platform is told not to unlock by itself), and unlocks the environments after every outcome that has ended. The only lock it ever unlocks is the one that its own lock request returned: it keeps that id while it waits for the lock and, if the lock that comes back has another id, it starts nothing and unlocks nothing. After a lock request that failed it never unlocks anything; it names the state of the environments, the lock id and the command that releases it. Stopping the command (Ctrl-C) while it waits for the lock or runs the operation leaves the environments locked: the command says so before the lock request and again, with the lock id, as soon as the request has returned it. `--timeout` is accepted with `--full` and bounds the operation only. While the operation may still be running (a `--timeout` that ended the wait) or when its status cannot be read, the lock stays on purpose and the output names the lock id and the command that releases it (`frodo config-manager promote unlock-tenants --id <id>`). Missing ESVs are listed. When the platform stops for encrypted secrets, `run-promotion` and `run-dryrun-promotion` ask at a terminal whether to go on without fixing them; `-y` does not answer that question, and without a terminal the command fails and names `-I, --ignore-encrypted-secrets`, which answers it in advance.

**The seven built-in internal roles are no longer listed, exported or imported**: the roles that IDM defines when it first starts, `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`, are kept apart from the other internal roles by the library that this release uses (frodo-lib 5.0.0-65, which calls them internal system roles). A role is one of them by its id, never by what it grants, and the case of the letters of the id does not matter. The commands that work on internal roles no longer read, write or delete them:

- **`frodo role list`** (also with `-l` and `--long`) leaves them out, and the columns of `-l` are as wide as the roles that are left.
- **`frodo role export -a`, `-A`, `--all` and `--all-separate`, and `frodo config export`** (also `-a`, `-A` and the exports that run inside other commands, such as `frodo script describe -u`) leave them out: the file holds none of them, a run that writes one file for each role writes none for them, and the line `Exported N internal roles` does not count them.
- **`frodo role export -i` and `-n`, and `frodo role import -i` and `-n`, refuse one of them** (and so does `frodo role import -f` when the first role of the file is one of them) with `Internal role '<id>' is an internal system role. Use the internal system role functions for this role.` below the usual first line, and exit 1; nothing is sent to the tenant for it. An internal role that is named like one of them but has an id of its own can be reached by its id only.
- **`frodo role import -a`, `-A`, `--all`, `--all-separate` and `frodo config import -a`, `-A`, `--all`, `--all-separate` skip them**, because an export file that was made before this release holds them (every such export does). The command prints one note, `Skipped the built-in internal roles (N): they are not imported.`, with their ids on the next line, imports the other roles, and exits as it would without them: the built-in roles are not counted as failed items, and a role that fails for another reason fails the command as before, without the built-in roles in its error. Before, an import wrote them back to the tenant, so an import of an old export overwrote a built-in role that had been changed there. **No command writes a built-in role any more, and no frodo command updates one**: a built-in role that was changed on a tenant has to be changed in the tenant itself.
- **What the skip does not cover, and what it covers more than the exact ids**: `frodo config import -f <file>` for one entity (without `-a`) does not skip, so a file that holds a built-in role still fails there with the refusal above. The library takes an id for a built-in role when the id folds onto one of the seven (full-width letters, a Unicode hyphen, text after a `;` such as `openidm-admin;x`), not only when it is spelled exactly like one, so a custom role of an old export with such an id is skipped as well and the note names it by the built-in id. A full import of a file that holds nothing but internal roles prints `No configuration was imported.` after the note even if it imported the roles that are not built-in: the library reports the section of the roles as not imported when it refused a role in it.
- **`frodo config pull internal-roles` and `frodo config push internal-roles`**: a built-in role that a tenant gave privileges is no longer pulled (before, it was written to the folder `internal-roles` like any role that has privileges), `-i <id of a built-in role>` prints `Internal role with id '<id>' not found.` and exits 1 (it printed that the role has no privileges and is not exported, and exited 0), `-n <name of a built-in role>` prints `Internal role '<name>' not found.` and exits 1, as `-i` does (the pull reads the whole list, which no longer holds them), and a file in the folder `internal-roles` that holds one of them is a failed item of the push and is not sent.
- **Unchanged**: the output for every other role, and the exit code of every command that does not touch a built-in role.
- **What to change**: nothing, unless a script reads a built-in role from the output of one of these commands. An old export file can keep the built-in roles or lose them: the import skips them either way.

**The text of an MCP tool result is scrubbed of known values**: as its last
step, the text of a tool result of `frodo mcp server start` has the values that
the connection holds replaced by `<redacted>`: the access and session values,
the cookie value, the refresh and ID values, the log API secret, the password
and the keys (each when it is at least 16 characters long), the values of the
configuration header overrides whose names say they are secrets (16 or more
characters), the values of all authentication header overrides, whatever the
header is called (8 or more characters), and the values of the request in the
resource-server mode, and the user info of the host URL of the connection
(8 or more characters each). The password in the user info of any URL
(`scheme://user:password@host`) is replaced as well, whatever its length: the
user info goes up to the last at sign before the authority ends (at a slash, `?`,
`#`, a backslash, white space or a quote), so a password may hold `, ; | ) ] } &`,
and an address that follows without a space (`http://u:p@h,mail@y`) is read as
part of the password. A value shorter than 16 characters that the connection did
not provide as a credential is not matched by value.
`Bearer` followed by a JSON web token or by 16 or more characters is written as
`Bearer <redacted>` as well, and so are a JSON web token anywhere, the line of a
sensitive header (`Authorization: ...`, at the start of a line) and the string
value of a key that is named like one. A JSON
text stays JSON: the value of such a key that is an object, a list, a number, a
boolean or `null` is left as it is. In the text of an error (not in the data of a result), the password of a user
info that has no scheme (`user:password@host`) is replaced as well.
A key in single quotes takes a value in single quotes and a key in double quotes
one in double quotes: a pair with mixed quotes (`{'cookie': "a=b"}`) is not
replaced, because reading across two kinds of quotes would break the JSON text
of a result. A value that is shorter than the length it
is looked for at is not looked for in the text (an ordinary word would be
replaced in every result); the line of the header that carries it is replaced
by the name of the header.

**`frodo journey delete` says more when the journey itself cannot be deleted**:
the error text now starts with `Error deleting <realm> realm journey <id>` and
goes on with the network error (URL, status, code, reason and message), where it
used to print `HTTP client error` with the code, the status and the message. The
library hands the command a `FrodoError` instead of the error of the request.

**`frodo journey disable` prints the cause of a failure**: when a journey cannot
be disabled, the command used to print only `Error disabling journey <id>`. It
now goes on to print the error that the library reports (the network error with
URL, status, code, reason and message), the way `frodo journey enable` does. The
exit codes are unchanged.

**`--curlirize` prints the `authId` of a login as `<redacted>`**: the curl command
that is printed for a request that carries an `authId` prints `<redacted>` in
its place. `--curlirize-secrets` prints the value.

**`frodo log tail` retries failed polls**: the tail used to end silently after
one failed poll with exit code 0. It now keeps following, with increasing pauses,
and gives up after 5 failures in a row with exit code 1. The new `--keep-trying`
option keeps following through longer outages until Ctrl-C. Rate limiting (HTTP
429) is waited out with or without it and does not count as a failure. Refused
credentials (HTTP 401/403) always stop the tail with exit code 1.

**`frodo shell --web` opens the browser, and works in the native binary**: the
help and the docs said that the web console opens in a browser, but it only
printed a one-time sign-in link. It now opens the default browser and prints the
link as well. The browser is not handed the link: it is handed the address of a
private file (in a new folder of your temporary directory that only you can
enter) that sends it on to the link, because the arguments of a program are
readable by other processes. The file is removed when the link is used, after two
minutes and when the console stops. `--no-open` (the option of the browser login,
which it shares) or the environment variable `FRODO_BROWSER_LOGIN_NO_OPEN` set
to a true value (until now listed in the help and read by nothing) turns the
opening off, and for the browser login too: only the link is printed. The
terminal says when a browser signs in, and after 20 seconds without a sign-in
reminds you of the printed link. A browser that cannot be opened, or an opener
that ends with an error, never stops the console. In the native binary
(Homebrew, the release zips) every tab of the web console failed with `Internal
error`; the binary now starts its engines itself. An engine that cannot start now
ends the page's request with the reason, and the page asks again after a growing
pause instead of at once.

**`frodo shell`: `_` is no longer lodash**: the console (terminal and web) bound
`_` to the lodash library in 5.0.0-30, the only release that did, and no longer
ships lodash. In both consoles `_` is now the Node.js REPL's own `_`, the value
of the last result (`1 + 1`, then `_ + 1` is 3), until a script assigns it;
`_error` holds the last error. A value a script assigned now survives the
console's Reset JS until the next result (it used to be replaced by lodash).
`frodo.utils.json` has in-house helpers (`get`, `put`, `findInArray`,
`getPaths`, `cloneDeep`, `mergeDeep`) for JSON search and merge; they are not
drop-in replacements for lodash functions, and `get` takes a path array.
Otherwise use the JavaScript built-ins.

**`frodo shell --web` evaluates with Node's own REPL evaluator** (prerelease
feature): the browser console used its own evaluator, written for it, which
needed two parser packages (`acorn` and `acorn-walk`), and now runs the same
evaluator as the terminal console. Declarations, top-level `await`, the value of
the last expression, the order of inputs and the way an error that a script
raises on the side (a timer that throws, a promise nobody awaits that is
rejected) is printed into the log while the input goes on are as before. What
differs: an input that produces a promise shows the promise (it used to wait for
the result: write `await` in front of it, as in the terminal console), so
`new Promise(() => {})` no longer hangs the console, and a rejected promise that
nobody awaits is printed into the log instead of being the error of the input;
`_` and `_error` hold the last result and the last error, as in the terminal
console. `throw null`, `throw undefined` and `await Promise.reject(null)` are
errors now (they showed `undefined`); `await` inside parentheses
(`await (async () => 5)()`) and dynamic `import()` work. An unfinished block
comment, or `await 1 +`, waits for more input instead of failing, and a
misplaced `await` is reported with Node's wording
(`await is only valid in async functions and the top level bodies of modules`,
or a syntax error with an excerpt of the code) instead of
`await outside of an async function`. The names a script declares with `let`,
`const` or `class` complete even when the input that declared them then failed.
A name that the console already has (the built-in module names such as `fs` or
`path`, or a global) is not offered as a completion again when a script declares
it; its members still complete.

**The console's REST calls (`$`) are sent by the library's request instances**:
`$` in `frodo shell` built its own HTTP client and copied the library's
credential handling. It now uses the same request instances as every command,
so the network settings of the session apply to it. What a script can notice: an
error that it prints (`console.log(error)`, `util.inspect(error)`) shows the
`Authorization` and `Cookie` values it was sent with as `<redacted>`, where it
printed them in clear. Printing and copying the error is safe now; reading is
not hidden: `error.cause.config` and `error.cause.request` still hold the request
as it was sent, the credential values included, and a script (or the web
console, when you evaluate `error.cause.config`) can read them by name. The
header overrides of the connection go to the tenant only: they used to go to
every host the console called, and the configuration header overrides were never
sent. A call to another host now carries no credential and no override, also
when a redirect leads there, and a URL is judged by the origin it is sent to
(scheme, host and port: one with a backslash before an `@` is sent to the host
after it, and an `http://` URL for an `https://` environment is another origin
and carries no credential). `HTTP_PROXY`,
`HTTPS_PROXY` and `NO_PROXY` work as for every command (SOCKS proxies,
proxy credentials and the messages about a failing proxy too), `--retry`
applies, and `--curlirize` prints a curl command for each call with the credential values
replaced by `<redacted>`. A call that the server refuses with 401 is sent once
more with a renewed credential when the login can be renewed (a `POST` too), and
in a browser-login session a refused `GET` (403) is tried once with a wider
credential, as for every command. In a browser-login session `/openidm` calls
send the primary token, as every IDM command does, and no longer ask for a token
exchange for each call. A credential that has expired and cannot be renewed ends
the call with a longer message that starts as before (`Cached bearer token has
expired and cannot be silently refreshed`), and nothing is sent.

**Changed: the response headers in the printed error of a REST call in `frodo shell`**: the printed error and its JSON show the values of `content-type`, `content-length`, `content-encoding`, `date`, `retry-after`, `cache-control`, `allow`, `x-forgerock-transactionid` and the `ratelimit-*` and `x-ratelimit-*` headers, the URL of `location`, `content-location`, `link` and `refresh` with its sensitive values replaced, the scheme of `www-authenticate`, and `<redacted>` for a header that holds a credential, such as `set-cookie` (a cookie keeps its name). Every other header is named with `<omitted>` in place of its value, so its value is no longer shown there. `error.result.headers` holds every header as the server sent it.

**A request path that leaves its route is refused before it is sent: `config pull
raw --path` and the console's `$` in `frodo shell`**: frodo-lib 5.0.0-66 and later
([5.0.0-66](https://github.com/rockcarver/frodo-lib/releases/tag/v5.0.0-66) is the
release where it began; this release uses [5.0.0-67](https://github.com/rockcarver/frodo-lib/releases/tag/v5.0.0-67))
refuses a request whose path holds a `.` or `..` segment (also written `%2e`,
`..;x` or with blanks around it), a backslash (also `%5c`) or a slash written as
`%2f` inside a segment, or whose URL holds a fragment (`#`), and sends nothing. The
text of the refusal is fixed and never holds the value (`The request was not
sent: a segment of its path is "." or ".." ...`), and its error has the code
`REQUEST_PATH_REFUSED`. What a script can notice:

- **`frodo config pull raw --path`** with such a path fails with exit code 1 and
  that text, with or without `--stdout`; nothing is printed or written. A path
  that goes up in the middle, such as `/openidm/config/ok1/../ok2`, used to be
  normalised by the URL layer and read as `/openidm/config/ok2` (exit 0, the
  object printed or written); it is refused now, so write the path that is meant.
  A path that goes up behind its first folder or holds a backslash was refused
  before too, with the text of the command; it is the library's text now. A path
  that starts with `..`, with a folder that is not one of the tenant's, or with a
  drive (`C:`) still gets the text of the command.
- **`$` in `frodo shell`** (terminal and web console) rejects such a URL, and the
  rejection is the error of the library (`error.code` is `REQUEST_PATH_REFUSED`,
  `error.message` the text), not a `ShellRestError`, because no response exists.
  A call with `%2f` in its path, or with a `#` in its URL, was sent to the tenant
  before and is not sent now.

**`frodo config import --all` counts one item fewer on a Cloud tenant that refuses a
read**: the summary of an import that has failures (`4 of 62 items failed:`) says
`4 of 61 items failed:` for the same import. A Cloud tenant answers the read of
the SAML2 providers of the root realm with 403 `This operation is not available in
PingOne Advanced Identity Cloud.`; frodo-lib 5.0.0-65 returned an empty list for
it and the import counted that list as one item, and since frodo-lib 5.0.0-67
([frodo-lib#1247](https://github.com/rockcarver/frodo-lib/pull/1247)) the read
throws an error with the code `OPERATION_NOT_AVAILABLE` and the import skips it. The failures
and every other line of the output are unchanged; a script that matches the count
has to match the new one.

**The update notice takes its colour from the colour theme and honours
`NO_COLOR`**: the notice that a newer version of `frodo` is available (at the
start of a command and in `frodo -v`) was always green, whatever the
environment said, also with `NO_COLOR` set or when the output was piped. It is
now coloured with the theme's colour for good news: bright green instead of
green in the default (dark) theme, `dark-vibrant` and the blue themes, the same
green in `dark-regular`, `light-regular`, `light-vibrant` and the `yellow-regular`
and `yellow-vibrant` themes, and plain text in the `light` and `yellow` themes,
which have no colour for it. With `NO_COLOR` set it is plain text. The words of
the notice are unchanged. The `uuid` and `colors` packages are no longer bundled;
`colors` also added colour properties (`'text'.green`) to every string of the
process, and they no longer exist.

**The npm package runs the CLI in one process, and a signal ends it with the
signal's status**: in 4.x `frodo` (`dist/launch.cjs`, the npm `bin` entry and the
Docker image) started a second Node process and copied its exit code, which was 0
after a signal. A command that a signal ends without a handler of its own is
now ended by the signal (a shell reports 143, 130, 129, as for the native
binary); a server that is stopped (`mcp server start`, either transport) and a
stopped `log tail` exit 0. A script
or supervisor has to accept the signal status as a normal stop. Source maps are
off by default (stack traces show `dist/app.cjs` lines; `FRODO_SOURCE_MAPS=1`
turns them on), and `ps` shows one `node .../launch.cjs` process, so
`pkill -f app.cjs` no longer finds a server: use `frodo mcp server stop`.
`require('@rockcarver/frodo-cli')` (unsupported) runs the CLI in the importer.

**The npm package keeps Node's compile cache in a new folder,
`~/.frodo/compile-cache`** (`$FRODO_CONFIG_PATH/compile-cache` when that is set,
and only when it is an absolute path): every start after the first takes about
60 ms less CPU time (about a fifth; measured on one machine), and the first
start after a Node or CLI update about 35 ms more, once. The folder holds about
5 MB for each Node version and each build of the CLI that ran, and nothing
removes the old ones: remove the folder whenever you like (the next start fills
it again), and add `compile-cache` to the ignore file of a repository that holds
a config folder. The cache is off when the `CI` environment variable is set and
when `FRODO_NO_COMPILE_CACHE=1` is set (`NODE_DISABLE_COMPILE_CACHE` turns it
off too, and a `NODE_COMPILE_CACHE` of your own is respected). It never stops a
start: a folder that cannot be made, or that is not yours alone, is skipped. The
Docker image sets `FRODO_NO_COMPILE_CACHE=1`; `-e FRODO_NO_COMPILE_CACHE=0`
turns it back on for a container that mounts its config folder. The native
binary is unchanged.

**Removed command aliases** (backwards-compatibility spellings of the
canonical commands; use the canonical name):

| Removed alias                  | Canonical command      |
| ------------------------------ | ---------------------- |
| `direct-configuration-control` | `frodo dcc`            |
| `logs`                         | `frodo log`            |
| `connection`, `connections`    | `frodo conn`           |
| `policyset`                    | `frodo authz set`      |
| `details`                      | `frodo realm describe` |
| `ig`                           | `frodo agent gateway`  |

**Kept**: `frodo conn save` retains its `add` alias.

**`frodo agent ai` is deprecated, use `frodo aiagent`**: AI agents are a kind of
identity of their own in Advanced Identity Cloud, not another integration agent
like the web, Java and Gateway agents, so they have a root command group:

| Deprecated (works through 5.x) | Use                      |
| ------------------------------ | ------------------------ |
| `frodo agent ai list`          | `frodo aiagent list`     |
| `frodo agent ai describe`      | `frodo aiagent describe` |
| `frodo agent ai export`        | `frodo aiagent export`   |
| `frodo agent ai import`        | `frodo aiagent import`   |
| `frodo agent ai delete`        | `frodo aiagent delete`   |

`frodo agent ai` is frozen: it behaves as it did in 4.x and the 5.0 prereleases,
and differs only by the deprecated mark in its help, the notice, the missing
usage examples and the exit code of `describe` for an agent that is not there
(below). The commands and options of `frodo aiagent` are the same (and so
are the files they write and read, `<id>.ai.agent.json`), with one difference:
`frodo aiagent import` requires `-f, --file` or `-A, --all-separate`, so `-i` or
`-a` alone is rejected before it connects, with the list of what is missing.
`frodo agent ai import` still accepts `-i` or `-a` without `-f`, as before.
Everything else this guide says about `agent ai` holds for `aiagent` too.

`frodo agent ai` keeps working through 5.x and prints a notice that names `frodo
aiagent` on standard error (standard output and the exit code are unchanged).
Its removal is proposed for 6.0.0 (see [a major release may change
commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)).
To migrate, replace `frodo agent ai` with `frodo aiagent` in scripts and
automation, and give `import` its `-f` or `-A`. The generic commands (`frodo
agent list`, `agent export` and the others) still handle AI agents as before.
Defaults saved with `--prompt --save-defaults` are kept per command, so those
saved for `agent ai ...` do not apply to `aiagent ...`; save them again (`frodo
settings defaults --clear 'frodo agent ai list'` removes the old ones).

**Journey import validation**: journey imports, full configuration imports and
config-manager journey pushes now validate journey references by default. Pass
`--no-validate` to restore the previous behavior.

**`frodo promote` (removed, see below) asks before it prunes**: after `promote` deletes a journey it
prunes (permanently deletes) every orphaned node of the realm, not only those of
that journey. In 4.x it did so without asking, and the two options that were
meant to control it had no effect: `--propmt-prune` was misspelled and
`--no-prune` was read under the wrong name. In 5.x a terminal is asked first
(the default answer is no), `-y`/`--yes` prunes without asking, and
`--no-prune` skips the prune without a question. Without a terminal and without
`--yes` the prune is refused: it is a failed change in the summary and the
command exits 1 (unless `--allow-failures` was given). A script or a pipeline
that relied on the prune adds `--yes`; one that does not want it adds
`--no-prune`. `--prompt-prune` (and the old spelling `--propmt-prune`) is
accepted and is what happens on a terminal anyway; it cannot be combined with
`--yes`, and `--yes` cannot be combined with `--no-prune`.

**Mutually exclusive options are now rejected**: 4.x accepted many option
combinations in which one option was silently ignored (the help said "Ignored
with ..."). In 5.x the command refuses to run and exits with code 1, before it
connects to anything:

```text
error: option '-i, --agent-id <agent-id>' cannot be used with option '-a, --all'
```

A script that passed both options must drop the one that was being ignored.
`frodo <command> -h` shows "Cannot be used with ..." on every affected option.
The rejected combinations follow these patterns:

| Combination                                                                                            | Commands                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An id or name option (`-i`, `-n`, `-u`, `--script-id`, ...) together with `-a` or `-A`                 | Export, import and delete commands that offer them (admin federation, agent, app, authz, config, email template, esv, iga workflow, idm, idp, journey, mapping, node, oauth client, realm, role, saml, script, secretstore, server, service, theme) |
| Two ways to select the same object (`-i` with `-n`, `-i` with `-u`)                                    | app, authz type, node, realm, role, script, server, theme                                                                                                                                                                                           |
| `-a` together with `-A`                                                                                | Every export and import command that offers both                                                                                                                                                                                                    |
| `-f, --file` together with `-A`                                                                        | Every export and import command that offers both                                                                                                                                                                                                    |
| `--no-deps` with `-a` or `-A`; `-d, --default` with `-i` or `-n`                                       | `script export`                                                                                                                                                                                                                                     |
| The deprecated `-s, --script` with `-i`, `-n`, `-a` or `-A`                                            | `script export`                                                                                                                                                                                                                                     |
| `--no-deps` with `-A`                                                                                  | `script import`                                                                                                                                                                                                                                     |
| `-t, --secretstore-type` with `-a` or `-A`                                                             | `secretstore delete`, `export`, `import`                                                                                                                                                                                                            |
| `-g, --global` with `-a` or `-A`                                                                       | `config import`                                                                                                                                                                                                                                     |
| `--raw` with `-a`                                                                                      | `email template import`                                                                                                                                                                                                                             |
| `-x, --no-extract` with `-a`                                                                           | `iga workflow export`                                                                                                                                                                                                                               |
| `-c, --connector-id` or `-t, --managed-object-type` with `-i, --mapping-id`                            | `mapping delete`, `mapping export`                                                                                                                                                                                                                  |
| `--set-id` with `-i, --policy-id`                                                                      | `authz policy delete`, `authz policy export` (`authz policy import` allows both)                                                                                                                                                                    |
| `-e, --entities-file` with `-i, --entity-id`                                                           | `idm export`, `idm import`                                                                                                                                                                                                                          |
| `-o, --managed-object` with `-a` or `-A`                                                               | `idm schema object export`                                                                                                                                                                                                                          |
| `-f, --file` with `--value`                                                                            | `esv secret create`, `esv secret version create`                                                                                                                                                                                                    |
| `-p, --prefix` with `-n, --script-name`                                                                | `config-manager pull scripts`                                                                                                                                                                                                                       |
| `--alias` with `--all`                                                                                 | `secretstore mapping alias delete`                                                                                                                                                                                                                  |
| `--no-sa` with `--sa-id` or `--sa-jwk-file`; `--no-log-api` with `--log-api-key` or `--log-api-secret` | `conn save`                                                                                                                                                                                                                                         |

**New command and a removed option**: `frodo esv secret version prune` deletes
the old versions of one secret (`-i`) or of all secrets (`-a`) and keeps the
active version. `-a` first shows which versions it will delete and asks for
confirmation; pass `-y` to skip the question (required without a terminal) or
`--dry-run` to only show the plan. `frodo esv secret version delete` lost its
`-a, --all` option:
it never did anything on its own (the command always needed `-i` and `-v`, and
with `-i` the option was ignored), so `frodo esv secret version delete -a -i
<secret-id> -v <version>` is now rejected as an unknown option. Drop `-a`; to
remove old versions, use `prune`.

**Secret options without a value are asked for**: in 4.x, `frodo conn save
--log-api-secret`, `frodo admin get-access-token -s` and `frodo admin
create-oauth2-client-with-admin-privileges --client-secret` accepted the flag
without a value and used `true` as the secret, so the command failed or kept a
useless secret. In 5.x a bare flag asks for the value with the input hidden,
or reads it from stdin when input is piped (`echo "$SECRET" | frodo ...
--client-secret`), and the command refuses to run and exits with code 1 when
it can do neither. `frodo admin get-access-token -i` likewise needs a value:
`-i` without one is rejected with `option '-i, --client-id <id>' argument
missing`, instead of sending `true` as the client id.

**Options that need a value now say so**: in 4.x an option declared with an
optional value (`--scope [scope]`) was accepted without one and then used
`true` as its value (`--scope` failed on `true.split(' ')`, the others passed
`true` on as a description, an alias or a host header). In 5.x the option
requires its value, and
the command refuses to run and exits with code 1 before it connects to
anything:

```text
error: option '--scope <scope>' argument missing
```

This affects `-e, --entities-file` (`idm export` and `idm import`),
`--description`, `--encoding`, `--value` and `--variable-type` (`esv secret
create`, `esv variable create`, `esv variable set`), `--client-id`, `--jwk-file`,
`--sub`, `--iss`, `--scope` and `--llt-scope`, `--llt-esv`, `--llt-ttl` (the
`frodo admin` OAuth 2.0 commands), `--log-api-key`, `--authentication-service`,
`--authentication-header-overrides`, `--configuration-header-overrides` and
`--alias` (`conn save`, `login`), and the same options plus `--username` on
`conn set`, which is new in 5.x. `-f, --file` without a file name still writes
the export to the default file name.

**RFC7523 commands require the input they cannot work without**: 4.x let
`frodo admin generate-rfc7523-authz-grant-artefacts` run without `--iss` and
saved a trusted issuer with no issuer value, which no assertion can match, so
every later `frodo admin execute-rfc7523-authz-grant-flow` failed. In 5.x
`--iss` is required (the command exits with code 1 before it connects, or asks
for the value in interactive mode). `execute-rfc7523-authz-grant-flow` requires
`--client-id` the same way (4.x made up a random client id that could not
exist) and, when it can find no issuer, key or subject, stops before it sends
anything and names the option to give. Without `--sub` it uses the trusted
issuer's allowed subject only when there is exactly one (4.x took the first of
several); with several, or with an issuer that allows any user, you name the
user with `--sub` or, on a terminal, pick one from a list. A `--jwk-file` that cannot be read stops
either command with exit code 1 (`generate-rfc7523-authz-grant-artefacts` used
to make a new key instead). These are fixes for defects, behaviour that no
valid input could mean (see
[record 0048](docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md)).

**Commands that cannot tell what to act on say so before they connect**: a
command line that does not say what to delete, export or create is rejected
before the command connects to anything, with the error of every command that
has an option rule, and exits with code 1. From 5.0.0-26 this holds for these
four:

| Command line                                                                                                  | Rejected with                                                                                                                                                | Use instead                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service delete` without `-i, --service-id` or `-a, --all` (`-y` or `-g` alone)                              | `error: one of '-i, --service-id <service-id> \| -a, --all' is required to choose what to delete` | Name the service with `-i`, or delete all of them with `-a` (and `-y` without a terminal). The 5.0.0 prereleases up to 5.0.0-25 logged in first, and `service delete -y` deleted every service.                |
| `authz policy export --set-id <set>` without `-a`, `-A` or `-i`                                               | `error: one of '-a, --all \| -A, --all-separate \| -i, --policy-id <policy-id>' is required to choose what to export`                                        | `--set-id` only narrows `-a` or `-A` to one policy set, as it does for `authz policy delete`: add `-a` or `-A`, or name one policy with `-i`. It logged in and printed the usage.                              |
| `secretstore mapping create` without all of `-i, --secretstore-id`, `-s, --secret-id` and `-a, --aliases`     | `error: all of '-i, --secretstore-id <secretstore-id> + -s, --secret-id <secret-id> + -a, --aliases <aliases>' are required to choose the mapping to create` | Give the three options; `-t` and `-g` stay optional. It printed `Unrecognized combination of options or no options...` and the usage, or, with none of its five options, a `one of` error that named all five. |
| `secretstore mapping alias create` without all of `-i, --secretstore-id`, `-s, --secret-id` and `-a, --alias` | `error: all of '-i, --secretstore-id <secretstore-id> + -s, --secret-id <secret-id> + -a, --alias <alias>' are required to choose the alias to create`       | Give the three options; `-t` and `-g` stay optional. The old messages were the same as for `mapping create`.                                                                                                   |

**On a terminal, the last options get a picker (interactive mode only)**: from
5.0.0-26, `conn service-account describe` and `remove` no longer ask for
`--name` as free text; they list the additional service accounts saved on the
connection profile, without a login. `service delete` first asks what to delete
(`-i` or `-a`), as the other delete commands do. `esv secret delete` and
`service delete` used to go on to the question "Delete all ...?" when the tenant
had nothing to pick; they now print `There is no secret to choose from.` or
`There is no service to choose from.` and exit with code 1, and nothing is
deleted (to delete everything, pass `-a`). A command whose options are all
required (`secretstore mapping create`, `secretstore mapping alias create`,
`esv secret version activate`, `deactivate` and `delete`) asks for every option
that is missing, not for one of them. A command line that is complete, and a
run without a terminal, are not affected.

**Deleting everything of a kind now asks first**: a delete that can remove
more than the one object it names (`-a`/`--all`) used to run without a
question. In 5.x, on a terminal it shows what it is about to delete and where
and asks, with the answer defaulting to no. Without a terminal (a script, a CI
job, `--no-prompt`, `FRODO_NO_PROMPT`) it refuses before it connects to anything
and exits with code 1, unless you pass `-y`/`--yes`:

```text
Refusing to delete all journeys without confirmation: there is no interactive terminal to ask. Pass -y/--yes to delete without asking.
```

Add `-y` to every script and CI job that deletes in bulk. Deleting a single
named object never asks. This affects `frodo agent delete -a` and
`agent ai|gateway|java|web delete -a`, `app delete -a`,
`authz policy|set|type delete -a`, `email template delete -a`,
`esv secret|variable delete -a`, `iga workflow delete -a`, `journey delete -a`,
`log key delete -a`, `mapping delete -a`, `node delete -a`, `saml delete -a`,
`script delete -a`, `secretstore delete --all`, `secretstore mapping delete
--all`, `secretstore mapping alias delete --all`, `service delete -a` and
`theme delete -a`. It is a safety guard added in a major release: see
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`esv secret delete` and `esv variable delete` show what they would delete**:
both take `-d, --dry-run`, with `-i` or `-a`, which reads the tenant, prints
which secrets or variables a delete would remove and deletes nothing. A named
one that does not exist exits with code 1 (also with `--allow-failures`), as the
delete of it does; a list that cannot be read exits with code 1. On a terminal,
`-a` now shows the list before it asks, and for secrets says that the values of
a deleted secret cannot be recovered. The refusal without a terminal names
`--dry-run` too: `Refusing to delete all secrets without confirmation: there is
no interactive terminal to ask. Pass -y/--yes to delete without asking, or
--dry-run to only show what would be deleted.` An empty value of `-i` (`-i ""`,
for example from an unset variable) is refused while the command line is parsed,
with `An empty value never selects all objects: leave the option out to select
all.`, where it used to end in the message that one of `-i` or `-a` is required.
Nothing else changes: `-i` and `-a -y` send the same requests as before. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`email template delete` shows what it would delete and checks the name**:
it takes `-d, --dry-run`, with `-i` or `-a`, which reads the email templates,
prints which ones a delete would remove and deletes nothing. It now works
from the list of the templates: a delete by name reads the
list first and says `Email template 'x' not found.` with exit code 1 when no
template has that name, and every delete prints `Deleting emailTemplate: x`
(the spinner of the old command is gone); a delete of all of them tries every
template, prints one summary of the ones that failed and exits with code 1 if
any failed, as before. On a terminal, `-a` shows the list before it asks. The
refusal without a terminal names `--dry-run` too. An empty `-i ""` is refused
while the command line is parsed (see `esv secret delete` above). See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`node delete` shows what it would delete**: it takes `-d, --dry-run`, with
`-i`, `-n` or `-a`. `-a -d` reads the custom nodes and prints which ones a
delete would remove, and `-i x -d` or `-n x -d` reads the one custom node the
same way the delete reads it (an id without the ending `-1` gets it, a display
name is matched exactly) and prints it, so that the preview names the node the
delete removes; a custom node that does not exist exits with code 1. On a
terminal, `-a` shows the list before it asks. The refusal without a terminal
names `--dry-run` too. An empty `-i ""` or `-n ""` is refused while the command
line is parsed (see `esv secret delete` above). A delete by `-i` or `-n`, and
`-a -y`, send the same requests as before. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`theme delete` shows what it would delete, takes `--allow-failures` and exits 0
for a realm without themes**: it takes `-d, --dry-run`, with `-i`, `-n` or `-a`,
which reads the themes of the realm and prints which ones a delete would remove
and deletes nothing; a theme that does not exist exits with code 1, also with
`--allow-failures`. `theme delete -a` on a realm that has no themes used to fail
with `No theme configuration found for realm`; it now says `No themes found to
delete in realm 'alpha'.` and exits with code 0. `theme delete` now accepts
`--allow-failures` like the other commands that run more than one operation: the
delete of all themes of a realm is one write, so the option forgives a failed
write, which is then summarised, and nothing else. On a terminal, `-a` shows the
list before it asks. The refusal without a terminal names `--dry-run` too. An
empty `-i ""` or `-n ""` is refused while the command line is parsed (see `esv
secret delete` above). On a Cloud tenant, `theme delete` leaves the root realm (`/`) alone: it says `The root realm (/) is skipped on a Cloud tenant.` and sends no request for that realm, with exit code 0 for `-a` and exit code 1 for `-i` or `-n` (which adds `Nothing was deleted.`), and `-d` does the same; `//` is the root realm too. A classic deployment is not skipped: it deletes in its root realm. It used to send the delete for that realm. Deletes by name
and by id in any other realm send the same requests as before. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`script delete` shows what it would delete and takes `-p, --prefix`**: it takes
`-d, --dry-run`, with `-i`, `-n` or `-a`. `-a -d` lists the non-default scripts
(any language, narrowed by `--language`, `--context` and `--evaluator-version`)
with how many there are of each context and deletes nothing; `-i x -d` and
`-n x -d` read the scripts of the realm and name the one script, and a script
that is not there, a default script, or a name that two scripts have exits with
code 1, also with `--allow-failures`. `-p, --prefix <prefix>` (repeatable)
narrows `-a` to the non-default scripts whose name starts with a prefix; it
cannot be used with `-i` or `-n`
and needs `-a`, and an empty prefix is refused. On a terminal, `-a` shows the
list before it asks, and the question names the prefixes. The refusal without a
terminal names `--dry-run` too. An empty `-i ""` or `-n ""` is refused while the
command line is parsed (see `esv secret delete` above). On a Cloud tenant, `script delete` leaves the root realm (`/`) alone: it says `The root realm (/) is skipped on a Cloud tenant.` and sends no request for that realm, with exit code 0 for `-a` and exit code 1 for `-i` or `-n` (which adds `Nothing was deleted.`), and `-d` does the same; `//` is the root realm too. A classic deployment is not skipped: it deletes in its root realm. It used to send the delete for that realm. `-i`, `-n` and `-a -y` in
any other realm send the same requests as before. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`secretstore mapping delete` shows what it would delete**: it takes `-d,
--dry-run`, with `-s` or `-a` and a secret store (`-i`, and `-t` or `-g` where
they apply). `-i x -a -d` reads the mappings of that one secret store and prints
which ones a delete would remove; `-i x -s y -d` names the one mapping, and a
mapping that the store does not have exits with code 1, also with
`--allow-failures`. Nothing is deleted. On a terminal, `-a` shows the list
before it asks. The refusal without a terminal names `--dry-run` too. An empty
`-i ""` or `-s ""` is refused while the command line is parsed (see `esv secret
delete` above). `-i x -s y` and `-i x -a -y` send the same requests as before.
See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`oauth cimd delete` and `oauth issuer delete`: `-d` is the short form of
`--dry-run`, and it works with `-i`**: `--dry-run` was spelled in full only and
needed `-a`. It is now `-d, --dry-run`, and `-i x -d` reads the one CIMD profile
or trusted JWT issuer and prints what deleting it would do (the clients or the
grants that only it allows), deleting nothing; one that does not exist exits
with code 1, also with `--allow-failures`. `-i` with `--dry-run` was rejected
while the command line was parsed and is accepted now; `-i` with `-a` still is
rejected. `-a --dry-run` and the question on a terminal print what they printed
before. An empty `-i ""` is refused while the command line is parsed (see `esv
secret delete` above). See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**`service delete` shows what it would delete, and `service delete -a` keeps
`DataStoreService`**: it takes `-d, --dry-run`, with `-i` or `-a`. The services
of a realm are now deleted for
the one realm of the connection and no other: `-a` deletes every service of the
realm except `DataStoreService` (it was deleted before), a service that a realm
commonly depends on is named in the plan and after the delete, a listed id or
next descendent that is not a plain name is refused and counted as one failed
delete, and `-d` prints the plan and deletes nothing. `-i x` in a realm reads
the services of the realm first and says `Service 'x' not found in realm
'alpha'.` with exit code 1 when the realm does not list it, also with
`--allow-failures`; `-i x -d` does the same and deletes nothing. `-g` keeps the
delete it had for the global services (it still deletes every global service
that `-a -g` lists, `DataStoreService` included), and `-g -a -d` and `-g -i x
-d` list the global services without deleting. On a terminal, `-a` shows the
list before it asks, and the question of `-g` says that the services are
global. The refusal without a terminal names `--dry-run` too. An empty `-i ""`
is refused while the command line is parsed (see `esv secret delete` above). On a
Cloud tenant, `service delete` with the root realm (`/`) now says `The root realm
(/) is skipped on a Cloud tenant.` and sends no request for it, with exit code 0
for `-a` and exit code 1 for `-i`, and `-d` does the same (a classic deployment is not skipped, and `//` is refused as a realm name): `service delete -a -y /`
used to delete the services of the root realm. The delete code of services, which
`service delete` runs for a realm now, has been run against fake tenants only and
never against a live tenant: what it refuses (an id or a next descendent that is
not a plain name) and what it says about services that a realm depends on were
not observed on a platform. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

What `service delete` does when something fails, for the services of a realm
(`-g` keeps its own delete): every service is one operation, named
`<realm>/<service>` (`root/<service>` in the root realm), and a realm whose
services cannot be listed is one operation too, named `realm` and its name
(`realm alpha`). One that fails does not stop the others: a delete that runs
prints one summary of what failed and exits with code 1 if any failed.

For the services of a realm, a service whose id, or the type or id of one of its
next descendents, is not a plain name (a slash, a backslash, a `..`, a `?`, a
`#`, a `%`, a `;`, a control character, a text direction control or an invisible
separator in it, among others) is never deleted: no delete request is sent for
it, and in a delete of all services it counts as one failed service, however
many of its next descendents are not plain; a delete that names it with `-i` is
refused with an error and exit code 1, and prints no summary.

For the services of a realm, `--allow-failures` keeps the exit code at 0 in a
delete of all services that runs (`-a` with `-y`, or `-a` after the question was
answered yes), for a service that could not be read or deleted and for a realm
that could not be listed. With `-y` it forgives a service with such an id too.
`--allow-failures` never forgives a delete that names one service with `-i`: a
service that the realm does not list, or that cannot be read or deleted, exits
with code 1, also with `-d` and with `--allow-failures`. A dry run (`-d`) follows
`--allow-failures` like the run it previews: without the option it exits with
code 1 for a service that cannot be read or that has such an id, and for a realm
that cannot be listed.

For the services of a realm, on a terminal, `-a` without `-y` shows a plan
before it asks. A plan with a failure asks nothing: it stops at any service that
failed in it, one that cannot be read or one with such an id, and at a realm that
cannot be listed, also with `--allow-failures`, with exit code 1, before the
question and with nothing deleted. A plan that shows a next descendent whose type
or id is not a plain name says that nothing was asked and nothing was deleted. A
service that is not read because of its own id (a `/` or a `;` in it, for
example) is reported as one that could not be read. With `-y` and without `-d`
there is no plan: the services that can be deleted are deleted, and each one that
failed counts as a failed service. A delete that names one service with `-i`
deletes only that one. With `-i` only the named service counts: another service
of the realm that cannot be read is a warning.

**New command: `frodo idm locale delete`** deletes one IDM UI locale, or all of
them. Before, a locale was
deleted with `frodo idm delete -i uilocale/en`, which stays as it is: it deletes
the one configuration it names, by its full id, with no plan and no `-a`. `-i,
--locale-id <locale-id>` is the name of the locale without the `uilocale/`
prefix, for example `en`, matched exactly and case-sensitively against the list
of the tenant (`-i uilocale/en` is a locale that does not exist); a name that is
not there exits with code 1, also with `-d` and with `--allow-failures`. `-a`
deletes all of them; `-d`, `-y` and `--allow-failures` are the options of a
delete command, and `-n, --name` is not another spelling of `-i`. Only
configuration whose id starts with `uilocale/` is
selected, and **no locale is spared, the default one included**. `-a` shows what
it would delete before it asks (on a terminal, with the answer defaulting to
no), `-a -d` prints that plan and deletes nothing, and without a terminal `-a`
is refused before the login and exits with code 1 unless you pass `-y`: `Pass
-y/--yes to delete without asking, or --dry-run to only show what would be
deleted.` The question names the tenant and no realm, because locales belong to
the tenant. The command runs every delete, prints one summary and exits with
code 1 if any failed; `--allow-failures` keeps the exit code at 0 for them in a delete of all (`-a`). It
works on Cloud and ForgeOps, and `-i` gets a picker on a terminal. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo idm schedule delete`** deletes one IDM schedule, or all of
them. Before, a schedule was
deleted with `frodo idm delete -i schedule/<name>`, which stays as it is: it
deletes the one configuration it names, by its full id, with no plan and no
`-a`. `-i, --schedule-id <schedule-id>` is the name of the schedule without the
`schedule/` prefix, matched exactly and case-sensitively against the list of the
tenant (`-i schedule/zion-sync` is a schedule that does not exist); a name that
is not there exits with code 1, also with `-d` and with `--allow-failures`.
`-a` deletes all of them; `-d`, `-y` and `--allow-failures` are the options of a
delete command, and `-n, --name` is not another spelling of `-i`. Only
configuration whose id starts with `schedule/` is
selected: the settings of the scheduler itself (`scheduler`) are never deleted.
**A delete of all keeps the schedules of Identity Governance** and names each;
every other schedule is deleted, the ones the platform ships included, and `-i`
deletes the one it names. `-a` shows what
it would delete before it asks (on a terminal, with the answer defaulting to
no), `-a -d` prints that plan and deletes nothing, and without a terminal `-a`
is refused before the login and exits with code 1 unless you pass `-y`: `Pass
-y/--yes to delete without asking, or --dry-run to only show what would be
deleted.` The question names the tenant and no realm, because schedules belong
to the tenant. The command runs every delete, prints one summary and exits with
code 1 if any failed; `--allow-failures` keeps the exit code at 0 for them in a delete of all (`-a`). It
works on Cloud and ForgeOps, and `-i` gets a picker on a terminal. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo idm endpoint delete`** deletes one custom IDM endpoint, or
all of them. Before, an
endpoint was deleted with `frodo idm delete -i endpoint/<name>`, which stays as
it is: it deletes the one configuration it names, by its full id, with no plan
and no `-a`, and it does not spare any endpoint. `-i, --endpoint-id
<endpoint-id>` is the name of the endpoint without the `endpoint/` prefix,
matched exactly and case-sensitively against the endpoints that the command may
delete (`-i endpoint/zion-health` is an endpoint that does not exist); a name
that is not there exits with code 1, also with `-d` and with `--allow-failures`,
and says `Warning: endpoint 'x' not found.` `-a` deletes all of them; `-d`,
`-y` and `--allow-failures` are the options of a delete command, and `-n,
--name` is not another spelling of `-i`. **Three kinds of
endpoint are spared, for `-a` and for a named delete alike**: an endpoint that
runs a script from a file, an endpoint whose context starts with `util`, and
`endpoint/linkedView`; asking for one by name says that it is not found. `-a`
also keeps the endpoints of Identity Governance and names each; a delete by name
takes one of them. `-a`
shows what it would delete before it asks (on a terminal, with the answer
defaulting to no), `-a -d` prints that plan and deletes nothing, and without a
terminal `-a` is refused before the login and exits with code 1 unless you pass
`-y`: `Pass -y/--yes to delete without asking, or --dry-run to only show what
would be deleted.` The question names the tenant and no realm, because endpoints
belong to the tenant. The command runs every delete, prints one summary and
exits with code 1 if any failed; `--allow-failures` keeps the exit code at 0 for
them. It works on Cloud and ForgeOps, and `-i` gets a picker on a terminal that
lists the endpoints that a delete by name may delete. A configuration whose id
starts with `endpoint` but has no slash after it (`endpointX`) is not an
endpoint: the command never selects it. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo idm terms-and-conditions delete`** deletes one version of
the IDM terms and conditions, or all of them. Before, `frodo idm delete -i selfservice.terms`
was the only way, and it removes the whole configuration; it stays as it is and
is still the way to do that. `-i, --version-id <version-id>` is the version, for
example `0.1`, matched exactly against the versions that the configuration
holds; a version that is not there exits with code 1, also with `-d` and with
`--allow-failures`. `-a` deletes all of them; `-d`, `-y` and `--allow-failures`
are the options of a delete command, and `-n, --name` is not another spelling
of `-i`. All versions live in the one
configuration `selfservice.terms`, so a version is deleted by writing that
configuration again without it, one write for each version: **the configuration
itself and every field except `versions` stay, the field `active` included.
After the active version is deleted, `active` names a version that does not
exist any more**, and the command does not change it. A change that someone else
makes to the configuration while the command runs can be lost, because each
write replaces the whole configuration. A tenant that has no terms and
conditions, or none left, has nothing to delete: `-a` says so and exits with
code 0, a named version is not found. `-a` shows what it would delete before it
asks (on a terminal, with the answer defaulting to no), `-a -d` prints that plan
and deletes nothing, and without a terminal `-a` is refused before the login and
exits with code 1 unless you pass `-y`: `Pass -y/--yes to delete without asking,
or --dry-run to only show what would be deleted.` The question names the tenant
and no realm, because the terms and conditions belong to the tenant. The command
runs every delete, prints one summary and exits with code 1 if any failed;
`--allow-failures` keeps the exit code at 0 for them in a delete of all (`-a`). It works on Cloud and
ForgeOps, and `-i` gets a picker on a terminal. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo service cors delete`** deletes one named CORS
configuration of the global CORS service, or all of them. Before, only `frodo service delete -g -i
CorsService` (the whole service) or `frodo idm delete -i servletfilter/cors`
(the whole IDM filter) reached CORS. `-i, --cors-id <cors-id>` is the id (the
name) of the configuration, for example `cors`, matched exactly and
case-sensitively against the list that the service gives; the id that the list
holds is what is deleted, so a value that is written as a path (`-i ../x`) is a
configuration that does not exist. One that is not there exits with code 1, also
with `-d` and `--allow-failures`. `-a` deletes all of them; `-d`, `-y`,
`--deep` and `--allow-failures` are the options of the command, and `-n,
--name` is not another spelling of `-i`. **With `-a` every
named CORS configuration is deleted, the one that a new tenant starts with
included**; browsers that were allowed by a deleted configuration are refused
until one allows them again. `-a` shows what it would delete before it asks (on
a terminal, with the answer defaulting to no), `-a -d` prints that plan and
deletes nothing, and without a terminal `-a` is refused before the login and
exits with code 1 unless you pass `-y`: `Pass -y/--yes to delete without asking,
or --dry-run to only show what would be deleted.` The question names the tenant
and no realm, because CORS belongs to the tenant. A configuration that the
tenant lists with an id or a type that is not a plain name is never sent to the
tenant: a named delete of it exits with code 1, in a delete of all it counts as
one failed operation. The command runs every operation, prints one summary and
exits with code 1 if any failed; `--allow-failures` keeps the exit code at 0 for
them. `--deep` (only with `-a`: with `-i` it is refused while the command line
is parsed, and alone it is refused because `-a` or `-i` is required) also resets
the IDM CORS filter to its default values and deletes nothing more; the
question says so, and a classic deployment, which has
no IDM, skips that part. **The CORS service entry itself, the switch that turns
the CORS filter of AM on and off, is not changed by this command**: AM refuses
to delete it. It works on Cloud, ForgeOps and classic deployments, and `-i` gets
a picker on a terminal. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo oauth publisher delete`** deletes one OAuth2 software
publisher of a realm, or all of them. Before, a publisher was deleted with `frodo agent
delete -i <id>` or, among every other agent, with `frodo agent delete -a`. `-i,
--software-publisher-id <software-publisher-id>` is the id of the publisher,
matched exactly, or ignoring case when that is one publisher; one that is not
there exits with code 1, also with `-d` and with `--allow-failures`. `-a`
deletes all of them; `-d`, `-y` and `--allow-failures` are the options of a
delete command, and `-n, --name` is not another spelling of `-i`. **One run
acts in one realm**: the realm argument, or the default realm of the
connection. To delete in every realm, run the command once for each realm in
the shell. Only agents of the type software publisher are selected,
never an agent of another type; a realm that does not offer the type has nothing
to delete, and with `-i` it is an error; the root realm of an Identity Cloud
tenant has no software publishers (`-a` says so and exits with code 0, `-i`
exits with code 1). **A software publisher is a trust anchor**: once it is
deleted, a client registration that presents a software statement signed by it
is rejected until a publisher for it exists again, and the plan says so. `-a`
shows what it would delete and that effect before it asks (on a terminal, with
the answer defaulting to no), `-a -d` prints the publishers and deletes nothing,
and without a terminal `-a` is refused before the login and exits with code 1
unless you pass `-y`: `Pass -y/--yes to delete without asking, or --dry-run to
only show what would be deleted.` The question names the host and the realm. The
command runs every delete, prints one summary and exits with code 1 if any
failed; `--allow-failures` keeps the exit code at 0 for them in a delete of all (`-a`). It works on every
deployment type, and `-i` gets a picker on a terminal. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`frodo agent delete` no longer deletes software publishers**, neither with
`-a` nor with `-i`: see "the agent commands no longer see software publishers"
at the top of this section.

**New command: `frodo log exporter delete`** deletes one telemetry exporter
(OTLP or Splunk) of a Cloud tenant, or all of them. `-i,
--exporter-id <exporter-id>` is the id of the exporter, matched exactly. **`-i`
alone is enough when only one category has that id**; an id that exists in both
categories is refused after the login, with a message that names `-c, --category
otlp|splunk`, and `-c` names the exporter then. **The command connects and reads
the exporters first, so `-i` without `-c` is enough when only one category has
the id.** An exporter that is not there (in the category that
`-c` names, or in either) exits with code 1, also with `-d` and with
`--allow-failures`, and so does a failure to read the exporters. `-a` deletes
all of them; `-c` with `-a` limits the delete to that category, and `-d`, `-y`
and `--allow-failures` are the options of a delete command. `-n, --name` is not
another spelling of `-i`. `-a` shows what it would
delete before it asks (on a terminal, with the answer defaulting to no), `-a -d`
prints that plan and deletes nothing, and without a terminal `-a` is refused
before the login and exits with code 1 unless you pass `-y`: `Pass -y/--yes to
delete without asking, or --dry-run to only show what would be deleted.` The
question names the tenant and no realm, because the exporters belong to the
tenant. The command prints the category and the id of each exporter, never what
is configured in it. An exporter without an id is never sent to the platform,
which would take the missing id for every exporter of the category. The command
runs every delete, prints one summary and exits with code 1 if any failed;
`--allow-failures` keeps the exit code at 0 for them in a delete of all (`-a`). It works on Cloud only and
needs a service account: a browser or device
login cannot reach the telemetry API. `-i` gets a picker on a terminal: with
`-c` it lists the exporters of that category, without it the exporters whose id
exists in one category only, with the category as the description, so that
everything the picker offers can be deleted (an id that exists in both
categories is named with `-c`). See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**What a delete writes.** The delete of one mapping is made by the library's
`deleteMapping`, which reads the whole `sync` document and writes the whole
document again without that mapping. Every remaining entry is written with an
`_id` and a derived `syncAfter` (the names of all the entries before it, in the
order of the document, replacing a `syncAfter` that the entry had), and that
includes the mapping that was just deleted: the written document names the
deleted mapping in every later entry. A named delete, afterwards, of a mapping
that stands before others in the document is refused, with those entries as soft
`syncAfter` holders, until you pass `--force`. `frodo mapping delete` writes the
same way today. No schedule, application or `mapping/<name>` configuration is
written. This is the behaviour of the library; the fix is tracked at
https://github.com/rockcarver/frodo-lib/issues/1153.

**New command: `frodo role delete`** deletes one internal role, or all of them
except the internal system roles. Before, nothing in frodo deleted an internal
role: `frodo role` had `export`, `import` and `list`, and `frodo config delete`
had no type for them. `frodo config delete --all` deletes them now (the step
of the internal roles): it first checks that each listed id is a plain name, and
names one that is not (a `;`, a text direction control or an invisible separator
among them) as a failed item, in the plan as in the run, which
`--allow-failures` forgives and for which no request is sent, and then runs the
delete of all roles that `-a` runs for the others.
`-i, --role-id <role-id>` and `-n, --role-name <role-name>` name one role and
are matched exactly and case-sensitively against the roles of the tenant; one
that is not there exits with code 1, also with `-d` and with
`--allow-failures`, and so does a name that more than one role has
(nothing is deleted, the ids are listed and `-i` takes one of them). `-a`
deletes all the other roles, the ones that grant privileges and the ones that
grant none. **The internal system roles are never deleted by this command**:
they are the built-in roles that IDM defines when it first starts
(`openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`,
`openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`), told apart
by their id and by nothing that they grant. They are the seven roles that `role
list`, `role export` and `role import` leave out, as the entry **The seven
built-in internal roles are no longer listed, exported or imported**, near the
top of this section, describes. `-a` keeps them and says so, one line `Keeping
internal system role: <name>` for each that the tenant has, in the plan and in
the run. `-i` or `-n` that names one, by its id or by its name and in any case
of the ASCII letters, prints `Internal role '<name>' is an internal system role
and is not deleted by this command.` and exits with code 1, also with `-d` and
with `--allow-failures`, which never forgives it; the command has logged in and
read the roles by then, but it sends no delete. The command deletes each role by
the id the tenant lists for it, one request for each role, and never by the text
that was typed.

A role that has an id of its own and is named like a system role is not a system
role: `-a` deletes it (it is listed, so it is not among the `Keeping` lines) and
`-i` takes its id, while `-n` refuses its name and the `-n` picker does not
offer it. The `-n` picker leaves out every role that `-n` would refuse: a role
whose name another role has, whose name is the name or id of a system role, or
that has no name (`-i` offers them all). If no name can select a role, the
picker has nothing to offer, and the run says `No internal role can be picked`
and names `-i`.

The frodo library also reads some other spellings of a system id as that role:
other letter widths, other dashes, the Kelvin sign and invisible or control
characters. Such a role is not listed, so `-a` does not delete it, `-i` and `-n`
say that it is not found (and, for text that holds a character other than
printable ASCII, what it may be), and no delete is sent for it. An id that the
library lists but does not take for one name (for example one with a `/`, a `?`,
a `#`, a `%` or a `;` in it, or a blank at an end) is in the plan, and its real delete
is refused by the library as one failed item: the summary names it, the others
are still deleted and the exit code is 1, or 0 with `--allow-failures`. A `;`
after a system id (`openidm-admin;x`) is read by the library as that system role
and refused as one: the command reports it as `counts as an internal system role
because of its id`, and `--allow-failures` does not forgive it. A `;` after any
other name is refused by the library from frodo-lib 5.0.0-83: such a role is
listed and planned, and its delete is refused before a request and counted as
one failed item (see [the change of the library that asked for this
refusal](https://github.com/rockcarver/frodo-lib/issues/1234)).

`-d` shows what it would delete, and keep, and deletes nothing; `-a` shows that
plan before it asks (on a terminal, with the answer defaulting to no), and
without a terminal `-a` is refused before the login and exits with code 1 unless
you pass `-y`: `Pass -y/--yes to delete without asking, or --dry-run to only
show what would be deleted.` The question names the tenant and no realm, because
internal roles belong to the tenant. The command runs every delete, prints one
summary and exits with code 1 if any failed; `--allow-failures` keeps the exit
code at 0 for them. It works on Cloud and ForgeOps, and `-i` and `-n` get a
picker on a terminal that does not offer a system role. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo saml cot delete`** deletes one SAML circle of trust, or all
of them that list no existing provider, in the realm of the connection. Before,
nothing in frodo deleted a circle of trust: `frodo saml cot` had `export`,
`import` and `list`, and `frodo saml delete` deletes entity providers only. `-i,
--cot-id <cot-id>` names one circle, matched exactly and case-sensitively
against the circles of the realm; one that is not there exits with code 1, also
with `-d` and with `--allow-failures`. **A provider that a circle lists counts
only if it exists**: the command reads the SAML entity providers of the realm,
one request more (only when a circle that it selects lists anything), and an
entry `<entity id>|saml2` for a provider that is not there any more does not
count, so a circle that lists only such entries is deleted without `--force`
(an entry with another ending cannot be looked up, because only SAML 2.0 entity
providers can be, and counts). An empty list is believed: the realm holds no
entity provider, so every such entry is dangling. The entity providers are read
only when a selected circle lists something: circles that list nothing are
deleted without any read, also when that read would fail, and when some
selected circle does list something and the read fails (the realm says that
SAML is not available, the request fails, or the answer is not the whole list of
providers: not a page, a page that was cut, or items that are not providers), no
circle of the run is deleted, those that list nothing included. **A circle of
trust that lists a provider that exists is not deleted without `--force`**:
`-i` exits with code 1 and names the providers that exist (`Circle of trust
'matrix-circle' lists providers (matrix-idp, zion-sp), so it is not deleted.
--force deletes it anyway ...`), and `-a` keeps such a circle, names it, deletes
the others and exits with code 1 at the end, one request each, sorted by id. `-y`
does not change that and `--allow-failures` never forgives it; only `--force`,
with `-i` (not with `-a`), deletes the circle. With `--force` the circle is
deleted and nothing else: the providers it lists stay, and without the circle
there is no federation between them through it, so every plan, dry run and
delete line names the providers the circle lists and the entries for providers
that do not exist (`Deleting circle of trust: matrix-circle (trusted providers:
matrix-idp, zion-sp; trusted providers that do not exist: old-sp)`) and says
once, after the lines, what that means. **When a selected circle lists anything
and the entity providers cannot be read, no circle of the run is deleted**, also
with `--force`, and a circle whose providers the tenant does not say (it has no
list of them) is never deleted, also with `--force`. `-d` shows what it would
delete, what it would keep and what `--force` would do, and deletes nothing; `-a` shows that plan before it asks (on
a terminal, with the answer defaulting to no), and without a terminal `-a` is
refused before the login and exits with code 1 unless you pass `-y`: `Pass
-y/--yes to delete without asking, or --dry-run to only show what would be
deleted.` `-i --force` asks the same way, on a terminal, and is refused without
one unless you pass `-y` or `-d`; `-i` without `--force` never asks. The
question names the host and the realm. The command runs every delete, prints one
summary and exits with code 1 if any failed; `--allow-failures` keeps the exit
code at 0 for a delete that failed in a delete of all (`-a`). **A circle that the tenant lists with an id
that is not a plain name is not deleted, and no request is sent for it**: an id
with a `/`, `\`, `?`, `#`, `%` or `;`, a `..`, a control character, a blank at
its start or end, or that is blank or `.` is a failed circle in the plan, the
dry run and the run, the summary names it, the others are still deleted, the
exit code is 1, and `--allow-failures` forgives it like a failed delete (never
when a circle was kept). The library does not refuse these ids itself: with
frodo-lib 5.0.0-71 it refuses only some of them (`#`, `\`, a control character, a
blank at the end, `.`, `..`) and sends the others as they are, so a circle
listed as `a?b` would be requested as `a` with a query, which may address the
circle `a` that the command had kept, and `a/b` as a path below another circle
(see [an id selector is a plain name in every command](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md),
a listed id is a plain name too). An id that is typed with `-i` is refused while
the command line is parsed, by the selector check of every command. A realm without circles
of trust is nothing to delete and exits with code 0. `-i` gets a picker on a
terminal. What was run: the command, against a fake tenant that is shaped like
Advanced Identity Cloud and in a terminal, and nothing against a tenant of any
deployment type (Cloud, ForgeOps or classic); the first run on a tenant is still
to come. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`connector delete` checks what names a connector, and takes `-d` and `--force`**:
`frodo connector delete` looks the connector up first. `-i` is looked up in the list of the connectors of the
tenant, an exact and case-sensitive match, and the id that the list holds is what
is deleted; a connector that is not there says `Connector definition 'x' not
found.` and exits with code 1 (before, the typed id went to the platform and the
platform's error ended the run), also with `-d` and with `--allow-failures`.
**A connector that a mapping, an application, a schedule or an authentication
module still names is not deleted**: the command says which holder and which
field, deletes nothing and exits with code 1, also with `--allow-failures`; a
source that cannot be read stops it the same way. An empty answer is not proof
that a connector is unused: one that a script, an endpoint, a reconciliation or a
client of the REST API names is not seen. `--force` (long form only, with `-i`,
not with `-a`) deletes the connector anyway and nothing else: every holder is left
as it is, listed, and names a connector that does not exist afterwards; it asks
on a terminal after it has shown what it would do, and without a terminal it is
refused before the login unless you pass `-y/--yes` or `-d/--dry-run`. `--deep`
(unchanged) deletes the mappings of the connector with it, and they do not refuse;
schedules or applications that name one of those mappings are not looked at, and
the help and the plan say so. The new `-d, --dry-run` shows what would be deleted
and what names it (for `-a`, at most 20 holders for each connector, from one
lookup for all of them) and deletes nothing; `-a` now shows that plan before the
question on a terminal. The refusal without a terminal names `--dry-run` too:
`Pass -y/--yes to delete without asking, or --dry-run to only show what would be
deleted.` Messages changed: a delete prints `Deleted connector definition 'x'.`
where it printed `Deleted x.`. A run that names nothing (no `-i`, no `-a`, and a
picker that found no connector) used to go on to delete every connector; it now
prints `No connectors found to delete.` and exits with code 0, and only `-a`
deletes all. An id of blanks is refused with exit code 1. `-a -y` deletes the
same connectors as before. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**New command: `frodo connector server delete`** deletes one connector server, or
all of them. Before, the only way was `idm delete -i
provisioner.openicf.connectorinfoprovider`, which removes the whole document: every
connector server and every server cluster. `-i, --server-id <id>` names the
connector server by its name. It is looked up in the list of the connector
servers, an exact and case-sensitive match, and the name that the list holds is
what is deleted; one that is not there exits with code 1, also with `-d` and with
`--allow-failures`. **A connector server that a server cluster lists or that a
connector uses as its host is not deleted**: the command says which, deletes
nothing and exits with code 1, also with `--allow-failures`. `--force` (long form
only, with `-i`) deletes it anyway: it removes the name from the server clusters
that list it in the same single write, reads the configuration back to check it
(and writes the original back if anything else changed), and leaves every
connector that names it alone, listed; `--keep-links` (with `--force`) leaves the
server clusters as they are. `-a` deletes all connector servers, never refuses
and never changes a server cluster; it shows what names them before it asks.
`-d/--dry-run` shows what would be deleted or changed and writes nothing. `-a`
and `--force` ask on a terminal, after a plan, and without a terminal they are
refused before the login unless you pass `-y/--yes` (or `-d`). It works on Cloud
and ForgeOps, and `-i` gets a picker on a terminal. An empty answer is not proof
that a connector server is unused: the connector server process itself, an OAuth2
client that the platform keeps for it and a connector server name inside a script
are not seen. An id of blanks is refused before the login, with exit code 1.
See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`mapping delete` checks what names a mapping, and takes `-d` and `--force`**:
`frodo mapping delete -i` takes the full id of the mapping, `sync/<name>` for a
mapping of the `sync` configuration or `mapping/<name>` for a mapping
configuration, and looks it up in the list of both places, an exact and
case-sensitive match; one that is not there says `Mapping 'sync/x' not found.` and
exits with code 1, also with `-d` and with `--allow-failures`, and an id with
neither prefix is refused with the words of the library, also with exit code 1.
**A mapping that a schedule, another mapping (`links`, `syncAfter`) or an
application still names is not deleted**: the command says which holder and which
field, deletes nothing and exits with code 1, also with `--allow-failures`; a
source that cannot be read stops it the same way. An empty answer is not proof
that a mapping is unused: one that a script, an endpoint or a client of the REST
API names is not seen. `--force` (long form only, with `-i`, not with `-a`, `-c`
or `-t`) deletes the mapping anyway and clears no reference: every holder is left
as it is and listed, and names a mapping that does not exist afterwards; it asks
on a terminal after it has shown what it would do, and without a terminal it is
refused before the login unless you pass `-y/--yes` or `-d/--dry-run`. The new
`-d/--dry-run` shows what would be deleted and what names it, and deletes
nothing. `mapping delete -a` deletes the same mappings with the same requests as
before, `-a -y` included (also with `-c` and `-t`), and never refuses; on a
terminal it now shows a plan before the question that lists what names each
mapping (at most 20 holders for each mapping, from one lookup for all of them,
without the holders that the same run deletes), and `-a -d` prints that plan and
deletes nothing. The refusal without a terminal names `--dry-run` too: `Pass
-y/--yes to delete without asking, or --dry-run to only show what would be
deleted.` A run that names nothing (no `-i`, no `-a`, and a picker that found no
mapping) prints `No mappings found to delete.` and exits with code 0, as before.
An id of blanks is refused with exit code 1. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`journey delete` checks what names a journey, clears it with `--force`, and `-a` also
removes the orphaned nodes**: `frodo journey delete` acts in one realm, the realm
argument or the default realm of the connection. `-i` is looked up in the list of the realm, an exact and
case-sensitive match; one that is not there says `Journey 'x' not found in realm
'alpha'.` and exits with code 1, also with `-d` and with `--allow-failures`.
**A journey that another journey, a realm setting, an OAuth2 client, a SAML
provider, an AI agent, an agent group, a CIMD profile, a theme or a policy still
names is not deleted**, whether the library calls the dependency hard or soft: the
command says which holder and which field, deletes nothing and exits with code 1,
also with `--allow-failures`; a source that cannot be read stops it the same way.
An empty answer is not proof that a journey is unused: one that an application, an
SDK or a link starts by its name, or a name inside a script or a URL, is not seen.
`--force` (long form only, with `-i`, not with `-a`) deletes it anyway: it first
clears the journey in the OAuth2 clients, SAML providers and AI agents that name it
(the placeholder `[Empty]` is written into that one field, the whole holder is read
back, and a holder in which anything else changed is written back as it was, and
the journey is not deleted) and removes it from the themes that link it;
`--keep-links` leaves the links of the themes. Every other holder is left as it is
and listed. A failed clearing, restore or unlink stops the run and exits with code
1 also with `--allow-failures`, and the output says what stays changed. `--force`
asks on a terminal after it has shown what it would change, and without a terminal
it is refused before the login unless you pass `-y/--yes` or `-d/--dry-run`. The
new `-d/--dry-run` shows what would be deleted or changed and deletes nothing. `-a`
now also removes every orphaned node of the realm after the journeys (also a node
that never belonged to a deleted journey), and on a Cloud tenant it skips the root realm and says so; before, it
deleted the journeys only. On a terminal it shows a plan before the question, and
without a terminal it is refused before the login unless you pass `-y` or `-d`;
the refusal names `--dry-run` too. `--deep` is unchanged. A delete prints
`Deleted journey 'x' in realm 'alpha'.`. A run that names nothing (no `-i`, no `-a`,
and a picker that found no journey) prints `No journeys found to delete.` and exits
with code 0, as before. An id of blanks is refused before the login, with exit
code 1. One run acts in one realm: to delete in every realm, run the command once
for each realm in the shell. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`app delete` refuses an application whose connector is active, keeps what another
application names, takes `-d`, and no longer cleans up Identity Governance
objects**: `frodo app delete` acts in
one realm, the realm argument or the default realm of the connection. It deletes
the application record first, then the objects the record names (the OAuth2
client, the SAML providers, the connector and its mappings), and **an owned object
that another application still names is kept**; the scripts and circles of trust
that an application uses are never deleted. **An application whose connector is
active is not deleted**: the command says so, names `frodo app disable`, deletes
nothing of it and exits with code 1; it is one failed operation among the others,
so `--allow-failures` keeps the exit code at 0 (the others are still deleted).
`-i` that names an id that the realm does not have, and `-n` that names a name it
does not have, end the command with exit code 1. The new `-d/--dry-run` shows
which applications and which owned objects would be deleted or kept, and which
applications would be refused, and deletes nothing; it exits as a real run would.
`-a` now shows that plan before the question on a terminal, and without a terminal
it is refused before the login unless you pass `-y/--yes` or `-d`; the refusal
names `--dry-run` too. **Lost for 5.0.0: the clean-up of Identity Governance
objects.** On an Identity Governance tenant the old deep delete also removed the
glossary schemas, the request forms and the request types of the application;
`app delete` no longer does, and they stay on the tenant until they are deleted by
hand. A follow-up that restores it is tracked in
https://github.com/rockcarver/frodo-cli/issues/1596. `--no-deep` keeps the delete
of the application record alone, as before: it checks nothing, keeps every owned
object, and cannot be used with `-d`. A run that names nothing (no `-i`, no `-n`,
no `-a`, and a picker that found no application) prints `No applications found to
delete.` and exits with code 0, where it used to go on to delete every
application. An id or a name of blanks is refused before the login, with exit
code 1. One run acts in one realm. See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
and
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`frodo config-manager push managed-objects` also pushes custom relationship schemas (experimental)**: `frodo config-manager push managed-objects` also pushes the custom relationship schema files in the `schema` folder of a managed object (the files that `pull managed-objects --custom-relationships` writes), one write for each file, after the managed configuration. The files are written through the relationship schema API of IDM 7.5 or later; a tenant without it fails each file with its own cause. The command tries every file, prints one summary and exits 1 if any failed; `--allow-failures` keeps the exit code at 0 (not with `-i`). A file whose property name is empty, `.` or `..`, or holds `/`, `\`, `?`, `#`, `%` or a control character (a name that a request cannot carry) is not pushed: it counts as a failed file and the summary names it, and so does a file of an object whose own name is such a name. A file that holds JSON but no object (`null`, a list, a text) is a failed file too: nothing is sent for it. Everything is read before anything is written: a schema file that cannot be read or parsed, or that holds a placeholder without a value, ends the command with exit code 1 before anything is sent, the managed configuration included, and so do a configuration that cannot be written (no file is pushed then, and the command names the files that were not attempted) and an object that does not exist, in every case also with `--allow-failures`. A tree without `schema` folders is pushed as before. A `managed-objects` folder that holds no managed object is not pushed: the command says so, sends nothing and exits with code 1 (also with `--allow-failures`), because an empty list would remove the managed objects of the tenant. This is the exit code of `push managed-objects` itself: inside `push all-static` the step `managed-objects` fails by name, and `--allow-failures` keeps the exit code of that run at 0, as it does for every step. Writing a relationship property can create its reverse side on the other type, as the documentation of the library's call for this API says; that was not tried on a real tenant, so a later pull may show a property that the tree did not hold. The entry above that moves the command onto the library changes some of this: a schema file that cannot be used now stops the push of the whole folder and nothing is sent, while a push of one managed object (`-i`) writes the type and its other schema files and fails that file alone (exit code 1, also with `--allow-failures`); and the summary counts the managed objects and the schema files together.

**`config-manager push secrets --prune` asks before it deletes, and `-p` is
gone**: `--prune` deletes the old versions of every secret it pushes, and in 4.x
it did so without asking. In 5.x, on a terminal, it reads the tenant, shows the
versions it would delete and asks (the answer defaults to no) when more than one
version would go, and also when a secret could not be checked; a prune that
would delete a single version does not ask. Without a terminal (a script, a CI
job, `--no-prompt`, `FRODO_NO_PROMPT`) it refuses before it connects to anything
and exits with code 1, unless you pass `-y`/`--yes`; it refuses even when the
prune would delete nothing, so that a script does not start to fail on the day
it has something to delete. Add `--yes` to every script and CI job that pushes
secrets with `--prune`:

```text
frodo config-manager push secrets --prune --yes <host>
```

The new option `--dry-run` (only with `--prune`) shows which versions would be
deleted and neither deletes nor imports anything; it wins over `--yes`. The
short form `-p` of `--prune` is removed, because a destructive option has a long
form only: write `--prune`. A secret that is new in the tenant has no old
versions, and the versions that are deleted are the same as before (the
versions that are still enabled besides the active one). See
[a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).

**Short forms of the `config-manager` options follow one rule, and some are
gone**: inside `frodo config-manager` a short letter has one meaning, and an
option that is destructive, or that shared its letter with an option that means
something else, has a long form only. The rule and the whole list of letters are
in
[options of the configuration commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md).
The old spellings in the tables below are removed at once, with no alias,
because the group is experimental: a script that still passes one fails before
it connects to anything, with `error: unknown option '-p'` and the usage, and
exit code 1. The long forms keep working. These options moved to the capital
letter (the commands are `frodo config-manager` commands):

| Removed                          | Now                              | Commands                                                                    |
| -------------------------------- | -------------------------------- | --------------------------------------------------------------------------- |
| `-i, --ignore-encrypted-secrets` | `-I, --ignore-encrypted-secrets` | `promote run-dryrun-promotion`, `promote run-promotion`                     |
| `-l, --local-lock-only`          | `-L, --local-lock-only`          | `promote check-locked-status`                                               |
| `-p, --promoter`                 | `-P, --promoter`                 | `promote rollback`, `promote run-dryrun-promotion`, `promote run-promotion` |

These options have a long form only now:

| Removed                      | Command                           | Write                    |
| ---------------------------- | --------------------------------- | ------------------------ |
| `-p, --provisional`          | `promote check-promotion-reports` | `--provisional`          |
| `-r, --provisional-rollback` | `promote check-promotion-reports` | `--provisional-rollback` |
| `-d, --description`          | `promote rollback`                | `--description`          |
| `-d, --description`          | `promote run-dryrun-promotion`    | `--description`          |
| `-d, --description`          | `promote run-promotion`           | `--description`          |
| `-f, --file`                 | `pull authz-policies`             | `--config-file`          |
| `-f, --file`                 | `pull csp`                        | `--config-file`          |
| `-i, --include-immutable`    | `pull iga-workflows`              | `--include-immutable`    |
| `-c, --clean`                | `pull journeys`                   | `--clean`                |
| `-u, --custom-relationships` | `pull managed-objects`            | `--custom-relationships` |
| `-f, --file`                 | `pull oauth2-agents`              | `--config-file`          |
| `-f, --config-file`          | `pull raw`                        | `--config-file`          |
| `-f, --file`                 | `pull saml`                       | `--config-file`          |
| `-f, --file`                 | `pull service-objects`            | `--config-file`          |
| `-u, --dump`                 | `pull variables`                  | `--dump`                 |
| `-f, --filename-filter`      | `push custom-nodes`               | `--filename-filter`      |
| `-f, --filename-filter`      | `push endpoints`                  | `--filename-filter`      |
| `-d, --draft`                | `push iga-workflows`              | `--draft`                |
| `-p, --path`                 | `push raw`                        | `--path`                 |
| `-i, --stdin`                | `push raw`                        | `--stdin`                |
| `-c, --check`                | `push restart`                    | `--check`                |
| `-f, --filename-filter`      | `push schedules`                  | `--filename-filter`      |
| `-f, --filenameFilter`       | `push scripts`                    | `--filenameFilter`       |

`-d, --dry-run` is new on `push secrets`, where only `--dry-run` existed, so `-d`
is the dry run on every `config-manager` command that has one. `push connector-mappings`
has `-d, --dry-run` and `-y, --yes` as new options (the entry on the connector side, further down in this section, says what they do). A cluster of short letters that
holds a removed letter has to be split: `-p provisional-report -uid 'a report'`
becomes `-P provisional-report -uI --description 'a report'`, and `-cD dir`
becomes `--clean -D dir`.

**The config file of a `pull` command is `--config-file`, with no short form**:
`pull authz-policies`, `pull csp`, `pull oauth2-agents`, `pull raw`, `pull saml`
and `pull service-objects` took their config file as `-f, --file` (`pull raw`:
`-f, --config-file`). It is `--config-file` now, as it already was on `pull
oauth-cimd-profiles`, `pull oauth-issuers` and `pull oauth-software-publishers`,
and `-f` means nothing in `frodo config-manager` any more (`-f, --file` stays on
the commands outside the group that read or write a data file). A script that
still passes `-f` or `--file` to one of the six fails before it connects to
anything, with `error: unknown option '-f'` and exit code 1. The option is
mandatory on `pull service-objects`, which cannot guess what to pull; `pull raw`
needs it or `--path`, and it is optional on the other four. The rule is in
[options of the configuration commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md).

**`pull saml`, `pull authz-policies` and `pull oauth2-agents` need no config
file any more**: without `--config-file` they pull everything, as a file that
lists everything would. `pull saml` pulls every SAML provider and every circle
of trust, `pull authz-policies` every policy set with its policies and the
resource types they use, and `pull oauth2-agents` every agent and every OAuth2
client (the three agent types that have a command of their own,
`oauth-cimd-profiles`, `oauth-issuers` and `oauth-software-publishers`, are left
to their own commands). Until now a command line without the file failed. The
realm argument narrows a pull without a file to one realm (these three commands
declare that they use their realm, so the realm picker of the interactive mode
can offer it); without a realm every realm of the tenant is pulled, and the root
realm of an Identity Cloud tenant is left out by `pull saml` and `pull
oauth2-agents`, which have nothing there, and visited by `pull authz-policies`.
With a file the realms of the file are pulled and the realm argument is not
used, as before: to keep a pull of today's selection, give the file. An object
whose id is not one name that a file can have (an id that holds `/` or `\`, is
empty, or is `.` or `..`) is skipped with a warning that names it and its realm
(an agent of `pull agents` and `pull oauth2-agents` is not skipped any more: it is a
failure that ends the run with exit code 1, as the entry "Changed: `config pull` and
`config push` of agents, OAuth2 clients, CIMD profiles, trusted JWT issuers and
software publishers run on the library" at the top of this section says),
and a realm whose lists cannot be read is one failed operation: the others are
still pulled, and the command exits with 1 unless `--allow-failures` is given,
as [a command that runs many operations runs them all, then fails if any
failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
asks. An empty value (`--config-file ""`) is refused before the command connects
to anything, with exit code 1: it never means "no file". A pull of
`oauth2-agents` without a file reads every OAuth2 client of the realm, the ones
that the platform manages included; a later `push oauth2-agents` would send them
back, so give a file, or select one with `-i`, to pull fewer. `pull all` pulls
these three in full when the config folder does not have `authz-policies.json`,
`oauth2-agents.json` or `saml.json` (see below), so its output grows.

Three commands outside the group give up a letter as well, so that `-d` and `-C`
mean one thing in the group; their long forms are unchanged:

| Removed            | Command               | Write          |
| ------------------ | --------------------- | -------------- |
| `-C, --clean`      | `config import`       | `--clean`      |
| `-d, --draft-only` | `iga workflow delete` | `--draft-only` |
| `-C, --clean`      | `service import`      | `--clean`      |

**`pull journeys` and `push journeys` include what a journey needs, and
`--no-deps` leaves it out**: the scripts that the journeys use, and the inner
journeys of a journey that is named, were pulled and pushed only with
`--pull-dependencies` and `--push-dependencies`. They are pulled and pushed by
default now, and the two options are gone, with no alias, as
[options of the configuration commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md)
decided. `--no-deps` is the option that the other commands with dependencies
have, and it gives you what you got without an option:

| Before                              | Now                       |
| ----------------------------------- | ------------------------- |
| `pull journeys`                     | `pull journeys --no-deps` |
| `pull journeys --pull-dependencies` | `pull journeys`           |
| `push journeys`                     | `push journeys --no-deps` |
| `push journeys --push-dependencies` | `push journeys`           |

A script that passes `--pull-dependencies`, `--push-dependencies` or `-d`, the
short form that both had before, fails before it connects to anything, with
`error: unknown option` and exit code 1: drop the option. A script that passes
none of them now gets the dependencies: add `--no-deps` to keep what it did.

A pull writes the scripts that the journeys use, into `scripts-config` and
`scripts-content` (a script that is in the config folder already is not pulled
again), and, with `-i`, the inner journeys of the journey that is named. An
inner journey is written once, however many journeys and nodes use it. A node
whose script is `[Empty]`, or that does not use its script, has nothing to pull
or to push. A push reads the same files from the config folder, and **a journey
whose script file, content file or inner journey file is missing is not pushed,
and neither is a journey that needs it**: the other journeys are pushed, one
summary names the journeys that failed (a journey that failed because of a file
that another one lacks is named too) and the command exits with code 1, or 0
with `--allow-failures`, as [a command that runs many operations runs them all,
then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
asks. The message names the journey and the file, with the path below the config
folder:

```text
Journey 'Login' requires the script 'S', but its file is missing: realms/alpha/scripts/scripts-config/S.json
Pull the dependency too, or push with --no-deps.
```

(Superseded: the words are the library's now, see the entry `Changed: config pull journeys and config push journeys run on the library` at the top of this list.)

This changes a push that had no option: it did not read the scripts, and it
reads them now, so a folder that has the journeys without the scripts that they
use fails (pull the scripts, or push with `--no-deps`). With
`--push-dependencies` a script file that was missing was reported and left out,
and the journey was pushed anyway; now the journey is not pushed. And `push
journeys -i <journey>` fails when the files of an inner journey are not in the
folder, also when the tenant has that journey. A push without `-i` reads the
inner journeys of every journey, with or without `--no-deps`, as before, and
fails the same way for one that is not in the folder (superseded: a journey whose
inner journey has no folder is pushed when the tenant holds it, see the entry `Changed: config pull journeys and config push journeys run on the library` at the top of this list). `pull all` and `pull
all-static` are unchanged: the scripts have a step of their own, and the
journeys step pulls the journeys only.

The files of a script that a pull of journeys writes are named as the rest of
the config folder names what the tenant names. In the name and the context of a
script a character that a file name cannot hold (`/`, `\`, `:`, `?`, `"`, `<`,
`>`, `|` or a control character) is written percent-encoded, `/` as `%2F` and `:`
as `%3A`, and a name of dots only gives an empty file name. The id of a script
stays as it is, a `:` included, unless it holds `/`, `\`, `C:` or a control
character or is `.` or `..`, and is then written in the same way. A push reads
the files back. Before, a `/` in the name of a script made folders, and `..`
wrote a file outside the config folder. `pull journeys --clean` clears the node
files below the folder of `-D`; it cleared them below the current directory
(superseded: `--clean` of a realm that is pulled whole clears the folder of its
journeys, see the entry `Changed: config pull journeys and config push journeys run on the library` at the top of this list).

The folder and the file of a journey that a pull writes, and the folder of its
realm, are named as the rest of the config folder names what the tenant names: a
name that the tenant gives is one name, so it cannot lead out of the config
folder. A journey id that holds `/`, `\`, `C:` or a control character is written
percent-encoded and a push finds it again: `a/b` is the folder `a%2Fb` with the
file `a%2Fb.json` (it was written as the folders `a/b`), and `ABC:x` is `ABC%3Ax`
(the library removed the `C:` and wrote `ABx`; superseded: such an id is
refused and not written, see the entry `Changed: config pull journeys and config push journeys run on the library` at the top of this list). An id that
is empty, `.` or `..` is not pulled: the summary names the journey as failed and
the command exits with code 1, or 0 with `--allow-failures`. A realm is `/`, a
name or a path of names. A realm with a part that is `.` or `..`, or that holds a
backslash, `C:`, a control character, `%`, `?` or `#`, and an empty realm, are
not pulled either, and are named in the same way. Before, a realm that holds `%`,
`?` or `#` was written as it was, and `.`, `..` and an empty realm wrote the
journeys above or beside the `realms` folder. An id or a realm that goes up
(`../x`, `..\x`, `..C:/x`) wrote the files of the journey outside the config
folder, and `pull journeys --clean` could remove a folder `nodes` outside it.
`migrate applications` no longer looks for the files of an OAuth2 client or a
SAML provider in a realm that is not a name: the tree has none.

What a pull wrote before stays where it is: a folder `a/b` or `ABx` of an older
pull is not moved or removed, so delete it and pull again. Two ids that are
written as the same name (`a/b` and the id `a%2Fb`) are a failure of the later
journey now, as for every other pull (see the entry on names that a tenant gives
below). A link to another folder inside the config folder is not looked at
either: a journey folder or a realm
folder that is a link still leads out of the config folder.

**A `--no-` option that is picked in the interactive editor does what it says**:
the editor wrote `true` for every option that it picked. For an option that is
negated (`--no-deps`, `--no-validate`, `-N, --no-metadata`, `--no-cache`,
`--no-open`, `--no-decode`, `--no-coords`, `--no-wait`, `--no-prune` and the
others that have no positive twin) `true` is the value that the option has while
the flag is not written, so a picked option showed in the command preview and
was then ignored: `push journeys --prompt` with `--no-deps` picked pushed the
scripts, and the picked `--no-validate` of `push journeys` still validated. The
editor writes the value that the typed flag gives, `false`, and the run is the
command that the preview shows. A default that an older version saved with
`--save-defaults` for such an option holds `true`: when the command runs it still
does nothing, but the preview now shows it as if the flag was picked. Clear it
with `frodo settings defaults --clear 'frodo <command path>'` (that clears every saved
default of the command) and save the flag again; `--no-deps` on `pull journeys`
and `push journeys` is new, so only the older `--no-` options can have one. The
editor no longer adds `(default: true)` to the description of these options.

**Selectors of the `config-manager` commands are `-i, --<type>-id` and `-n,
--<type>-name`, and `-n` and `--name` keep working**: inside `frodo
config-manager` an object is selected by its identifier with `-i, --<type>-id`
(a value that cannot be chosen freely or changed later: a journey name is one)
and, for a type whose objects have a name that can change, by that name with
`-n, --<type>-name`. A command that has both declares them mutually exclusive,
so `-i a -n b` fails before it connects to anything. The rule is in
[options of the configuration commands](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md).
This is the third of three steps: the tables below are the `pull`, the `push`
and the `delete` commands.

Nothing is removed. On a command that took `-n, --name <name>` for an
identifier, `-i, --<type>-id` is the option now, and `-n` and `--name` are
spellings of the same option (the help ends its description with `(alias: -n,
--name)`). On a command whose objects have a name that can change, `-n` is `-n,
--<type>-name` and `--name` is its alias. These aliases are permanent: a script
that passes `-n`, `--name` or a cluster of short letters that ends in `-n` keeps
working and gets the same result. A selector that is given twice on a command
that has the identifier only (`-i a -n b`) uses the last one, as any repeated
option does. A default that was saved with `--prompt --save-defaults` for the
option `name` of one of these commands is not read any more; save it again for
the new option.

| Command                          | Select by                                  | Still works      |
| -------------------------------- | ------------------------------------------ | ---------------- |
| `pull applications`              | `-i, --app-id`, `-n, --app-name`           | `--name`         |
| `pull oauth-cimd-profiles`       | `-i, --profile-id`                         | `-n`, `--name`   |
| `pull connector-definitions`     | `-i, --connector-id`                       | `-n`, `--name`   |
| `pull connector-mappings`        | `-i, --connector-mapping-id`               | new              |
| `pull custom-nodes`              | `-i, --node-id`, `-n, --node-name`         | `--name`         |
| `pull email-templates`           | `-i, --template-id`                        | `-n`, `--name`   |
| `pull endpoints`                 | `-i, --endpoint-id`                        | `-n`, `--name`   |
| `pull internal-roles`            | `-i, --role-id`, `-n, --role-name`         | `--name`         |
| `pull journeys`                  | `-i, --journey-id`                         | `-n`, `--name`   |
| `pull locales`                   | `-i, --locale-id`                          | `-n`, `--name`   |
| `pull managed-objects`           | `-i, --managed-object-id`                  | `-n`, `--name`   |
| `pull org-privileges`            | `-i, --org-privileges-id`                  | `-n`, `--name`   |
| `pull remote-proxies`            | `-i, --proxy-id`                           | `-n`, `--name`   |
| `pull schedules`                 | `-i, --schedule-id`                        | `-n`, `--name`   |
| `pull scripts`                   | `-i, --script-id`, `-n, --script-name`     | `-n` (as before) |
| `pull secrets`                   | `-i, --secret-id`                          | new              |
| `pull secret-mappings`           | `-i, --secret-mapping-id`                  | `-n`, `--name`   |
| `pull services`                  | `-i, --service-id`                         | `-n`, `--name`   |
| `pull themes`                    | `-i, --theme-id`, `-n, --theme-name`       | new              |
| `pull telemetry`                 | `-i, --exporter-id`                        | `-n`, `--name`   |
| `pull oauth-issuers`             | `-i, --issuer-id`                          | `-n`, `--name`   |
| `pull oauth-software-publishers` | `-i, --software-publisher-id`              | `-n`, `--name`   |
| `pull aiagents`                  | `-i, --ai-agent-id`                        | `-n`, `--name`   |
| `pull variables`                 | `-i, --variable-id`                        | new              |
| `pull iga-workflows`             | `-i, --workflow-id`, `-n, --workflow-name` | `--name`         |
| `pull saml`                      | `-i, --entity-id`                          | new              |
| `pull authz-policies`            | `-i, --policy-id`                          | new              |
| `pull oauth2-agents`             | `-i, --agent-id`                           | new              |
| `pull oauth-clients`             | `-i, --client-id`                          | new              |
| `pull agents`                    | `-i, --agent-id`                           | new              |

`pull themes` takes `-n, --theme-name` for the first time, and
`pull connector-mappings`, `pull secrets` and `pull variables` take `-i` for the
first time: they pulled everything before and still do without it. `-i` on
`pull applications`, `pull custom-nodes`, `pull iga-workflows`,
`pull internal-roles`, `pull scripts` and `pull themes` selects by the id of the
object, which these commands could not do before (their `-n` selects by name as
before). `pull scripts -i` cannot be combined with `-n` or with `-p`, the
prefix, as `-n` could not be combined with `-p` before. `pull csp` and
`pull terms-and-conditions` take no selector: their file is the whole entity,
and a file that held a part of it would replace the whole entity when it is
pushed.

`pull saml`, `pull authz-policies` and `pull oauth2-agents` take `-i` for the
first time (`--entity-id`, `--policy-id` and `--agent-id`), and two more
selectors that name a group: `pull saml --cot-id` pulls one circle of trust, and
`pull authz-policies --set-id` pulls one policy set with its policies and the
resource types they use. `pull authz-policies -i` writes the policy, the
resource type it uses and the definition of its policy set, with the same files
as a pull of the set, so the folder can be pushed back. Each selector needs a
single realm (the realm argument), and the two of one command cannot be combined
with each other or with `--config-file`; they work on the lists of the realm: an
id that the realm does not hold fails the command whatever `--allow-failures`
says, and so does an object that exists but whose id is not one name that a file
can have (an id that holds `/` or `\`, is empty, or is `.` or `..`; for `pull
authz-policies -i` the name of the policy set of the policy, for `pull
oauth2-agents -i` the type or the id): the message names the id and the realm,
and nothing is written, where a pull of everything skips such an object with a
warning. `pull oauth2-agents -i` also fails and names the objects when an agent
and an OAuth2 client have the same id. `--cot-id` and `--set-id` have no `-n`
and no other spelling.

| Command                          | Select by                                  | Still works    |
| -------------------------------- | ------------------------------------------ | -------------- |
| `push applications`              | `-i, --app-id`, `-n, --app-name`           | `--name`       |
| `push connector-definitions`     | `-i, --connector-id`                       | `-n`, `--name` |
| `push connector-mappings`        | `-i, --connector-mapping-id`               | `-n`, `--name` |
| `push custom-nodes`              | `-i, --node-id`, `-n, --node-name`         | `--name`       |
| `push email-templates`           | `-i, --template-id`                        | `-n`, `--name` |
| `push endpoints`                 | `-i, --endpoint-id`                        | `-n`, `--name` |
| `push iga-workflows`             | `-i, --workflow-id`, `-n, --workflow-name` | `--name`       |
| `push internal-roles`            | `-i, --role-id`, `-n, --role-name`         | `--name`       |
| `push journeys`                  | `-i, --journey-id`                         | `-n`, `--name` |
| `push locales`                   | `-i, --locale-id`                          | `-n`, `--name` |
| `push managed-objects`           | `-i, --managed-object-id`                  | `-n`, `--name` |
| `push oauth-cimd-profiles`       | `-i, --profile-id`                         | `-n`, `--name` |
| `push oauth-clients`             | `-i, --client-id`                          | new            |
| `push oauth-issuers`             | `-i, --issuer-id`                          | `-n`, `--name` |
| `push oauth-software-publishers` | `-i, --software-publisher-id`              | `-n`, `--name` |
| `push aiagents`                  | `-i, --ai-agent-id`                        | `-n`, `--name` |
| `push org-privileges`            | `-i, --org-privileges-id`                  | `-n`, `--name` |
| `push remote-proxies`            | `-i, --proxy-id`                           | `-n`, `--name` |
| `push saml`                      | `-i, --entity-id`                          | `-n`, `--name` |
| `push schedules`                 | `-i, --schedule-id`                        | `-n`, `--name` |
| `push scripts`                   | `-i, --script-id`, `-n, --script-name`     | `--name`       |
| `push secret-mappings`           | `-i, --secret-mapping-id`                  | `-n`, `--name` |
| `push secrets`                   | `-i, --secret-id`                          | `-n`, `--name` |
| `push services`                  | `-i, --service-id`                         | `-n`, `--name` |
| `push telemetry`                 | `-i, --exporter-id`                        | `-n`, `--name` |
| `push themes`                    | `-i, --theme-id`, `-n, --theme-name`       | new            |
| `push variables`                 | `-i, --variable-id`                        | `-n`, `--name` |

`push themes` takes `-i, --theme-id` and `-n, --theme-name` for the first time:
it pushed every theme of the realm before and still does without them, and with
one of them the library merges that theme into the themes of the realm and
leaves the others alone, except that a theme that is the default one becomes the
only default theme of the realm. `-i` on `push applications`, `push custom-nodes`,
`push iga-workflows`, `push internal-roles`, `push scripts` and `push themes`
selects by the id of the object, which these commands could not do before (their
`-n` selects by name as before): the id is the `_id` in the file of the object
(the `id` of a workflow file), and a file with another id is not pushed. The
files of `pull applications` hold no id, so `push applications -i` takes the id
that the application has on the tenant, reads the applications of the realm
once, and pushes the folder of the application that has that id. A push matches
an application by its name, so when two applications of a realm share a name,
`push applications` refuses that name (`-i`, `-n` and a push of every folder
alike) and writes nothing for it instead of updating the first of them. `push
applications`, `push scripts` and `push themes` need a single realm for a
selector, as `-n` did; `push custom-nodes`, `push iga-workflows` and
`push internal-roles` take no realm. Each of the six fails when the object is
not there. `push csp` keeps its own `-n, --name`, the name of one
of its two policies (`enforced` or `report-only`), and takes no `-i`: each
policy is replaced whole, and the other one is not touched; an empty value of
that `-n` is refused too, because it would write both policies.
`push terms-and-conditions` takes no selector: the versions are one
configuration entity and a push that wrote only one version would replace the
entity and drop the others.

| Command                            | Select by                              | Still works    |
| ---------------------------------- | -------------------------------------- | -------------- |
| `delete applications`              | `-i, --app-id`, `-n, --app-name`       | `--name`       |
| `delete connector-definitions`     | `-i, --connector-id`                   | `-n`, `--name` |
| `delete connector-mappings`        | `-i, --connector-mapping-id`           | `-n`, `--name` |
| `delete cors`                      | `-i, --cors-id`                        | `-n`, `--name` |
| `delete custom-nodes`              | `-i, --node-id`, `-n, --node-name`     | `--name`       |
| `delete endpoints`                 | `-i, --endpoint-id`                    | `-n`, `--name` |
| `delete journeys`                  | `-i, --journey-id`                     | `-n`, `--name` |
| `delete scripts`                   | `-i, --script-id`, `-n, --script-name` | `--name`       |
| `delete themes`                    | `-i, --theme-id`, `-n, --theme-name`   | `--name`       |
| `delete email-templates`           | `-i, --template-id`                    | `-n`, `--name` |
| `delete secrets`                   | `-i, --secret-id`                      | `-n`, `--name` |
| `delete terms-and-conditions`      | `-i, --version-id`                     | `-n`, `--name` |
| `delete variables`                 | `-i, --variable-id`                    | `-n`, `--name` |
| `delete locales`                   | `-i, --locale-id`                      | `-n`, `--name` |
| `delete oauth-cimd-profiles`       | `-i, --profile-id`                     | `-n`, `--name` |
| `delete oauth-issuers`             | `-i, --issuer-id`                      | `-n`, `--name` |
| `delete oauth-software-publishers` | `-i, --software-publisher-id`          | `-n`, `--name` |
| `delete remote-servers`            | `-i, --server-id`                      | `-n`, `--name` |
| `delete schedules`                 | `-i, --schedule-id`                    | `-n`, `--name` |
| `delete secret-mappings`           | `-i, --secret-mapping-id`              | `-n`, `--name` |
| `delete services`                  | `-i, --service-id`                     | `-n`, `--name` |
| `delete telemetry`                 | `-i, --exporter-id`                    | `-n`, `--name` |

`delete applications`, `delete custom-nodes`, `delete scripts` and
`delete themes` take `-i` for the first time: it selects by the id of the object
(the `_id`; for an application the id it has on the tenant), which these
commands could not do before, and their `-n` selects by name as before. A
default script is never deleted, by id or by name. `-i` cannot be combined with
`-n`, and on `delete scripts` not with `-p`, the prefix (`-n` with `-p` is
accepted as before, and the prefix is ignored). `delete applications -i` and
`delete scripts -i` need a single realm, as their `-n` does. `delete themes -i`
fails with exit code 1 when the realm that was given, or every realm when none
was given, lacks the id, also with `--allow-failures`, because the id names one
theme; `delete themes -n` keeps its behaviour: a warning for each realm that
lacks the name when no realm was given, and `--allow-failures` as before.
`delete terms-and-conditions -i, --version-id` is the version to delete, as
`-n` named it: a single version can be deleted, and `pull` and `push` of the
type take no selector.

A delete that names one object, with `-i`, `-n` or `--name`, never asks and
never needs `-y`, as `-n` never did. The delete guard
([a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md))
applies to a delete without a selector only, and that did not change: it asks on
a terminal and refuses without one unless `-y` is given.

An empty value of a selector (`-i ""`, `-n ""`, `--name ""`, or a variable that
expands to nothing) is refused with exit code 1 before the command connects to
anything, and never means all objects: commander says which option was given an
empty value. This changes the commands that had `-n` and took `-n ""` as no
selector and pulled everything; leave the option out to pull everything.

The same holds for the `push` commands: `-n ""` pushed everything before, and an
empty `-i`, `-n` or `--name` is refused now; leave the option out to push
everything. The prefix of `pull scripts` is refused when it is empty too
(`pull scripts -p ""`): it would match every script.

And for the `delete` commands: `-n ""` and `--name ""` selected all objects on
`delete applications`, `delete custom-nodes`, `delete email-templates`,
`delete endpoints`, `delete scripts` and `delete themes`, which then asked, or
deleted all of them with `-y`; the other `delete` commands refused an empty name
in their own words, or took it for a name that no object has. An empty `-i`,
`-n` or `--name` is refused now on every `delete` command, with exit code 1,
before the command connects and before it asks, so a script that passes an empty
variable deletes nothing; leave the option out to delete all objects, after the
question or with `-y`. The prefix of `delete scripts` is refused when it is empty
(`delete scripts -p ""`): it matches every script, and `-y` would have deleted
all of them. A name that is only blanks is still refused by the command in its
own words.

A selector is an id or a name, never a path
([a selector is an id or a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md)).
The selector (`-i`, `-n`, `--name`) of the nine `push` commands that turn it into
a file or a folder (`connector-definitions`, `connector-mappings`,
`managed-objects`, `org-privileges`, `remote-proxies`, `journeys`,
`oauth-issuers`, `oauth-cimd-profiles` and `oauth-software-publishers`) never
finds anything outside the folder of its type: a value that is written as a path,
such as `-i ../x`, is a name that no file has, and fails with exit code 1, also
with `--allow-failures`, saying that no such file was found. `..` and `.` on
`connector-mappings`, `managed-objects` and `journeys` are said not to name an
object.

For `connector-definitions`, `connector-mappings`, `managed-objects`,
`org-privileges`, `remote-proxies` and `journeys`, `-i` finds the file by its
plain name as before when the name is one name (no `/` or `\`, not `.` or `..`,
no control character).
A name with a `/` is looked up as the agent types look it up: `-i a/b` is the
file `a%2Fb.json`, and no longer the file `b.json` in a folder `a`.

For `oauth-issuers`, `oauth-cimd-profiles` and `oauth-software-publishers`, `-i`
finds the file by the id with a character that a file name cannot hold written as
`%XX` (`/` is `%2F`), so `-i a/b` is `a%2Fb.json`. A file that was named by hand
with such a character left as it is (`a*b.json` for the id `a*b`) is no longer
found: rename it `ab.json`. A file that was named by hand for a name that Windows
reserves (`con.json` for the id `con`) is no longer found either: the id `con` is
the file `.json`. An id that does not fit in a file name is found by its shortened
name (the start of the id, `~` and a checksum, see the entry on what a pull writes
below).

A realm that is not `/`, a name or a path of names such as `/parent/child` (for
example `..`, `../alpha`, `a\b`, or a name with `?`, `#` or `%`) is refused with
exit code 1 before the command connects, also when it comes from `FRODO_REALM`,
on every `config-manager` command that runs in a realm. A realm that is typed
`/alpha` or `/parent/child` names the folder `realms/alpha` or
`realms/parent/child` in the messages that print a path; they printed
`realms//alpha`. `config push journeys` (and the journeys step of
`config push all-static`) with a realm typed `/alpha` pushes the journeys of the
folder `realms/alpha` as it does for `alpha`; it found no folder for the path,
said `No journey files found to import.` and exited with code 1.

`delete secret-mappings -i` reads the list of the mappings first and deletes the
mapping that has exactly that id. An id that is not a mapping, or that differs in
case, exits with code 1 whatever `--allow-failures` says, and `--dry-run` reads
the list the same way.

A file reference must stay inside the config folder
([a file reference must stay inside the config folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0061-a-file-reference-must-stay-inside-the-config-folder.md)).
A `push` command that follows a reference in a file of the config tree (the
`file` of a script, a theme field, an email template, a mapping, a managed
object, a schedule, an endpoint, a workflow step or the script of a journey
node, and the version and language of terms and conditions) joins it to the
folder of the object and refuses a reference that:

- leaves that folder, such as `../shared.js` or `..\x.js`, also when the file it
  names is still in the tree;
- is an absolute path (`/shared.js`), which was joined to the folder before;
- starts with a drive letter (`C:\x.js`, `a:b.js`), which was joined to the
  folder before;
- holds `C:` anywhere (`..C:/x.js`, `ABC:x.js`), because the library removes
  every `C:` from a path;
- is empty, or holds a control character.

Any other colon is an ordinary character: `sub/a:b.js` and
`Login:SSO.onCreate.js` are read as they were. A reference that starts like a
drive letter (one letter, then a colon) is refused, so a name such as `a:b` still
does not round-trip as a reference inside a file: `a:b.onCreate.js` is refused,
`Login:SSO.onCreate.js` is read. A hand-made terms and conditions file whose
version is a number instead of text is refused too, because a version is the
name of a folder and the tenant writes it as text.

A refused reference is not pushed: the command says
`The file reference '<reference>' must stay inside the config folder.`
and exits with code 1 like a file that cannot be read. The other objects of the
run are still pushed, and `--allow-failures` acts as for an unreadable file. A
backslash separates on every platform, so `sub\x.js` is `sub/x.js` on macOS and
Linux too. What pull writes (`scripts-content/<context>/<name>.js`,
`<field>/<locale>.html`) is unchanged.

The same holds for the names that a file of the tree gives as the name of
another object (the id of the script of a journey node or of a script that an
application uses, the id of a circle of trust, the id of a mapping that an
application owns) and for an id or a name given with `-i` or `-n`: a name that
holds `C:` or a backslash is not one name, and is looked up as the file name of
an id (`ABC:x` is the file `ABC%3Ax.json`, as `a/b` is `a%2Fb.json`). A realm
that holds `C:` is refused like any realm that is not a name or a path of names,
and a `pull` of everything skips a circle of trust, a policy set or an agent
whose id holds `C:` with the warning that a name which is not one name already
has. Any other colon (`Login:SSO`) is an ordinary character of a name, as
before. On Windows a colon in a file name is not an ordinary character (the file
system reads it as the start of an alternate data stream; this comes from its
documentation and was not tested here), so a pulled name with a plain colon does
not round-trip there, as before this change. A link of the file system inside
the folder is not followed or checked: it is read as before.

**What a pull writes is inside the config folder, whatever a tenant names**
([a name that a tenant gives is one name in the config folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0063-a-name-that-a-tenant-gives-is-one-name-in-the-config-folder.md)).
Every `config-manager pull` command and `migrate applications` names the files
and folders it writes after what the tenant names: a realm, the name or the id
of an object, and the keys inside an object (the locale of a theme, the language
of an email template, the property of a mapping or of a managed object). Such a
value is now one name, so it cannot lead out of the config folder:

- A name, an id or a key that holds `/`, `\`, a control character or `C:`, or is
  not one safe name for another reason, is written as one file or folder with the
  character as `%XX`: `a/b` is `a%2Fb.json` (it was the folder `a` with the file
  `b.json`, which a push does not look in), and `ABC:x` is `ABC%3Ax` (the library
  removed the `C:` and wrote `ABx`). That is the name that `-i a/b` already looks
  for. A name that is one name already is written as before, byte for byte
  (`Login`, `My Theme`, `a:b`, `Login:SSO`, `..foo`); the `file` reference inside
  a file is the same text as the name of the file it refers to. A name that starts
  with a letter and a colon (`a:b`) is the one exception where a file refers to
  it: `a:b.onCreate.js` is written as `a%3Ab.onCreate.js`, because a reference
  that starts like a drive letter is refused, so what a pull wrote could not be
  pushed.
- A name, an id or a key that does not fit in a file name (255 bytes with its
  extension, so an id of 251 bytes is already too long for `.json`) is no longer
  refused, and no longer cut without a word (the agent types cut an id at 250
  bytes): it is written as the start of its name, `~` and a checksum, the first 8
  hexadecimal characters of the SHA-256 of the complete id
  ([a name that does not fit in a file name is shortened and ends with a checksum](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md),
  the same rule as in frodo-lib). An id of 300 `n` is 241 `n`, `~` and
  `cd5124b3`, and two long ids that start alike have two names. A name that was a
  valid file name keeps it, byte for byte. Four groups of names change: an id of
  251 to 255 bytes (refused, or cut at 250 bytes by the agent types), a name of
  more than 255 bytes once its path characters are written as `%XX` (an id of 100
  `/` is a name of 300 bytes; refused, or cut), an id that holds a raw U+007F (it
  was refused, as a control character) or a lone surrogate (it was written as it
  was typed), which a pull now writes with U+FFFD and the checksum, and a name of
  251 to 255 bytes in a place that is only a folder (the
  version of terms and conditions, the category of telemetry, the type of a service
  object, an agent type, the context of a script): it was written as typed and is
  now shortened like the others, because a folder leaves room for `.json` too. An
  object whose files have different endings (`.json`, `.js`,
  `.groovy`, `.<language>.html`, `.<key>.js`, a relationship schema) has one name
  that leaves room for its longest ending, so names of about 244 to 250 bytes that
  were refused before are shortened for such an object. The files that an older pull
  wrote are not moved: pull again and delete the old file (an id that an agent type
  pull cut at 250 bytes is no longer found by `-i`). Two ids can still share a name,
  when they share the start and the 8 characters of the checksum (or an id is
  written like a shortened name); the later one is reported and not pulled.
- The id of an object is the id that its file holds, never the name of its file or
  folder, so a push finds the same objects whatever the files are called. This
  changes what a push reads in these places: a file of `oauth-cimd-profiles`,
  `oauth-issuers` or `oauth-software-publishers` without an `_id` used to be pushed
  under its decoded file name and is now a named failure of that file (the other
  files are still pushed), and so is a file of `oauth-clients` or `agents`
  without an `_id`, which was sent to an object named `undefined` and counted as
  pushed (it is not skipped as the client of an application that is named like
  the file either); a journey is sent under the `_id` of its file (a journey
  file without an `_id` is a named failure of that journey), and the
  object of a relationship schema under the `name` of its object file, where both
  were the name of a folder; the property of a relationship schema file is the
  property of the object whose name in a file name is the one of the file (a file
  that names no property keeps the decoded name); the files of the password policy
  and of the organization privileges of a realm with a very long name are found
  under the same name that a pull gave them; `push terms-and-conditions` reads the
  file that the terms refer to, which a pull wrote under the shortened name of the
  version, and not a name made again from the version; `apps migrate` finds the old
  files of an owned OAuth2 client, connector and mapping under the name that a pull
  gave them, and `push telemetry -n` looks for the file by the name that a pull
  gives the id (it compared the typed name with the name of the file). `-i` and
  `-n` find a file by the name that the id has with the ending `.json`. A name that
  does not fit and belongs to an object whose files have a longer ending (a managed
  object with a script or a relationship schema, a mapping with a script) is
  shortened for that longer ending, so it is a different name: `push
  connector-mappings -n` and the push of an application do not find such an object
  by its name, while the push of the whole folder does.
- A name that is `.`, `..` or empty, a realm that is not `/`, a name or a path of
  names (a part that is `.` or `..`, or one that holds a backslash, `C:`, a
  control character, `%`, `?` or `#`), two names that become one file name in one pull (`a/b` and `a%2Fb`
  are both `a%2Fb`, and the names `a*b` and `ab` of two scripts are both `ab`: the
  later one) and two names that are one file on a file system
  that ignores case or Unicode form (`A` and `a`, `\u00e9` and `e\u0301`, a sharp s and `ss`, a final sigma and a
  sigma: the later one) are not pulled. The message names both objects. The object is named as
  failed, the other objects are written, and the command exits with code 1, or 0
  with `--allow-failures`, as for any object that cannot be pulled. The realm of `pull saml`, `pull
  oauth2-agents` and `pull authz-policies` that is not a name was skipped with a
  warning and exit code 0: it is a failure now. Two journeys, scripts or themes
  that differ only in case worked on Linux and fail now. The sentence above, for a sharp s and `ss`
  or a final sigma and a sigma, holds for the pulls that claim their files one by one (scripts,
  journeys, themes). A pull that hands a set of files to the file writer (for example
  `config pull oauth-issuers`) refuses the whole set for such a pair when the CLI is built with
  library 5.0.0-68: nothing of that type is written, and `--allow-failures` does not give exit
  code 0. With library 5.0.0-69 the library reports the collision itself, the later object
  fails and the other objects are written, as above.
- `pull raw` takes a path as it is, because a path is what it names, and refuses
  one that leaves the config folder, holds a backslash, `C:` or a control character.
  `pull journeys --clean` and `migrate applications` remove files only inside the
  config folder.
- A language of terms and conditions that holds a `/` is pulled as one file
  (`a%2Fb.html`), but `push terms-and-conditions` reads the language as it is in the
  file and does not find it; a language code that holds a `/` does not exist in
  practice, and the push says that the file is missing.
- The names of an older pull are not moved or removed: a nested folder `a/b` of
  `endpoints` or `themes` stays where it is, so delete it and pull again. A link
  of the file system inside the config folder is still not followed. The names
  that Windows reserves or trims (`CON`, `a.`) are written as they are on every
  platform, as before. A script or a workflow whose name leaves no file name
  (`CON`, `...`) is not pulled any more; it was written as `.js` or `.json`.

In the root realm of a Cloud tenant, which has no scripts, no applications and
no themes, a selector on `pull scripts`, `pull applications` or `pull themes`
prints one warning that there is nothing to pull for it (the exit code is still
0). `pull scripts -n` and `pull applications -n` were silent before.

**`authn export` and `authn import` exit 1 after a failure**: in 4.x both
commands printed the error and exited with code 0 when the export or the import
failed, because they checked the result before the operation had finished. In
5.x they wait for the operation and exit with code 1, so a script or a pipeline
that runs them sees the failure. Each runs a single operation, so
`--allow-failures` does not apply.

**`describe` commands of agents exit 1 when the agent is not there**: in 4.x
`frodo agent describe -i`, `agent gateway describe -i`, `agent java describe -i`,
`agent web describe -i` and `agent ai describe -i` printed the error and exited
with code 0 when the agent did not exist or could not be read, and wrote an
empty line to standard output. In 5.x they print the error on standard error and
exit with code 1, so a script that checks for an agent by describing it can tell
a missing agent from a found one. `frodo aiagent describe -i` is the same
command as `agent ai describe`. The typed commands (`agent gateway|java|web
describe`, `aiagent describe`) also refuse to run without `-i`, with a message
that says so and exit code 1, instead of asking the tenant for an agent called
`undefined`. `frodo agent describe` without `-i` still describes all the agents.
A script that relied on exit code 0 for a missing agent has to treat exit code 1
as "not found", or add `|| true`.

**`realm describe` exits 1 when there is nothing to describe, and `log key
describe` describes**: in 4.x `frodo realm describe` printed `Realm <name> not
found!` and exited with code 0 for a realm that did not exist, and printed the
same for a realm list it could not read. In 5.x it exits with code 1 for a realm
that is not there, and for a read that failed it prints that error instead of
"not found" and exits with code 1. `frodo log key describe` was registered in
4.x but did nothing: it logged in, printed nothing and exited with code 0 for
any key. In 5.x `log key describe -i <key-id>` prints the key (its id, its name
and when it was created; the secret of a key is shown only when the key is
created) and `log key describe` without `-i` prints every key, both with
`--json` as an option. Both exit with code 1 for a key that is not there or a
read that failed. A script that relied on exit code 0 for a missing realm has to
treat exit code 1 as "not found", or add `|| true`. `frodo conn describe` for a
host without a saved profile already ended with exit code 1 and is unchanged.

**`conn save` with `--sa-id` and `--sa-jwk-file` exits 1 and saves nothing when
the key cannot be used**: in 4.x `frodo conn save <host> --sa-id <id>
--sa-jwk-file <file>` printed an error when the key file could not be read or the
tenant refused the key, and then saved the profile anyway, with the service
account id (and the key, when it could be read) and exit code 0. In 5.x the
command ends with exit code 1 and does not save the profile, so a script cannot
mistake a profile without a working service account for a saved one. The same
holds with `--no-validate` when the key file cannot be read. A script that
relied on exit code 0 has to fix the key file, or save the profile without
`--sa-id` and `--sa-jwk-file` and add the service account afterwards.

**`feature install -i aiagent` refuses when the definitions of the feature are
in the tenant but differ from the original**: `frodo feature install` asked only
the registry whether the feature was installed. The registry reads
"uninstalled" also when the definitions of the feature are in the tenant but are
not the original (a trailing newline, a changed title), and installing then adds
them a second time
([frodo-cli#1332](https://github.com/rockcarver/frodo-cli/issues/1332)). For
`aiagent` the command now asks the diagnosis first and, when it finds such
definitions, refuses (with `-y` too): it prints what differs, names `frodo
feature validate -i aiagent` and `frodo feature validate -i aiagent --repair`,
sends nothing to the install endpoint and exits with code 1. A script that
installed `aiagent` on such a tenant repairs it first. A tenant without the
definitions, and every other feature, are installed as before.

**`feature validate -i aiagent` exits 1 when the AI agents feature does not work,
and prints a diagnosis**: in 4.x and in earlier 5.x versions `frodo feature
validate` printed `Valid` or `Invalid` and exited with code 0 whenever the check
ran. For the feature `aiagent` it now prints a diagnosis of the tenant first (the
registry, the definitions, the OAuth 2.0 provider of each realm, the AM gate, the
secret store mappings and the AI agents) and the validation after it, and exits
with code 1 when the diagnosis finds a functional problem, so that a pipeline can
use it as a health check. The sentence that says that failures of the form
"already present" mean that the configuration is in the tenant is printed on
stdout, after the failures, instead of on stderr. Cosmetic findings are warnings and exit with code 0. Other features
print what they printed before and exit with code 0, and `--json` prints the
diagnosis as JSON. A script that ran `validate -i aiagent` only to ask whether
the feature can be installed adds `|| true`, or reads the exit code as "the
feature is not healthy". The new option `--repair` fixes what the diagnosis
found repairable, after a backup (`--backup-dir`, required) and one
confirmation (`-y, --yes` skips it). A repair leaves every definition it had to
align aligned with the original, so that the registry reads the feature
installed; a customization (a changed title of a definition, an added mapping
property) is replaced, listed in the plan and kept in the backup, and
`--restore-customizations` puts it back after the repair (white space is never
put back); see
[a repair leaves the feature installed and puts customizations back only on request](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0052-a-repair-leaves-the-feature-installed-and-puts-customizations-back-only-on-request.md).

**`aiagent import -f` imports only the first agent of the file**: in 4.x
`frodo agent ai import -f <file>` (and `frodo aiagent import -f <file>` in 5.x
before this change) printed that it imported the first AI agent of the file but
imported every agent in it. It now imports only the first one, as its message
says. A script that relied on the old behaviour to load a whole file uses `-a`
(`import -a -f <file>`), which imports every agent of the file and is unchanged.

**`app import -f` and `role import -f` import only the first item of the file**:
`frodo app import -f <file>` and `frodo role import -f <file>` print that they
import the first application or the first internal role of the file, but the
library methods behind them imported every item in it. They now import only the
first one, as their messages say. A script that relied on the old behaviour to
load a whole file uses `-a` (`import -a -f <file>`), which imports every item of
the file and is unchanged.

**`config export` names a script type that cannot be read**: for each script
type, `frodo config export` (`-a` and `-A`) reads its engine configuration and
its context. When one of the two could not be read, the command printed a line
(`Unable to get engine configuration for script type '<id>': ...`), exported the
script type without that part and exited with code 0. The script type is now a
failed item: it is named in the summary of the failed items, it is not part of
the export, the other script types are exported, and the command exits with code
1. A script that accepts an incomplete export adds `--allow-failures`: the
failures are still printed and summarised, but do not set the exit code.

**Commands that run several operations now run them all and exit 1 if any
failed**: `frodo config-manager pull all` and `pull all-static` carried on after
a step failed, printed that step's error and exited with code 0, with no
summary. In 5.x they still run every step, then print one summary of the steps
that failed and exit with code 1:

```text
2 of 24 steps failed:
  - org-privileges
  - password-policy
```

A script or CI job that must keep going after a failed step adds
`--allow-failures`: the failures are still printed, as a warning, and the exit
code stays 0. A config file that exists but cannot be read is a failed step. A
config file that is not in the config folder given with `-C` is not:
`service-objects.json` is the one file that a step cannot do without, so its
step is skipped with a warning and the exit code is not affected, while the steps
of `authz-policies.json`, `oauth2-agents.json` and `saml.json` pull everything
when their file is not there (a file that is there still selects what is pulled).
A config folder that does not exist or is not a folder, usually a mistyped path,
is said once, and the warning names `service-objects` as skipped and the three
others as pulled in full. The step names in the summary are the names of
the `config-manager pull` commands, so you can run one of them to see its error
again. Other commands that run several operations follow in later releases; each
one that changes is added here, and the option is shown in its `-h`. So far
these have the option and the new exit code: `config-manager pull all`,
`config-manager pull all-static`, `esv secret delete -a`, `esv variable delete
-a`, `email template delete -a`, `authz policy delete -a`, `authz type delete
-a`, `authz set delete -a`, `script delete -a`, `idm endpoint
delete -a`, `theme delete -a`, `app delete -a`, `idm remote-proxy delete -a`, `log key delete`, `oauth client delete
-a`, `node delete -a`, `secretstore delete -a`, `secretstore mapping delete -a`,
`iga workflow delete -a`, `agent delete -a`, `agent ai delete -a`, `agent
gateway delete -a`, `agent java delete -a`, `agent web delete -a`, `saml delete
-a`, `service delete -a`, `journey delete -a`, `mapping delete -a`, `agent export -A`, `agent ai
export -A`, `agent gateway export -A`, `agent java export -A`, `agent web export
-A`, `config export`, `idm export`, `idm schema object export -A`, `idm
remote-proxy export -A`, `mapping export -A`, `journey export`, `script export`,
`theme export`, `node export`, `email template export`, `service export`, `realm
export -A`, `role export -A`, `saml export -A`, `saml cot export -A`, `idp
export -A`, `app export -A`, `oauth client export -A` and the bulk exports (`-a`
and `-A`) of `authz policy`, `authz set`, `authz type`, `esv secret`, `esv
variable`, `secretstore`, `server`, `iga workflow` and `admin federation`, and
the imports `agent import`, `agent ai import`, `agent gateway import`, `agent
java import`, `agent web import`, `config import`, `idm import`, `idm schema
object import -D`, `idm remote-proxy import`, `mapping import`, `journey
import`, `node import`, `script import`, `theme import`, `email template
import`, `service import`, `realm import`, `role import`, `saml import`, `saml
cot import`, `idp import`, `app import`, `oauth client import`, `authz policy
import`, `authz set import`, `authz type import`, `esv secret import`, `esv
variable import`, `secretstore import`, `server import`, `iga workflow import`,
`admin federation import`, `admin generate-rfc7523-authz-grant-artefacts`,
`admin grant-oauth2-client-admin-privileges`, `admin
revoke-oauth2-client-admin-privileges`, `admin
create-oauth2-client-with-admin-privileges`, `admin repair-org-model`, and
`config-manager pull` and `push` of `authentication`, `authz-policies`,
`journeys`, `oauth2-agents`, `org-privileges`, `password-policy`, `raw`, `saml`,
`scripts`, `secret-mappings`, `secrets`, `service-objects`, `themes`,
`custom-nodes`, `endpoints`, `iga-workflows`, `locales`, `schedules`,
`services`, `telemetry`, `connector-definitions`, `email-templates`,
`internal-roles`, `remote-proxies` and `variables`, and `config-manager pull
managed-objects`, `pull connector-mappings` and `push csp`, and `idm
remote-proxy setup` and `teardown`, `mapping rename -a`, `promote` (removed, see
below), `esv secret version prune`, `journey describe`, `journey prune` and `journey validate`. For
the deletes this means a
failed delete used to be printed and the command still exited 0 (`esv secret
delete -a`, `log key delete`), or the run ended at the first failure (`esv
variable delete -a`, `script delete -a` with a filter), and now every item is
tried and the exit code is 1 if any failed. The deletes of scripts, email
templates and themes end with a summary that names the failed items (the realms,
for themes), not with a count line (`Deleted 2 scripts, 1 failed.`).
`idm endpoint delete -a` on a tenant without custom endpoints exits 0, because
nothing to delete is not a failure; `script delete -a` says `No scripts found to
delete.` when nothing matches. `node delete -a`, `secretstore delete -a`, `secretstore mapping
delete -a` and `iga workflow delete -a` already exited 1 but ended with "Deleted
..." after failures; they now say that some could not be deleted and name them.
The agent deletes already exited 1 after a failed delete, with one combined
error; they now delete every agent they can, print one summary that names the
agents that failed, and say `No agents found to delete.` and exit 0 when there
are none. Listing the agents fails the command whatever `--allow-failures` says;
since frodo-lib 5.0.0-26 `agent delete -a`, like `agent list` and `agent
export`, also fails when an agent type cannot be listed for any reason other
than HTTP 501 (not implemented), where it used to skip that type without a word.
`mapping delete -a` (with or without `-c` and `-t`) stopped at the first mapping
that could not be deleted and exited 1; it now deletes every mapping it can,
prints one summary that names the mappings that failed, and still exits 1. It
says `No mappings found to delete.` and exits 0 when there are none. Reading the
mappings fails the command whatever `--allow-failures` says.
The bulk exports of these commands now export every item they can, print one
summary that names the items that could not be exported or written, and exit 1
(or 0 with `--allow-failures`). `esv secret export -A`, `esv variable export
-A`, `server export -A` and `admin federation export -A` used to stop at the
first item that failed and left the later ones unexported; `authz policy export
-A`, `authz set export -A` and `authz type export -A` already exported the other
items but ended with one combined error; `secretstore export` and `iga workflow
export` already printed the error of each failed item and exited 1 but ended
without a summary. `esv variable export -a` now says why it failed, where it used
to exit 1 without a reason. A secret store or a workflow whose file cannot be
written is named in the summary too. Exporting everything to one file (`-a`) of
`authz policy`, `authz set`, `authz type`, `esv secret`, `esv variable`,
`server` and `admin federation` reads everything in one library call: if it
fails, no file is written and the command fails whatever `--allow-failures`
says.
`oauth client delete -a` did not delete anything; it now deletes all OAuth2
clients, after asking for confirmation (add `--yes` in a script, cli record
0037). `journey delete -a` printed "Deleted N journeys" with N counting the
journeys it could not delete, and `journey delete -i` exited 0 after one failed;
a journey that could not be deleted (or, with `--deep`, whose nodes could not be
deleted) is now named in the summary and the exit code is 1. The agent exports
to separate files (`agent export -A`, `agent ai|gateway|java|web export -A`)
stopped at the first agent that could not be exported, and before frodo-lib
5.0.0-26 a file that could not be saved was only printed and the command exited
0; they now export every agent they can, print one summary that names the agents
that failed (including a file that could not be saved), and exit 1. Reading the
agents fails the command whatever `--allow-failures` says. `-a` and `-i` export
one thing and are unchanged: a failure is printed and the exit code is 1.
`config export` and `idm export` already exported every object the library could
read, printed the error of each one it could not and exited 1, with `-a` as well as `-A`; they
now also print one summary that names those objects (and, with `-a`, the file if
it could not be written). `config export -A` used to stop at the first kind of
configuration whose files could not be written, and `idm schema object export
-A`, `idm remote-proxy export -A` and `mapping export -A` used to stop at the
first object whose file could not be written, leaving the later ones, and the
file that lists them, unwritten and printing a single error; they now write every
object they can, name the ones that failed in the summary and exit 1.
`journey export -A`
printed "Error saving <journey> to <file>" for a journey whose file could not
be written and exited 0; the journey is now named in the summary and the exit
code is 1. The journeys and scripts that the library cannot export (`journey
export -a` and `-A`, `script export -a` and `-A`) were printed one by one and
now appear in the summary too. `theme export -A`, `node export -A`, `email
template export -A` and `service export -A` stopped at the first theme, custom
node, email template or service whose file could not be written and exited 1;
they now export every one they can and name the ones that failed. `script
export -A` already tried every script and ended with one combined error; it now
prints the summary. `script export -x`, `theme export -x` and `node export -x`
printed the error of extracting the code or HTML into separate files and went on
to write an export that refers to files that are not there, and exited 0; the
script, theme or custom node is now a failure (exit code 1 for a single export,
named in the summary for `-A`). Reading what there is to export fails the
command whatever `--allow-failures` says. The `-a` forms of `theme export`,
`node export`, `email template export` and `service export` read everything and
write one file as one operation, so they fail as a whole.
The exports to
separate files (`-A`) of realms, roles, SAML providers, circles of trust,
identity providers, applications and OAuth2 clients now export every item they
can and print one summary that names the ones that could not be exported or
saved. `realm export -A` and `role export -A` printed the error of a file that
could not be saved and went on to exit 0; they now exit 1. `saml export -A`,
`saml cot export -A`, `idp export -A`, `app export -A` and `oauth client export
-A` already exported the other items and exited 1 with one combined error,
which is now the summary. Reading the items fails the command whatever
`--allow-failures` says. `-a` writes everything to one file and is one
operation: when the library cannot export an item it reports it in one error
and no file is written, so the command exits 1 and `--allow-failures` does not
change that.
The agent imports (`agent import`, `agent ai|gateway|java|web import`) with `-A`
printed the error of every agent file that failed to import and exited 0,
because the loop over the files never saw the failure; with `-a` they already
exited 1 with one combined error. They now import every agent they can, print
one summary that names the agents that could not be imported (and the files that
are not valid JSON), and exit 1. A file named with `-f`, or a working directory,
that cannot be read fails the command whatever `--allow-failures` says. `agent
gateway|java|web import -A` took every `*.agent.json` file whatever the type of
the agents in it and printed an error for each agent of another type; they now
import the agents of their own type and skip the others. A failed login exited 0
in the agent imports (frodo-cli#1094); it exits 1 now.
`config import`, `idm import`, `idm schema object import -D` (it imports the
same directory as `idm import -A`) and `mapping import` already tried every
part, entity or mapping, printed each error and exited 1, but named nothing at
the end; they now print one summary that names what could not be imported, and
`idm import` ends its progress line with the failure instead of "Imported config
entities". `idm import -A`, `mapping import -A` and `idm remote-proxy import -A`
stopped at the first file that could not be parsed; that file is now named in
the summary and the other files are still imported. `idm remote-proxy import`
keeps the check of every proxy before the first one is sent: if the library
refuses any proxy, nothing is imported, the refused proxies are named, the
others are listed as not attempted, and `--allow-failures` does not apply; once
the check is passed, a proxy that cannot be sent is named in the summary and the
others are imported. `idm remote-proxy import -A` in a directory without remote
proxy files now says so as a warning and exits 0, where it exited 1. A file or
directory that the command line names must exist and parse: otherwise the
command fails whatever `--allow-failures` says. After a failed login `config
import`, `idm import`, `idm schema object import` and `mapping import` now end
with the login error and exit code 1; they used to print "Unrecognized
combination of options" or the help of the command after it.
The imports `journey import`, `node import`, `script import`,
`theme import`, `email template import` and `service import` now import every object or file
they can, name the ones that failed in one summary and exit 1 (with `-A`, and
with `-a` or `-f` when one file holds several objects). `theme import -A` and
`service import -A` printed the error of a file that could not be imported and
exited 0, `script import -A` and `node import -A` did so for a file they could
not parse, and `email template import -A` neither counted a file that failed
validation nor went on after a file it could not parse; all of these are failed
files now. `journey import -A` imported nothing when one file could not be
parsed. A file that the command line names and that cannot be read fails the
command whatever `--allow-failures` says, and so does a batch that the library
rejects as a whole: `journey import` validates all journeys first and rejects
the batch if one is invalid or a dependency is missing. `theme import -a`
imports the themes of a file in one library call and is one operation. `node
import -i`, `service import -i` and `service import -f` exited 0 when the file
did not hold what was asked for; they exit 1. `journey import -A` in a directory
without journey files says so and exits 0; it exited 1. A failed login shows the
error of the login and exits 1, instead of printing "Unrecognized combination of
options or no options" and the help.
The imports of realms, roles, SAML providers, circles of trust, identity
providers, applications and OAuth2 clients (`realm import`, `role import`, `saml
import`, `saml cot import`, `idp import`, `app import` and `oauth client
import`) with `-a` or `-A` now try every item and every file, print one summary
that names the items and files that could not be imported, and exit 1 unless
`--allow-failures` was given. A file named with `-f` that cannot be read or
parsed still fails the command whatever the flag says, and so does a failed
login. `realm import -A` printed the error of each realm it could not import and
exited 0, and a failed login in `realm import` exited 0; both now exit 1. `saml
cot import -A` printed the error of each file it could not import and exited 0;
it now exits 1. `saml import`, `idp import`, `app import` and `oauth client
import` already tried every item and exited 1 with one combined error, which is
now the summary. `role import -A` in a directory without role files printed an
error and exited 1; there is nothing to import then, so it now warns and
succeeds. After a failed login these commands used to print "Unrecognized
combination of options or no options..." and the usage; they now print the login
error only. The library does not say which circle of trust failed, so a file of
circles of trust that fails is named as one failure.
The bulk imports (`-a` and `-A`) of `authz policy`, `authz set`, `authz type`,
`esv secret`, `esv variable`, `secretstore`, `server`, `iga workflow` and `admin
federation` already tried every item and printed the error of each one they
could not import, but said nothing about how many failed or which (the policies,
policy sets, resource types, secrets, variables, servers and providers ended
with one combined error per file); they now also print one summary that names
the failed items. With `-A` a file that cannot be parsed is a failed item and
the next file is imported anyway; `server import -A` used to read all files
first and import nothing when one could not be parsed. `iga workflow import -A`
ignored a file that could not be imported at all and could exit 0; it exits 1
now. `secretstore import -i` printed "Successfully imported" after the error of
a failed secret store; it now says the import failed. `secretstore import -f`
without `-i`, `-a` or `-A` imported every secret store of the file instead of
the first one; it imports the first one. `esv secret import`, `esv variable
import`, `secretstore import`, `server import` and `admin federation import`
printed "Unrecognized combination of options or no options..." and the help
after a failed login; they now report the failed login and exit 1. A file that
cannot be read or parsed with `-a`, and a directory that cannot be listed with
`-A`, fail the command whatever `--allow-failures` says.
`config-manager pull` and `push` of `authentication`, `authz-policies`,
`journeys`, `oauth2-agents` and `org-privileges` stopped at the first realm,
policy set, agent or journey that failed, and left the later ones undone. They
now do every one they can, name the ones that failed in one summary (a realm for
`authentication`, a policy set, an agent, a journey, and for `org-privileges`
the privilege assignments or the configuration of a realm) and exit 1, or 0 with
`--allow-failures`. `push org-privileges` ignored the privilege assignments
(an import that failed still exited 0) and failed at the first realm of the
tenant that had no file; a realm without a file has nothing to import now, a
folder without `privilegeAssignments.json` warns, and a missing `org-privileges`
folder, or a file named with `-n` that is not there, is said plainly and exits 1.
`pull org-privileges` with a realm exported nothing for the realm when the
privilege assignments failed; it tries both. `push journeys` fails a journey
alone when the library finds it invalid, or finds that it needs a journey that
is neither on the tenant nor in the files that are pushed, and so does every
journey that needs the one that failed: the other journeys are imported, and the
summary names the ones that failed. The library rejects the batch of a realm
only when it cannot list the journeys that are installed: that realm fails, and
the other realms are imported. `pull journeys -n` exits 1
and says so when no realm has the journey (it exited 0 and exported nothing).
`push oauth2-agents` skips the root realm on Identity Cloud, as the other kinds
do (frodo-cli#1097). Listing the realms, reading the config file given with
`-f`, and a missing `realms` folder fail the command whatever `--allow-failures`
says.
`config-manager pull` and `push` for `password-policy`, `raw`, `saml`, `scripts`
and `secret-mappings` stopped at the first realm, script, secret mapping, SAML
provider, circle of trust or raw config that failed and exited 1 with one error.
They now do every one they can, print one summary that names the ones that
failed, and exit 1 unless `--allow-failures` was given. `push saml` handed all
providers of a realm to the library in one call, which could not say which one
failed; it now imports them one by one, in the same order. A script without a
name, a script whose content file is missing and a file that is not JSON (or,
for `push password-policy`, is not a password policy) used to stop the whole
command; each is one failed item now. What the command line names must exist,
and when it does not the command says so in plain words and fails whatever
`--allow-failures` says: the file of `pull raw --config-file` (without one or
`--path` the command failed with `The "path" argument must be of type string`,
and now says that one of them is needed; `pull saml` needs no file any more, see
above), the `raw`
folder of `push raw` and the `realms` folder of `push password-policy`, `push
scripts` and `push saml` (the file-system error is gone), a realm given as an
argument whose password policy, script config, SAML config or secret-mappings
folder is missing, a name that is
in no file or not in the tenant (`push scripts -n` printed a warning and exited
0; `push saml -n`, `pull secret-mappings -n` and `push secret-mappings -n`
printed nothing and exited 0), and a `push raw -p` that matches no file (it imported
nothing and exited 0; the path is that of the config in the tenant, for example
`/openidm/config/cluster`, not a file-system path). A realm folder that holds no
password policy or script config is only skipped, with a warning that names the
file or folder (`push password-policy` used to fail), and a realm of the tenant
that has no secret-mappings folder has nothing to push. A realm in the file of
`pull saml` without `samlProviders` or without `circlesOfTrust` is no longer an
error. `push raw --stdin` is one configuration and fails whatever
`--allow-failures` says. `config-manager pull all` runs these pull commands as
steps: a failed item is named in the summary of its command, and the step in the
summary of the steps.
`config-manager pull` and `push` of `secrets`, `service-objects`, `themes`,
`custom-nodes` and `endpoints` now treat every secret, service object, custom
node and endpoint as its own operation (every realm, for themes), and print one
summary that names the ones that failed. They used to stop at the first one
that failed and print its error; `push secrets` printed the error of a secret
file it could not import and exited 0. They now exit 1 after a failure, or 0
with `--allow-failures`. In `config-manager pull all` a step of these kinds that
fails prints its own summary before the summary of the steps. What the command
line names must be there, whatever `--allow-failures` says: the file of `pull
service-objects -f`, a secret, custom node or endpoint named with `-n`, and the
folder a push reads (`esvs/secrets`, `service-objects`, `realms`,
`custom-nodes/nodes`, `endpoints`). The command now says what is missing in
plain words and exits 1; `push service-objects`, `push themes`, `push
custom-nodes` and `push endpoints` printed a raw file-system error.
`pull endpoints -n` and `push endpoints -n` with a name that does not exist
exported or imported nothing and exited 0; they exit 1. `push themes` for all
realms skips a realm without a `themes` folder with a warning, where it failed
with a raw file-system error, and `push secrets` with nothing to push in
`esvs/secrets` warns and exits 0, where it exited 1.
`config-manager pull` and `push` of `iga-workflows`, `locales`, `schedules`,
`services` and `telemetry` now try every workflow, locale, schedule, service
or exporter they can, name the ones that failed in one summary and exit 1
unless `--allow-failures` was given. They used to stop at the first item that
failed and leave the later ones unexported or unimported; `push locales` and
`push schedules` asked the library to import all entities in one call, which
gives up at the first entity it cannot save, and `push telemetry` did the same
with its exporters, so it now imports them one at a time. The library reads and
imports the services of a realm in one call: `pull services` and `push
services` name the services in its error, with the realm (`alpha/Foo`), and
carry on with the other realms, but a service that cannot be read keeps the
other services of its realm from being exported. A file of a push that cannot
be read or parsed is a failed item and no longer ends the command. Following
decision record 0041, naming an item that is not there (`-n`) fails with a
plain message where `pull locales`, `pull schedules`, `pull services`, `pull
telemetry`, `push locales`, `push schedules` and `push services` used to
succeed without doing anything; a folder to push from that is missing (`push
iga-workflows`, `push locales`, `push schedules`, `push telemetry`) is named in
the message instead of a file-system error; and exporting or importing nothing,
when no item was named, succeeds with a message (`push iga-workflows` and `push
telemetry` used to exit 1). Inside `pull all`, the `locales`, `schedules` and
`services` steps print their own summary of the items before the step appears
in the summary of the steps.
The config-manager `pull` and `push` commands for connector definitions, email
templates, internal roles, remote proxies and variables, `pull managed-objects`,
`pull connector-mappings` and `push csp` now try every item, name the ones that
failed in one summary and exit 1 unless `--allow-failures` was given. They
stopped at the first item that failed, so the items after it were not written or
imported, and a `push` that could not read one file imported nothing. A failure
to read the tenant, a file named with `-n` that cannot be read, a named item
that does not exist and a missing source folder fail the command whatever the
flag says. Some exit codes changed (decision record 0041): `pull managed-objects
-n <name>` for an object the tenant does not have, and `push internal-roles -n
<name>` and `push email-templates -n <name>` for an item that no file holds,
succeeded without a word and now say so and exit 1; `push
connector-definitions`, `push internal-roles` and `push email-templates` from an
empty folder succeeded without a word and now say that they found no files and
exit 1, as `push variables` and `push remote-proxies` always did. A missing
source folder is now said plainly (`No internal roles folder found: <path> does
not exist.`) instead of with a file system error. A pull of a kind that the
tenant has none of succeeds and says so (`No email templates found to export.`).
In `config-manager pull all` an item that cannot be written fails its step, as
before, and the step is named in the summary of steps.
The five `admin` commands that change an oauth2 client or the org model used to
stop at the first failed step, or ignore the failure and exit 0; they now run
every step they can, print one summary that names the steps that failed, and
exit 1 unless `--allow-failures` was given. `admin
grant-oauth2-client-admin-privileges` makes the static user mapping only when
the client was updated, and a client that cannot be updated fails the command
whatever the flag says; `admin revoke-oauth2-client-admin-privileges` removes
the static user mapping even when the client could not be updated (and named the
client "undefined" in its first message with `-i`). `admin
create-oauth2-client-with-admin-privileges` prints the client id and secret as
soon as the client exists, also when a later step failed; it printed nothing
then, and a generated secret was lost. With `--llt` a static user mapping that
cannot be made also fails the command whatever the flag says, because the token
would have no admin rights. A secret for the token that cannot be created is now
an error (it printed an empty secret name), `--no-llt-esv` prints the token (it
printed "undefined"), and the access token lifetime of the client is reset also
when the token could not be issued. `admin
repair-org-model` checked the organization model only when the user model needed
no repair, and exited 0 after a model it could not repair; it checks both and
exits 1. `admin generate-rfc7523-authz-grant-artefacts` saves the JWK and the
JWKS independently of each other and no longer names a JWKS file that was not
written.
`idm remote-proxy setup` is one chain of steps (the client and its static user
mapping on the receiving tenant, the ESV secret and variable and the remote
proxy on this one, the apply of the ESV changes, the test through the proxy),
and each step needs the ones before it. A failed step now ends the run with a
summary that names it and lists the steps that were not attempted, and exits 1
whatever `--allow-failures` says; only the last step, the test through the
proxy, can be allowed to fail. `idm remote-proxy teardown` removes the static
user mapping, the OAuth2 client and the remote proxy in that order and stops at
the first one that fails, so that the access is cut before the proxy that points
at it is gone; the ESV variable and the ESV secret do not depend on each other,
so both are tried, and `--allow-failures` applies to those two. `mapping rename
-a` ended at the first mapping it could not rename and left the ones after it in
the old naming scheme; it now renames every mapping it can and names the others
in one summary. A mapping that is in the new naming scheme already is found from
the list of the mappings, not from a failed read, so a read that fails is a
failed mapping instead of "already renamed". `promote` (removed, see below)
wrote the outcome of every file it imported or deleted to the log only and exited 0 when some could
not be; it now counts every file as one operation, prints one summary that names
the files that failed (and the orphaned nodes that could not be pruned), and
exits 1 unless `--allow-failures` was given. Without `-M` and `-e` it printed
nothing, and after a failed login only the error of the login, and exited 0
either way; it now says what is missing and exits 1, and exits 1 after a failed
login. `esv secret version prune` and `journey describe` already tried every
version and every journey and exited 1; they now also print one summary that
names the failed versions and journeys. `esv secret version prune -a` checks
every secret first: one that cannot be checked is listed as not checked and does
not stop the others. The versions of the secrets that could be checked are still
pruned (after the question, or with `-y`), and one summary at the end names the
secrets that could not be checked together with any version that could not be
deleted. The command then exits 1, or 0 with `--allow-failures`; `--dry-run`
shows the same plan and ends the same way. `journey describe` now exits 1
after a failed login, as the other commands do. `journey prune` printed the
error of each orphaned node it could not delete and exited 0; it now exits 1 and
names the nodes. `journey validate` counts every journey as one operation: a
journey with an error (or with a warning, with `--strict`) is a failed journey
and is named in one summary, and a journey that cannot be validated (it is not
in the file, or it cannot be exported) no longer hides the findings of the
others. See
[a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).

**`journey validate` prints each journey as it is checked, shows its progress
and sums up** ([frodo-cli#1378](https://github.com/rockcarver/frodo-cli/issues/1378)):
a run over a whole realm shows output while it works. What a script that reads
the output meets:

- The findings of a journey are printed as soon as that journey has been
  checked, not all at the end of the run. The heading of a journey
  (`<counts> in journey <id>`) and the shape of the line of each finding
  (`  [CODE] message`) are unchanged, and the journeys come in the same order.
- The line of a finding names a node as the Journey Editor shows it,
  `"Check Age" (Scripted Decision)`, instead of its UUID. Where two nodes of a
  journey have the same name and type, or a node has no name, the line adds the
  first 8 characters of its id in parentheses (`(Scripted Decision, id 295a70ba)`);
  with `--verbose` every node the line names gets its whole id, written
  `id <uuid>` and no longer in quotes. The code in brackets, the heading and the exit codes are
  unchanged; a script that matched a UUID in a finding line must use
  `--verbose`. An entry node or the target of a connection that does not exist,
  the Page Nodes listed by `INNER_NODE_REFERENCED_BY_MULTIPLE_PAGES` and the two
  codes about an id (`NODE_ID_MISMATCH`, `NODE_ID_COLLISION`) keep their UUIDs as
  before.
- At a terminal (stderr is the terminal, whatever stdout is) a progress bar on
  stderr shows the journeys done out of all and the journey being checked. A
  pipe or a file never gets the bar.
- A run that has findings ends with a summary, `Checked 21 journeys, 3 with
  findings: 1 error and 4 warnings.`, and one line for each finding code
  (`  UNREACHABLE_NODE: 3 warnings`, the codes that have an error first, then the
  code with the most findings). When some journeys could not be validated it
  says `Checked 20 of 21 journeys`. The summary comes after the last finding,
  then the hints, then the summary of the failed journeys, so a script that
  takes every line after a heading to be a finding must stop at the line that
  starts with `Checked`. A clean run prints `No journey validation findings.` as
  before.
- Journeys with `UNREACHABLE_NODE` get a hint of their own, once per run.
- With `--strict`, the note `(strict mode treats warnings as errors)` is written
  on every journey that has warnings only. It used to be written only when no
  journey of the run had an error.
- The error of a journey that cannot be validated is printed where that
  journey stands in the run, as a block of its own: the line `Error validating
  <realm> realm journeys` that came before it is gone and the lines under it are
  indented one level less. These blocks used to come first, before every
  finding.
- The exit codes do not change: 1 for an error, for a warning with `--strict`
  and for a journey that cannot be validated, and 0 with `--allow-failures`.

**`config-manager` can keep an application and everything it owns in one
folder (experimental)**: `config-manager pull applications` writes one folder per
application, `realms/<realm>/applications/<name>/`, with the application
(`application.json`) and the objects it owns (the OAuth2 client, the SAML
providers, the connector and its mappings); `push applications` and `delete
applications` read and remove the same set. A tree records the layout it uses in
`frodo-config-manager.json` at its root. In a tree whose marker says
`"applications": "folders"`, `pull oauth2-agents`, `pull saml`, `pull
connector-definitions` and `pull connector-mappings` no longer write an object
that an application owns: they say which application owns it and skip it, and so
do they for an entry of `oauth2-agents.json` or `saml.json` that names one (those
files are inputs of yours and are never edited). A tree without the marker keeps
every object at the path of its own kind, exactly as before, and nothing switches
it silently: `pull applications` refuses there and names the migration command,
and the `applications` step of `pull all` is skipped with a warning. A new tree
(none of `realm-config/agents`, `realm-config/saml`, `sync/connectors` and
`sync/mappings` exists yet) gets the layout that `frodo settings
config-manager-layout` shows, `folders` unless you chose `--kind-paths`; the
setting is read for a new tree only.
To move an existing tree, run `frodo config-manager migrate applications`, and
look first with `-d` (`--dry-run`), which lists the folders it would write, the
files it would remove and the entries of your config files that name owned
objects, and changes nothing. The command reads the tenant, because only the
tenant knows which objects belong to an application. It writes each application
as `pull applications` does, removes the files of the OAuth2 clients, SAML
providers, connectors and mappings that applications own from the paths of their
own kinds (never a script or a circle of trust, and never a file that holds
anything else), and writes `frodo-config-manager.json` last, only if every
operation succeeded and no realm was given. An application that cannot be written
keeps its files where they are, the command exits 1 (unless `--allow-failures`)
and can be run again; the tree keeps the old layout until it succeeds. It does
not ask a question: the tree is a working copy, so review the result with `git
diff`. Run on a tree that is marked already, it does nothing. A script or a
pipeline that reads an OAuth2 client, a SAML provider, a connector or a mapping
of an application from its old path has to read it from the application folder
after the migration; one that never migrates is not affected. See
[config-manager keeps everything an application owns in one folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md).

**`config-manager pull oauth2-agents` and `push oauth2-agents` leave CIMD
profiles, trusted JWT issuers and software publishers to their own kinds
(experimental)**:
`config-manager pull oauth-cimd-profiles`, `push oauth-cimd-profiles` and `delete
oauth-cimd-profiles` work with the CIMD profiles of a tenant (the agent type
`CIMDProfile`: the allow-list of client ID URL patterns for OAuth 2.0 clients
that identify themselves with a Client ID Metadata Document),
`pull oauth-issuers`, `push oauth-issuers` and `delete oauth-issuers` work with
the OAuth2 trusted JWT issuers (the agent type `TrustedJwtIssuer`), and
`pull oauth-software-publishers`, `push oauth-software-publishers` and `delete
oauth-software-publishers` work with the OAuth2 software publishers (the agent
type `SoftwarePublisher`: the publishers whose signed software statements an
OAuth 2.0 provider accepts when a client registers itself). `pull all` includes
all three. They write the files where `oauth2-agents` wrote them
(`realms/<realm>/realm-config/agents/CIMDProfile/<name>.json`,
`realms/<realm>/realm-config/agents/TrustedJwtIssuer/<name>.json` and
`realms/<realm>/realm-config/agents/SoftwarePublisher/<name>.json`), so an
existing tree is still valid; the files are written in the plain shape that the
next entry describes. To give each object one writer, `pull oauth2-agents` and `push oauth2-agents` no longer
handle these three types: an entry of type `CIMDProfile`, `TrustedJwtIssuer` or
`SoftwarePublisher` in `oauth2-agents.json`, and the folder `CIMDProfile`,
`TrustedJwtIssuer` or `SoftwarePublisher` of a tree, are skipped with one
warning per realm and type
that names the new command. Your config files are inputs and are never edited,
nothing in the skipped folder is read or changed, and the exit code does not
change: a pipeline that pushed profiles, issuers or publishers with `push
oauth2-agents` keeps exiting 0 and no longer pushes them, so it adds `push
oauth-cimd-profiles`, `push oauth-issuers` or `push oauth-software-publishers`.
The `overrides` of such an entry are not applied by `pull oauth2-agents` any
more; move them to the overrides file of `pull oauth-cimd-profiles`, `pull
oauth-issuers` or `pull oauth-software-publishers` (`--config-file`, for example
`oauth-issuers.json`), where the entries of a realm are a list without the type
level: `"alpha": [ { "id": "zion-issuer", "overrides": { ... } } ]`. The
overrides are merged into the file as it is written, so a value is given as it
is in the file: `"cimdClientIdUrlPatterns": ["https://${HOST}/*"]`. In a tree
that uses one folder per application, a realm that has only entries of these
three types in `oauth2-agents.json` no longer makes the command read the
applications of the realm. See
[config-manager keeps everything an application owns in one folder](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md)
for the rule that an object has one writer in a tree.

**Agent files are written without the `{ inherited, value }` wrapper
(experimental)**: `config-manager pull oauth2-agents` (every agent type it
handles, OAuth2 clients included), `pull oauth-cimd-profiles`,
`pull oauth-issuers`, `pull oauth-software-publishers` and the OAuth2 client file
of `pull applications` (`oauth2-client.json` in the application folder) write
each file with the plain value of every property that is set on the object, and
nothing for a property that is unset, inherited from an agent group or a default,
or `null`. Before, they wrote what AM answers a read of one object with: every
property as `{ "inherited": false, "value": ... }`, and `{ "inherited": false }`
for one that is not set. The files get about 60 percent shorter (the committed
examples go from 4331 to 1748 lines), and a version-control diff shows what is
set on the object and no longer what a group or a default changes. The first
`pull` over a tree that was written before this change shows that difference
once, in every agent file. A `push` is not changed and accepts both shapes, so an
older tree still pushes as it is. An overrides file written for the wrapped
files (a value given as `{ "value": ... }` or as `{ "inherited": false, "value":
... }`) still works: an override in that form is read as its value. A group
whose members are all left out stays in the file as an empty object. The CIMD
profile pull makes one request for a realm and none per profile, because the
list answer, with its `null` for what is not set, gives the same file. See
[a config-manager object has one writer and agent files are written in the plain shape](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0054-a-config-manager-object-has-one-writer-and-agent-files-are-written-in-the-plain-shape.md).

**A pull no longer writes a key set that holds a private or secret key
(experimental)**: `config-manager pull oauth2-agents` (remote consent agents and
OAuth2 clients, whose key set is the `jwkSet` of the agent and the one in its
signing and encryption settings), `pull oauth-issuers` and `pull
oauth-software-publishers` replace a `jwkSet` that holds a private or a symmetric
key (a member `d`, `p`, `q`, `dp`, `dq`, `qi`, `oth` or `k`) with the placeholder
`${<ID>_JWKSET}`, the id of the object in upper case, and say so in one warning
that never prints the key. Before, the key was written to the file with a warning.
A key set with public keys only is written as before. A `push` of such a file
fills the placeholder from the variable (`-E`, `--env-file` or the environment of
the process), which holds the key set as JSON text; without the variable that file
fails and names it, and nothing is sent for it. A script that relied on the key in
the file now sets the variable instead. See
[a pull never writes private or secret key material into an agent file](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md).

**The OAuth2 client of an application no longer holds a private key set
(experimental)**: `config-manager pull applications` (and `migrate applications`,
which pulls the application again) replace the `jwkSet` in the signing and
encryption settings of the OAuth2 client in `oauth2-client.json`, when it holds a
private or a symmetric key, with the placeholder `${APP_<NAME>_JWKSET}`: the
name of the application in upper case, every run of other characters as one
underscore, the way `APP_<NAME>_CLIENT_SECRET` is named. One warning says so and
never prints the key. A key set with public keys only is written as before. A
`push applications` fills the placeholder from the variable (`-E`, `--env-file`
or the environment of the process), which holds the key set as JSON text; an
application whose variable is not set is not imported, and the push names the
variable. Before, the key was written to the file. See
[a pull never writes private or secret key material into an agent file](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md).

**Header overrides are stored encrypted**: a connection profile kept the values
of `--authentication-header-overrides` and `--configuration-header-overrides`
in `Connections.json` in the clear. Now both maps are encrypted with the master
key, like the password. A profile saved with plain maps by an earlier version is
read as it is and is not rewritten by reading it; the next save of that profile
(any `conn save` or `conn set` for it) encrypts them. In the other direction, an
earlier version reads only the profile fields it knows, so it does not see the
encrypted maps: it sends no override headers, and a gateway that needs them
refuses the request. For such a run set `FRODO_AUTHENTICATION_HEADER_OVERRIDES`
and `FRODO_CONFIGURATION_HEADER_OVERRIDES`, or use the newer version.

**Trusted JWT issuers and CIMD profiles are not agents of the generic agent
commands any more**: `frodo agent list`, `agent describe`, `agent export` and
`agent delete` leave out the agent types `TrustedJwtIssuer` and `CIMDProfile`,
as they always left out `OAuth2Client`; each of these types is handled only by
its own commands. Until now the generic commands listed, exported and deleted
them together with the other agents. Now `agent list` does not show them, `agent
describe -i <id>`, `agent export -i` and `agent delete -i` answer that the agent
is not found (the last two exit with code 1), `agent export -a` and `-A` do not
write them, and `agent delete -a` does not delete them. That last change matters
most for trusted JWT issuers: a JWT signed by an issuer is accepted as a grant,
so "delete all agents" no longer removes them. Use `frodo
oauth issuer list|describe|export|import|delete` for trusted JWT issuers and
`frodo oauth cimd list|describe|export|import|delete` for CIMD profiles. A
script that relied on `agent export -A` or `agent delete -a` to include them
adds `frodo oauth issuer export -A` (files `<id>.oauth2.issuer.json`) or `frodo
oauth issuer delete -a --yes`, and `frodo oauth cimd export -A` (files
`<id>.oauth2.cimd.json`) or `frodo oauth cimd delete -a --yes`. Files that an
earlier `agent export` wrote with such objects in them (`<id>.agent.json`) still
import with `frodo agent import`. `frodo oauth issuer import -f` reads them
too; `frodo oauth cimd import` does not: it says so and names `frodo agent
import`.

**`frodo config export` writes each trusted JWT issuer once, and CIMD profiles
under a key of their own**: a full export used to write every trusted JWT issuer
twice, under `agent` and under `trustedJwtIssuer` (with `-A`:
`realm/root-<realm>/agent/<id>.agent.json` and
`realm/root-<realm>/trustedJwtIssuer/<id>.trustedJwtIssuer.json`), and on a
deployment that offers the agent type every CIMD profile under `agent`. Now an
issuer is only in `trustedJwtIssuer`, and a CIMD profile is in its own section
`cimdProfile` (with `-A`: `realm/root-<realm>/cimdProfile/<id>.cimdProfile.json`).
The `cimdProfile` key is left out for a realm that has no profile or whose
deployment does not offer the type, so the export of such a realm is unchanged.
A script, or a tree under version control, that reads issuers or profiles from
`agent` reads them from `trustedJwtIssuer` and `cimdProfile` instead; the
`agent/<id>.agent.json` files of issuers that an old tree still holds can be
deleted. `config import` reads both layouts and writes each issuer and each
profile once. A profile that the target deployment cannot hold is skipped with
a message (`Skipped 1 CIMD profile: the alpha realm of this deployment does not
offer CIMD profiles.`) and does not fail the import.

**`frodo promote` (removed, see below) does not carry trusted JWT issuers or CIMD profiles**: a full
export keeps them in `trustedJwtIssuer/` and `cimdProfile/`, which `frodo
promote` does not read, so a change to either is not applied. A tree exported
before 5.0.0-38 also holds issuers under `agent/`; where a comparison counts such
a file as deleted, `promote` deletes it as an agent, which ends with an "agent
not found" error and exit code 1 (export the tree again). Use `frodo oauth
issuer` and `frodo oauth cimd`, or the config-manager commands, for these
objects.

**`frodo idm import` refuses a file without the `idm` wrapper, and `idm export`
and `idm import` take `--raw`**: since 3.0 `idm export` writes every
configuration object inside an `idm` wrapper (`{ "idm": { "sync": { ... } } }`)
and `idm import` reads that format. A file that holds the object as IDM serves
it (what 2.x exported as `sync.json`, or a file of the `conf` directory of IDM)
made `idm import -i <id>`, `-f`, `-a -f` and `-A` fail with "Cannot convert
undefined or null to object", and `idm import -i sync` and `-i managed` read it
as a configuration object without mappings or without managed objects and wrote
that to the tenant, with exit code 0 (frodo-cli#476). They now name the file,
say that it has no `idm` wrapper and that `--raw` imports it, write nothing and
exit 1; with `-A` the other files are still imported and the command exits 1.
`idm import -i sync` or `-i managed` with a wrapped file that holds no such
object fails the same way instead of importing an empty one. New: `idm export
-i <id> --raw` writes the object as IDM serves it, without the wrapper, without
metadata and with the scripts inline, to `<id>.json` (`provisioner.openicf/xyz`
becomes `provisioner.openicf-xyz.json`, as in the `conf` directory of IDM), and
`idm import --raw` imports such a file: `-i <id>` names the object (with no `-f`
the file is `<id>.json`), or `-f` alone names it by the `_id` in the file. A file
whose `_id` is another object than the one `-i` names, and a file that has the
wrapper, are refused. `--raw` works for one object at a time and cannot be used
with `-a`, `-A` or `-e`.

**Three options that did nothing are removed**: each of them was declared and
never read, so a command line that passed one was accepted and did what it would
have done without it
([frodo-cli#1217](https://github.com/rockcarver/frodo-cli/issues/1217)). A
command line that passes one is now rejected as an unknown option, with exit
code 1, before the command connects. Drop the option from the script:

| Removed option                                  | Why dropping it changes nothing                                                                                                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-l, --long` of `frodo esv secret version list` | The table already shows every field the server returns for a version (version, status, loaded, created).                                                                                             |
| `--no-deep` of `frodo esv variable delete`      | The command has no deep delete: it deleted the same with or without the option.                                                                                                                      |
| `--no-deep` of `frodo oauth client delete`      | The command has no deep delete: it deleted the same with or without the option.                                                                                                                      |

**`frodo promote` is removed** (cli#1263): the command never ran a promotion of
Advanced Identity Cloud. It compared two local directories of a frodo export (a
master export and a current export) and ran the ordinary import and delete for
the files that differed; the platform's promotion (lock, dry run, promote,
status, reports, rollback, unlock) is `frodo config promote`, which exists since
5.0.0-19 as `frodo config-manager promote`. In the 5.x prereleases `frodo
promote` kept working as it did and printed a deprecation notice; 5.0.0 removes
it with its options (`-M, --master-dir`, `-e, --frodo-export-dir`, `--what-if`,
`-S, --effect-secrets`, `-W, --wait-secrets`, `-P, --print-diff`,
`--prompt-prune`, `--no-prune`, `-y, --yes` and `--no-validate`), as [a major
release may
do](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md).
A script that still runs it fails with `error: unknown command for 'frodo'.` and
exit code 1. To replace it:

| What you used it for                                | Use instead                                                                                                                                                                                                            |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run the promotion of the platform                   | `frodo config promote run <connection>` (and `dry-run`, `rollback`, `status`, `report`, `lock-status`, `lock`, `unlock`); the older spellings such as `run-promotion` and `frodo config-manager promote ...` still work and print a notice |
| Bring a tenant to a tree of files                   | `frodo config import -A -D <master> <connection>` (add `--static` for what a promotion carries), or the `frodo config push` commands                                                                                    |
| Delete what was removed from a tree                 | the delete command of the type's group with `-i <id>`, for example `frodo journey delete -i <id>` or `frodo script delete -i <id>` (the table of the removed `frodo config delete` commands lists every type)           |

There is no replacement yet for the automatic delete of the files that
disappeared from the tree, and for the report of the differences (see
[the restructuring of the config-manager commands](https://github.com/rockcarver/frodo-cli/issues/1264)).

**`frodo mcp server`: a list or search result says whether it is complete** (the
group is experimental): the result of a list or search now has `truncated`,
`returned` and `total` in front of `data`, and `nextPageOffset` or
`nextPageToken` and `warning` when `truncated` is `true`. `data` is unchanged, so
a client that ignores the new fields keeps working; a client that reads them can
tell a cut list from a complete one. A capability that cannot tell whether it
stopped at a limit of its own (a log search that removes duplicate events
afterwards) gives `returned` and a `warning` but no `truncated` and no `total`;
that is not a complete result, so read the `warning`. These fields come from
frodo-lib: they appear with the library release that includes
[frodo-lib#1117](https://github.com/rockcarver/frodo-lib/pull/1117), so a CLI
release must pin that library first. A result larger than the inline limit of the
server (256 KiB of indented JSON, 2 MiB for the catalog detail of
`frodo_discover`) was already replaced by `data: { "_truncated": true, ... }`; the
CLI now also says `truncated: true` and `returned: 0` at the top level, keeps the
`total` when it is known, and leaves out any pointer to a next page, in front of
`data` and in `metadata.pagination`, because that page was never delivered. What
that result tells the caller to do now depends on the capability: the sentence
that its descriptor carries on how to read less of its result (for the `managed`
configuration entity, to read one part with `idm.config.readSubConfigEntity`), a
smaller `pageSize` for a list or search that pages, a smaller `limit` for
`frodo_find_capabilities`, and otherwise "Narrow the request." The fixed sentence that
named `scope` and `deps=false` is gone from `data.message` and
`metadata.result.warning`, so a client that matched that sentence no longer finds
it. When the result of the library carries `warnings`, the fields that
say the result was cut (`truncated`, `returned`, `total` and `warning`) now stand
in front of it, then `data`.

**`frodo mcp server`: `frodo_discover` says which server answers it** (the group
is experimental): `data` of the result of `frodo_discover` has three new fields in
front of the ones that were there, `server` (`cli.version` and `lib.version`),
`service` (`policy`) and `authMode` (the type of the credential that the server
logged in with, as frodo-lib recorded it: `service-account`, `admin-account`,
`browser`, `bearer-token`, `state-config` or `amster`; a request that brings its
own verified identity says that identity). The startup line `Auth mode:` keeps
its own words and does not change. The instructions of the server now say that
the credential this server runs with (see `authMode`) is the only one that its
tools use and that a local `frodo` command in a shell runs under the login of
the operator, which can be wider than that credential. A client that ignores the new fields keeps working; none of them
holds a value of a credential.

**`frodo mcp server`: a call with a `realm` is served with the credential that
the server logged in with** (the group is experimental): a call that names a
realm other than the realm of the server is served by an instance that is built
for that call. It took the first credential that the connection holds (a
service account, else a user name and a password), whichever one the server had
logged in with, so a connection that holds both and a server that logged in as
the user served the call with the service account, which a classic deployment
cannot use (`authentication failed for request-scoped Frodo instance`). The
call now uses the credential that the server logged in with, the one that
`frodo_discover` says as `authMode`, and the instance that serves it is told to
use no other for its login: a service account in the environment of the server
(`FRODO_SA_ID` and `FRODO_SA_JWK`), which every instance holds, no longer takes
the place of the user on a Cloud deployment. When that credential is not held
any more, the call is refused with an error and nothing is sent; no other
credential is tried. A call without a `realm`, or with the realm of the server,
does not change.

A server that logged in with a browser and also holds a service account or a
user is different: before, a call with a `realm` was served silently with the
service account or the user that the server holds, which is the widening that
this entry removes. Now the call is served with a browser login, so it asks for
a second browser login (a link is printed and the call waits until the login is
completed) and runs with the trust tier of the person who signs in: delegated
unless the library can tell that the person is an administrator, so a
capability that needs the full trust tier can be refused. When no second
browser login is wanted, start the
server with a service account or a user login. A server that reused a cached
browser session serves the call with that session instead; when the session is
gone and cannot be asked for again, the call is refused with the text of the
library (`This connection profile prefers browser login, which requires a
promptHandler to present the login step. Pass one to getTokens(), or call
getTokensInteractive() directly instead.`) and no other credential is tried.

Two things stay as they were. The login of the server itself still ignores
`--credential`, `FRODO_CREDENTIAL` and the options that force the login of the
user
([the issue](https://github.com/rockcarver/frodo-cli/issues/1765)). And when a
token of an instance lacks a scope, the privilege escalation of the library can
still move that instance to a service account that it holds, as it does for the
server itself (read in the code of frodo-lib 5.0.0-82,
`buildPrivilegeEscalationHandler`; not run).

**`config-manager pull test`, `push test` and `delete test` are removed**: the
three commands were `frodo conn test` mounted under each group, the same code
with the same options. They tested a connection and the login and neither read
nor wrote any configuration, and `frodo conn test` does the same for every
command group
([the configuration command group](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0056-the-configuration-command-group.md):
no `test` commands, `frodo conn test` tests a connection for every group). A
command line that still runs one of them is rejected with `error: unknown
command 'test'` and exit code 1, before any connection is made. Replace the
command in the script; the only visible difference is that `frodo conn test`
does not print the experimental notice of the config-manager group:

| Removed command                    | Use instead       |
| ---------------------------------- | ----------------- |
| `frodo config-manager pull test`   | `frodo conn test` |
| `frodo config-manager push test`   | `frodo conn test` |
| `frodo config-manager delete test` | `frodo conn test` |

**`config-manager push direct-control-init`, `-apply`, `-abort` and `-state` are
removed**: direct control had two implementations, these four commands and
`frodo dcc session`, which has the same four calls and now the one option that
only the old commands had, `-w, --wait`
([the configuration command group](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0056-the-configuration-command-group.md):
`frodo dcc session` is the one implementation of direct control). The group
`config-manager` is experimental, so the old spellings have no alias and print no
notice: a command line that still runs one of them (`direct-control-init`,
`-apply`, `-abort`, `-state`) is rejected with `error: unknown command for
'frodo config push'.` and exit code 1, before any connection is made. Replace
the command in the script:

| Removed command                                  | Use instead               |
| ------------------------------------------------ | ------------------------- |
| `frodo config-manager push direct-control-init`  | `frodo dcc session init`  |
| `frodo config-manager push direct-control-apply` | `frodo dcc session apply` |
| `frodo config-manager push direct-control-abort` | `frodo dcc session abort` |
| `frodo config-manager push direct-control-state` | `frodo dcc session state` |

`frodo config-manager push direct-control-apply -w` becomes `frodo dcc session
apply --wait` (or `-w`): it asks the tenant to apply, then reads the state every
10 seconds until the session is applied, prints `Status: <status>` to stderr for
each read, and stops after 2700 seconds unless `--timeout` says otherwise. What
differs from the old commands:

- **The result is a sentence on stderr, not the state on stdout.** The old
  commands printed the state object on stdout. Use `--json` for the same object
  on stdout; a script that parsed the old stdout needs it. With `--wait --json`
  stdout holds one document, the final state (the old command printed the answer
  of the apply call first, then the `Status:` lines).
- **The exit code is 1 when the answer contradicts the action**, with or
  without `--json`: `init` when the tenant neither initializes nor has
  initialized a session, `apply` when it neither applies nor has applied,
  `abort` when it neither aborts nor is left without a session. The old
  commands exited 0 whenever the call worked. `apply --wait` exits 1 at once,
  without waiting, when the apply did not start, and exits 1 when the session
  reports an error or goes back to a state that did not apply.
- **No stability notice on stderr from 5.0.0.** Earlier prereleases printed
  `Preview feature in use` for `frodo dcc session`.

**`config-manager pull raw` has `--stdout`, `--path` and `-V,
--push-api-version`, and `push raw` sends the API version of a file**: three
options are new on `pull raw` and nothing that ran before is refused.

- `--path <api path>` pulls one raw configuration, for example
  `--path /openidm/config/authentication`. With it `--config-file` is no longer
  needed, so `pull raw` needs the file or `--path` (the option was mandatory
  before). When the file is given and lists the path, the item of the file is
  pulled with its `overrides` and `pushApiVersion`, and the written file is the
  one that a pull of the whole file writes for it; a path that the file does not
  list is pulled as it is. An empty or blank value is refused while the command
  line is parsed, because it would otherwise read as "no path" and pull the whole
  file. The path stays inside the config folder as before.
- `--stdout` prints the configuration as JSON on standard output instead of
  writing files, and nothing else goes to standard output (messages and the
  summary of failures go to standard error). With `--path` it prints the object,
  which is what `push raw --path ... --stdin` reads, so
  `frodo config-manager pull raw --path /openidm/config/authentication --stdout
  <source> | frodo config-manager push raw --path
  /openidm/config/authentication --stdin <target>` copies one configuration
  between tenants. With a config file it prints one JSON list in the order of the
  file, of the items that could be pulled; the exit code still follows the
  failures (`--allow-failures`). It cannot be used with `-D`.
- `-V, --push-api-version` (`-V.protocol 2.1 -V.resource 1.0`) records the API
  version that a push of the file sends, in the file as `_pushApiVersion`, for the
  item of `--path` under `/am`. Both properties are needed, each one a version of
  letters, digits, dots, underscores and hyphens (at most 64 characters), and
  nothing else is taken; the command refuses anything else before it logs in. A
  read always uses the default API version. The items of a config file keep their own `pushApiVersion`.

What changes for a command that ran before: **`push raw` now sends the API
version that a file records.** In 4.x and in earlier 5.0.0 prereleases the
`_pushApiVersion` of a file under `/am` or `/environment` was removed before the
library could read it, and the push always sent `protocol=2.0,resource=1.0`. A
file that records another version now gets it; a `_pushApiVersion` that is not an
object whose `protocol` and `resource` are versions of letters, digits, dots,
underscores and hyphens (at most 64 characters) is ignored, as it was. The
default output of `pull raw --config-file` is the same as before.

**`config-manager push all-static` is new**: it pushes what `pull all-static`
writes, in dependency order, from the folder given with `-D`. It writes the
metadata of the tenant only when `-M` is given; a classic deployment has no
step that writes it, so there `-M` has no effect and the command warns that the
metadata was not written. A type whose folder is absent is
skipped with a warning; a missing or empty tree fails before anything is
written. Every step runs, one summary lists the failed ones and the exit code is
1 if any failed; `--allow-failures` keeps it at 0. The two commands share one
table of steps, so `pull all-static` now runs its steps in the order of the push
(the configuration of the tenant first, then `scripts`, `authentication`,
`services` and `journeys` of each realm), where it ran them in a mostly
alphabetical order of their names. It runs the same steps with the same
requests, so the files it writes are the same; only the order of its progress
lines and of its summary of failed steps differs.

**A `${` that a pull wrote as `\${` is read back as `${` in every file**: a
pull writes each `${` of the tenant with a backslash in front, and a push takes
the backslash off when it reads the file. Until the library 5.0.0-57 it did
that only when the file held a complete placeholder such as `${KEY}` somewhere:
in any other file a value such as `open ${ never closed` was pushed as
`open \${ never closed`, with a backslash added. It is pushed as the tenant had
it now. This concerns what a pull writes for OAuth2 clients, agents, SAML
providers, service objects, variables and applications, and the commands that
read it back: every `config push` command, `push apps` and
`push remote-proxies`. `config import` and `service import` do not read their
files this way and are not affected, nor are the files that are read with
placeholders off (the `--config-file` of a pull).

**`config pull kba` and `config push kba` run on the library's file-set
functions** (and so do the `kba` steps of `pull all`, `pull all-static` and
`push all-static`): a pull sends the same one request for the entity
`selfservice.kba` and writes the same file, `kba/selfservice.kba.json`, below
the folder given with `-D`, with the same text; a push sends the same one write
and prints nothing when it works. The exit codes are the same: 0, and 1 after
any failure, except in the cases named below. These things differ:

- **A file whose `_id` is not `selfservice.kba` is refused**: `push` exits 1
  and sends nothing. It used to write the entity named by the `_id` of the file
  (`undefined` for a file without one, and the text of an `_id` such as
  `../managed/x` went into the path of the request). The file is always read
  from `kba/selfservice.kba.json`, and no other file of the folder is read.
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as
  text. It used to write the `${` as it was, so that a push of what a pull had
  just written failed with `No value found for placeholder` for a name that had
  no value.
- **The text of an error differs**: a failed pull prints `Error exporting KBA`
  and then the error of the library (for a file that cannot be written,
  `Error writing kba/selfservice.kba.json` and its cause, and, when the folder
  `kba` cannot be made, `Error creating the folder kba` and the same cause
  again); a failed push prints `Error importing KBA`, then
  `Error processing kba/selfservice.kba.json` or the id of the entity, and the
  cause. A script that matched the old second line has to match the new one;
  the first line is the same.
- **The file is written the way the other file-set functions write**: through a
  temporary file in its folder that is renamed onto the file, so a file is never
  half written. A link at the place of the file is replaced and not followed
  (the pull used to write through it), and a read-only file at that place is
  replaced too and keeps its mode (the pull used to fail with `EACCES`, exit
  code 1). A `kba` folder that is a link leaving the working folder fails the
  pull with exit code 1 and writes nothing behind the link (the file used to be
  written through the link and the pull exited 0), and a folder that is there
  under another spelling (`KBA` for `kba`) on a disk that ignores case fails the
  file.
- **A push reads the file the way the other file-set functions read**: as strict
  UTF-8, so a file that is not valid UTF-8 fails the push (it used to be read
  with replacement characters and sent). It does not read a link that leaves
  the folder, and on a disk that ignores case it does not read a folder or a
  file under another spelling of its name: with `kba/Selfservice.KBA.json` the
  push exits 1 with `The file kba/selfservice.kba.json does not exist.`, with a
  folder `KBA` it exits 1 with a line that names the folder as spelled
  otherwise, and either way it sends nothing (it used to read the file and send
  it, exit code 0).
- **Two small things**: with `--debug` the line
  `ExportImportUtils.getFilePath: creating directory 'kba'` is no longer
  printed, and `-D` with a `..` in it (`-D a/../b`) no longer leaves an empty
  folder `a` behind.

**`config pull` and `config push` of `access-config`, `audit`, `email-provider`
and `ui-config` run on the library's file-set functions** (and so do their steps
of `pull all`, `pull all-static` and `push all-static`), as `config pull kba`
does in the block above. Each pull sends the same one request for its entity
(`access`, `audit`, `external.email`, `ui/configuration`) and writes the same
file below the folder given with `-D` (`access-config/access.json`,
`audit/audit.json`, `email-provider/external.email.json`,
`ui/ui-configuration.json`), with the same text; each push sends the same one
write and prints nothing when it works. The file of `email-provider` keeps its
`_rev`, as before, and the other three never have one. The exit codes are the
same: 0, and 1 after any failure, except in the cases named below. These things
differ:

- **The `_id` of the file must be the id of its entity**, spelled exactly:
  `access`, `audit`, `external.email`, and `ui/configuration` for `ui-config`. A
  push of a file with another `_id` (`managed`, `AUDIT`, the id of another of
  the four, for `ui-config` also `ui`, `ui/other` or `ui/configuration/`), with
  none, or with one that is not a text, exits 1 and sends nothing. It used to
  write the entity named by the `_id` of the file and exit 0 when the tenant
  took it (`undefined` for a file without one, and the text of an `_id` such as
  `../managed/x` went into the path of the request). In `push all-static` the
  same file fails its step: the summary (`1 of 1 step failed:` for a tree of one
  file) names the step and the exit code is 1; with `--allow-failures` it stays
  0. Only the file of the type is read, and no other file of its folder.
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as
  text. It used to write the `${` as it was, so that a push of what a pull had
  just written filled the name in from `-E`, `--env-file` or the environment of
  the process, or failed with `No value found for placeholder` for a name that
  had no value.
- **The text of an error differs.** A failed pull prints `Error exporting`
  and a failed push `Error importing` and then the name of the type
  (`IDM access configuration`, `IDM audit configuration`,
  `email provider configuration`, `IDM UI configuration`), and then the error of
  the library; a failed push then prints `Error processing` with the path of the
  file or the id of the entity, and puts the cause one level below it (it used
  to come right after the first line). A file that cannot be written is
  `Error writing <file>` and its cause, and, when the folder cannot be made,
  `Error creating the folder <folder>` and the same cause again. The first line
  of `access-config` and `audit` is the one they printed before. The first line
  of `email-provider` and `ui-config` is new: `email-provider` began with the
  error of the library (for example `Error reading config entity external.email`
  for a pull, `Error importing idm config entities` or
  `Error reading file email-provider/external.email.json` for a push),
  `ui-config` printed `Error exporting config entity ui-configuration` for a
  pull and nothing of its own for a push. A script that matched a line after the
  first, or the first line of these two, has to match the new text.
- **The file is written and read the way the other file-set functions do**, as
  the block above says for `kba`: the pull writes through a temporary file that
  is renamed onto the file, so a link at its place is replaced and not followed,
  and a read-only file is replaced and keeps its mode (it failed with `EACCES`,
  exit code 1); a folder of the type that is a link leaving the working folder
  fails the pull (it used to be written through), and so does a folder under
  another spelling on a disk that ignores case (`ACCESS-CONFIG` for
  `access-config`). A push reads strict UTF-8, so a file that is not valid UTF-8
  fails it (it used to be read with replacement characters and sent); it does
  not read a link that leaves the folder, and on a disk that ignores case it
  does not read a folder or file under another spelling of its name (exit 1,
  nothing sent, where it used to read the file and send it). With `--debug` the
  line `ExportImportUtils.getFilePath: creating directory '<folder>'` is no
  longer printed, and `-D a/../b` no longer leaves an empty folder `a` behind.

**`config pull locales` and `config push locales` run on the library's file-set
functions** (and so do the `locales` steps of `pull all`, `pull all-static` and
`push all-static`), as `config pull kba` does in the block above. A pull sends the
same one request for the list of the locales (`_id sw 'uilocale'`) and writes the
same file for each locale below the folder given with `-D`, `locales/<name>.json`,
with the same text (the keys in order, `_rev` kept, no modified properties); a
push sends the same one write for each file, `uilocale/<name>`, with the body of
the file. `-i`, `--locale-id` and its alias `-n`, `--name` still name one locale,
and both commands keep `--allow-failures` and the summary `N of M locales
failed:`. The exit codes are the same: 0, and 1 after any failure, except in the
cases named below. These things differ:

- **An id must be `uilocale/` and one name, and a pull says what it leaves
  out.** A locale whose id is `uilocale/a/b` (it was written as
  `locales/a.json`, the part after the first slash), whose name holds `\`, `?`,
  `#` or `%`, a blank at either end, a `;` at the start, or a control character
  (these were written as files, some with `%XX` in the name, as `a%5Cb.json`) is
  left out: one line `locales 'uilocale/a/b': ...` names the id, the other
  locales are written, and the exit code is 1 (it was 0; `.` and `..` were
  refused before, with other words). An entry with an empty `_id` or none that
  is a text is a line of its own and exit code 1 (an empty id was written as
  `locales/undefined.json`, and an entry without one stopped the whole pull with
  `Cannot read properties of null (reading 'split')`, exit code 1; the locales
  before that entry were written and the ones after it were not). An id that the
  answer of the tenant holds twice is a line, exit code 1. An entry whose id is
  not `uilocale/` and a name (`uilocale`, `uilocalefoo/x`) is a notice and exit
  code 0 (it was written as
  `locales/undefined.json` and `locales/x.json`). Two ids that become one file
  name (`Fr` and `fr`, or two ids of 300 characters that share a shortened name)
  are a line for the one that sorts last, exit code 1, and the one that sorts
  first keeps the name (it was the first in the answer of the tenant).
- **A push refuses a file whose `_id` is not `uilocale/` and one name**
  (`access`, `uilocale/a/b`, `uilocale/..`, `../managed/x`, one with `${`, or
  none): that file fails with `Error processing <file>`, nothing is sent for it,
  the other files are sent, and the exit code is 1. It used to write the entity
  that the `_id` named (`PUT config/access`, `config/undefined` for a file
  without one, `config/` for `uilocale/..`, and the text of an `_id` such as
  `../managed/x` went into the path of the request), exit code 0 when the tenant
  took it. In `push all-static` such a file fails its step. Of two files with
  one `_id` the later one is refused, exit code 1 (the last one used to win,
  exit code 0).
- **Naming a locale** (`-i`, `--locale-id`, `-n`, `--name`) asks the library
  for it (see the block on the named pulls and pushes of the types with one
  list below), so the requests of a pull are the same as before: a pull prints
  the lines about that locale only, and none about another entry, and a push
  sends the file that holds its `_id` (not the file that has its name). A file
  beside it that cannot be read or parsed still fails the run, as before.
- **`--allow-failures` forgives a locale that fails, and never the run.** With
  it a refused id, a collision and an entry without an id on a pull, and a file
  that a push refuses, are failed locales like a file that cannot be written or
  a write that the tenant refuses: the summary stays, the exit code is 0, and
  nothing is written (or sent) for the refused one either way. It does not
  forgive what stops the whole run, which is exit code 1 whatever it says: a
  `-D` that cannot be made, a list that cannot be read or a folder that cannot
  be listed, a missing folder `locales`, and a named locale that is not found.
  Nor does it forgive anything of a pull or a push that names a locale (see the
  entry on a named object at the top).
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as
  text; an `_id` that holds `${` is refused (see above). It used to write the
  `${` as it was, so that a push of what a pull had just written filled the name
  in from `-E`, `--env-file` or the environment of the process, or failed with
  `No value found for placeholder` for a name that had no value.
- **A push reads the `.json` files of the folder `locales`, and no other entry,
  and sends them in the order of their ids.** Every entry used to be read, so a
  `.DS_Store`, a `notes.txt`, a `fr.json.bak` or a subfolder failed the run with
  exit code 1 and a line for each; they are left alone now (a push that names a
  locale used to find it in `fr.json.bak` and send it; it exits 1 with `Locale
  'fr' not found in <folder>` when no `.json` file holds its `_id`). The files
  used to be sent in the order of the directory.
- **Nothing to do is silent.** A pull of a tenant without locales made no folder
  and printed `No locales found to export.`; it makes the folder `locales` (and
  the `-D` folder, when it is not there), empty, and prints nothing, exit code 0.
  A pull that names a locale which the tenant does not have makes the `-D` folder
  too, and prints the same `Locale '<name>' not found.`, exit code 1. A push of
  an empty folder printed `No locales found to import in <folder>` and prints
  nothing now, exit code 0. A missing folder `locales` is the same: one line
  `Locales folder not found: <folder>`, exit code 1, whatever `--allow-failures`
  says.
- **The text of an error differs.** A failed pull begins with `Error exporting
  locales` (for one locale it began with `Error exporting locale <name>`), a
  failed push with `Error importing locales` once for each file that failed (it
  began with `Error reading locale file <file>` for a file that could not be
  read or parsed, and with `Error importing idm config entity uilocale/<name>`
  for one that the tenant refused), and then the error of the library: `Error
  processing <file>` or `Error processing uilocale/<name>`, with the cause one
  level below it; a file that cannot be written is `Error writing <file>` and its
  cause, and, when the folder cannot be made, `Error creating the folder
  locales` and the same cause again. The summary names the failed locales by the
  id (`uilocale/ko`) or by the path of the file (`locales/fr.json`), where it
  used to name them by `ko` and `fr.json`; its first line and `--allow-failures`
  are the same. A script that matched a line after the first, or the name in the
  summary, has to match the new text. Every id and path in these lines is written
  out, so that no control character reaches the terminal. An answer of the
  tenant that holds no list (no `result`, or one that is not a list) fails the
  pull with `Error exporting locales` and `Error reading the locales: the answer
  of the tenant holds no list`, exit code 1 as before (the second line was the
  text of a `TypeError`, for example `Cannot read properties of undefined
  (reading 'filter')`); an entry of the list that is not an object is a failed
  locale with the line `locales: the entry is not an object that holds an id that
  is a text`, and the other locales are written, exit code 1 (it was a
  `TypeError`, for example `Cannot read properties of null (reading '_id')`; the
  locales before that entry were written and the ones after it were not).
- **A working directory that cannot be made** (`-D` names a file, or a folder
  below one that cannot be written to) fails the pull whatever `--allow-failures`
  says, with `Error exporting locales` and the cause, and no summary. It used to
  fail every locale on its own, and exit code 0 with `--allow-failures`.
- **The files are written and read the way the other file-set functions do**, as
  the block of `kba` above says: the pull writes through a temporary file that is
  renamed onto the file, so a link at its place is replaced and not followed, and
  a read-only file is replaced and keeps its mode (it failed with `EACCES`, exit
  code 1). A folder `locales` that is a link leaving the working folder fails
  every file of the pull, exit code 1 (the files used to be written through the
  link, exit code 0), and so does a folder under another spelling (`LOCALES`) on
  a disk that ignores case. A push reads strict UTF-8, so a file that is not
  valid UTF-8 fails with exit code 1 and nothing is sent for that file (it used
  to be read with replacement characters and sent); it does not read a link that
  leaves the folder (exit code 1, nothing sent for that file, where it used to
  send it), and it does not read a folder `locales` under another spelling (`LOCALES`): exit
  code 1 with `The folder 'LOCALES' is spelled otherwise than 'locales', which is
  what is read: rename it.`, where on a disk that ignores case it used to read
  the files and send them. With `--debug` the line
  `ExportImportUtils.getFilePath: creating directory 'locales'` is no longer
  printed, and `-D a/../b` no longer leaves an empty folder `a` behind.

**`config pull` and `config push` of `connector-servers`, `idm-authentication`
and `cookie-domains` run on the library's file-set functions** (and so do their
steps of `pull all`, `pull all-static` and `push all-static`: `connector-servers`
in all of them, `cookie-domains` on Cloud, `idm-authentication` in the two
static ones on ForgeOps), as `config pull kba` does in the block above. Each pull
sends the same one request
(`GET /openidm/config/provisioner.openicf.connectorinfoprovider`,
`GET /openidm/config/authentication`, `GET /environment/cookie-domains`) and
writes the same file below the folder given with `-D`
(`sync/rcs/provisioner.openicf.connectorinfoprovider.json`,
`idm-authentication-config/authentication.json`,
`cookie-domains/cookie-domains.json`), with the same text (the keys in order, no
`_rev`, no modified properties; the one change, a `${`, is below). Each push
sends the same one write with the body of the file, and that write changes the
tenant: `PUT /openidm/config/provisioner.openicf.connectorinfoprovider` for
`connector-servers`, `PUT /openidm/config/authentication` for
`idm-authentication` (a wrong file can lock the callers of IDM out of the
tenant) and `PUT /environment/cookie-domains` for `cookie-domains`. No push
recording of a Cloud tenant exists for `connector-servers` or
`idm-authentication` (the recorded pushes of both are ForgeOps). The old name
`remote-servers` of `connector-servers` still works and the commands still run
on the deployment types they ran on. The exit codes are the same: 0, and 1
after any failure, except in the cases named below. These things differ:

- **A secret in the clear is never written, and a pull of the connector servers
  or of the IDM authentication configuration refuses it**
  ([secrets are never exported in the clear](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md)).
  The whole entity is looked at, at any depth and not only the entries of
  `remoteConnectorServers`: a member named `key`, `secret`, `password`,
  `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`,
  `keyStorePassword`, `ldapPassword`, `privateKey` or `token`, or one of the
  names that the entry on more member names above adds (in any case, with
  or without `_` and `-`: `Client_Secret` is one) may be absent, `null`, an empty
  text, a reference to a secret (`&{name}`, a
  name of ASCII letters, digits, `.`, `-` and `_`), or an encrypted value in the shape
  that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ..., ... } } }`:
  `$crypto` is the only member, it holds exactly a `type` that is a name of ASCII
  letters, digits, `.`, `-` and `_`, and a `value` that is an object of texts and
  numbers with a `data` that is a text that is not empty). In the IDM
  authentication configuration the text
  `&{rs.client.secret|password}`, as it stands, is also accepted at these
  members: it is the reference that a stock ForgeOps deployment has for
  `rsFilter.clientSecret`, with the public word `password` as its default. In the
  connector servers it is refused like any other reference with a default.
  Anything else (a text, a number, `true`, a list, a
  reference with a default such as `&{name|x}`, the stock text with another
  default, another name or another case, a reference with a blank or other text
  around it, any other object, an object or a list that merely has one of these
  names, such as a `password` that holds a password policy) makes the pull
  write no file for that type and make no folder (`sync` and `sync/rcs`, or
  `idm-authentication-config`); at the names that the newer entry adds, a
  boolean and a list or an object that holds no text and no number are written
  too. The four lists of the connector servers
  (`remoteConnectorServers`, `remoteConnectorClients` and the two lists of
  groups) have to be lists of objects when they are there, because a secret
  cannot be looked for in anything else. The pull prints one line and exits 1.
  When every refused place is the `key` of an entry of `remoteConnectorServers`
  the line is `connector servers 'provisioner.openicf.connectorinfoprovider': The
  entry "<name>" of remoteConnectorServers holds a key that is neither ...` (the
  name of the first such entry, written out and cut at 64 characters, then `and
  N more` entries counted). For any other place it names the place by its path:
  `connector servers 'provisioner.openicf.connectorinfoprovider': The member
  "remoteConnectorClients[0].key" holds a value that is neither ...` or `IDM
  authentication configuration 'authentication': The member
  "rsFilter.clientSecret" holds a value that is neither ...` (the first place in
  the order of the entity, then `N more places are refused as well`; a list that
  is not a list is `The member "<path>" is not a list`, an entry that is not an
  object `is not an object`). A line never holds a value. The old commands wrote
  every one of these as the tenant answered, and exited 0. In `pull all` (the
  connector servers) and in `pull all-static` (the connector servers, and the IDM
  authentication configuration on ForgeOps) it is one failed step: the other
  steps run, the summary `1 of N steps failed:` names `connector-servers` or
  `idm-authentication`, and the exit code is 1; with `--allow-failures` the exit
  code stays 0, as for any failed step, and no file is written. **A file of an
  earlier pull is left as it is, and may hold a secret: the old command wrote
  it.** Look at `sync/rcs` and `idm-authentication-config` of a folder that an
  earlier pull wrote, and replace the secrets with references. Not looked at:
  every other member name (`passphrase`, `privateKeyId`, `keyAlias`,
  `tokenEndpoint`) and what an encrypted value holds beyond its shape. A push does not look at secrets: it
  sends the file as it is, so that a file written by hand can set one.
- **The `_id` of the file must be the id of its entity**, spelled exactly:
  `provisioner.openicf.connectorinfoprovider` and `authentication`. A push of a
  file with another `_id` (`access`, the id in upper case, one with a blank
  behind it, `../managed/x`), with none, or with one that is not a text exits 1
  and sends nothing. It used to write the entity named by the `_id` of the file
  and exit 0 when the tenant took it (`undefined` for a file without one, and
  the text of an `_id` such as `../managed/x` went into the path of the request).
  In `push all-static` the same file fails its step: the summary names the step
  and the exit code is 1; with `--allow-failures` it stays 0. Only the file of the
  type is read, and no other file of its folder.
- **The file of the cookie domains must be a JSON object.** A push of a file that
  holds a list (`[]`), a text, a number, `null`, or text that is not JSON exits 1
  and sends nothing, and fails its step in `push all-static`. It used to send
  whatever the file held. An object is sent as it is, whatever keys it has.
- **A pull writes a `${` of the tenant as `\${`, and the push is the same as
  before.** The old pull wrote the `${` as the tenant had it; the new pull writes
  it with a backslash, so that a push reads it back as text. What a push does
  with a file is not changed: a name that a person wrote by hand in the file,
  without the backslash, is filled in from `-E`, `--env-file` and the
  environment of the process, and fails with `No value found for placeholder`
  when none of them has a value for it. So a push of a file that a pull has just
  written used to fill the name in from `-E`, `--env-file` or the environment of
  the process (or fail for a name that had no value), because the old pull had
  written no backslash; now it sends the text. For `connector-servers`,
  `idm-authentication` and `cookie-domains` a name with a backslash is sent as
  the text `${NAME}`, also when `-E` or `--env-file` holds a value for `NAME`: a
  pulled file of these three is not filled in from `-E`, `--env-file` or the
  environment of the process.
- **The text of an error differs.** A failed pull prints `Error exporting`
  and a failed push `Error importing` and then the name of the type
  (`connector servers`, `IDM authentication configuration`, `cookie domains`),
  and then the error of the library; a failed push then prints `Error
  processing` with the path of the file or the id of the entity, and puts the
  cause one level below it. A file that cannot be written is `Error writing
  <file>` and its cause, and, when the folder cannot be made, `Error creating the
  folder <folder>` and the same cause again. The first line of the cookie domains
  is the one they printed before. The first line of `connector-servers` was
  `Error exporting RCS configuration: provisioner.openicf.connectorinfoprovider`
  (`Error importing RCS configuration: ...` for a push), and the first line of
  the pull of `idm-authentication` was `Error exporting config entity
  selfservice.kba` (a copy of the text of another command); its push printed no
  first line of its own. A script that matched a line after the first, or one of
  these first lines, has to match the new text.
- **The file is written and read the way the other file-set functions do**, as
  the block of `kba` above says: the pull writes through a temporary file that is
  renamed onto the file, so a link at its place is replaced and not followed, and
  a read-only file is replaced and keeps its mode (it failed with `EACCES`, exit
  code 1), but a folder that cannot be written to (mode `0555`, say) fails the
  pull with `Error writing <file>` and an `EACCES` that names the temporary file
  (`.frodo-<hex>.tmp`), exit code 1, also when it already holds the file,
  because the temporary file is made in that folder (the old pull wrote into the
  existing file in place, which such a folder did not stop: exit code 0); a
  folder of the type that is a link leaving the working folder fails
  the pull (it used to be written through), and so does a folder under another
  spelling on a disk that ignores case (`RCS` for `sync/rcs`). A push reads
  strict UTF-8, so a file that is not valid UTF-8 fails it (it used to be read
  with replacement characters and sent); it does not read a link that leaves the
  folder, and on a disk that ignores case it does not read a folder or file under
  another spelling of its name (exit 1, nothing sent, where it used to read the
  file and send it). With `--debug` the line `ExportImportUtils.getFilePath:
  creating directory '<folder>'` is no longer printed, and `-D a/../b` no longer
  leaves an empty folder `a` behind.

**A `delete` command that finds the object by an id or a name that you type acts
only on an object whose id or name is exactly that text**
([frodo-lib pull request 1221](https://github.com/rockcarver/frodo-lib/pull/1221)).
The command looks the object up with a filter that holds the typed text, and the
tenant reads the filter: it can answer an object whose name has another case, or,
for a text with a quote, an operator or a pattern, more than the object that was
named. The library now keeps of the answer only the objects whose id or name is,
character for character, the typed text (the case of the letters counts, a blank
counts, no character is a pattern), and deletes those. It used to delete what the
tenant answered, and the four agent commands deleted every agent that was
answered. These commands are affected:

- `frodo agent gateway delete -i`, `frodo agent java delete -i`,
  `frodo agent web delete -i` and `frodo aiagent delete -i` (and its deprecated
  spelling `frodo agent ai delete -i`): the id of the agent.
- `frodo app delete -n`: the name of the application. `frodo app delete -i` is
  not affected: it deletes by id.
- `frodo script delete -n`: the name of the script.
- `frodo authz type delete -n`: the name of the resource type.
- `frodo saml delete -i`: the entity id of the provider.

When nothing has exactly that text, the command sends no delete, prints the
error of the library that nothing was found, and exits 1. For the agent `MyWebAgent`,
`frodo agent web delete -i mywebagent` prints `Error deleting alpha realm web
agent mywebagent` and `alpha realm web agent 'mywebagent' not found!`; for the
provider `urn:Matrix:SP`, `frodo saml delete -i urn:matrix:sp` prints `Error
deleting alpha realm saml2 provider urn:matrix:sp` and, below it, `No alpha realm
provider with entity id 'urn:matrix:sp' found`. When more than one object has
exactly that text, nothing is deleted (`More than one agent has this id: none was
deleted`; the same for a script and for an application name). Type the id or the
name as it is stored. When you leave `-i` or `-n` out, the picker passes the
stored text, and a bulk delete (`-a`) deletes the ids that the tenant lists, so
neither is changed.

The commands that read an object by the text that you type use the same exact
match: `frodo script describe -n` and `frodo script export -n`,
`frodo config pull scripts -n`, `frodo role export -n`,
`frodo config pull internal-roles -n`, `frodo authz type describe -n` and
`frodo authz type export -n`, `frodo saml describe -i` and `frodo saml export -i`.
The reads of an application by its name (`frodo app export -n` and the like) are
not changed: they still find an application that is typed in another case.

Other commands take the text from stored configuration, not from you. You see a
difference only where that text differs from the name or id of the stored object
in its case, or where one id is the beginning of another:

- A script can name a library script in its text (`require('<name>')`). The
  exports that follow it, `frodo script export` and `frodo journey export`
  (unless `--no-deps` is given), now find a library script only under exactly
  that name, and fail with a "not found" error for a name in another case.
- An application record names the SAML providers that belong to it. `frodo app
  export` (unless `--no-deps` is given), `frodo app delete` (unless `--no-deep`
  is given) find those providers only under exactly that entity id.
- The clean-up of the assignments of request forms that `frodo iga workflow
  delete`, `frodo iga workflow import` and `frodo app delete` (unless `--no-deep`
  is given) run after they change a workflow or an application looks only at the
  assignments of exactly that workflow or application id. It used to look at
  those of every id that begins with the same letters too, so it can remove
  fewer assignments than before and never more.

**`config pull all` needs no `-C`, four `config push` commands say a missing file or folder in plain words, `push apps` fails without a `realms` folder, and `push restart` asks first**: the plain form of a `config pull` or `config push` command is the command and the connection, and nothing else ([the config-manager plain form is what an unattended pipeline needs](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md), rockcarver/frodo-cli#1112). The group is experimental, so nothing here has to be changed before a major release removes the label, but a script that tests an exit code or reads one of these messages sees the change:

- **`frodo config pull all`: `-C, --config-folder` is optional.** Without a terminal a run without it was refused (`required option '-C, --config-folder <config-folder-path>' not specified`, exit 1), and at a terminal the command asked for the folder. Without it the config folder is the working directory (`-D`, the folder the command exports to, as the command says when it starts). **The files of that folder now select or change what is pulled, so a file of that name that happens to be in the working directory is read**: `authz-policies.json`, `oauth2-agents.json` and `saml.json` select what is exported (a `saml.json` that lists nothing pulls no SAML provider, and says nothing about it, not even with `--verbose`); `raw.json` lists the raw configuration that the raw step pulls (without it the step is skipped quietly); `service-objects.json` lists the service objects that are exported (it is the only file that a step cannot do without: it is skipped with one warning that names the file and the folder, as before); `csp-overrides.json`, `oauth-cimd-profiles.json`, `oauth-issuers.json` and `oauth-software-publishers.json` apply their overrides (placeholders for the values that differ between environments) to what is pulled. A file that cannot be read or parsed is a failed step: the step is named in the list of `N of 39 steps failed` and the exit code is 1 (a `saml.json` that is not JSON prints `Error exporting SAML` and then the message of the parser, for example `Unexpected token 'o', "not json" is not valid JSON`). A pipeline that keeps `authz-policies.json`, `saml.json` or one of the others beside what it exports passes no option; one that must not read them passes `-C` with another folder, which still wins. When the working directory is not there yet (`-D new-folder`, which the command makes) there is no config folder and no warning about one; `service-objects.json` is skipped with its warning.
- **`push cors`, `push terms-and-conditions`, `push managed-objects` and `push connector-mappings` from a tree that lacks their file or folder** ended with exit 1 and a file-system error (`ENOENT: no such file or directory, ...`). The exit code is the same; the message now says what is missing: `No CORS file found: cors/cors-config.json does not exist.`, `No terms and conditions file found: terms-conditions/terms-conditions.json does not exist.`, `No managed objects to import: the folder 'managed-objects' does not exist.` and `No connector mappings to import: the folder 'sync/mappings' does not exist.` (the paths are those of the working directory). A named object (`push managed-objects -i foo`, `push connector-mappings -i foo`) that is not there is said the same way: `Managed object 'foo' not found: 'managed-objects/foo/foo.json' does not exist.` and `Connector mapping 'foo' not found: 'sync/mappings/foo/foo.json' does not exist.`
- **`push apps` from a tree without a `realms` folder exits 1** (it printed `No applications found to push.` and exited 0), like the other pushes that read the `realms` folder (`push agents`, `push oauth-clients` and `push oauth-issuers`): `There is no 'realms' folder in '<folder>', so there are no applications to push.` A tree that has a `realms` folder but no applications in it is still not a failure.
- **`push restart` asks before it restarts the environment, and has `-y, --yes`** ([confirmation and the experimental label](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md)). At a terminal it says what it is about to do and where, and the default answer is no. Without a terminal and without `-y, --yes` it is refused before the login, with an error that names `-y, --yes` and exit code 1, where it used to restart the environment unasked. `-s, --status` only reads the status and never asks. `--check` runs its check without a question and asks only when the check finds ESVs to load: without a terminal and without `-y, --yes` that run is refused before anything restarts, so a pipeline that runs `push restart` or `push restart --check` adds `-y` once (an older build of the CLI fails on `-y` as an unknown option).

**`config pull csp` and `config push csp` run on the library's file-set functions** (and so do the `csp` steps of `pull all`, `pull all-static` and `push all-static` on Cloud), as `config pull kba` does in the block above. A pull sends the same two requests, the enforced policy and then the report-only policy (`GET /environment/content-security-policy/enforced` and `.../report-only`), and writes the same file, `csp/csp.json`, below the folder given with `-D`, with the same text. A push sends the same two writes, the enforced policy first (`PUT /environment/content-security-policy/enforced` and `.../report-only`), with the body of its member of the file, and the push changes what browsers may load on the pages of the tenant. A Cloud tenant is the only one that runs these commands, as before; `-n, --name` still pushes one policy, and a name that is neither `enforced` nor `report-only` is still refused before anything is read or sent, whatever `--allow-failures` says. The exit codes are the same: 0, and 1 after any failure, except in the cases named below. These things differ:

- **A policy that the file lacks, or that is not a JSON object, fails alone, and nothing is sent for it.** The other policy is still written, and the summary names the failed one (`1 of 2 policies failed:`, `2 of 2 policies failed:`) with exit code 1. A file that lacks a policy, or that is `{}`, used to send the write for it with no body (the tenant's refusal made it a failure); a policy that is a number or a text (`{"enforced":5,"report-only":"x"}`) used to be sent as it was, exit code 0.
- **A file that is not a JSON object is refused**: `null`, a list, a text, or text that is not JSON. The push prints `Error importing content security policy`, `Error processing csp/csp.json` and the cause, sends nothing and exits 1 whatever `--allow-failures` says, with no summary. A missing file is the same: `The file csp/csp.json does not exist.` instead of `No CSP file found: csp/csp.json does not exist.`. A file that is `null` used to fail each policy with the text of the language (`Cannot read properties of null (reading 'enforced')`), and a list sent both writes with no body.
- **The file of overrides of a pull (`--config-file`, and `csp-overrides.json` of the config folder in `pull all`) must be a JSON object.** The library refuses `null`, a list or a text: `Error exporting content security policy` and `The overrides of the content security policies must be a JSON object.`, exit code 1, and nothing is requested or written. A file that is `null` used to change nothing, and a list added its positions as the keys `0` and `1` to the file. A file that is not there or is not JSON is still one line and exit code 1, and now nothing is requested either (both policies used to be read first). An override stays a placeholder: a `${NAME}` in the file of overrides is written as it is, and a push fills it in from `-E`, `--env-file` or the environment of the process.
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as text. It used to write the `${` as it was (a `report-uri` with `?k=${KEY}`), so that a push of what a pull had just written filled the name in from `-E`, `--env-file` or the environment of the process, or failed with `No value found for placeholder`. A name that `-E` or `--env-file` holds a value for is still filled in when it stands in a file that was written by hand, without the backslash. A `{"$bool": "${CSP_ENFORCED}"}` marker is still sent as the object it is: nothing resolves it into a boolean.
- **The text of an error differs.** A failed pull prints `Error exporting content security policy` and then the error of the library (a failed read printed no first line of its own; for a file that cannot be written, `Error writing csp/csp.json` and its cause, and, when the folder `csp` cannot be made, `Error creating the folder csp` and the same cause again); a failed push prints `Error importing content security policy`, `Error processing <policy>` and the cause. The summary names a policy that the tenant refused by the cause (`- enforced: <the message of the tenant's answer>`), where it used to name it by the first line of the error (`- enforced: Error updating enforced content security policy`); the first line of the summary and `--allow-failures` (a refused write keeps exit code 0 with it, but not with `-n`) are the same. A script that matched a line after the first, or the name in the summary, has to match the new text.
- **The file is written and read the way the other file-set functions do**, as the block of `kba` above says: the pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a folder `csp` that is a link leaving the working folder fails the pull. A push reads strict UTF-8 and does not read a link that leaves the folder. With `--debug` the line `ExportImportUtils.getFilePath: creating directory 'csp'` is no longer printed, and `-D a/../b` no longer leaves an empty folder `a` behind. No push recording of a Cloud tenant exists for the type except the one of `push csp`, which replays unchanged.

**`config pull terms-and-conditions` and `config push terms-and-conditions` run on the library's file-set functions** (and so do the `terms-and-conditions` steps of `pull all`, `pull all-static` and `push all-static`; `config delete terms-and-conditions` is not changed), as `config pull kba` does in the block above. A pull sends the same one request (`GET /openidm/config/selfservice.terms`) and writes the same files below the folder given with `-D`: the JSON `terms-conditions/terms-conditions.json` (no `_rev`, no modified properties, the keys in order, each text replaced by `{ "file": "<version>/<language>.html" }`) and one file `terms-conditions/<version>/<language>.html` for each text, with the same bytes (the text as the tenant has it, with a final newline when it has none, and a name that does not fit in a file name shortened with a checksum). A push sends the same one write (`PUT /openidm/config/selfservice.terms`), which changes the terms that the users of the tenant have to accept, with the texts in place of the references. The exit codes are the same: 0, and 1 after any failure, except in the cases named below. These things differ:

- **A pull is all or nothing, and refuses what cannot be written as a file.** A version or a language that is not a name that a file can have (`..`, `.`, the empty text), a version that has no name or has one that is not a text (a number), a translation that is not a text (an object, `null`, a number, a boolean), two versions with one name, two names that would have one file name (`a/b` and `a%2Fb`, or names that differ only in case or in Unicode form), and an answer of the tenant that is not an object or whose version is not an object, make the pull write no file at all and exit 1 with one line: `terms and conditions 'selfservice.terms': No file was written for the terms and conditions: the version ".." is not a name that a file can have.` (the reason is that of the library: `the version number 1 has no name that is a text`, `the text in "en" of the version "0.1" is not a text`, `... would have the file name of another text`, `the answer of the tenant is not an object`). A hostile name used to be refused with `'..' does not name an object: an id or a name is not a path`; a version without a name used to be written into the folder `undefined` and a number into the folder of that number, a translation that was not a text into the `.html` file as its JSON text (`null`, `5`, `{...}`), and two versions with one name into one file, the second one winning, without a word. An answer without `versions`, or a version without translations, is written as the JSON only, exit code 0 (it used to fail with the text of a `TypeError`).
- **A file that cannot be written no longer stops the others.** A pull whose text file or JSON file cannot be written (a folder at its place, a folder `terms-conditions` that is a file) still exits 1, but writes every other file (it used to write the texts first and stop at the first failure, so the JSON was not written after a failed text). The first line is `Error exporting terms and conditions`, then `Error writing <file>` and its cause, and, when the folder cannot be made, `Error creating the folder terms-conditions` and the same cause again; it used to be `Error saving <file>` and the code of the file system.
- **A file whose `_id` is not `selfservice.terms` is refused**: `push` exits 1 and sends nothing, and the refusal does not repeat the id. It used to write the entity named by the `_id` of the file (`undefined` for a file without one, and the text of an `_id` such as `../x` went into the path of the request: `PUT /openidm/x`). Only `terms-conditions/terms-conditions.json` and the texts that it refers to are read. A file that holds no list of `versions`, or a version that holds no `termsTranslations`, is still refused: exit 1 and nothing is sent, because the push writes the whole entity and would take the versions of the tenant away; the line is now `The file terms-conditions/terms-conditions.json holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.` under `Error importing terms and conditions`, where it was the text of a `TypeError` (`termsAndConditions.versions is not iterable`).
- **What a push does with a translation.** A translation that is a text is taken as the text and sent as it is; the push used to ignore it and read the file `<version>/<language>.html` in its place (and to fail with `ENOENT` when there was none), so a version that is not a name no longer matters for it. A translation that is a number, `null` or an object that is not a reference is refused (`the text "en" of the version "0.1" is neither a text nor a reference to a file`), where it used to be replaced by that file. A reference (`{ "file": "<version>/<language>.html" }`) is read as before, and a reference that leaves the folder `terms-conditions` (`../x.html`, an absolute path, an empty one, a drive letter, `..C:/x`) is refused as before with exit 1 and nothing sent, but with the lines of the library (`Error importing terms and conditions`, `Error processing terms-conditions/terms-conditions.json`, `the text "en" of the version "0.1" refers to a file that is not inside the folder terms-conditions`) in place of `The file reference '<reference>' must stay inside the config folder.` A reference that holds a placeholder (`${FOLDER}/en.html`) is refused too, also when `-E` holds a value for the name, because a pull writes every `${` escaped, so a reference never has one: it used to be filled in and the file read. A file that is not there is `The file of the text "fr" of the version "0.1" does not exist.`, where it was `ENOENT: no such file or directory, open '<path>'`; one that is a folder has `Error reading the file of the text "en" of the version "0.1"` and its cause; a missing `terms-conditions/terms-conditions.json` is `The file terms-conditions/terms-conditions.json does not exist.`, where it was `No terms and conditions file found: <path> does not exist.`
- **A pull writes a `${` of the tenant in the JSON as `\${`**, and a push reads it back as text. It used to write the `${` as it was, so that a push of what a pull had just written filled the name in from `-E`, `--env-file` or the environment of the process, or failed with `No value found for placeholder` for a name that had no value. A name that `-E` or `--env-file` holds a value for is still filled in again when it stands in a hand-written JSON without the backslash. The text of a file is written and read as it is: a `${NAME}` in it is still filled in by the push when `-E` or `--env-file` holds a value for `NAME`, and stays as it is otherwise (`\${NAME}` stays as written, see the entry on filling a placeholder once above); the environment of the process alone fills nothing.
- **The text of an error differs.** A failed push prints `Error importing terms and conditions`, then `Error processing <file>` and the cause one level below it (a refusal of the tenant has the same three nested headers as before); a failed pull prints `Error exporting terms and conditions` and then the error of the library. A script that matched a line after the first has to match the new text.
- **The files are written and read the way the other file-set functions do**, as the block of `kba` above says: the pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a folder `terms-conditions` that is a link leaving the working folder fails the pull. A push reads strict UTF-8 and does not read a link that leaves the folder. With `--debug` the line `ExportImportUtils.getFilePath: creating directory 'terms-conditions'` is no longer printed, and `-D a/../b` no longer leaves an empty folder `a` behind.

**`config pull internal-roles` and `config push internal-roles` run on the library's file-set functions** (and so does the `internal-roles` step of `pull all`, on Cloud and on ForgeOps; no list of static types has it), as `config pull kba` does in the block above. A pull reads the list of the internal roles (`GET /openidm/internal/role?_queryFilter=true`, one request, with the fields `condition`, `description`, `name`, `privileges` and `temporalConstraints`) and writes a file `internal-roles/<name>.json` for each role that has privileges, below the folder given with `-D`, with the same text (`_rev` kept, the keys in order). A push sends `PUT /openidm/internal/role/<id>` for each role of the files, without `_rev`, `_provider` and an empty `temporalConstraints`, and that write changes who may do what in the tenant: whoever holds a role may do more or less afterwards. The options and the exit codes are the same: 0, and 1 after any failure, except in the cases named below. These things differ:

- **`-n` reads the whole list, and a role is named by its id or its name the same way.** A pull that names a role (`-n`, `--role-name`, `--name`) used to ask the tenant for that name (`_queryFilter=name eq '<name>'`); it reads the same list as a pull of all the roles now and keeps the file of the role that has that name (`-i` did so already). When no file is left, the list is read once more to tell a role that has no privileges from one that is not there: `Internal role <name> has no privileges and is not exported.` and exit code 0 are as before; a role that the tenant does not have is `Internal role '<name>' not found.` (`Internal role with id '<id>' not found.` for `-i`), exit code 1, where `-n` printed `Error exporting internal roles to files`, `Error reading internal role <name>` and `InternalRole '<name>' not found`. The name of a role is looked for exactly as typed. `-n` reads the whole list and picks the role, so the recorded replay of `-n test-internal-role` (an end-to-end test) serves the full-list answer of its recording, which holds an older `_rev` of the role than the name query that the recording also holds; the snapshot of that test holds the older `_rev` now, and the recording is to be refreshed on a tenant (a follow-up).
- **A role that cannot be written fails on its own and is named by its id.** The roles are written in the order of their ids, whatever order the tenant answers in. A role whose name is missing, is not a text, or is not a name that a file can have (`..`, `.`, the empty text) is one failure and no file is written for it (it used to be the file `undefined.json` for a role without a name), and the summary names it by its id: `internal roles 'a1': its name is missing, is not a text or is not a name that a file can have: the file of a role is named after its name` and `1 of 2 internal roles failed:` with `- a1: ...` (`- ..: '..' does not name an object: an id or a name is not a path` used to name it by the name). Of two roles with one file name, also names that differ only in case or in Unicode form, the one whose id sorts first is written and the other fails (`internal roles 'a2': another object has the same file name (the name is kept by 'a1')`), exit code 1 (the later one in the answer of the tenant used to win without a word, and for the names that differ in case the second failed with the text of the path rule). With `-n` of a name that two roles have the file of the first is written and the other fails with that line; it used to fail with `2 internal roles '<name>' found` and write nothing. With `-n auditor` on a tenant that also has a role `Auditor` whose id sorts first, the named role is the one that loses the file name: nothing is written and the command exits 1 with that line (the old pull wrote `auditor.json`), because the role whose id sorts first keeps the name. **A role whose id is not one name of a request (it holds a slash, a backslash, `?`, `#`, `%`, a control character, a blank at an end, is `.` or `..`, or holds `${`) is refused on a pull**, with `internal roles '<id>': its id is not an id of this type: ...`; the pull used to write it with that `_id`, so that a push of the file could not be told from one that was written by hand. A role is written only when `privileges` is a list that has an entry (a text or an object that has a `length` used to count).
- **A pull of a tenant without roles that have privileges makes the folder.** It prints `No internal roles with privileges found to export.` as before, and the folder `internal-roles`, empty, is made; it used to make nothing. An entry of the answer that is not an object, or a list that is not one of roles, is one failed entry (`internal roles: the entry is not an object that holds an id that is a text` and `- (no id): ...`, exit code 1), where it was the text of a `TypeError` (`Cannot read properties of undefined (reading 'privileges')`) and the header `Error exporting internal roles to files`. A working directory that cannot be made (`-D` names a file, or a folder below one that cannot be written to) fails the pull whatever `--allow-failures` says, with `Error exporting internal roles` and the cause, and no summary; it used to fail every role on its own, and exit code 0 with `--allow-failures`. A file that cannot be written is named in the summary by its path (`- internal-roles/auditor.json: The path 'internal-roles/auditor.json' is a folder, not a file.`), where it was named by the name of the role and printed `Error saving <file>`.
- **A push reads the `.json` files of the folder `internal-roles`, and no other entry, and sends the roles in the order of their ids.** Every entry used to be read, in the order of the directory, so a `notes.txt`, a `.DS_Store` or a subfolder failed the run with exit code 1 and a line each; they are left alone now, and so is a file whose name ends in `.JSON` (upper case): only names that end in `.json` are read. **A file whose `_id` is missing, or is not one name of a request (`../x`, `a/b`, one with `${`), is refused**: that file fails with `Error processing <file>` and the refusal, which does not show the id, nothing is sent for it, the other files are sent, and the exit code is 1. It used to send `PUT /openidm/internal/role/undefined` for a file without an `_id`, and the text of an `_id` such as `../x` went into the path of the request (`PUT /openidm/internal/x`, outside the internal roles). Of two files with one `_id` the first is written and the second is refused (the one that the directory listed last used to win, exit code 0). A file that is not JSON, or has a name without a value, fails on its own as before, and the summary names it by its path (`- internal-roles/bad.json: ...`) and a role that the tenant refuses by its id (`- id-1: <the message of the tenant's answer>`), where it named the file by its name and the role by `Error updating internal role id-1`. `-n` and `-i` still select by the `name` and the `_id` that a file holds, never by the name of the file; `-n .` and `-n ..` are refused with the words of a pull under the first line `Error importing internal roles` (it was `Error importing internal roles from files`). A missing folder and a folder without a `.json` file are still one line and exit code 1 (`No internal roles folder found: ./internal-roles does not exist.`, `No internal role files found in ./internal-roles.`), and a name or an id that no file holds still ends the command, whatever `--allow-failures` says.
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as text. It used to write the `${` as it was, so that a push of what a pull had just written filled the name in from `-E`, `--env-file` or the environment of the process, or failed with `No value found for placeholder` for a name that had no value. A name that stands in a file that was written by hand, without the backslash, is still filled in from the three, and a file that has a name without a value fails on its own.
- **The text of an error differs.** A failed pull prints `Error exporting internal roles` (it printed `Error exporting internal roles to files`), a failed push `Error importing internal roles` once for each file that failed, then `Error processing <file or id>` and the cause one level below it. A script that matched a line after the first, or the name in a summary, has to match the new text.
- **The files are written and read the way the other file-set functions do**, as the block of `kba` above says: the pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a folder `internal-roles` that is a link leaving the working folder fails the pull. A push reads strict UTF-8 and does not read a link that leaves the folder. With `--debug` the line `ExportImportUtils.getFilePath: creating directory 'internal-roles'` is no longer printed, and `-D a/../b` no longer leaves an empty folder `a` behind.

**A selector that is not a plain name is refused before the command runs**: the value of every id selector (`-i`, `--id` and the options that end in `-id`, such as `--secret-id`) and of every name selector (`-n`, `--name` and the options that end in `-name`) of the commands outside `frodo config pull`, `push`, `promote` and `migrate` is checked once, before the command logs in or sends anything, and again after the questions of an interactive session were answered ([an id selector is a plain name in every command](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md), a record that extends [a selector is an id or a name, never a path](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md)). The library puts an id into the path of a request as it is: since frodo-lib 5.0.0-66 its request layer refuses a path that leaves its route, and what it cannot tell from a legal path is left to the command line. With frodo-lib 5.0.0-66, `frodo secretstore mapping delete -s 'a?b=c'` would have addressed the mapping `a` and deleted it.

- **An id must be a plain name**: not blank (a text that is made only of characters that show nothing, such as a zero width space, a word joiner, a Hangul filler or a braille blank, is blank), no blank at its start or end, not just a dot, none of `/`, `\`, `?`, `#`, `%`, `;` or `..`, and no control character (the line separator U+2028 and the paragraph separator U+2029 are control characters), lone surrogate, text direction control or invisible separator. A value that is not text (an option given without its value) is refused too. The command exits with code 1 and prints `error: option '<the option as declared>' argument is invalid.` and the rule; the message never repeats the value. An empty or blank value of any selector says so plainly, and names the option that selects all objects where the command has one (`The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.`; `--all` where the option has no short flag, and `The value must not be empty or blank.` where the command has none). It takes the place of the older messages of single commands (`The secret id (-i) must not be empty. To delete all secrets, use -a.`) for a value that is typed on the command line, and of the older text of the parser, which the 18 delete commands that are made with `selectorOption` printed (`An empty value never selects all objects: leave the option out to select all.`); the commands under `frodo config pull`, `push`, `promote` and `migrate` keep that older text.
- **A few ids may hold a slash**, because the platform has such ids: the ids of `frodo idm delete|export|import` (`emailTemplate/welcome`, `provisioner.openicf/zion`), of `frodo mapping delete|export|import|rename` (`sync/<name>`, `mapping/<name>`) and of `frodo service delete|export|import` (the global service `federation/common`) are one plain name or two joined by one `/`, and those of `frodo feature describe|install|validate` (`audit/activity/watchedFields/wildcard`) up to four. The entity ids of `frodo saml` and the profile ids of `frodo oauth cimd` are URLs that the command looks up or encodes, and get the check of a name. An id with more names than that, an empty name (`a//b`, `/a`) or a part that is not a plain name is refused.
- **A name** (`-n`, `--name`, `--<x>-name`) is refused only when it is not text, is blank (a text of characters that show nothing is blank) or holds a control character: a name may hold `?`, `/` (the root realm is `/`), `#`, `;` and blanks, and is looked up, never put into a path.
- **An option that names an object without those letters is checked the same way**, in a table of its own that is keyed by the command and the option: as an id, the managed object type (`-o, --managed-object` of `frodo idm count` and `frodo idm schema object|property|relationship`) and `--target-object`, the properties (`-p, --property`, `--sub-property`, `--reverse-property` of `frodo idm schema property|relationship`), `-t, --secretstore-type` of `frodo secretstore`, `-v, --version` of `frodo esv secret version`, `-c, --context` of `frodo script type describe`, `-t, --node-type` and `-v, --node-type-version` of `frodo node type describe`, `--llt-esv` (its negation `--no-llt-esv` is no typed value and passes) and `-t, --target` of `frodo admin`, `--auth-service` of `frodo feature validate`; as a name, `-a, --alias|--aliases` of `frodo secretstore mapping`, `-d, --domain` of `frodo realm add-custom-domain|remove-custom-domain`, `-s, --script` of `frodo script export|import`, `-v, --template-version` of `frodo app template describe` and `-u, --server-url` of `frodo server export|import`; as a realm, `--target-realm` of `frodo idm remote-proxy setup` (the same rule as the realm of a command).
- **Left alone**: the options that have the letters of a selector and name no object (the filters `frodo log fetch|tail -t`, `frodo debug journey -i|-u` and `frodo mapping delete|export -c`, the log key regular expression of `frodo log key delete -i` with `-a`, the credentials of `frodo idm remote-proxy`, the client id of a token request of `frodo admin get-access-token` and `execute-rfc7523-authz-grant-flow`, the subject of `frodo admin remove-static-user-mapping -i`, which is compared with the mappings and never put into a path, `--login-client-id` and `--sa-id`), and every selector of `frodo config pull`, `push`, `promote` and `migrate`, which find a file by the derived name of the selector.
- **A listed id is not sent either**: `frodo config delete`, and the delete commands that read a list and delete each id that the tenant lists with a request of their own (`frodo idm schedule|endpoint|locale delete`, `frodo email template delete`, `frodo esv secret|variable delete`, `frodo log exporter delete`, `frodo oauth publisher delete`, `frodo script delete -a` (with or without filters), `frodo node delete -a`, `frodo secretstore mapping delete -a`, `frodo oauth issuer delete -a`, `frodo oauth client delete -a`, `frodo app delete -a` (with or without `--no-deep`), and the journeys and the applications that `frodo config delete` deletes one by one), name an id that is not a plain name as a failed item, in the plan as in the run: no request is sent for it, the other items are deleted, and the exit code is 1 unless `--allow-failures` is given. The rule for the id of a listed connector definition, CORS configuration or service now also refuses a blank at the start or the end, a lone surrogate, the line and paragraph separators and a text of invisible characters only. The orphaned nodes that `frodo journey delete -a`, `frodo journey prune` and `frodo config delete` remove are checked the same way: an orphaned node whose id is not a plain name is a failed item, and the library is given the others. These commands read the list first and delete each id with a request of its own, as the library does when it deletes all of them, so what they send for the plain ids is what they sent before. What a library function deletes inside one call (the journeys that `frodo journey delete -a` deletes, the bulk deletes of themes and CIMD profiles, and the OAuth2 clients, SAML providers, mappings and connector that a deep `frodo app delete` deletes together with the application), the terms and conditions versions, connector servers and connector mappings of `frodo config delete`, and the other delete commands that loop over a list (`frodo role delete`, `frodo agent delete`, `frodo authz policy|set|type delete`, `frodo log key delete`, `frodo idm remote-proxy delete`) are not covered. The commands that look an object up by its name, or give the whole delete to the library in one call, send the id that the tenant gives as it is, and only what the request layer of the library refuses (a `.` or `..` segment, `%2f`, a backslash, `#`) is held back, so none of them is covered: `frodo script delete -n` and `frodo node delete -n` (the library looks the name up and deletes by the id that it found, in one call; an id with a slash, a `?`, a `;` or a blank at its start is sent, and `frodo node delete -n` sends it as it is listed, without the `-1` that the library puts on a custom node id that it is given); `frodo app delete -n --no-deep` (the id that the tenant gives for the name goes as it is into the delete; a deep `frodo app delete -n` is covered, see the entry on it at the top of this section); and `frodo mapping delete -a` with the connector mappings step of `frodo config delete` (one code path: the library also refuses a slash there, while an id with a `?` or a `;` inside it, a `;` at its end or a blank at its start is sent, and a `?` at its end is dropped with the query, so `x?` deletes `x`). From frodo-lib 5.0.0-83 the library refuses such an id for `frodo script delete -n`, `frodo node delete -n`, `frodo mapping delete -a` and `frodo role delete` (see the entry on the new library at the top of this section); `frodo app delete -n --no-deep` is as before. From frodo-lib 5.0.0-93 the library also refuses a listed id that holds a `?` or a `;` for `frodo journey delete -a` (see the entry on it at the top of this section). The failure label of `frodo journey prune` (the node id and the id of its type) and of a failed OAuth2 client of `frodo oauth client delete -a` writes a format character, such as a zero width joiner or a text direction control, out as `\uXXXX`; before, it was shown as it is. Up to frodo-lib 5.0.0-65 the library refused such ids function by function (for example `deleteScript`, `deleteCustomNode`, `deleteOAuth2Client`, `deleteApplication` and `deleteMapping` checked that the id is one name before they sent anything, and so refused a slash, a `?`, a `%`, a control character and a blank at either end); frodo-lib 5.0.0-66 to 5.0.0-82 check the path of every request in one place instead and no longer do that function by function, so with this release the commands that this entry lists as checked are covered by the CLI, and for the commands that it lists as not covered the missing check is a known limit that a follow-up change is to close.
- **What to change**: a script that passes an id with one of these characters has to pass the plain name that the tenant lists. There is no option and no environment variable that turns the check off.

**`config pull nodes`, `config pull endpoints` and `config pull schedules`, and the same three `config push` commands, run on the library's file-set functions** (and so do the `nodes`, `endpoints` and `schedules` steps of `pull all`, `pull all-static` and `push all-static`, where a list has them), as `config pull kba` does in the block above; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). The files are the same: `custom-nodes/nodes/<name>/<name>.json` with its script `<name>.js` for a node (`<name>` is the display name), `endpoints/<name>/<name>.json` with its script, and `schedules/<name>/<name>.json` with its script, below the folder given with `-D`; a pull reads the same list of the tenant and a push sends the same write for each object, except where a bullet below says otherwise. `-i`, `-n` and `--name`, `--filename-filter`, `--allow-failures` and the summary `N of M ... failed:` stay (`N` and `M` count objects, as they did: an object with several files that fails is one), and so do the texts `Custom node with id '<id>' not found.`, `Endpoint '<name>' not found.`, `Schedule '<name>' not found.` and the line for a folder that is missing. The exit codes are the same: 0, and 1 after any failure, except in the cases named below. These things differ:

- **A pull writes a `${` of the tenant as `\${`** in the JSON file, and a push reads it back as the text `${`. It used to write the `${` as it was, so that a push of what a pull had just written filled the name in from `-E`, `--env-file` or the environment of the process, or failed with `No value found for placeholder`. What shows in a standard pull is the `_queryFilter` of the built-in schedules `taskscan_activate` and `taskscan_expire`: `pull all` and `pull all-static` write `\${Time.nowWithOffset}` there now. A name that stands in a file that was written by hand or by an earlier version, without the backslash, is still filled in from the three, and a file that has a name without a value fails on its own. The file of a script is written as it is, as before.
- **A pull refuses what is not an object of the type, and names it by its id.** An id that holds `${`, a slash after the prefix (`endpoint/a/b` was written as `endpoints/a/a.json`), `..`, a blank at either end, a control character, a backslash, `%`, `?`, `#`, or a `;` at the start (an id that starts with `;`, `.;` or `..;`, with or without blanks before the `;`, such as `;x`; an id that holds a `;` later, `a;b` or `x;`, is written as before) (an endpoint or a schedule with such an id was written, and a push of it worked) or another text that is not one name, a custom node whose display name a folder cannot have (`..`), and a custom node or an endpoint whose script is not a text (it was written as files, with exit 0) is one failure: no file is written for it, the other objects are written, and the exit code is 1 (it was 0). The summary names the object by its id (`endpoints 'endpoint/a/b': its id is not an id of this type: ...`, then `1 of 2 endpoints failed:` for a tenant with one other endpoint, and `- endpoint/a/b: ...`; it named a custom node by its display name and the other two by their names). `-n` of a custom node that is refused for its script prints `Custom node '<name>' not found.` and exits 1; it wrote the files and exited 0. An entry of the answer whose id has no slash was written as `endpoints/undefined/undefined.json`; it is not an endpoint, and is left out quietly now, as the endpoints of the server and `linkedView` are.
- **Of two objects that would share a folder the one whose id sorts first is written, and the other fails** with `endpoints 'endpoint/collide': another object has the same folder name (the name is kept by 'endpoint/Collide')` and exit code 1. Names that differ only in case or in Unicode form failed before with the words of the path rule (`The path "endpoints/collide" is the same as "endpoints/Collide" on a file system that ignores case or Unicode form ...`), and two custom nodes with one display name and different ids were written into one folder, the last one won, and the exit code was 0. The objects are written in the order of their ids, whatever order the tenant answers in.
- **A push reads the folders of the objects, and refuses a file that is not an object of the type.** A file in the folder of the type (`endpoints/stray.txt`) failed the run with exit code 1 (`Error reading custom endpoint stray.txt`); it is left alone now and the exit code is 0. A file whose `_id` is missing (an endpoint or a schedule was sent as `PUT /openidm/config/undefined`, a custom node as a `POST` without an id) or is not an id of the type (`other/zion` was sent as `PUT /openidm/config/other/zion`, a write to another entry of the configuration; for a custom node, an id that is not one name) is refused: the file fails with `Error processing <file>` and the refusal, nothing is sent for it, the other files are sent, and the exit code is 1 (it was 0). Of two folders that hold one `_id` the first in the order of the folder names is sent and the other is refused with `The file <file> holds the same _id as the file <file>` (the later one won without a word, and the exit code was 0; a custom node sent both).
- **A push that names one object (`-i`, `-n`) or filters (`--filename-filter`) decides which folder holds which object on the file as the library will read it**, with the placeholders filled in from `-E`, `--env-file` and the environment of the process, and a `\${` read as the text `${`: `-n 'Zion filled'` finds a node whose file holds `Zion ${X}` when `-E X=filled` is given, and `-n 'Zion ${X}'` finds a node that a pull wrote (`Zion \${X}`), as before. A folder that the command did not name is left out, whether or not its file is JSON before the placeholders are filled in (a `${X}` where a number or a list stands makes a file JSON only once `-E` has filled it in); a folder whose file holds a placeholder without a value, is not JSON even filled in, or cannot be read is still read by the library and fails, so a broken file next to the named one fails the run, as before. A neighbour whose file is JSON but holds no object (`[1]`, `[]`, `"x"`, `5`, `true`) fails the run in the same way, with exit code 1 and the named object still sent (`The file <file> does not hold an object.`); the old code passed such a file (exit code 0), and a file that holds `null` failed on both. `-i` names the node by its id, whatever the file holds. A node that the library refuses (its script is not a text) is not found by `-n` (see above), and `-i` shows the refusal. The library takes the name itself now (see the block on the named pulls and pushes of the types with one list below).
- **A tenant that answers the list with something that is no list fails the pull with a sentence of its own**: a text, a number, `{}`, `{"result": "x"}` or `{"result": null}` give `Error reading the endpoints: the answer of the tenant holds no list` (`custom-nodes`, `schedules`), and an entry that is no object with an id that is a text is one failed object (`the entry is not an object that holds an id that is a text`); nothing is written and the exit code is 1. A bare `null` as the answer still fails with exit code 1 and the words of the library (`Cannot destructure property 'result' of ...`), as before. The old code broke with an error of the program (`Cannot read properties of undefined (reading 'filter')`, `customNodes is not iterable`), exit code 1, and for custom nodes with `{"result": "x"}` or a list of lists it wrote `custom-nodes/nodes/undefined/undefined.json` and `.js` and exited 0.
- **A pull of a tenant without objects of the type makes the folder**, empty (`custom-nodes/nodes`, `endpoints`, `schedules`; also for a tenant whose only schedule entry is the settings of the scheduler, which prints `No schedules found to export.` as before); it used to make nothing.
- **The text of an error differs.** A failed pull prints `Error exporting custom nodes`, `Error exporting custom endpoints` or `Error exporting schedules` (it printed `Error exporting custom node <name>` once for each object, and `Error exporting schedules to files` when the list could not be read), a failed push `Error importing <type>` once for each file that failed, then `Error processing <file or id>` and the cause one level below it. A pull that cannot write the files of an object names the object in the summary by its name, as before, and tells the error of the writer (`- zion-echo: The path 'endpoints/zion-echo' is a file, not a folder.`) where the cause was an `EEXIST` or `ENOTDIR` of the system; every file that failed is printed above the summary with its own error. A write that the system refuses names the file that was to be written (`EACCES: permission denied, open './endpoints/zion-echo/zion-echo.js'`), not the temporary file that the writer makes next to it. The summary counts objects: an object with two files that both fail is one failure (`1 of 3 endpoints failed:`), and a folder of the type that cannot be made fails every object that the pull gave (`3 of 3 endpoints failed:`), as before. A file that cannot be read or parsed on a push is named by its path (`- endpoints/broken/broken.json: ...`) and an object that the tenant refuses by its id (`- endpoint/zion-ping: fake tenant operation failed`, `- 4d61...-1: ...` for a custom node, which was named by its display name and had `Request failed with status code 500` as the cause). A reference that leaves the folder or names a file that is not there reads `the script refers to a file that is not inside the folder of the object.` and `The file of the script does not exist.`. A shell script that matches a line after the first, or the name in a summary, has to match the new text.
- **The files are written and read the way the other file-set functions do**, as the block of `kba` above says: the pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a folder `custom-nodes/nodes`, `endpoints` or `schedules` that is a link leaving the working folder fails the pull. A push reads strict UTF-8 and does not read a link that leaves the folder: the folder of one object that is such a link fails the push as one failed object (`Error reading file <file>`, `The link '<folder>' leads out of the folder of the file set.`, exit code 1), also when another object was named (a folder that is not read cannot be told from the named one); it was followed and pushed before. A push fails with exit code 1 in the same way for the folder of the type (`custom-nodes/nodes`, `endpoints`, `schedules`) or, for custom nodes, the folder `custom-nodes` when it is a link leaving the working folder (`Error listing the folder <folder>`, `The link '<folder>' leads out of the folder of the file set.`, nothing is sent; it was followed and pushed before), and for the JSON file of one object that is such a link (`Error reading file <file>`; it was read through the link and pushed before). A link that leaves the working folder at the place of a stray file in the folder of the type is read as a folder too, because the reader cannot tell a link to a file from a link to a folder without following it: the push fails with exit code 1 and `The link 'schedules/stray.txt' leads out of the folder of the file set.`, and the line above it names a JSON file below the link that does not exist (`schedules/stray.txt/stray.txt.json`); a stray file that is no link is left alone, and so is a link to a file inside the working folder (the old code failed every stray file of custom nodes and endpoints, and ignored it for schedules, where it now fails when it is such a link). For schedules, the folder of one object that is a link that leads nowhere or round in a loop fails the push in the same way (`The link '<folder>' leads nowhere.`, `The link '<folder>' leads round in a loop.`, exit code 1); schedules ignored it without a word before (exit code 0), and the other two types failed on it with other words. A pull that finds the folder of one object that is such a link fails that object in the same way (exit code 1, the other objects are written); it wrote through the link before.

**`config pull connectors` and `config pull connector-mappings`, and `config push connectors`, `config push connector-mappings` and `config push remote-proxies`, run on the library's file-set functions** (and so do the `connectors`, `connector-mappings` and `remote-proxies` steps of `push all-static`, and the `connectors` and `connector-mappings` steps of `pull all` and `pull all-static`; the pull of the remote proxies is the subject of the block after this one), as `config pull nodes` does in the block above; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). The files are the same: `sync/connectors/<name>.json`, `sync/mappings/<name>/<name>.json` with the file of each script beside it, and `remote-proxies/<name>.json`, below the folder given with `-D`; a pull reads the same list or configuration of the tenant (except where the bullet on a named pull says otherwise), and a push sends the same write for each object. `-i`, `-n`, `--allow-failures` and the summary `N of M ... failed:` stay, and so does the rule that a tree that uses the application layout leaves the connectors and the mappings that an application owns to `pull apps` and `push apps`. The exit codes are the same: 0, and 1 after any failure, except in the cases that the bullets below name, each with the code it had. These things differ:

- **A pull of the connector definitions writes a secret as a reference to an ESV, for the members that the library names.** A member that is called `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` or `token`, or one of the names that the entry on more member names above adds (in any case, with or without an underscore or a hyphen, the whole name and never a part of it), at any depth below `configurationProperties`, and holds a text that is not a reference (a reference with a default, `&{name|value}`, is replaced too), and any value that the tenant has encrypted (an object with `$crypto`), wherever it stands, is written as `&{esv.connector.<name>.<member>}`, and the pull prints one notice for each reference, naming the place and never the value. It wrote the encrypted value, or the text in the clear, as the tenant answered. **Every other member is written as the tenant holds it**, one that is called like that outside `configurationProperties` and one with a name that is not on the list (`headerPassword`, `privateKeyId`, `tokenEndpoint`) included: it is written in the clear when the tenant holds it in the clear (the library's list of names decides, and the old pull wrote every member as the tenant held it), so read a pulled file before it is committed. The members of a connector mapping are all written as the tenant holds them: the library's pull of the mappings makes no reference to an ESV. A push of a file with a reference is refused for an ESV that the tenant does not hold ([a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md)): create the ESV and its value first, or push with `--allow-unresolved-esv`, which `connectors`, `connector-mappings` and `remote-proxies` have now like the other commands that push a file set. The steps `connectors`, `connector-mappings` and `remote-proxies` of `push all-static` leave the list of the steps that are written without this check. A push of a file that holds an encrypted value, or a secret in the clear, writes it as it is, as before.
- **A pull writes a `${` of the tenant as `\${`** in the JSON file of a connector definition or a connector mapping, and a push reads it back as the text `${`, as the block above says for the other types. The file of a script is written as it is.
- **A pull refuses an entry whose id is not one name, and keeps one of two that give one file name.** A connector or a mapping whose name holds `${`, a slash or `..` is one failure on a pull: no file is written for it, the others are written, and the exit code is 1 (it was 0). Of two objects whose names give one file name on a file system that ignores case (`Collide` and `collide`), the first by id is written and the other is reported as `<type> '<id>': another object has the same file name (the name is kept by '<id>')` (a mapping: `has the same folder name`), exit code 1 as before; the old words were `The path "..." is the same as "..." on a file system that ignores case or Unicode form ... and that one was pulled already.`
- **A push refuses a file that is not an object of the type, and refuses both files that hold one id.** A push of a connector definition or a remote proxy whose file holds no `_id`, or an `_id` that is not `provisioner.openicf/` or `external.idm/` and one name, and of a mapping whose file holds no `name` that is a text, fails that file with `Error processing <file>` and the refusal, sends nothing for it, sends the other files, and exits 1 (it was 0, and a remote proxy file with no `_id` was sent under the name of the file). **Of two files that hold one `_id` (a mapping: one `name`), both are refused**: neither is sent, both are named (`The file <path> holds the same _id as the file <path>.`), nothing of the pair reaches the tenant, and the exit code is 1; it is so with `-i` too, when the id that was named is the one the two files hold, and a stale copy such as `zion-csv-old.json` next to `zion-csv.json` is such a pair. The other files are sent (a push of all the mappings sends nothing, see below). The old push of connector definitions and of mappings sent one of the two and exited 0, and the old push of remote proxies refused every file.
- **A push that names one object (`-i`, `-n`) finds the file by the `_id` (a mapping: the `name`) that the file holds**, on the file as the library will read it (placeholders filled in from `-E`, `--env-file` and the environment of the process), and no longer by the name of the file: a file `zion.json` that holds the `_id` of another object is not found for `-i zion`, and a file with any name that holds the `_id` is found. A name that no file holds prints `Connector definition '<name>' not found: no file in <folder> holds the _id '<id>'.` (`Remote proxy '<name>' not found: ...`, `Connector mapping '<name>' not found: no folder of <folder> holds the name '<name>'.`) and exits 1, as before. **A file next to it that cannot be read or is not JSON is left alone when the object that was named was found in another file**: the named object is written, the exit code is 0 as before, and one line says it (`The file <path> cannot be read as the JSON of a <type>, and the <type> that was named is in another file, so it was left alone.`). When the named object is not found while a file could not be read, the run fails with the error of that file (exit 1, as before), and so it does when the file of the named object itself is not JSON. **The file that was left alone may be the one that you meant**: when a half-saved newer file and an older good file hold one id, the older file is written and one line names the unreadable one, which is the only sign.
- **A folder whose name ends in `.json` in the folder of the type is not taken for a file** by a push of connector definitions or remote proxies: the old push tried to read it (`EISDIR`, exit 1); the library lists files only and leaves it alone (exit 0).
- **A pull that names one connector (`pull connectors -i` or `-n`) reads the list of the connectors** (`GET config?_queryFilter=_id sw 'provisioner.openicf'`, one request) and keeps the one that was named, where it read that one connector (`GET config/provisioner.openicf/<name>`). A name that the tenant does not hold prints `Connector definition '<name>' not found.` and exits 1, as before (the words of the failed read of that one connector are gone). A pull of one mapping reads the `sync` configuration, as before.
- **A push of all the connector mappings asks first when it would delete a mapping, and has `-y, --yes` and `-d, --dry-run`.** A push of all the mappings of a tree that does not use the application layout replaces the `sync` configuration of the tenant in one `PUT config/sync`, as before, and so deletes the mappings that the folder lacks: it did so without a word. It now reads the `sync` configuration first (`GET config/sync`, one request that was not made before) and, when the tenant holds a mapping that the folder lacks, shows which mappings it would replace, add and delete and asks on a terminal ([a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)); without a terminal it refuses, sends nothing and exits 1, naming `-y` and `--dry-run`. A folder that holds every mapping that the tenant holds, a folder with a file that gives no mapping name (the push fails by itself and sends nothing), and a tenant whose `sync` configuration holds no list of mappings (nothing could be deleted: the push is the first set of mappings, and it was a success before too) ask nothing; a mapping of the tenant that has no name is deleted by the replacement too, and the question counts it (`and 1 mapping without a name`). **If the read of the `sync` configuration fails and `-y` is not given, the push is refused** (`Error reading the mappings of the tenant`, exit 1, nothing sent); the old push sent the `PUT` without reading. `-y, --yes` asks nothing and reads nothing, so the one request is the `PUT`, as before: **a script that pushes all the mappings needs `-y` where the tenant can hold a mapping that the folder lacks.** `-d, --dry-run` prints the three lists, sends nothing, and **checks the folder as the push does**: a folder that the push refuses (a file that is not JSON or gives no name, two folders that hold one name, a script that leaves the folder or is not there, a `mapping/<name>` id, a folder that is a link out of the tree) fails the dry run with the words of the push and exit code 1, and the last line says that nothing was replaced. The one check that the dry run cannot make is the ESV placeholders that the files name: the library asks the tenant for the ESVs only when it is about to write, so a dry run does not refuse a placeholder that the tenant does not hold, and says so. A push that names a mapping (`-i`), and a push of a tree that uses the application layout, delete nothing, ask nothing and read only what they read before; `--dry-run` with `-i`, or in such a tree, is an error (exit 1, nothing is read). The `connector-mappings` step of `push all-static` asks too, once, before any step writes: see the block `config push all-static` asks before the `connector-mappings` step replaces the `sync` configuration, and has `-y, --yes` and `-d, --dry-run`, below.
- **A push of the connector mappings sends the sync configuration as the files hold it.** A push of all the mappings replaces the `sync` configuration, and a push that names one mapping, or of a tree that uses the application layout, adds the mappings one at a time (`GET config/sync` and `PUT config/sync` for each, nothing deleted); the library is asked for the mappings as they are stored (`legacyOnly`) on a pull, so that a push gives them back unchanged. The body keeps the members of each file in the order of the file; the old push sorted them. **The order of the mappings in the `sync` configuration is not kept**: a pull writes one folder for each mapping, and a push writes the mappings in the order of the folder names (as before). A folder that cannot be used (no `name` that is a text, a script file that is not there, a reference that leaves the folder, a file that is not JSON, two folders that hold one `name`) fails the replacement as a whole: nothing is sent and the exit code is 1, where the old push sent the other mappings. **In a tree that uses the application layout, where the mappings are written one at a time, a file that cannot be read fails alone**: the other mappings are written and the exit code is 1; the old push read every file first and sent nothing. A push to a tenant that holds no `sync` configuration (the read answers 404) now succeeds when it names a mapping or the tree uses the application layout: the library takes the missing configuration for an empty one and the `PUT` creates it (it was an error, `Error getting config entity sync`, exit 1); whether a tenant accepts that `PUT` for a configuration that does not exist was not tried against one.
- **A script of a mapping is read the way the library reads it.** A script is a member with `"type": "text/javascript"` and a `file`. A `file` that is a plain file name of the folder of the mapping (`zionToMatrix.onCreate.js`) is read from that folder and sent as `source`; a file that is not there is an error of that mapping (`The file of the script in "onCreate" does not exist.`), where the old push sent the mapping with the reference and exited 0. A `file` with a `/` or a `\` in it is a path of the IDM server and is not read: a path that stays inside the folder or is a file of the server (`script/x.js`, `scripts/x.js`, `./x.js`, `~/x.js`) is sent unchanged as the `file` member, exit 0 (the old push read such a path from the folder and put its text in when the file was there, and sent the reference unchanged when it was not). **A path that leaves the folder is refused as before**: one that goes up (`../outside.js`, `../../../outside.js`), is absolute (`/etc/hosts`), has a backslash that goes up (`..\outside.js`), or starts with a drive letter (`C:\x.js`) fails the mapping with `The file reference '<reference>' must stay inside the config folder.` (in a push that names the mapping, with the words of the library, see the block on the selector of six more types below), nothing is sent for it (a push of all the mappings sends nothing) and the exit code is 1; no file outside the folder is read. A `file` member of the mapping itself is no longer read: the old push of all the mappings replaced the `source` of the mapping with the text of that file; the library sends the member as it is, and a push of all the mappings still refuses one that leaves the folder. A mapping file that holds an `_id` of the form `mapping/<name>` is written to the configuration `mapping/<name>` (`PUT config/mapping/<name>`), where the old push put the entry into the `sync` configuration.
- **A push of the remote proxies no longer warns about a secret that was encrypted for another tenant or about an address with a fixed host**: a pull of the remote proxies gives the references and the notices where the value can be changed (see the block after this one). A file that holds a reference to an ESV is checked as the first bullet says. The files of a push are tried one by one: a file or a proxy that is refused fails alone (`1 of 2 remote proxies failed:` and the id), where the old push refused every file when one of them was refused and sent none.
- **The text of an error differs.** A failed push prints `Error importing connector definitions`, `Error importing connector mappings` or `Error importing remote proxies` once for each file that failed, then `Error processing <file or id>` and the cause one level below it; the summary names the file by its path and a write that the tenant refused by its id. A failed pull prints `Error exporting connector definitions` or `Error exporting connector mappings`. A folder that is missing prints `No connector definition folder found: <folder> does not exist.`, `No connector mappings to import: the folder '<folder>' does not exist.` or `No remote proxy files found in <folder>.`, with or without `-i` (a push that named an object printed `Connector definition file <name>.json not found in <folder>.`, `Connector mapping '<name>' not found: '<file>' does not exist.` or `Remote proxy file <name>.json not found in <folder>.`); an empty folder of mappings prints `Nothing was sent: the file set holds no mapping, and replacing the sync configuration with an empty list would delete every mapping.`, where the old words were `The sync/mappings folder holds no connector mapping: nothing was sent, because pushing it would write an empty list of mappings to the tenant.` A shell script that matches one of these lines has to match the new text.

**`config pull remote-proxies` runs on the library's file-set function** (and so do the `remote-proxies` steps of `pull all` and `pull all-static`), as `config push remote-proxies` does (the block above); the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). The files are the same, `remote-proxies/<name>.json` below the folder given with `-D`, with `_rev` kept and the keys in order. The options (`-i`, `-n`, `--allow-failures`), the summary `N of M remote proxies failed:` and the header `Error exporting remote proxies` stay, and a tenant without remote proxies writes nothing, as before. The exit codes are the same: 0, and 1 after any failure, except in the cases that the bullets below name, each with the code it had. These things differ:

- **A pull writes a secret as a reference to an ESV.** A member that is called `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` or `token`, or one of the names that the entry on more member names above adds (in any case, with or without an underscore or a hyphen, at any depth; the whole name and never a part of it, so `tokenEndpoint` and `privateKeyId` are not looked at) and holds a text that is not a reference (a reference with a default, `&{name|value}`, is replaced too), and any value that the tenant has encrypted (an object with `$crypto`), is written as `&{esv.remote.proxy.<name>.<member>}`, and the pull prints one notice for each reference, naming the place and never the value. It wrote the value as the tenant answered (the encrypted object, or a text in the clear) and warned only about a `password` or a `clientSecret` that was encrypted for the tenant; that warning is gone from this pull. Every other member is written as the tenant holds it. **A push of a pulled file needs an ESV of each such name that holds the value, also on the tenant that the file came from** (the old file held the value itself, encrypted or in the clear, and a push wrote it back): create the ESVs first, or push with `--allow-unresolved-esv`, which writes the reference and leaves the proxy without its secret until the ESV exists.
- **A pull writes a `${` of the tenant as `\${`**, and a push reads it back as the text `${`, as the blocks above say for the other types.
- **A proxy whose name a remote proxy cannot have is a failure.** A name is 1 to 100 characters, starts with a letter or a digit and holds only letters, digits, `.`, `_` and `-`. A proxy of the tenant with any other name gets no file, the other proxies are written, and the exit code is 1; the old pull warned that the name cannot be addressed, left the proxy out and exited 0. The `remote-proxies` step of `pull all` and `pull all-static` fails for such a proxy now. A script that has to go on adds `--allow-failures`, which keeps the exit code 0 as before ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)); on `pull all` and `pull all-static` the option covers every step. A pull that names such a proxy (`-i 'bad name'`) prints why it is left out and exits 1, also with `--allow-failures`, as before.
- **Of two names that give one file name** on a file system that ignores case (`Collide` and `collide`), the first by id is written and the other is reported as `remote proxies 'external.idm/collide': another object has the same file name (the name is kept by 'external.idm/Collide')`, exit code 1 as before; the old words were `The path "..." is the same as "..." on a file system that ignores case or Unicode form ...`. A pull that names the one that is not kept writes no file and exits 1 (it wrote the file and exited 0).
- **A pull that names one proxy (`-i` or `-n`) reads the list of the proxies** (`GET config?_queryFilter=_id sw 'external.idm/'`, one request) and keeps the one that was named. It read that one proxy before (`GET config/external.idm/<name>`), and sent no request at all for a `-i` value that is not a name that a remote proxy can have. A name that the tenant does not hold prints `Remote proxy '<name>' not found.` and exits 1, as before, also with `--allow-failures`. The words of before are gone: those of the failed read of that one proxy, and, for a value that no remote proxy can have as its name (`a/b`, `..`, `${ZION_ID}`, more than 100 characters, `__proto__`), `Remote proxy name "<name>" is not allowed: ...` with the rule that a name has to follow. A notice or a failure of another proxy is not shown.
- **The notice for a host that is written out is one for each proxy**, in the words of the library (`The host of instanceUrl and tokenEndpoint is written out in the file, ...`), where the old pull printed one warning that named every such proxy.
- **The text of an error differs.** A proxy that is left out is named by its id, `external.idm/<name>`, in the line that says why and in the summary. A file that cannot be written prints `Error writing remote-proxies/<name>.json` with the reason under `Error exporting remote proxies`, and the summary names the file by its path where it named the proxy. A shell script that matches one of these lines has to match the new text.
- **The files are written the way the other file-set functions write them**, as the block of `kba` above says: the pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a folder `remote-proxies` that is a link leaving the working folder fails the pull.

**`config pull themes` and `config push themes` run on the library's file-set functions** (and so do the `themes` steps of `pull all`, `pull all-static` and `push all-static`; `config delete themes` is not changed), as `config pull kba` does in the block above; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). A pull sends the same requests (the list of the realms when no realm is named, then `GET /openidm/config/ui/themerealm` for each realm) and writes the same files below the folder given with `-D`: `realms/<realm>/themes/<theme>/<theme>.json` and, next to it, one file for each page of the theme (`journeyHeader.html`, `accountFooterScriptTag/en.html`, and so on), with the same bytes. A push sends the same writes, one `PUT /openidm/config/ui/themerealm` for each realm, in the order of the folders `realms/*`, with the body that it sent before; `-i, --theme-id` and `-n, --theme-name` still push the one theme into the themes of the realm and still need a single realm. The options, the aliases and the exit codes are the same: 0, and 1 after any failure, except in the cases named below. The table `test/unit/ConfigManagerThemesFakeTenant.test.js` pins the exit code, the requests with a hash of every body, the files and the words of each row; its 121 rows were run on the old code as well, and 71 of them are equal on the new code, the 50 that differ are the things below (104 of the rows were recorded on the old code before the move, and 17 were added after it). These things differ:

- **A theme that cannot be pulled or pushed fails alone, and the others are written.** The summary counts themes (`1 of 1 theme failed:`) and names each failed theme (`alpha/loc-id`, the file of a push), with the words of the library: `themes 'alpha/loc-id': a locale is not a name that a file can have`. A realm whose themes cannot be read counts as one failed theme and the line is the finding of the library (`themes 'alpha': the realm could not be read (HTTP 500)`); a write of the themes of a realm that the tenant refuses fails every theme of the realm, one line for each. Before, a theme or a page that could not be used failed its realm: a pull wrote nothing of it, a push sent nothing, and the summary counted realms.
- **A theme without an `_id` that is a text, or without a name that is a text, is not pulled, and fails in a push.** A pull wrote a theme with no `_id`, or with a number for an id, under the folder of its name, and a theme with no name under the folder `undefined` (exit code 0); it prints one line for each (`themes 'alpha/no-name-id': it has no name that is a text`), writes the other themes and exits 1. A push sent such a theme (exit code 0); it fails the file (exit code 1), and the other themes of the realm are still sent.
- **A pull says in one line why a name is refused, and which of two names that give one folder name was kept.** A theme named `..` was refused before too (`'..' does not name an object: an id or a name is not a path`, and the summary counted the realm); it is one failed theme now (`themes 'alpha/dots-id': its name is not a name that a folder can have`), and a name with a slash is still written percent-encoded (`a%2Fb`). Of two themes whose names differ only in case, or in Unicode form, the first is written and the second is one failed theme (`another object has the same folder name (the name is kept by 'alpha/one-id')`), exit code 1, as before; the old line named the path and the file system. A realm whose name is a path (`..`, `a/b`) is never asked for: `themes '..': it is not the name of a realm: a request is never sent for it`.
- **A push refuses both files that hold one `_id`.** Two folders of themes with one `_id` fail both (`holds the same _id as the file ...`), and neither of the two is written; the old push wrote the last one, without a word. A folder of a theme without its JSON, a file that is not JSON and a page that a file does not hold fail that theme alone (exit code 1, the others are sent), as before for the exit code and with the words of the library.
- **A file next to the file of the named theme that cannot be read is left alone, with a warning** (`push themes -i` or `-n`: `The file ... cannot be read as the JSON of a theme, and the theme that was named is in another file, so it was left alone.`, exit code 0), as `push endpoints` does; a file that cannot be read when no theme was named, or when the named theme is not found, still fails.
- **A named pull of a theme that cannot be read, or that the library refuses, exits 1 whatever `--allow-failures` says**, see the block on the named pulls and pushes of `scripts`, `themes` and `services` below. A theme that the realm does not have, and a list of realms that cannot be read, exit 1 whatever the option says, as before; a failed read of the realm exited 0 with the option.
- **An empty or absent folder of themes sends nothing.** A realm whose folder `themes` is empty used to send a `GET` and a `PUT` of the themes of the realm; it sends no request now. A push that names a realm without a themes folder still fails with `No themes to import: the folder '<dir>/<realm>/themes' does not exist.`, and a push of every realm still skips such a realm with a warning.
- **A link that leads out of the tree fails its realm or its theme** (`The link 'realms/alpha/themes' leads out of the folder of the file set.`, exit code 1), also when the link is the file of a page; the old code followed it, or skipped it, with exit code 0.
- **A pull writes a `${` of the tenant in the JSON as `\${`**, and a push reads the JSON back as the text `${`, as the blocks above say for the other types. The text of a page is written as the tenant holds it, with its `${` as it is.
- **The check for an ESV that does not exist covers the themes, and `--allow-unresolved-esv` is new on `frodo config push themes`** (it is in the list of the block above). A theme whose JSON or pages name `&{esv.<name>}` for an ESV that the tenant does not hold, or whose ESVs cannot be read, is refused as one failed theme (exit code 1, nothing sent for it) unless the option is given; it was written. **The check does not read the two script tags of a theme** (`journeyFooterScriptTag` and `accountFooterScriptTag`): they are sent as base64, so a placeholder in them is not checked; the help of the command says so. `push all-static` no longer lists `themes` among the steps that write without the check.
- **The text of an error differs.** A failed push prints `Error importing themes` and, for each failed theme, `Error processing <file or realm/id>` and the cause one level below it; a failed pull prints one line for each finding of the library (`themes 'alpha/loc-id': a locale is not a name that a file can have`) and the summary, where it printed `Error exporting theme '..' of realm 'alpha'` and the cause. A script that read the words of an error, or the name of a realm in the summary, has to read the new ones.
- **The files are written and read the way the other file-set functions do**, as the block of `kba` above says: a pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed and a read-only file is replaced, and a push reads strict UTF-8 and does not read a link that leaves the folder. As for the other file-set types, with `--debug` the line `ExportImportUtils.getFilePath: creating directory '<folder>'` is no longer printed, and `-D a/../b` no longer leaves an empty folder `a` behind.
- **Could not verify: the push of themes to a Cloud tenant.** The recordings of `push themes` replay and pass (2 tests, 4 snapshots) and the bodies that the CLI sends are equal by hash to the old ones, but no new recording was made: the answer of a real tenant to the `PUT` that the library sends was not seen. The replay of the push of every realm needs the order alpha, bravo, root; the library takes the root realm first, so the CLI asks it for the realms in the order of their folders.

**`config pull services` and `config push services` run on the library's file-set functions** (and so do the `services` steps of `pull all` and `pull all-static` on Cloud and on ForgeOps, and of `push all-static`; `config delete services` is not changed), as the block of `themes` above says. A pull sends the same requests (for each realm, `POST .../realm-config/services?_action=nextdescendents` for the list, then for each service a `GET` and a `POST ...?_action=nextdescendents` for its next descendents) and writes the same files below the folder given with `-D`: `realms/<realm>/services/<service>.json` and, for the next descendents of a service, `realms/<realm>/services/<service>/<descendent>.json`. A push sends the same writes, one `PUT` for each service and then one for each of its next descendents, realm by realm in the order of the folders; the root realm of a Cloud tenant is skipped as before. `-i, --service-id` (alias `-n, --name`) still names the service by its type id, `_type._id`, which is the id of a service (its `_id` is empty). The exit codes are the same: 0, and 1 after any failure, except in the cases named below. The table `test/unit/ConfigManagerServicesFakeTenant.test.js` pins the same things per row; its 137 rows were run on the old code as well, and 65 of them are equal on the new code, the 72 that differ are the things below (106 of the rows were recorded on the old code before the move, and 31 were added after it). These things differ:

- **A service that cannot be pulled or pushed fails alone, and the others are written; a pull that names a service no longer fails for another one that cannot be read.** The summary counts services (`1 of 3 services failed:`) and names each failed one by `<realm>/<id>` (a push: by the path of its file), with the words of the library (`the service could not be read (HTTP 500)`). `pull services -i <id>` or `-n <id>` used to read every service of the realm and fail, exit code 1 and nothing written, when another service could not be read; it writes the named one and exits 0. A service without a usable `_type._id` (no type, a number) is not pulled (one finding, exit code 1; it was written under `undefined`) and fails in a push, where the other services of the realm are written (the old push stopped on the file).
- **A named pull of a service that cannot be read, or that the library refuses, exits 1 whatever `--allow-failures` says**, see the block on the named pulls and pushes of `scripts`, `themes` and `services` below. A service that the realm does not have (`Service 'Nope' not found.`), and a list of realms that cannot be read, exit 1 whatever the option says, as before. The old code exited 0 with the option for a failed read, and wrote a service with an id such as `a/b` under a path and exited 0.
- **A service with a next descendent that cannot be used is not written at all, nor its other descendents.** The library reads every file of the folder of the descendents before it writes the service. A next descendent with no id, no type, an id that is not one name, a file that is not JSON, or one whose placeholder no value fills fails the service (`The file realms/alpha/services/id-repositories/noid.json holds no _id and _type._id that are texts.`, exit code 1); the old push wrote the service and the descendents before the bad one (`PUT .../T/undefined` for one without an id).
- **An id of a service or of a next descendent that is not one name is refused**: a slash, a backslash, `..`, `.`, `?`, `#`, `%`, a control character, a blank at either end, or the empty text. A pull prints one finding and writes no file for it (exit code 1); a push fails the service and sends nothing for it (`its id is not an id of this type: it is not one name (...)`). The old push sent a request whose path held the slash or the query (`PUT .../services/a/b`, `a?b`, `.../T/a/b`).
- **A pull writes no `location` member**, and a push does not need to remove it: the old pull wrote the `location` that the tenant adds to a service, and a push took it out before it wrote.
- **A pull writes a `${` of the tenant as `\${`** in the settings of a service and of a next descendent, and a push reads it back as the text `${`. A pulled `selfService.json` holds `\${realm}` where it held `${realm}` (the lines `forgottenPasswordConfirmationUrl` and `userRegistrationConfirmationUrl`).
- **`DataStoreService` is never written, and the pull says so**: one line on every pull of a realm that has it (`services 'alpha/DataStoreService': this service is never written to a file set`; the old pull left it out without a word). A pull that names it prints the line and then `Service 'DataStoreService' not found.`, exit code 1, as before. A push of the file of `DataStoreService` is unchanged.
- **A push refuses what the old push ignored**: a file of a service that holds a `nextDescendents` member with next descendents in it (the next descendents of a service are the files of its folder: **delete the member** from a file that a hand wrote; an empty list, `"nextDescendents": []`, as fr-config-manager writes it, is accepted and not sent), and a folder of next descendents without the file of its service (`holds next descendents and there is no file of their service: orphans.json`); both fail that service (exit code 1; they were ignored, exit code 0). Two files that hold one `_type._id` are both refused (`holds the same _type._id as the file ...`); the old push sent the last. Two next descendents of one service that hold one id and one type are refused (`holds a next descendent that another file of the folder holds as well`).
- **A pull of a realm in which one service holds two next descendents with one id and two types writes nothing for that realm and exits 1** (`Error exporting services`, then `The file set holds the path 'realms/alpha/services/id-repositories/one.json' twice.`). The old pull wrote the later of the two and lost the other without a word. The library reads the whole realm before the command narrows, so the same happens when a pull of the realm names another service (`-i email`), and `--allow-failures` does not change it, because the pull itself failed and not one service. The library does not yet name the clash as a finding, so the words are those of its writer (https://github.com/rockcarver/frodo-lib/issues/1312). **What to change**: give one of the two next descendents another id in the tenant and pull again.
- **A pull keeps one of two names that give one file name, and says so**, as for themes: two services whose ids differ only in case, or in Unicode form, give one failed service and exit code 1 (`another service has the same file name (the name is kept by 'alpha/é')`), and the same for two next descendents of one service (`another next descendent of the service has the same file name`); the old pull said so with the path and the file system. **Which of the two is written can differ**: the library takes the services, and the next descendents of a service, in the order of their ids (`SAME` before `same`), where the old pull took them in the order that the tenant listed them: the file is `SAME.json` where it was `same.json`.
- **A file next to the file of the named service that cannot be read is left alone, with a warning, and a link that leads out of the tree fails its realm or its service** (the link as the file of a service, or as the folder of its next descendents, too; the old code followed it, or skipped it, with exit code 0), as the block of `themes` above says.
- **`--allow-unresolved-esv` is new on `frodo config push services`** (it is in the list of the block above): a service whose settings or next descendents name `&{esv.<name>}` for an ESV that the tenant does not hold, or whose ESVs cannot be read, is refused as one failed service unless the option is given; it was written. `push all-static` no longer lists `services` among the steps that write without the check, and says `cors` and `managed-objects` only.
- **The text of an error differs**, as for themes: a failed push prints `Error importing services` and `Error processing <file or realm/id>` with the cause one level below it; a failed pull prints one line for each finding (`services 'alpha/oauth-oidc': the service could not be read (HTTP 500)`), where it printed `Error exporting service <realm>/<id>` and the cause.
- **Could not verify: the push of services to a Cloud tenant.** The recordings of `push services` replay and pass (3 tests, 6 snapshots), the bodies are equal by hash, and the files of a pull are the bytes that `pullServicesConfig` gives; no new recording was made.
- **What to change**: nothing for a tree that a pull wrote, unless it holds two files with one theme `_id` or one service `_type._id` (drop one), a service file with a `nextDescendents` member that has next descendents in it (delete the member), or an id that is not one name (rename it in the tenant). A tree that fr-config-manager wrote, with `"nextDescendents": []` in a service file, is pushed as it is. A script that reads the words of an error, the name of a realm in the summary, or `location` in a pulled file has to be changed.

**`config pull` and `config push` of `authn`, `password-policy`, `org-privileges`, `secretstore-mappings` and `email-templates` run on the library's file-set functions** (and so do the steps of the same names of `pull all`, `pull all-static` and `push all-static`), as `config pull connectors` does in the block above; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). The files are the same: `realms/<realm>/realm-config/authentication.json`, `realms/<realm>/password-policy/<realm>_user-password-policy.json` (`user-password-policy.json` for the root realm), `org-privileges/<id>.json`, `realms/<realm>/secret-mappings/<id>.json`, and `email-templates/<name>/<name>.json` with the pages, messages and style sheet of the template next to it. The commands, options and aliases stay, and so do the delete commands.

- **Secrets: only the shared secret of the authentication settings is looked at.** A pull of `authn` writes `security.sharedSecret` and `defaults.security.sharedSecret` only when each is absent, `null`, a reference to a secret (`&{name}`) or `{ "$string": "&{name}" }` (the form that a Cloud tenant answers); a realm whose settings hold a clear text there fails (`a secret is never written in the clear`, no file for that realm, the other realms are pulled, exit code 1; it wrote the text and exited 0). A push of a file that holds a clear text there is refused as one failed item and sends nothing for it (exit code 1; it sent the text). A reference is checked as the entry on `--allow-unresolved-esv` above says. **The library does not look for secrets in the other four types**: the rule that writes a member called `key`, `secret`, `password`, `sharedKey` or `clientSecret` (in any case, with or without an underscore or a hyphen, at any depth) and a value that the tenant has encrypted (an object with `$crypto`) as a reference `&{esv.<type>.<object>.<member>}` is in the library's pull of the connector definitions (the block above) and is not in its pulls of the password policy, the organization privileges, the secret mappings and the email templates: a member called `password` that one of them holds in the clear is written to the file in the clear, with no notice, as before. The names that the pulls of the connector definitions, the remote proxies and the SAML providers take for secrets are more than these five since frodo-lib 5.0.0-91 (the entry on more member names above). The body of a push of the authentication settings has no `_rev`, as before.
- **A pull writes a `${` of the tenant as `\${`** in the JSON of a configuration, a mapping, a policy and a template, and a push reads it back as the text `${`, as the blocks above say for the other types. The texts of an email template (pages, messages, style sheet) are written as the tenant holds them.
- **A pull refuses a realm, an id or a name that is not one name of a file, and keeps one of two that give one file name.** A realm with a blank at its end (`a `) was asked for and written as a folder of that name (exit code 0) by `authn`, `password-policy` and `secretstore-mappings`, and the realms `.`, `..`, `%2e%2e` and `a ` of `org-privileges` were asked for (`GET config/..OrgPrivileges`) and written; each is now one failure with no request (exit code 1). A secret mapping whose id is a path (`../x`, `/etc/x`, `C:\x`), is `%2e%2e`, has a blank at its end or holds a backslash or a line break was written as a file (exit code 0), and an email template whose name holds a slash or a placeholder was written as a folder; each is now one failure, no file is written for it, the others are written, and the exit code is 1. Of two objects whose names give one file name on a file system that ignores case (`Collide` and `collide`), the first by id is written and the other is reported as `<type> '<id>': another object has the same file name (the name is kept by '<id>')` (a template: `has the same folder name`), exit code 1 as before.
- **A pull that names a realm the tenant says it does not offer is a notice, and so is the root realm of a Cloud tenant.** A realm that does not offer the authentication settings (`authentication settings 'bravo': the realm does not offer this type of object`) no longer fails the pull (exit code 0; it was 1). The root realm of a Cloud tenant has no authentication settings, password policy or secret mappings: a pull that names it prints `<what> 'root': the root realm of a Cloud deployment has no objects of this type` and exits 0 (the three printed nothing). A realm that has no organization privileges (the tenant answers 404) when no realm was named is a notice (`organization privileges 'bravoOrgPrivileges': it does not exist`, exit code 0); when it was named it fails, as before.
- **A push refuses a file that is not an object of the type, and refuses both files that hold one id.** The refused file fails alone, nothing is sent for it, the other files are sent, and the exit code is 1 ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). Before, `authn` sent a file that holds a list and not an object (`PUT`, exit code 0). A file of the password policy whose `_id` is not `fieldPolicy/<realm>_user` was sent: a file with the id `sync` replaced the `sync` configuration of the tenant (`PUT config/sync`), and so did the entity that a file in the wrapped format held next to the policy; a file for another realm's policy was written as that realm's. A secret mapping file that holds no `_id`, an `_id` that is not one name (`esv-a/b`) or a `secretId` that is not its `_id` was sent to the tenant under the `secretId`. An email template file with the id of another entity (`managed`) or of another template than the one of its folder was sent under the id that it held, and a file with no `_id` stopped with `Cannot read properties of undefined (reading 'replace')`. A file of organization privileges that holds no id or the id of another entity was refused before as well; only the words differ. **Of two files that hold one `_id`, both are refused**: neither is sent, both are named (`The file <path> holds the same _id as the file <path>.`), the exit code is 1, and so with `-i` when the id that was named is the one the two files hold; the old push sent both, one after the other, or refused the file that was named after another id.
- **A push that names one object (`-i`, `-n`) finds the file by the `_id` that the file holds** (`push org-privileges`, `push secretstore-mappings`, `push email-templates`), on the file as the library will read it (placeholders filled in from `-E`, `--env-file` and the environment of the process), and not by the name of the file: a file `bravoOrgPrivileges.json` that holds another id is not found for `-i bravoOrgPrivileges` (`Organization privileges configuration 'bravoOrgPrivileges' not found: no file in ./org-privileges holds the _id 'bravoOrgPrivileges'.`). A name that no file holds exits 1, as before (`Secret mapping 'esv-nosuch' not found.`, `Email template nosuch not found in ./email-templates.`). **A file next to it that cannot be read or is not JSON is left alone when the object that was named was found in another file**: the named object is written and one line names the file that was left alone (`The file <path> cannot be read as the JSON of a <secret mapping, template, privileges configuration>, and the <same words> that was named is in another file, so it was left alone.`); the exit code is 0 (it was 1 for the secret mappings and the email templates, which read every file). **The file that was left alone may be the one that you meant**: when a half-saved newer file and an older good file hold one id, the older file is written and that line is the only sign. When the named object was not found while a file could not be read, the run fails with the error of that file.
- **A pull that names one organization privileges configuration reads what a pull of all of them reads, and keeps the one that was named** (`pull org-privileges -i` or `-n`: the list of realms, the privilege assignments and the configuration of each realm, where it read one: `GET config/alphaOrgPrivileges`; with a realm given, the privilege assignments and the configuration of that realm). A name that no configuration has prints `Organization privileges configuration '<name>' not found.` and exits 1, as before. **`pull secretstore-mappings -i` keeps its requests** (the list of the mappings of a realm was read already), and **`pull email-templates -i` or `-n` still reads that one template**, with one request (`GET config/emailTemplate/<name>`) and no list: a template that the tenant does not have is one failed item that names it (`email templates 'emailTemplate/nosuch': the tenant has no email template of this name (HTTP 404)`), exit code 1 as before, also with `--allow-failures`, which keeps only the failures of a pull of all of them). A pull of all the email templates leaves out an entity of the tenant whose id starts like the id of a template and is none (`emailTemplateSettings`); the old pull wrote it as `email-templates/undefined/undefined.json`.
- **A push of the whole folder of the organization privileges and of the secret mappings still reads the list of realms of the tenant and does not send the file of a realm that the tenant lacks.** `GET global-config/realms` is sent first, as before. The file of a realm that the tenant does not hold (`org-privileges/zionOrgPrivileges.json`, `realms/zion/secret-mappings/esv-zion.json`) is left alone, exit code 0, and nothing is created for it (an IDM `PUT` of a configuration that is not there creates it, so without the list a tree that a pull made from a tenant with more realms would leave `zionOrgPrivileges` behind in the other tenant, and the other tenant would answer the secret mapping with a 404). The old push said nothing about such a file; this one says it with `--verbose` (`Skipping 'zionOrgPrivileges': it is not the configuration of a realm of the tenant, nothing to import.`; for a folder of the secret mappings, `Skipping the folder 'realms/zion': the tenant has no realm of that name, nothing to import.`). The file of the root realm of a ForgeOps tree (`org-privileges/privileges.json`, `realms/root/secret-mappings/...`) is left alone in the same way by a push to a Cloud tenant, which has no root realm of its own: exit code 0, as before. A list of realms that cannot be read fails the push (`Error pushing org privileges`, `Error importing secret mappings`, exit code 1), as before. A push that names an object (`-i`, or a realm for the secret mappings) reads no list, as before. **A named push of the root configuration to a Cloud tenant is refused** (`push org-privileges -i privileges`: `The file org-privileges/privileges.json holds the id of the organization privileges of the root realm, which a Cloud deployment does not have.`, exit code 1, nothing sent): the library refuses an id that the deployment does not have, and the old push sent `PUT config/privileges`. A push of the organization privileges no longer prints `Skipping privilegeAssignments: no privilegeAssignments.json in 'org-privileges'.` for a folder that holds none.
- **A file that is not a folder of a template is left alone by a push of the email templates**: `email-templates/notes.txt` was read as a folder and failed (`ENOTDIR`, exit code 1); the library lists the folders and leaves a file alone (exit code 0).
- **A missing folder, and a named realm without its file, still fail the push whatever `--allow-failures` says, with the words they had**: `No realms folder found to import authentication settings from: ./realms`, `No authentication file found to import.`, `There is no 'realms' folder in '.', so there are no password policies to push.`, `There is no password policy file for realm '<realm>': expected '<file>'.`, `No org-privileges folder found to import from: ./org-privileges`, `There is no secret-mappings folder for realm '<realm>': expected '<folder>'.`, `No email templates folder found: ./email-templates does not exist.`, `No email template folders found in ./email-templates.`. `push password-policy` still prints `Updating password policy` first. **A named root realm (`push authn /`, `push password-policy /`, `push secretstore-mappings /`) on a Cloud tenant needs no file or folder** and sends nothing, exit code 0, as before: a Cloud tenant has no root realm of its own for these three types; a mapping that is named in it (`push secretstore-mappings / -i <id>`) is not found (`Secret mapping '<id>' not found.`, exit code 1), as before. **`push authn root` reads the name `root` as the root realm**, as before (on a Cloud tenant nothing is sent; on a ForgeOps tenant the file of the root realm is pushed); the other commands take `root` for a realm of that name, a realm below the root realm as `alpha` is: `push secretstore-mappings root`, `pull authn root`, `pull password-policy root`, `pull org-privileges root` and `pull secretstore-mappings root` send the requests that they sent before (only the words of a failure differ), and `push password-policy root` with no file for it says what it said (`There is no password policy file for realm 'root': expected 'realms/root/password-policy/root_user-password-policy.json'.`). **One edge differs for that name**: a tree that holds `realms/root/password-policy/root_user-password-policy.json` fails the realm `root` of `push password-policy` (exit code 1, nothing sent: the CLI finds the file, and the library asks for `user-password-policy.json` for a realm of that name), where the old push sent the file as the policy `fieldPolicy/root_user`. **A folder whose name ends in `.json` in the place of a file fails the push for all five types** (`The path '<path>' is a directory, not a file.`, exit code 1, as before; the library alone would have left it alone for the organization privileges and the secret mappings, so the CLI says that such an entry is a file that cannot be read). The folder of a realm that holds no file of the type, when no realm was named, is skipped with a note of the library (`authentication settings 'bravo': the file set has no file realms/bravo/realm-config/authentication.json for this realm`).
- **The order of the writes is the library's.** A push of the whole folder of the organization privileges writes `alphaOrgPrivileges`, `bravoOrgPrivileges`, then `privilegeAssignments` (it wrote `privilegeAssignments` first), and a push of the authentication settings of a ForgeOps tenant writes the root realm before `alpha` (it wrote `alpha` first). The same objects are written; a push that is stopped halfway, or whose first write is refused under `--allow-failures`, leaves a different subset than before. The table pins the order of these two pushes (`in the order of the writes`); the other three types push several objects as well, and the table sorts the requests of those rows, so the order of their writes is not pinned.
- **The files are written and read the way the other file-set functions do**, as the block of `kba` above says: a pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed (the old pull wrote through the link and overwrote the file that it led to, which may lie outside the working folder) and a read-only file is replaced (the old pull failed with exit code 1). A push does not read a file that is a link leading out of the folder: it fails that file as one failed object (`The link '<path>' leads out of the folder of the file set.`, exit code 1, nothing sent for it); the old push sent the content of the file that the link led to. **The folder of a realm that is a link leading out of the folder** (`realms/alpha`) fails that realm in a push of the whole folder of `authn`, `password-policy` and `secretstore-mappings`, with the same words (`The link 'realms/alpha' leads out of the folder of the file set.`): nothing is sent for it, the other realms are pushed, and the exit code is 1 ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)); the old push followed the link for `authn` and `secretstore-mappings` and sent the files that it led to, and left the folder alone without a word for `password-policy`. **A folder that is a link leading out of the folder is refused wherever it stands**, where the old commands followed it: in a push, the folder `realms` (`authn`, `password-policy`, `secretstore-mappings`) or the folder of the type (`org-privileges`, `email-templates`) that is such a link fails the whole push (`The link 'realms' leads out of the folder of the file set.`, exit code 1, nothing sent), also with `--allow-failures`, because no single object failed; in a pull, the folder of a realm (`realms/alpha`) or the folder of the type that is such a link is not written to: nothing is written behind the link, the realm (or each object of the type) fails with `The link '<path>' leads out of the folder of the file set.`, the other realms are pulled, and the exit code is 1 (the old pull wrote the files into the folder that the link led to, exit code 0). **`--allow-failures` forgives the failed realm of a linked realm folder** in a push of the whole folder of `authn`, `password-policy` and `secretstore-mappings` (exit code 0, the failure printed, the other realms pushed) and in the push of a named realm for `authn` and `password-policy`; the push of a named realm of `secretstore-mappings` lists the folder of the realm before the run starts, so there the refusal is a hard failure, exit code 1 whatever the option says. The table pins each of these cases.
- **None of the five pushes deletes anything.** Each sends a `PUT` for each file and no `DELETE` (the table of `test/unit/ConfigManagerStaticTypesFakeTenant.test.js` holds every request of its 307 push scenarios: 187 `PUT` and 58 `GET`, no `DELETE`, no `POST`), so they need no question of [a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md). The authentication settings and a password policy are one object for each realm and are replaced as a whole by their `PUT`, as before.
- **The text of an error differs.** A failed push prints `Error importing <what>` (`authentication settings`, `password policies`, `organization privileges`, `secret mappings`, `email templates`) once for each file that failed, then `Error processing <file or id>` and the cause one level below it, and the summary line `N of M <noun> failed:` names the file by its path or the write by its id (`alpha/esv-matrix`, `emailTemplate/reset`); it printed `Error importing alpha realm authentication settings`, `Error importing the password policy of realm 'alpha'`, `Error pushing org privileges` or `Error importing secret mapping 'esv-matrix' of realm 'alpha'`, and named the realm or the object by its name. A failed pull prints one line for each realm or object that could not be read, `<what> '<id>': <what the library says>` (`organization privileges 'alphaOrgPrivileges': it could not be read (HTTP 500)`, `secret mappings 'alpha': the realm could not be read (HTTP 500)`), where it printed the error of the read with the request that failed; the words of an error of the tenant that a realm's pull carries are the library's, on one line. A script that reads these words has to read the new ones.
- **Could not verify: the Cloud push of the authentication settings and of the password policy.** The recordings of those two pushes replay and pass with the new code, but no new recording was made: the real tenant's answer to the `PUT` that the library sends (the settings without `_rev`, the policy through `importConfigEntities`) was not seen. The root realm of a ForgeOps deployment, which the old tests of the CLI covered for three types (the authentication settings, the password policy and the organization privileges) and which the table cannot play on a Cloud tenant, is covered by the rows of the table that run on a ForgeOps login of the fake tenant (`a ForgeOps tenant`: the pull and the push of the root realm, with and without its file); of the ten commands (a pull and a push of each type) only `pull authn` runs on a classic deployment, and the other nine refuse it.
- **What to change**: nothing for a tree that a pull wrote, unless it holds two files with one id (drop one), a file of the password policy, secret mappings or email templates with an id that is not its own (give it the right id, or the push now refuses it), or a clear shared secret in the authentication settings (give a reference to an ESV). A script that reads the words of an error has to read the new ones.

**`config push all-static` asks before the `connector-mappings` step replaces the `sync` configuration, and has `-y, --yes` and `-d, --dry-run`**: the step pushes all the mappings of the folder, which replaces the `sync` configuration of the tenant in one `PUT config/sync` and so deletes the mappings that the folder lacks; `push all-static` did so without a word, and its help said that it "asks no question". A command that can delete more than the one object it names asks first ([the record](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)), as `config push connector-mappings` does since the block above.

- **The question comes before any step writes.** `push all-static` now reads the `sync` configuration first (`GET config/sync`, one request that was not made before) and, when the tenant holds a mapping that the folder lacks, shows which mappings it would replace, add and delete and asks on a terminal. The answer no sends nothing at all, from any step (the steps that come before the mappings in the order of the push, such as the audit configuration and the metadata, do not write either), and the command exits 1. Without a terminal it refuses in that case, sends nothing and exits 1, naming `-y` and `--dry-run`; `--allow-failures` does not change that, because a refusal is not a failed step. If the read of the `sync` configuration fails and `-y` is not given, the push is refused too (`Error reading the mappings of the tenant`, exit 1, nothing sent).
- **`-y, --yes` goes ahead without asking, and without the read.** The requests are the ones that the push sent before. **A script that runs `push all-static` needs `-y` where the tenant can hold a mapping that the folder lacks.**
- **No question, and no read for it, when nothing could be deleted by the replacement**: a folder without `sync/mappings` (the step is skipped, with the warning it always had), a folder `sync/mappings` that holds no mapping folder or cannot be listed (the step refuses the empty list, or fails with its own words, as before, deletes nothing, and the other steps still run), and a tree that uses the application layout, where the mappings are written one at a time and none is deleted. A tenant that holds only mappings that the folder also holds, or none, or no `sync` configuration, is read once and asked nothing.
- **`-d, --dry-run` is a dry run of the whole command: no step sends anything, and nothing is asked** (with `-y` or without it: the dry run wins). The run checks the tree as a push does, then shows the plan of the `connector-mappings` step (and of the `managed-objects` step, see the top of this section), the one of `config push connector-mappings --dry-run` (which mappings it would replace, add and delete, and the check of the folder as the push makes it: one read, `GET config/sync`), and ends with one block that names every other step that a push would run and says that the dry run did not look at them, so it says nothing about them. Exit code: 0 when the plan was shown and the folder passes the checks; 1 when the check fails, with the words of a push (`--allow-failures` keeps the exit code at 0, as it does for a step of a push), or when the tree has nothing to push. A tree without `sync/mappings`, a tree in the application layout (the step adds mappings one at a time and deletes none) and a classic deployment have nothing to show for the mappings step: nothing is read, nothing is sent, and the block says why in one clause and lists the steps. A check that failed is said to have failed (the words of a push are above it), not to have been looked at. **The ESV placeholders that the files name are not checked against the ESVs of the tenant, for any step: an unresolved placeholder is seen only by the real push.**
- **The usage examples of `push all-static` carry `-y` or `--dry-run`**, so that they open no prompt.

**`config pull scripts` and `config push scripts` run on the library's file-set functions** (and so do the steps of the same name of `pull all`, `pull all-static` and `push all-static`), as `config pull connectors` and `config pull authn` do in the blocks above; the library's rule is [the library turns configuration into file sets through the type's own read and write](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md). The commands, options, aliases and the layout of the folder (`realms/<realm>/scripts/scripts-config/<id>.json` and `scripts-content/<context>/<name>.js`, and `<name>.groovy` for a Groovy script) do not change, and the bytes of a pulled script and the body of the `PUT` of a pushed one are the same; what follows is what a run does differently. A table of the real command against the fake tenant (`test/unit/ConfigManagerScriptsFakeTenant.test.js`) runs 332 scenarios on the old code and on this code: 164 are the same, byte for byte (the requests, the exit code, the files and the words), 168 differ, and each of those has one of the causes below.

- **A pull writes a `${` of the tenant as `\${`** in the JSON of a script, and a push reads it back as the text `${`, as the blocks above say for the other types. The text file of the script is written as the tenant holds it.
- **A pull writes the scripts of every language.** The old pull skipped a script that is not JavaScript, without a word, also when it was named. This pull writes a script whose language is Groovy as `scripts-content/<context>/<name>.groovy` and every other script as `<name>.js`, each with its `scripts-config/<id>.json` ([the library writes and reads the scripts of every language in the file sets](https://github.com/rockcarver/frodo-lib/pull/1348)). `pull scripts -n 'Groovy Matrix'`, `-i <id>` and `-p <prefix>` take such a script like any other and exit 0, so a tree has more files than the old pull wrote. A push is not changed: it reads the text file that the script config names, whatever the ending of the file. The counts of the scenarios above (164 the same, 168 different) were taken before this change and have not been counted again.
- **A pull refuses an id, a name, a context or a realm that is not one name of a file, and keeps one of two scripts that give one file.** An id with a slash, a backslash, a line break or a blank at its end, `.`, `..`, `%2e%2e`, a name that a file cannot have, and a placeholder opener in an id are each one failure of the pull (`scripts 'alpha/<id>': its id is not an id of this type: ...`, `its name or its context is not a name that a file can have`, `its id holds a placeholder opener, which an id never holds`): no file for that script, the others are pulled, the exit code is 1. The old pull wrote such an id under an encoded name and exited 0. A realm that is not a name of a folder (`..`, `a\b`) is one failure with no request, and a realm whose name is too long for a folder fails with no request. A push fails for a folder of `realms` that is not the name of a realm, even when the folder holds no folder of scripts (a stray folder next to a good realm): a name with a `?`, a `#`, a `%` (`100%`, `a%b`, `a%2fb`) or a backslash (`a\b`), with a blank at its start or at its end (` lead`, `trail `; a no-break space is a blank too), or with a control character (a tab, a carriage return, an escape). It was a warning (`Warning: no script config defined in realm ...`), and is now the failure `It is not the name of a realm: a request is never sent for it.` with the name printed escaped; the other realms are pushed, and the exit code is 1. A folder with a blank inside its name, a `;`, a `:`, a `*`, a quote, `(copy)`, or a dot or an underscore at its start is still a warning. Two scripts, or two realms, whose files are one file name (on a file system that does not tell `Collide` from `collide`, or because a name is shortened) are a clash: the later one is named with the earlier (`one of its files has the same name as a file of another object (the name is kept by 'alpha/<id>')`) and is not written.
- **A pull by name or by id reads the list of the realm and keeps the script that was asked for** (`GET realms/alpha/scripts?_queryFilter=true`); the old pull asked the tenant for the name (`?_queryFilter=name eq "<name>"`) and, for an id, read the list and kept the script. `-p, --prefix` keeps the scripts whose name starts with a prefix, as before, and reports the refused scripts and the clashes of those scripts only. A pull by name keeps the findings of the script that was named, and no other. **A pull by name takes every script that has the name**: two scripts of one name in two contexts are both written, where the old pull refused with `2 scripts found`; in one context the second is a clash. A recording of the old read by name is not replayed any more: the e2e test of `pull scripts -n 'Library Script'` replays the recording of the pull of all of them, which holds the list of the realm.
- **The failure summary of a pull counts files.** A script is two files, so a failed pull says `1 of 3 files failed:` where it said `1 of 2 scripts failed:`, and names the file by its path or the script by its id (`realms/alpha/scripts/scripts-config/<id>.json`, `alpha/<id>`). A failed push still counts scripts (`1 of 3 scripts failed:`) and names the file that failed by its path.
- **The text is encoded by the push, and the line `No change in script <name> - skipping update` is gone.** The library encodes the text of a script before it writes it, so a text that looks like base64 (`YWJj`) is text and is encoded (the old push took it for a text that was encoded already and sent it as it was). A script that the tenant holds as it is still gets no `PUT`, as before; the line that said so is gone. Every other `PUT` has the same body, byte for byte, as before.
- **A push refuses a file that is not a script of the type, and refuses both files that hold one id.** The refused file fails alone, nothing is sent for it, the other files are sent and the exit code is 1 ([a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). A file is refused when it holds a list and not an object, has no `_id` or an `_id` that is not one name, has a name that is not a text or is blank, has a `script` member that is not a reference to a file, refers to a file by a placeholder, by a path that leaves the folder of the scripts, by a path that is not there or is a folder. The old push sent some of them or failed with other words.
- **A push that names one script (`-n`, `-i`) leaves a file that cannot be read, and a script with a blank name, alone when the named script is in another file**: one line says it and the exit code is 0 where it was 1. When the named script is in no file, the push fails with the words of the broken file, as before.
- **A pull of all the scripts that names the root realm of a Cloud tenant says so**: `scripts 'root': the root realm of a Cloud deployment has no objects of this type` (exit code 0, no request, as before), and a pull that names a script in that realm prints `The root realm of a Cloud tenant has no scripts: nothing to pull for '<x>'.`
- **The two files of a script are written one by one**: when the configuration file cannot be written, the text file is still written, and the failure names the file (the old pull stopped at the script).
- **The words of a failure differ.** A failed push prints `Error importing scripts` once for each file that failed, then `Error processing <file or id>` and the cause one level below it; a failed pull prints `Error exporting scripts`, and the library's findings are printed as `scripts '<id>': <what is wrong>`. It printed `Error importing script '<name>' of realm '<realm>'`, `Error updating <realm> realm script`, `Error reading <realm> realm scripts`, `Error exporting script '<name>' of realm '<realm>'` and named the script by its name. The progress line and the closing line (`Finished exporting scripts.`, `Finished importing scripts.`, and `... with errors.` after a failure) are printed as before. A script that reads the words of an error has to read the new ones.
- **A name, an id or a realm that holds a control or format character is printed with it escaped.** `pull scripts -n 'No<ESC>[31mThing'` for a script that no realm has prints `Script 'No\u001b[31mThing' not found in realm 'alpha'.`, a push prints `Script with id 'no\u001b[31mid' not found in the script config of realm alpha.`, and a folder `realms/no<RLO>realm` without scripts is named `no\u202erealm` in the line that says so; the old lines printed the character itself, and with it what a terminal does with it.
- **The file system is handled as the other file-set functions do**, as the block of `kba` above says: a pull writes through a temporary file that is renamed onto the file, so a link at its place is replaced and not followed (the old pull wrote through the link and overwrote the file that it led to, which may lie outside the working folder), and a read-only file is replaced (the old pull failed with exit code 1). A pull through a folder that is a link leading out of the tree (for example `scripts-content`) is refused as well: the file fails, nothing is written outside the working folder, and the exit code is 1 where the old pull wrote through the link and exited 0. A push does not read a file that is a link leading out of the folder: it fails that folder or file (`The link '<path>' leads out of the folder of the file set.`, exit code 1, nothing sent for it); the old push sent the content of the file that the link led to.
- **What is kept, with its words and its exit code, whatever `--allow-failures` says**: a pull that cannot read the list of realms, and a pull by name or by id that cannot find or read the script it was asked for (nobody has it, the realm that it is looked for in cannot be read or does not exist, the library refuses it: the old pull forgave a refused script under the option, with exit code 0); a tree without the folder `realms` (`There is no 'realms' folder in '<folder>', so there are no scripts to push.`), a named realm without the folder of the script configurations (`No script config defined in realm <realm>. Expecting directory ./realms/<realm>/scripts/scripts-config`; this holds for a folder that is missing, and not for a link that leads nowhere: see the first case below), a script that was named and is in no file, and a named script without one realm to look in (`For a named script, specify a single realm`). A realm without the folder, when no realm was named, is the warning `Warning: no script config defined in realm <realm>. Expecting directory ...`, and the push goes on. `root` as the realm of a push is the root realm, as before.
- **Two edge cases where this code differs from the old code, and that stay as they are.** (1) `push scripts <realm> --allow-failures` without `-i` or `-n` (with one of them it exits 1), where the folder `realms/<realm>`, its folder `scripts`, or the folder `realms` itself is a link that leads nowhere: the old push exited 1 (`No script config defined in realm <realm>. Expecting directory ...`); this push prints the failure (`Error importing scripts`, with `The link '<the link>' leads nowhere.` at the end of the chain of causes) and the line `The exit code stays 0 because --allow-failures was given.`, and exits 0. Without the option it exits 1, on both. A named realm without the folder of the script configurations fails whatever the option says when the folder is missing, and not when it is a link that leads nowhere. (2) A realm that is literally named `realms` and cannot be read: `pull scripts --allow-failures` takes its failure for the failure of the list of realms, which no option forgives, and exits 1 where the old pull exited 0. The output says what failed (`scripts 'realms': the realm could not be read (HTTP 500)`); without the option the exit code is 1, on both; a sub-realm `realms/x` is not affected.
- **A push does not delete anything.** It sends a `GET` and a `PUT` for each script and no `DELETE` and no `POST` (the table holds every request of its push scenarios), so it needs no question of [a command that can delete more than the one object it names asks first](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).
- **ESV placeholders in the text of a script: nothing changes.** The check of [a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md) covers the text of a script, as it did; no other member of a script is checked, and `--allow-unresolved-esv` keeps its help on `push scripts`.
- **What to change**: nothing for a tree that a pull wrote, unless it holds two script files with one id (drop one) or a script file that is not an object with an id (fix or remove it), and a script that reads the words of an error or the failure counts has to read the new ones. A pull by name that matched two scripts of one name in two contexts now writes both.

**`config pull` and `config push` of `scripts`, `themes` and `services` ask the library for the object that `-i`, `-n` and `-p` name** ([the selector of scripts](https://github.com/rockcarver/frodo-lib/issues/1322), [the selectors of themes and services, with the order of the realms](https://github.com/rockcarver/frodo-lib/issues/1323)), and so do the steps of the same name of `pull all`, `pull all-static` and `push all-static`. `pull services -i` still reads every service of the realm and keeps the named one, because the selector of a pull of services reads only that one, which would be other requests. The commands, options and files do not change, and the requests and their bodies change in the first two cases below only. These things differ:

- **In a sub-realm, a named push of themes or services writes the named object only.** `push themes alpha/sub -n <name>` (or `-i <id>`) and `push services alpha/sub -i <id>` wrote every theme or service of the folder of the sub-realm, because the command narrowed the folders of a top-level realm only. As before, they then say that the object was not found and exit 1 ([themes and services in a sub-realm](https://github.com/rockcarver/frodo-cli/issues/1812)).
- **A push of every realm no longer writes the other realms twice when a folder is named `realms/__default__realm__`.** `push themes` and `push services` took that name for every realm, so the other realms were written again. Each realm is written once.
- **A named pull that does not deliver the object exits 1 whatever `--allow-failures` says**, for `themes` and `services` as for `scripts` ([a named pull that cannot find or read its object](https://github.com/rockcarver/frodo-cli/issues/1691)): the read of the realm or of the object fails, the library refuses it, another object keeps its file or folder name, or, for a service, one of its next descendents is refused, or one of the realms that hold it cannot read it (`-i` without a realm). Since the entry on a named pull at the top, no failure of a named pull is forgiven, also a file that cannot be written or a realm that cannot be listed. The summary of such a pull does not say that the exit code stays 0.
- **A named pull says why the object is not delivered**: for a theme or a script that the library refuses, or whose name another one keeps, it prints that line and the summary where it printed `Theme named '<name>' not found in realm '<realm>'.` or `Script '<name>' not found in realm '<realm>'.`.
- **A named pull reports a second object of the same name that it cannot write**: of two themes with one name, or two scripts with one name of which one is refused, the one that cannot be written is a failure (exit code 1, also with `--allow-failures`) where the pull wrote one and said nothing.
- **A theme of the realm that has no usable `_id` no longer fails a named pull of another theme** (exit code 0; it was 1 with `1 of 2 themes failed`).
- **`pull scripts -p` reports only what it selects**: a refused script, or a clash, of a script whose name starts with none of the prefixes is not reported (exit code 0 where it was 1).
- **A named push names the other files that it cannot use.** When the named object is found, a file next to it that holds no usable id (no `_id` or `_type._id`, an id that is not one name), or a folder of next descendents without the file of its service, is left alone with a line (`<type> '<path>': the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone`) where it was passed over without a word. When the named object is not found, it is a failure next to the `not found` line; the exit code is 1 with or without `--allow-failures`, as before.
- **A folder of a theme without its JSON next to the named theme is left alone** (`The file <path> cannot be read as the JSON of a theme, and the theme that was named is in another file, so it was left alone.`, exit code 0; it was 1).
- **A file of the named object that the library cannot use, next to another one of that name that it can**, still fails the push; the line says `The file <path> holds the object that was named and cannot be used; a push of all the objects says why.` where it gave the reason.
- **`push themes` of every realm prints `Skipping realm '<realm>': it has no themes folder.` before the failures of the writes**, not between them.
- **A named theme pull that cannot make the folder of the theme** (a file, or a link that leads out of the tree, stands in the way) also names that folder (`Error creating the folder realms/<realm>/themes/<name>`). The exit code and the files are the same.
- **What to change**: a script that relies on `--allow-failures` to keep the exit code of a named pull at 0 now gets 1 when anything of that pull fails.

**`config pull` and `config push` of `nodes` (the custom nodes), `endpoints`, `schedules`, `locales`, `internal-roles` and `email-templates` ask the library for the object that `-i` and `-n` name** ([the selector of the types with one list](https://github.com/rockcarver/frodo-lib/pull/1450)), and the steps of the same names of `pull all`, `pull all-static` and `push all-static` call the same library functions. A pull of `email-templates` did so already. The commands, options and files do not change. The requests and their bodies are the same, except where a push names a locale or an internal role in the first three cases below. A pull or a push without `-i` and `-n` is not changed. These things differ:

- **A push names a locale or an internal role by what its file holds with the placeholders filled in** from `-E`, `--env-file` and the environment of the process, as the other types do. A file whose `_id` (or the `name` of a role) is a placeholder that fills to the named one (`uilocale/${LANG}` with `-E LANG=fr`) is sent; it was reported as not found and nothing was sent (exit code 1; it is 0 now).
- **A plain file and a second file that a placeholder fills to the same `_id` are both the named one now.** The file whose path sorts first is sent and the other fails as a duplicate (`The file <file> holds the same _id as the file <other>.`, exit code 1). The plain file was sent and the second was passed over (exit code 0).
- **A push that names a locale or a role no longer sends a file of another one that is JSON only once it is filled** (`"n": ${NUM}` with `-E NUM=1`): it was sent along with the named one. When the named file is such a file, the push exits 0; it was sent and then reported as not found (exit code 1).
- **A neighbour that the library cannot read fails a named push of `nodes`, `endpoints` and `schedules`** (exit code 1, the named object is still sent), also a file that writes one member name twice or holds a placeholder in the name of a member. Such a file of another object was passed over (exit code 0); a push of all the objects failed it already. A named push of `email-templates` leaves it alone with the line of a file that cannot be read (exit code 0), with two exceptions. When the named template's own file writes a member name twice, the neighbour fails too and nothing is sent (exit code 1, as before; the neighbour was left alone with that line). A neighbour folder with a JSON file and a name that is not one name of a file (it holds a backslash, a control character or `C:`) fails, and the named template is still sent (exit code 1; the folder was left alone with that line, exit code 0).
- **A named pull of `internal-roles` reports every role of the name**: a second role of that name that the library refuses is a failure (exit code 1, also with `--allow-failures`). It was passed over (exit code 0).
- **A named pull that cannot make the folder of its type** (a file stands where `endpoints`, `schedules`, `custom-nodes/nodes`, `locales` or `internal-roles` belongs) names each file that it could not write and no longer says as well that the folder cannot be created. The exit code is the same.
- **`push email-templates -i` of an id that two folders hold** prints the line of each folder without `Error reading file <file>` above it. Both are refused as before and nothing is sent.
- **What to change**: before a named push of a locale or a role, check a tree that holds placeholders in an `_id` or a `name`, and keep one file for one `_id`.

**`config pull` and `config push` of `org-privileges`, `secretstore-mappings`, `remote-proxies`, `connectors`, `connector-mappings` and `managed-objects` ask the library for the object that `-i` and `-n` name** ([the selector of six more types](https://github.com/rockcarver/frodo-lib/pull/1454)), and the steps of the same names of `pull all`, `pull all-static` and `push all-static` call the same library functions. The commands, options and files do not change, and the requests and their bodies are the same. A pull or a push without `-i` and `-n` is not changed. These things differ:

- **A named push of a connector mapping or of a managed object type with a script whose `file` leaves its folder** says so in the words of the library (`The file <file> cannot be used: a script of the mapping refers to a file outside the folder of the mapping.`, and `managed object` for a type) where it said `The file reference '<reference>' must stay inside the config folder.` Nothing is sent and the exit code is 1, as before. A push of all of them keeps the old words.
- **A named push whose named object the library cannot use for a reason that it cannot tie to the object** (its file writes a member name twice or holds a placeholder in the name of a member, or two files hold its id) also fails the neighbours that cannot be read (`Error parsing JSON from <file>`, and they are counted in the summary), which were left alone with a line, and a push of a managed object type then no longer says that a folder without its JSON was left alone. Nothing of them is sent and the exit code is 1, also with `--allow-failures`.
- **A named pull that cannot make the folder of its type** (a file stands where `org-privileges`, `remote-proxies`, `sync/connectors`, `sync/mappings`, `managed-objects` or `realms/<realm>/secret-mappings` belongs) names each file that it could not write and no longer says as well that the folder cannot be created. The exit code is the same.
- **`pull secretstore-mappings -i` makes no empty folder** `realms/<realm>/secret-mappings` for a realm that holds no mapping of that id.
- **`pull secretstore-mappings -i` no longer fails on an entry of the tenant without an id**: the command stopped with `Cannot read properties of undefined (reading 'indexOf')` and exit code 1, and the named mapping is written now (exit code 0).
- **What to change**: nothing for a tree that a pull wrote. A script that reads the words of a failure of a named push has to read the new ones.

### Node.js version matrix changes in 5.x

- 5.x is tested on Node.js 26 only, and building frodo from source (the npm
  package) requires Node.js 26 (`engines.node >= 26`). The release binaries
  embed the Node.js 26 runtime and have no Node.js requirement at all.

---

## Upgrading to 4.x

### From 3.x

- Dropped support for Node.js 18 and 20; Node.js 22, 24, and 26 are tested.

**Export extraction is the default, and `-x` now means the opposite.** In 3.x
the export commands extracted scripts and server properties into separate
files only when asked (`-x, --extract`). In 4.x they extract by default, and
`-x, --no-extract` turns extraction off. A 3.x command line that passes `-x`
still runs, but it now keeps that content inline. The long form `--extract`
no longer exists and is rejected. This affects `config export`,
`script export` and `server export`.

| 3.x command line                | Same result in 4.x and later    |
| ------------------------------- | ------------------------------- |
| `frodo config export -A -x ...` | `frodo config export -A ...`    |
| `frodo config export -A ...`    | `frodo config export -A -x ...` |

**Removed options**:

| Removed option                                            | Replacement                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-s, --separate-mappings` (`config export`, `idm export`) | None needed: sync mappings are always written to separate files.                                                                                                     |
| `-o, --separate-objects` (`config export`, `idm export`)  | None needed: managed objects are written to separate files whenever extraction is on, which is the default; `-x, --no-extract` keeps them in one `managed.idm.json`. |

Both options are gone from every 4.x release and from 5.x, and a command line
that passes one is rejected as an unknown option. The 5.0.0 prereleases
5.0.0-15 to 5.0.0-25 declared them on `config export` again by mistake: the
command accepted them and did nothing with them. To get separate files from
`config export`, use `-A` (with `-D <directory>`).

---

## Maintaining This Guide

When a release removes or deprecates a command, alias, or option:

1. Add the removal to the **target major's** section (e.g. "Upgrading to
   5.x / From 4.x") as a table row: removed spelling, canonical replacement.
2. Keep the README's breaking-changes summary in
   [.github/README.md](.github/README.md) as a short list that links here
   for the full detail.
3. Verify against the built binary before publishing: every alias listed
   as removed should actually be rejected (`frodo <alias> -h` falls through
   to root help).
4. When a release renames a command, keep the old name as a transition alias
   (`withAlias('old-name', 'transition')`, see
   [record 0049](docs/decisions/0049-an-alias-is-named-in-the-description-and-the-old-name-of-a-renamed-command-stays-as-a-transition-alias.md))
   and list the rename as a table row: old name, new name, and that the old
   name is still accepted. The help shows `(formerly: old-name)` and typing
   the old name prints a notice on stderr. When a later major release removes
   the alias, move the row to the removed aliases and verify it as in step 3.
