<!-- README.md for GitHub; the one for NPM is ../README.md. -->

# Frodo CLI (@rockcarver/frodo-cli) - Export, import, and manage PingOne Advanced Identity Cloud configuration

A command line interface to manage PingOne Advanced Identity Cloud environments, ForgeOps deployments, and classic deployments. Frodo-cli is powered by [frodo-lib](https://github.com/rockcarver/frodo-lib), a hybrid (ESM and CJS) library to manage PingOne Advanced Identity Cloud environments, ForgeOps deployments, and classic deployments.

Frodo-cli also ships a turn-key **[MCP server](#mcp-server)**: point any MCP-compatible client (Claude Code, Claude Desktop, VS Code Copilot, and others) at `frodo mcp server start`, using a connection profile you've already saved, and it can discover and operate on your tenant through the same capabilities the CLI itself uses — no separate server to build or host.

## Quick Nav

- [Quick start](#quick-start)
- [New in 5.x](#new-in-5x)
- [About](#about)
- [Considerations](#considerations)
- [Installing](#installing)
- [Usage](#usage)
- [MCP Server](#mcp-server)
- [Request features or report issues](#feature-requests)
- [Contributing](#contributing)
- [Maintaining](#maintaining)

## Quick start

### For the impatient

#### MacOS and Linux

The below steps install the latest unstable (next) version of the cli using homebrew:

```console
$ brew tap rockcarver/frodo-cli
$ brew install frodo-cli-next
$ frodo conn add https://openam-my-tenant.forgeblocks.com/am john.doe@company.com '5uP3r-53cr3t!'
$ frodo info my-tenant
$ frodo journey export .... # or whatever you need to use frodo for
```

#### Windows, MacOS, Linux

Download the platform specific binary archive from the [release page](https://github.com/rockcarver/frodo-cli/releases).

Detailed [Installation](#installing) instructions below.

## New In 5.x

### Self-contained binaries on Node.js 26

Frodo CLI 5.x ships as native Node.js SEA (Single Executable Application)
binaries with the Node.js 26 runtime embedded — no Node.js installation is
needed to use the Homebrew formula or release zips. (Building frodo from
source requires Node.js 26 — see the [Developer surface](#developer-surface)
section.)

### Developer surface

`npm run build` produces the full artifact including the platform binary;
`npm test` runs the suite against the local build without requiring a
binary — the same commands on every OS. (`npm run test:binary` exercises
the SEA binary, which is what CI enforces.) See
[CONTRIBUTE.md](../docs/CONTRIBUTE.md) and
[BUILD-ENV.md](../docs/BUILD-ENV.md) for the full toolchain.

### Interactive commands

Missing command input no longer fails with a usage error: interactive
commands fill the gaps conversationally and author the exact command that
will run — pick a connection profile, choose options from grouped
editors, select entities from live-searchable lists, and watch the
command preview update (green = valid as shown) before anything commits.

![Deleting a secret interactively: connection picker, entity list with live command preview, and the completed run](../docs/images/interactive-flagship.gif)

![The grouped options editor with uncommitted-selections guard](../docs/images/grouped-options-editor.gif)

Debugging a journey live: executions appear as they run, drill into a
failed login to see the node-by-node events behind the failure. Tail
any debug topic (`frodo debug all`) the same way — a live, self-updating
framed event feed; scroll up to review history, back down to re-follow.

![Live journey debugging with drill-down into a failed login](../docs/images/debug-journey.gif)

![The framed debug tail following live events](../docs/images/debug-tail.gif)

See [docs/INTERACTIVE-COMMANDS.md](../docs/INTERACTIVE-COMMANDS.md) for the
architecture behind these surfaces.

### The frodo JS shell

`frodo shell` is a JavaScript console for working with a connected
environment: type expressions, get results immediately, with authentication
attached. The `openidm` and `am` bindings expose the IDM scripting functions
and the AM realm APIs, `$` sends credentialed REST calls, and tab completion
is driven by a catalog enriched from the tenant's live configuration, so
suggestions match the environment you are connected to. Ctrl+R searches
history, Ctrl+O opens any result as a collapsible tree, and `--web` serves
the same console as a local browser page behind a one-time sign-in link.

See [The frodo JS shell](../docs/SHELL.md) for the full guide.

### Direct Configuration Control

On an Identity Cloud environment that has Direct Configuration Control, open a
session, work in it with `--dcc`, then apply or abort it:

```console
frodo dcc session init <host>
frodo dcc session state <host>                       # until the session is initialized
frodo journey import --dcc -i Login -f Login.journey.json <host>
frodo config push all-static --dcc -y -D ./config <host>
frodo dcc session apply <host>
```

With `--dcc`, frodo sends the header `X-Configuration-Type: mutable` with every
request to static configuration, reads and writes, and with no other request. A
read with `--dcc` shows the session's copy of the configuration; a read without
it shows what the environment serves, which changes when the session is applied.
The header goes to AM global configuration, realm scripts and realm
configuration (not agents, OAuth2 clients, SAML providers or circles of trust),
custom node types, and IDM configuration and schema. The option works with every
command of an Identity Cloud tenant, so a fix can be made with `journey import`
or `script import` as well as with a pipeline. Frodo never adds the header by
itself: it does not look for an open session, and the option is not saved as a
default.

### Based on Frodo Library 5.x

[Frodo Library 5.x](https://github.com/rockcarver/frodo-lib?tab=readme-ov-file#frodo-library-5x---rockcarverfrodo-lib)
continually improves with more stabilty, more modules, root-entry type
exports for IDE-friendly TypeScript development, token caching, automatic
token refresh, better error handling, and more.

### Breaking changes

Upgrading from 4.x? The
[upgrade guide](https://github.com/rockcarver/frodo-cli/blob/main/docs/UPGRADING-5.md)
lists every breaking change and what to do about it. The
[Migration Guide](../MIGRATION.md) holds the full text; GitHub shows it as raw
text because of its size.

**5.0.0 does not save the credentials of an upper environment next to the
master key**: on Advanced Identity Cloud, a UAT, staging or production tenant
needs the master key to be held elsewhere, or `--allow-local-master-key`. See
[Storing credentials](#storing-credentials) and the
[Migration Guide](../MIGRATION.md).

**5.0.0 prints the session token and the bearer token of `frodo info` only with
`--show-secrets`**: add the option to a script that reads `sessionToken` or
`bearerToken`. See the [Migration Guide](../MIGRATION.md).

**5.0.0 removes the legacy command aliases** deprecated-by-name below;
scripts and automation must use the canonical command names. The `add`
alias of `frodo conn save` is retained. Full detail in the
[Migration Guide](../MIGRATION.md):

- `direct-configuration-control` → use `frodo dcc`
- `logs` → use `frodo log`
- `connection` / `connections` → use `frodo conn`
- `policyset` → use `frodo authz set`
- `details` → use `frodo realm describe`
- `ig` → use `frodo agent gateway`

**5.0.0 deprecates `frodo agent ai`**: AI agents have a command group of their
own, `frodo aiagent`, with the same commands and options (`import` needs `-f` or
`-A`). `frodo agent ai` is frozen: it keeps working through 5.x as it did and
prints a notice that names the new command; its removal is proposed for 6.0.0.
See the [Migration Guide](../MIGRATION.md).

**5.0.0 joins `frodo config-manager` into `frodo config`**: `frodo config` hosts
`export` and `import` (unchanged) next to `pull`, `push`, `migrate` and
`promote`, which moved from `frodo config-manager`. `config-manager` stays as the
old name of the group: it works as before, prints a notice once per process, and a
future major release removes it. `frodo -h` lists the group under `Continuous
integration:`. See the [Migration Guide](../MIGRATION.md).

**5.0.0 removes `frodo config-manager push direct-control-init`, `-apply`,
`-abort` and `-state`**: direct control has one implementation, `frodo dcc
session init|apply|abort|state`, which gains `-w, --wait` and prints the state
on stdout only with `--json`. See the [Migration Guide](../MIGRATION.md).

**5.0.0 names the config file of the `frodo config pull` commands
`--config-file`**: `pull authz-policies`, `pull csp`, `pull oauth2-agents`,
`pull raw`, `pull saml` and `pull service-objects` no longer take `-f` or
`--file`, and `pull saml`, `pull authz-policies` and `pull oauth2-agents` need no
file: without one they pull every object of every realm, or of the realm given.
See the [Migration Guide](../MIGRATION.md).

**5.0.0 splits `frodo config pull|push oauth2-agents`**: the OAuth2 clients
have `oauth-clients` and the other agent types `agents`, each with `pull` and
`push`. `oauth2-agents` stays as a deprecated command that does what the two do
together, and `config pull all` runs them as two steps, `agents` and
`oauth-clients`. See the [Migration Guide](../MIGRATION.md).

**5.0.0 renames 25 commands of `frodo config`**: `apps`, `authn`, `nodes`,
`connectors`, `secretstore-mappings` and `connector-servers` replace
`applications`, `authentication`, `custom-nodes`, `connector-definitions`,
`secret-mappings` and `remote-servers` in the verbs that have them (`pull`, `push`,
`migrate`), and the seven `promote` commands become `lock-status`, `lock`,
`unlock`, `status`, `report`, `run` and `dry-run`. Every old name keeps working and
prints a notice once per process; a future major release removes it. See the
[Migration Guide](../MIGRATION.md).

**5.0.0 renames the MCP catalog entries from skills to capabilities**: the tools
`frodo_find_skills` and `frodo_describe_skill` are now `frodo_find_capabilities`
and `frodo_describe_capability`, their argument `skillId` is `capabilityId`, and
`frodo mcp server skills` is `frodo mcp server capabilities`. The old names are
gone, with no alias; saved permission rules and prompts that name a tool need the
new names. See the [Migration Guide](../MIGRATION.md).

### New in 4.x (carried forward)

#### `frodo config-manager`

A set of commands and export/import format optimized for CI/CD pipelines and compatible with `fr-config-manager`. Since 5.0.0 these commands are `frodo config pull`, `push`, `migrate` and `promote`; `config-manager` is the old name of the group.

#### `frodo dcc`

A set of commands to manage AIC envs supporting `Direct Configuration Control`.

#### `frodo node`

A set of commands supporting `Custom Nodes` in PingAM and PingOne Advanced Identity Cloud.

### Node.js Versions

- 5.x (current): building frodo from source (the npm package) requires
  Node.js 26 (`engines.node >= 26`).
- The binaries are self-contained (Node.js 26 embedded) — no Node.js
  installation needed.

## About

### Commands

The common, regular frodo commands each manage one kind of configuration
artifact — agents, journeys, scripts, themes, etc. — and do so through a
common set of sub-commands: `delete`, `describe`, `export`, `import`, and
`list`, with occasional additions where the artifact type calls for them
(the `Other` column). Each table row is one top-level command; nested
families are indented under their parent, and the checkmark columns record
which sub-commands each family offers.

| Command                    | Since | Description                                                           |        Del         |        Des         |        Exp         |        Imp         |        Lst         | Other                                     |
| :------------------------- | :---: | --------------------------------------------------------------------- | :----------------: | :----------------: | :----------------: | :----------------: | :----------------: | ----------------------------------------- |
| `frodo agent`              | 1.0.0 | Manage agents.                                                        | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`ai`                 | 4.0.0 | [Deprecated] Use `frodo aiagent`.                                     | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`gateway`            | 1.0.0 | Manage gateway agents.                                                | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`java`               | 1.0.0 | Manage java agents.                                                   | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`web`                | 1.0.0 | Manage web agents.                                                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo aiagent`            | 5.0.0 | Manage AI agents.                                                     | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo app`                | 2.0.0 | Manage applications.                                                  | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo authn`              | 2.0.0 | Manage authentication settings.                                       |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                    |                                           |
| `frodo authz`              | 1.0.0 | Manage authorization policies, policy sets, and resource types.       |                    |                    |                    |                    |                    |                                           |
| &emsp;`policy`             | 1.0.0 | Manage authorization policies.                                        | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`set`                | 1.0.0 | Manage authorization policy sets.                                     | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`type`               | 1.0.0 | Manage authorization resource types.                                  | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo config`             | 2.0.0 | Manage configuration: export and import it as JSON (see also the commands for CI/CD below). |                    |                    | :white_check_mark: | :white_check_mark: |                    |                                           |
| `frodo connector`          | 5.0.0 | Manage IDM connectors.                                                | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `disable, enable, server`                 |
| `frodo email`              | 1.0.0 | Manage email templates and configuration.                             |                    |                    |                    |                    |                    |                                           |
| &emsp;`template`           | 1.0.0 | Manage email templates.                                               | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo idm`                | 1.0.0 | Manage IDM configuration.                                             | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | `count`                                   |
| &emsp;`schema`             | 1.0.0 | Manage IDM schema.                                                    |                    |                    |                    |                    |                    | `object, property, relationship`          |
| &emsp;&emsp;`object`       | 1.0.0 | Manage IDM managed object schema definitions.                         | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, update`                          |
| &emsp;&emsp;`property`     | 1.0.0 | Manage IDM managed object property schema definitions.                | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, update`                          |
| &emsp;&emsp;`relationship` | 1.0.0 | Manage IDM managed object relationship schema definitions.            | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, update`                          |
| &emsp;`remote-proxy`       | 5.0.0 | Manage IDM remote proxies.                                            | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, update`                          |
| &emsp;`endpoint`           | 5.0.0 | Manage custom IDM endpoints.                                          | :white_check_mark: |                    |                    |                    |                    |                                           |
| &emsp;`locale`             | 5.0.0 | Manage IDM UI locales.                                                | :white_check_mark: |                    |                    |                    |                    |                                           |
| &emsp;`schedule`           | 5.0.0 | Manage IDM schedules.                                                 | :white_check_mark: |                    |                    |                    |                    |                                           |
| &emsp;`terms-and-conditions` | 5.0.0 | Manage the versions of the IDM terms and conditions.                  | :white_check_mark: |                    |                    |                    |                    |                                           |
| `frodo idp`                | 1.0.0 | Manage (social) identity providers.                                   | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo journey`            | 1.0.0 | Manage journeys/trees.                                                | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `disable, enable, prune, validate`        |
| `frodo mapping`            | 2.0.0 | Manage IDM mappings.                                                  | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | `rename`                                  |
| `frodo node`               | 4.0.0 | Manage custom nodes.                                                  | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`type`               | 4.0.0 | Manage node types.                                                    |                    | :white_check_mark: |                    |                    | :white_check_mark: |                                           |
| `frodo oauth`              | 2.0.0 | Manage OAuth2 clients, CIMD profiles, trusted JWT issuers and providers. |                    |                    |                    |                    |                    |                                           |
| &emsp;`cimd`               | 5.0.0 | Manage CIMD profiles.                                                 | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`client`             | 2.0.0 | Manage OAuth2 clients.                                                | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`issuer`             | 5.0.0 | Manage OAuth2 trusted JWT issuers.                                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`publisher`          | 5.0.0 | Manage OAuth2 software publishers.                                    | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo realm`              | 1.0.0 | Manage realms.                                                        |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `add-custom-domain, remove-custom-domain` |
| `frodo role`               | 3.0.1 | Manage internal (authorization) roles.                                | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo saml`               | 1.0.0 | Manage SAML entity providers and circles of trust.                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`cot`                | 1.0.0 | Manage circles of trust.                                              | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`metadata`           | 1.0.0 | SAML metadata operations.                                             |                    |                    | :white_check_mark: |                    |                    |                                           |
| `frodo script`             | 1.0.0 | Manage scripts.                                                       | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`type`               | 1.0.0 | Manage scripting contexts (script types).                             |                    | :white_check_mark: |                    |                    | :white_check_mark: |                                           |
| `frodo secretstore`        | 4.0.0 | Manage secret stores.                                                 | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`mapping`            | 4.0.0 | Manage secret store mappings.                                         | :white_check_mark: |                    |                    |                    | :white_check_mark: | `alias, create`                           |
| `frodo server`             | 3.0.1 | Manage servers.                                                       |                    |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo service`            | 1.0.0 | Manage AM services.                                                   | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`cors`               | 5.0.0 | Manage the CORS configurations of the global CORS service.            | :white_check_mark: |                    |                    |                    |                    |                                           |
| `frodo theme`              | 1.0.0 | Manage themes.                                                        | :white_check_mark: |                    | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| `frodo esv`                | 1.0.0 | [Cloud-only] Manage environment secrets and variables (ESVs).         |                    |                    |                    |                    |                    | `apply`                                   |
| &emsp;`secret`             | 1.0.0 | [Cloud-only] Manage secrets.                                          | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, set, version`                    |
| &emsp;&emsp;`version`      | 1.0.0 | [Cloud-only] Manage secret versions.                                  | :white_check_mark: |                    |                    |                    | :white_check_mark: | `activate, create, deactivate`            |
| &emsp;`variable`           | 1.0.0 | [Cloud-only] Manage variables.                                        | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `create, set`                             |
| `frodo feature`            | 4.9.0 | [Cloud-only] Manage IDM and cloud features (e.g. groups, remote-mcp). |                    | :white_check_mark: |                    |                    | :white_check_mark: | `install, uninstall, validate`            |
| `frodo iga`                | 4.1.0 | [Cloud-only] Manage IGA configuration.                                |                    |                    |                    |                    |                    |                                           |
| &emsp;`scope`              | 5.0.0 | [Cloud-only] Manage IGA scopes.                                       | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: |                                           |
| &emsp;`workflow`           | 4.1.0 | [Cloud-only] Manage IGA workflows.                                    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | `publish`                                 |

**Key:** ✅ = the command offers that sub-operation · **Del** delete · **Des** describe · **Exp** export · **Imp** import · **Lst** list · **Other** = operations beyond those five (create, set, apply, rename, publish, version, ...) · `[Cloud-only]` runs only against Identity Cloud.

A settings type has a `reset` command that returns it to its default. Those commands are experimental:

| Command                            | Since | Description                                                                                  |
| :--------------------------------- | :---: | :------------------------------------------------------------------------------------------- |
| `frodo admin cookie-domain reset`  | 5.0.0 | [Experimental] [Cloud-only] Reset the cookie domains of the tenant to their default.         |
| `frodo admin csp reset`            | 5.0.0 | [Experimental] [Cloud-only] Reset the content security policies to their default.            |
| `frodo authn reset`                | 5.0.0 | [Experimental] [Cloud-only] Reset the authentication settings of a realm to their default.   |
| `frodo email provider reset`       | 5.0.0 | [Experimental] [Cloud-only] Reset the email provider configuration to its default.           |
| `frodo idm access-config reset`    | 5.0.0 | [Experimental] [Cloud-only] Reset the IDM REST access rules to their default.                |
| `frodo idm audit reset`            | 5.0.0 | [Experimental] [Cloud-only] Reset the IDM audit configuration to its default.                |
| `frodo idm authentication reset`   | 5.0.0 | [Experimental] [Cloud-only] Reset the IDM authentication configuration to its default.       |
| `frodo idm kba reset`              | 5.0.0 | [Experimental] [Cloud-only] Reset the knowledge-based authentication settings to their default. |
| `frodo idm org-privilege reset`    | 5.0.0 | [Experimental] [Cloud-only] Reset the organization privileges of a realm to their default.   |
| `frodo idm password-policy reset`  | 5.0.0 | [Experimental] [Cloud-only] Reset the password policy of a realm to its default.             |
| `frodo idm ui-config reset`        | 5.0.0 | [Experimental] [Cloud-only] Reset the configuration of the hosted UI to its default.         |
| `frodo service cors reset`         | 5.0.0 | [Experimental] Reset the IDM CORS filter to its default values.                              |

### Journey reference validation

`frodo journey validate` checks journeys in the selected tenant, export file, or
all-separate directory (`-A -D`); use `-i` to validate one journey, `-a` to
explicitly select all, and `--strict` to treat warnings as failures. Journey
imports, `config push journeys` and full configuration imports validate by
default; pass `--no-validate` to skip validation.
Journey exports always report findings as warnings and are not blocked by them.

### Utility commands

Utility commands provide the plumbing around those configuration tasks:
connecting to and authenticating against a deployment (`conn`, `login`),
inspecting sessions and logs, debugging live activity, and running an
interactive shell or MCP server. Their sub-commands are specific to each
command's purpose rather than following the common pattern above, so each
gets its own row.

| Command             | Since  | Description                                                                                                                                                        |
| :------------------ | :----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `frodo conn`        | 1.0.0  | Manage connection profiles.                                                                                                                                        |
| &emsp;`delete`      | 1.0.0  | Delete connection profiles.                                                                                                                                        |
| &emsp;`describe`    | 1.0.0  | Describe connection profile.                                                                                                                                       |
| &emsp;`list`        | 1.0.0  | List connection profiles.                                                                                                                                          |
| &emsp;`save`        | 1.0.0  | Save connection profiles.                                                                                                                                          |
| `frodo login`       | 4.12.0 | Authenticate to a cloud, forgeops, or classic deployment. Also the browser-based login and `--save` entry point — see [Connection Profiles](#connection-profiles). |
| &emsp;`setup`       | 4.12.0 | Setup a forgeops or classic deployment with an OAuth2 client and session-capture script for `--browser`/`--device` login.                                          |
| `frodo admin`       | 1.0.0  | Platform admin tasks.                                                                                                                                              |
| `frodo info`        | 1.0.0  | Print versions and connection details; the tokens with --show-secrets.                                                                                             |
| `frodo session`     | 4.12.0 | Manage authenticated sessions.                                                                                                                                     |
| &emsp;`delete`      | 4.12.0 | Delete the session(s) for a particular host.                                                                                                                       |
| &emsp;`describe`    | 4.12.0 | Describe the session(s) for a particular host.                                                                                                                     |
| &emsp;`list`        | 4.12.0 | List authenticated sessions across all hosts.                                                                                                                      |
| `frodo settings`    | 4.9.0  | Manage CLI settings, for example the color theme.                                                                                                                                 |
| &emsp;`theme`       | 4.9.0  | Manage the CLI color theme (background, contrast, detection, preview).                                                                                             |
| &emsp;`update-check`| 5.0.0  | Persist the switch for the automatic update check (show, enable, disable).                                                                                         |
| `frodo shell`       | 2.0.0  | [Experimental] Launch the frodo JS console (add `--web` to serve it as a local web page) — see [The frodo JS shell](../docs/SHELL.md).                              |
| `frodo security`    | 5.0.0  | [Experimental] Assess security posture across a tenant or one realm; inspect findings, catalogues, and baselines — see [The security workflow](../docs/SECURITY_WORKFLOW.md). |
| &emsp;`scan`        | 5.0.0  | Scan every realm, or the one named, against the security checks and a baseline.                                                                                    |
| &emsp;`describe`    | 5.0.0  | Describe one current finding and its mitigation plan.                                                                                                              |
| &emsp;`mitigate`    | 5.0.0  | Change the tenant so that findings go away, after you approve each change. Today it makes the sign-in cookie HttpOnly, and makes a journey of a finding inner tree only or disables it. |
| &emsp;`revert`      | 5.0.0  | Put back what `security mitigate` changed, from its journal.                                                                                                       |
| &emsp;`check`       | 5.0.0  | Inspect and validate security check definitions.                                                                                                                   |
| &emsp;&emsp;`list`  | 5.0.0  | List the bundled and custom security checks.                                                                                                                       |
| &emsp;&emsp;`describe` | 5.0.0  | Describe a security check and its inline tests.                                                                                                                 |
| &emsp;&emsp;`status` | 5.0.0  | Show catalogue versions, hashes, and coverage.                                                                                                                    |
| &emsp;&emsp;`validate` | 5.0.0  | Validate customer layers and profiles, and run inline mitigation simulations.                                                                                   |
| &emsp;`profile`     | 5.0.0  | List and describe security profiles.                                                                                                                               |
| &emsp;&emsp;`list`  | 5.0.0  | List the bundled and custom security profiles.                                                                                                                     |
| &emsp;&emsp;`describe` | 5.0.0  | Describe a security profile: its dates and what it changes.                                                                                                     |
| &emsp;`baseline`    | 5.0.0  | Create, compare, update, and accept security baselines.                                                                                                            |
| &emsp;&emsp;`create` | 5.0.0  | Create a baseline from a current security scan.                                                                                                                   |
| &emsp;&emsp;`update` | 5.0.0  | Update an existing baseline from a current security scan.                                                                                                         |
| &emsp;&emsp;`diff`  | 5.0.0  | Compare current security findings with a baseline.                                                                                                                 |
| &emsp;&emsp;`accept` | 5.0.0  | Accept one finding or a whole check in a local baseline.                                                                                                          |
| `frodo mcp`         | 4.0.0  | [Experimental] Manage Model Context Protocol (MCP) integrations — see [MCP Server](#mcp-server).                                                                   |
| &emsp;`server`      | 4.0.0  | Manage Frodo MCP server lifecycle and metadata.                                                                                                                    |
| &emsp;&emsp;`start` | 4.0.0  | Start an MCP server session from frodo-lib capabilities.                                                                                                           |
| &emsp;&emsp;`tools` | 4.0.0  | List MCP tools exposed under the current policy/profile.                                                                                                           |
| `frodo log`         | 1.0.0  | [Cloud-only] List/View Identity Cloud logs.                                                                                                                        |
| &emsp;`fetch`       | 1.0.0  | [Cloud-only] Fetch Identity Cloud logs.                                                                                                                            |
| &emsp;`key`         | 1.0.0  | [Cloud-only] Manage Identity Cloud log API keys.                                                                                                                   |
| &emsp;`list`        | 1.0.0  | [Cloud-only] List available ID Cloud log sources.                                                                                                                  |
| &emsp;`tail`        | 1.0.0  | [Cloud-only] Tail Identity Cloud logs.                                                                                                                             |
| `frodo debug`       | 4.14.0 | [Cloud-only] [Experimental] Interactively debug Identity Cloud activity (journeys, OAuth2/OIDC, or all log sources).                                               |
| &emsp;`all`         | 4.14.0 | [Cloud-only] [Experimental] Debug all Identity Cloud activity — a passive log tail across every log source.                                                        |
| &emsp;`journey`     | 4.14.0 | [Cloud-only] [Experimental] Interactively debug journey/tree executions — a live, self-updating list of in-flight/recent journey executions.                       |
| &emsp;`oauth`       | 4.14.0 | [Cloud-only] [Experimental] Debug OAuth2/OIDC activity — a smart-filtered passive log tail.                                                                        |
| &emsp;`saml`        | 4.14.0 | [Cloud-only] [Experimental] Debug SAML activity — a passive log tail for SAML circle-of-trust activity.                                                            |
| &emsp;`sync`        | 4.14.0 | [Cloud-only] [Experimental] Debug sync activity — a best-effort passive log tail for sync runs.                                                                    |
| `frodo help`        | 1.0.0  | Display help (`frodo -h`, `frodo <command> -h`).                                                                                                                   |

**Key:** `[Cloud-only]` runs only against Identity Cloud.

### Continuous integration commands

The CI commands integrate frodo into automated pipelines:
`config pull`, `push`, `migrate` and `promote` work on
[fr-config-manager](https://github.com/ForgeRock/fr-config-manager)
format: tenant configuration as code, one file per object, `dcc` manages staged,
session-based configuration changes that can be reviewed and applied (or
aborted) in one step. The promotion of Advanced Identity Cloud itself
(dev -> uat -> prod: lock, dry run, promote, status, reports, rollback, unlock) is
`config promote`.

| Command                |  Since  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :--------------------- | :-----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frodo config`         | `2.0.0` | Manage configuration. `export` and `import` (above) work on a JSON export; `pull`, `push`, `migrate` and `promote` work on one file per object, optimized for CI/CD pipelines (format compatible with fr-config-manager). `frodo config-manager` is the old name of the group. |
| &emsp;`pull`           | `4.0.0` | Export cloud configuration using fr-config-manager, by object type: access-config, agents, aiagents, all, all-static, apps, audit, authn, authz-policies, config-metadata, connector-mappings, connector-servers, connectors, cookie-domains, cors, csp, email-provider, email-templates, endpoints, idm-authentication, iga-workflows, internal-roles, journeys, kba, locales, managed-objects, nodes, oauth-cimd-profiles, oauth-clients, oauth-issuers, oauth-software-publishers, org-privileges, password-policy, raw, remote-proxies, saml, schedules, scripts, secrets, secretstore-mappings, service-objects, services, telemetry, terms-and-conditions, themes, ui-config, variables. `oauth2-agents` is deprecated. |
| &emsp;`push`           | `4.0.0` | Import configuration optimized for CI/CD pipelines (format compatible with fr-config-manager), by object type: access-config, agents, aiagents, all-static, apps, audit, authn, authz-policies, config-metadata, connector-mappings, connector-servers, connectors, cookie-domains, cors, csp, email-provider, email-templates, endpoints, idm-authentication, iga-workflows, internal-roles, journeys, kba, locales, managed-objects, nodes, oauth-cimd-profiles, oauth-clients, oauth-issuers, oauth-software-publishers, org-privileges, password-policy, raw, remote-proxies, saml, schedules, scripts, secrets, secretstore-mappings, service-objects, services, telemetry, terms-and-conditions, themes, ui-config, variables, and `restart`. `oauth2-agents` is deprecated. |
| &emsp;`migrate`        | `5.0.0` | Move a tree of files to a newer layout (`migrate apps`). |
| &emsp;`promote`        | `5.0.0` | [Cloud-only] Promote configuration between Advanced Identity Cloud environments: lock-status, lock, unlock, status, report, run, dry-run and rollback. |
| &emsp;`delete`         | `5.0.0` | [Experimental] Delete the whole configuration of a tenant (`--all`), and with `--reset` also return some settings to their default. |
| &emsp;`preset`         | `5.0.0` | [Experimental] Write and check the presets of `config delete` and `config reset`. Not listed in the help yet. |
| &emsp;`reset`          | `5.0.0` | [Experimental] [Cloud-only] Return the settings of a tenant to their default and delete nothing (`--all`). |
| `frodo dcc session`    |  4.0.0  | [Cloud-only] Manage direct configuration sessions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| &emsp;`abort`          |  4.0.0  | [Cloud-only] Abort a direct configuration session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| &emsp;`apply`          |  4.0.0  | [Cloud-only] Apply configuration and end a direct configuration session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| &emsp;`init`           |  4.0.0  | [Cloud-only] Initialize a direct configuration session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| &emsp;`state`          |  4.0.0  | Retrieve the state of the direct configuration session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Key:** `[Cloud-only]` runs only against Identity Cloud.

#### Frodo in CI pipelines: guarantee non-interactive runs

[Frodo in CI](../docs/FRODO_IN_CI.md) says what a pipeline needs: the login variables and scopes, exit codes, confirmations, secrets, the layout of a pulled tree, the order of pushes and a GitHub Actions example.

Frodo is interactive by design: on a terminal it can prompt for missing
input and offer pickers for the tenant's live configuration. In an
automated pipeline that is exactly what you do NOT want -- a command that
would prompt should instead fail fast with a clear error. Always make
your pipeline invocations explicitly non-interactive:

- set the environment variable `FRODO_NO_PROMPT=1` for the whole job (one
  line covers every frodo invocation), or
- append `--no-prompt` to each frodo command.

Either way, any command that would have prompted errors immediately and
non-interactively instead of blocking on a prompt editor no pipeline can
answer. (Piped/non-TTY runs are non-interactive regardless, but CI
runners with pseudo-TTYs do present a terminal -- do not rely on it.)

With either of the two, a command also does not go on from a service account
to the user name and password of the connection when the service account lacks
a permission, because that login may ask for a code: it fails and says which
permission is missing. Give the service account what the job needs.

### Node.js Versions

| Node.js |        0.x         |        1.x         |        2.x         |        3.x.        |    . _**4.x**_     |        5.x         |
| :-----: | :----------------: | :----------------: | :----------------: | :----------------: | :----------------: | :----------------: |
|   14    | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: |
|   16    | :white_check_mark: | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: |
|   18    | :white_check_mark: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: |
|   20    | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: |
|   22    | :heavy_minus_sign: | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: | :white_check_mark: | :heavy_minus_sign: |
|   24    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :white_check_mark: | :heavy_minus_sign: |
|   26    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: |
|   28    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: |

The table shows the Node.js versions each release line was **tested** against in CI.

### Global support for `-D`, `--directory` to set the working directory

2.x globally supports `-D`, `--directory` to specify the working directory for any command that interacts with the file system, typically `export` and `import` sub-commands. 1.x did only allow to specify a working directory for the `idm` command. Frodo combines `-D` and `-f` into a single path, assuming `-f` to be a relative path to `-D` and `-D` defaulting to `.`, the current directory:

To import the file `/absolute/path/to/working/directory/relative/path/to/file.variable.json`, one could construct any of the following commands:

```console
frodo esv variable export -f /absolute/path/to/working/directory/sub-path/to/file.variable.json <my-env>
frodo esv variable export -D /absolute/path/to/working/directory/sub-path/to  -f file.variable.json <my-env>
frodo esv variable export -D /absolute/path/to/working/directory -f sub-path/to/file.variable.json <my-env>
```

Alternatively, to import the file `/relative/path/to/working/directory/relative/path/to/file.variable.json`, one could construct any of the following commands:

```console
frodo esv variable export -f relative/path/to/working/directory/sub-path/to/file.variable.json <my-env>
frodo esv variable export -D relative/path/to/working/directory/sub-path/to  -f file.variable.json <my-env>
frodo esv variable export -D relative/path/to/working/directory -f sub-path/to/file.variable.json <my-env>
```

### Secure Token Caching

Frodo CLI 2.x uses a secure token cache, which is active by default. The cache is tokenized and encrypted on disk, so it persists across CLI executions, dramatically decreasing authentication and token requests. You can disable the cache by either using the `--no-cache` option or by setting the `FRODO_NO_CACHE` environment variable.
The cache is a directory of encrypted entries (`~/.frodo/TokenCache/`), one per host, identity and kind of token, so several Frodo processes can use it at the same time and share one login. An entry is only replaced by one that lasts longer, and reading the cache never writes it. A `TokenCache.json` from an earlier version is not read and is removed.
You can change the default location of the cache (`~/.frodo/TokenCache.json`) by setting the `FRODO_TOKEN_CACHE_PATH` environment variable; the entries are kept in the directory with the same name without its extension (`TokenCache`).

### Automatic Token Refresh

Frodo CLI 2.x automatically refreshes session and access tokens before they expire. Combined with the new token cache, the CLI maintains a set of valid tokens at all times.

## Considerations

### Post-Quantum TLS

`--require-pqc`, or `FRODO_REQUIRE_PQC=1`, makes frodo connect only with TLS 1.3 and the hybrid key exchange group X25519MLKEM768, and `frodo info` shows what was negotiated. See [Post-quantum TLS](../docs/POST_QUANTUM.md) for what is covered and what is not.

### Platform Passwords And Secrets

Platform passwords and secrets are configuration values that are stored encrypted as part of platform configuration. Examples are oauth2 client secrets or service account passwords.

Frodo generally doesn't export platform passwords and secrets. The platform supports configuration placeholders and environment secrets and variables allowing administrators to separate the functional configuration from sensitive secrets and variable configuration values. `frodo` assumes administrators take full advantage of these capabilities so that there is no need or expectation that exports include passwords and secrets. However, where the APIs support it, administrators can seed import data with raw secrets and `frodo` will import them.

Some secrets are answered in the clear by the tenant. `frodo` never writes them in the clear: `export` encrypts them in the file (`{ "$frodoSecret": ... }`) and `import` opens them, with the key in `FRODO_EXPORT_KEY` when it is set, else with frodo's master key. Set the same `FRODO_EXPORT_KEY` on every machine that has to read the files. An import without the key writes everything else and leaves the secrets of the tenant as they are. `config pull` writes a variable in the place of such a secret instead.

### Advanced Identity Cloud Environment Secrets And Variables (ESVs)

Frodo supports exporting and importing of ESV secret values. To leave stuartship of secret values with the cloud environment where they belong, frodo always encrypts values using either encryption keys from the source environment (default) or the target environment. Frodo never exports secrets in the clear.

### Realms On Advanced Identity Cloud (`frodo config`)

`frodo config export` and `frodo config import` work on the global config and on realms. On Advanced Identity Cloud:

- A default export, for example `frodo config export -AND . <my-env>`, contains the global config, the alpha and bravo realms, and the policies, policy sets and resource types of the root realm.
- Identity Cloud denies access to most other root realm config. With `-R`, `--read-only` the export adds the read-only authorization definitions of the root realm (application, condition and subject types, decision combiners, subject attributes).
- `-r`, `--realm-only` limits the export to the active realm, which is alpha unless you name another realm after the host, as in `frodo config export -rAND . <my-env> bravo`. `-g`, `--global-only` limits it to the global config. Use both for the global config plus the active realm: `frodo config export -rgAND . <my-env>`.
- `frodo config import` imports every realm it finds: each directory under `realm/` in the `-D` directory with `-A`, or each realm in the file with `-a`. A default export from Identity Cloud contains a `root` realm, and importing it makes Frodo attempt the root realm of the target. To leave it out, remove the `realm/root` directory (with `-a`: the root realm from the file) before you import.

## Installing

### Download executable binaries (all supported platforms)

Download the platform specific binary archive from the [release page](https://github.com/rockcarver/frodo-cli/releases).

### Homebrew (preferred for MacOS [Apple Silicon and Intel] and Linux)

1. Make sure you have a working [homebrew](https://brew.sh/).
2. [Tap](https://docs.brew.sh/Taps) the custom formula as below:

```console
$ brew tap rockcarver/frodo-cli
==> Tapping rockcarver/frodo-cli
Cloning into '/opt/homebrew/Library/Taps/rockcarver/homebrew-frodo-cli'...
remote: Enumerating objects: 8, done.
.
.
```

3. Once its tapped, you can install either the STABLE major version or the latest/unstable (next) version, as below

STABLE

```console
$ brew install frodo-cli
==> Fetching rockcarver/frodo-cli/frodo-cli
==> Downloading https://github.com/rockcarver/frodo-cli/releases/download/v5.0.0/frodo-macos-arm64-5.0.0.zip
.
.
```

Or latest/unstable (next)

```console
$ brew install frodo-cli-next
==> Fetching rockcarver/frodo-cli/frodo-cli-next
==> Downloading https://github.com/rockcarver/frodo-cli/releases/download/v5.0.0-1/frodo-macos-arm64-5.0.0-1.zip
.
.
```

Both formulas install the official prebuilt, code-signed (and on macOS
notarized) release binary — Homebrew, CI, and the release pipeline all run
the exact same artifact. No Node.js installation is required.

**Upgrading from Frodo CLI 4.x.** Releases up to 4.18.0 were installed from
the tap by _compiling from source_ (a `node@24` dependency and a local
build ran during `brew install`). From 5.0.0 on, both formulas install the
prebuilt binary zip instead. `brew upgrade` handles the switch: upgrade to
5.0.0 or later and Homebrew replaces the source-built binary with the
prebuilt one and drops the now-unneeded `node@24` dependency. `frodo -v`
before and after confirms the version move:

```console
$ brew upgrade frodo-cli
==> Upgrading 1 outdated package:
rockcarver/frodo-cli/frodo-cli 4.18.0 -> 5.0.0
==> Downloading https://github.com/rockcarver/frodo-cli/releases/download/v5.0.0/frodo-macos-arm64-5.0.0.zip
==> Upgrading frodo-cli
  4.18.0 -> 5.0.0
```

There is no configuration to migrate: connection profiles, tokens, themes,
and settings under `~/.frodo/` are untouched by the upgrade, and 5.0.0
reads the same profiles written by 4.x. (For the behavioral changes in the
5.x line, see [New in 5.x](#new-in-5x).)

To verify the installation, run `frodo -v`, it should print something like:

```console
$ frodo -v
You are running the homebrew release.
cli: v5.0.0-2 (2026-10-05T12:29:03.649Z)
lib: v5.0.0-2 (2026-10-05T12:29:03.649Z)
node: v26.10.0
```

(The `cli:` and `lib:` lines carry real build timestamps; the exact values
shown here are illustrative.)

If you have the STABLE version installed and you want to get the latest, do:

```console
$ brew uninstall frodo-cli
$ brew install frodo-cli-next
```

Or vice-versa.

To upgrade to latest frodo

Homebrew shows a prerelease of `frodo-cli-next` with `pre.` before its number
(release `5.0.0-2` is `5.0.0-pre.2`), so that it orders before the final
`5.0.0`. `frodo -v` and the release page say `5.0.0-2`.

```console
$ brew upgrade frodo-cli-next
==> Upgrading 1 outdated package:
rockcarver/frodo-cli/frodo-cli-next 5.0.0-pre.1 -> 5.0.0-pre.2
==> Downloading https://github.com/rockcarver/frodo-cli/releases/download/v5.0.0-2/frodo-macos-arm64-5.0.0-2.zip
==> Upgrading frodo-cli-next
  5.0.0-pre.1 -> 5.0.0-pre.2
```

### NPM package

Node developers can also install frodo as a global cli tool from npm
(requires Node.js 26 or later):

- To install (or update to) the latest version as a cli tool:
  ```console
  npm i -g @rockcarver/frodo-cli
  ```
- To install (or update to) the latest pre-release:
  ```console
  npm i -g @rockcarver/frodo-cli@next
  ```

The npm package is a cli distribution, not a library — if you want to build
your own applications on frodo, use the
[`@rockcarver/frodo-lib`](https://github.com/rockcarver/frodo-lib) package
instead.

## Usage

### Connection Profiles

A connection profile is a set of ForgeRock environment URL (Access Management base URL) and login credentials. For PingOne Advanced Identity Cloud connections, the profile also contains log API key and secret and service account id and jwk. Connection profiles are stored in `~/.frodo/Connections.json`. Passwords, secrets, and keys are encrypted.

Connection profiles make it super easy to access your different environments securely. Follow these steps to get started:

1. Run `frodo conn add` (example below) to setup `frodo` for your ForgeRock environment. If all parameters are correct, `frodo` creates a new [connection profile](#connection-profiles). If you are offline and don't want to validate the data you enter, you can use the --no-validate parameter and frodo stores the [connection profile](#connection-profiles) without validating it.

   ```console
   $ frodo conn add https://openam-my-tenant.forgeblocks.com/am john.doe@company.com '5uP3r-53cr3t!'
   Connected to https://openam-my-tenant.forgeblocks.com/am [alpha] as user john.doe@company.com
   Created and added service account Frodo-SA-1677517618855 with id af5eadc7-d59a-450a-967d-090b377b4eaf to profile.
   Created log API key 7683791888e2c7740eb91abd988b65f7 and secret.
   Saved connection profile https://openam-my-tenant.forgeblocks.com/am
   ```

   **Alternative: `frodo login --save`.** `frodo conn add`/`save` is connection _management_ — it also auto-provisions a service account and log API key by default. `frodo login --save` is a lighter entry point that just authenticates and, with `--save`, remembers how: `frodo login --save https://openam-my-tenant.forgeblocks.com/am john.doe@company.com '5uP3r-53cr3t!'` saves a profile the same way, without provisioning anything extra. It's also how to use browser-based login instead of a password on the command line — `frodo login --browser --save --type cloud https://openam-my-tenant.forgeblocks.com/am` opens a real browser, so MFA/WebAuthn/federation steps in your login journey work the same way they would for any other interactive login. See [Browser Login](../docs/BROWSER_LOGIN.md) for the full setup.

2. Test your connection profile using the `frodo info` command:

   ```console
   $ frodo info my-tenant
   Connected to https://openam-my-tenant.forgeblocks.com/am [alpha] as service account Frodo-SA-1677517618855 [af5eadc7-d59a-450a-967d-090b377b4eaf]

   Host URL       │https://openam-my-tenant.forgeblocks.com/am
   AM Version     │7.3.0-SNAPSHOT Build 3cee5f270ed80b0354b709e8685e2681617e9c5a (2023-February-06 13:57)
   Subject (Type) │Frodo-SA-1677517618855 [af5eadc7-d59a-450a-967d-090b377b4eaf] (Service Account)
   Deployment Type│cloud
   Cookie Name    │27e1d6427df2a07
   Immutable      │false
   Locked         │false
   Region         │us-west1
   Tier           │other
   ```

   Note how the command does not specify the complete tenant URL nor username nor password. It only needs a unique substring that matches the tenant URL and frodo looks up and uses the right [connection profile](#connection-profiles).

   The session token and the bearer token are credentials, so `frodo info` does not print them. Add `--show-secrets` to see them: `frodo info --show-secrets my-tenant`, or `frodo info --json --show-secrets my-tenant` for a script, which then finds them in `sessionToken` and `bearerToken`.

3. Now you can use other frodo commands, like `journey`, `logs`, `applications` etc. as desired. **For detailed usage, refer to [this](#usage)**

#### Storing credentials

A connection profile encrypts its passwords and keys with the master key, and by default the master key is a file in `~/.frodo`, next to the profiles. Whoever can read the disk can read them. For an Advanced Identity Cloud tenant whose environment is not `development` or `other` (sandbox, demo), such as a UAT, staging or production tenant, and for one whose environment cannot be determined, frodo therefore does not save the admin password, the service account private key, the log API key and secret or the Amster private key on a computer that keeps the master key. A profile with only the URL, alias, user name and sign-in preferences is always saved. ForgeOps and self-managed AM are not affected. The environment is its tier display name, shown by `frodo info` and in the `Tier` column of `frodo conn list -l`.

Ways to work with such a tenant:

- **Sign in with your browser** and save the connection without credentials: `frodo login --browser --save <url>` (`--device` on a machine without a browser). The session is cached until it ends, encrypted with the master key; `--no-cache` keeps none. A browser session reaches only AM, IDM, ESVs and monitoring; with `--device` it cannot reach AM either.
- **Keep the master key elsewhere.** Give its value in `FRODO_MASTER_KEY`, for example from a secret manager, or mount it as a file in a memory file system and name that file in `FRODO_MASTER_KEY_PATH` (Linux tmpfs or ramfs, as Kubernetes and Docker swarm mount secrets; a plain Docker Compose secret is a file of the host and counts as on the disk). Either way, no copy of the key may stay on the disk: once it is kept there, remove the copy in `~/.frodo/masterkey.key` and in any other file.
- **Accept it** with `--allow-local-master-key` on `frodo conn save`, `conn set`, `conn service-account add`, `login --save`, `log key create --save` or a log command that creates a log API key. At a terminal you type the tenant URL to confirm; without one the option alone is enough. The connection records it and later saves do not ask.

A connection that was saved before keeps working with what it holds, and is given no new credential: a command that would create and save one, such as `log tail` creating a log API key, is refused. A sign-in to an upper environment with saved credentials, while the master key is on this computer, prints a one-line warning; `frodo conn delete <host>` removes the saved connection with them. Declaring another deployment type (`-m classic`) does not lift the rule for a Cloud tenant that frodo signs in to or has saved before. After a sign-in, only a host that answers `/environment/info` with 404 (not found) is taken as ForgeOps or self-managed.

Use the `frodo conn` sub-commands to manage connections:

- `frodo conn list` to list all the connections frodo currently knows about for the current machine and user.
- `frodo conn save` or `frodo conn add` to save a new or update an existing connection profile.
- `frodo conn describe` to see all the details of a connection profile.
- `frodo conn delete` to remove a connection profile.

Once `frodo` saves a connection, you don't have to provide the full `host` or `username` and `password` arguments. You can reference your connection using any unique substring of your host URL. This is the most common way users would run frodo. For example, if `https://openam-example-use1-dev.id.forgerock.io/am` and `https://openam-example-use1-staging.id.forgerock.io/am` are two saved ForgeRock connections from previous commands, one would simply use:

```console
frodo info example-use1-dev
```

OR

```console
frodo info example-use1-staging
```

### Settings

`frodo settings` manages local frodo CLI preferences -- separate from connection profiles above, and from `frodo config`, which manages remote Ping/AIC configuration. `theme` is the first settings category, letting you pick a color theme suited to your terminal. A theme is two independent preferences: a **background** (`dark`, `light`, `blue`, `yellow`, or auto-detected from your terminal) and a **contrast** level (`high-contrast`, `regular`, or `vibrant` -- the default, the most colorful option each background supports):

```console
$ frodo settings theme list
$ frodo settings theme background light
$ frodo settings theme contrast high-contrast
$ frodo settings theme detect
```

Run `frodo settings` or `frodo settings theme` with no further arguments for an interactive picker (Escape backs out a level instead of requiring Ctrl+C). `frodo settings theme describe` renders a realistic sample of frodo-cli output in the active theme -- the quickest way to check whether it actually works on your terminal. Themes are plain JSON files under `~/.frodo/themes/` -- copy one there under a new name to define your own.

For air-gapped installs, persistently disable the automatic update check:

```console
$ frodo settings update-check disable
$ frodo settings update-check describe
$ frodo settings update-check enable
```

The preference is stored in `~/.frodo/UpdateCheck.json` (`{"enabled": false}` disables it), or in the directory selected by `FRODO_CONFIG_PATH`. Missing, unreadable or invalid files leave the check enabled. Either this setting or a truthy `FRODO_NO_UPDATE_CHECK` disables the check: no start-up requests to GitHub or npm, no version-cache access and no update notices. `describe` reports the effective state and whether it comes from the setting, the environment variable or both. `enable` changes only the persisted preference; it cannot override the environment opt-out. `frodo -v` and `frodo --version` still print installed versions when checks are disabled.

### cli options

You interact with `frodo` using commands and options. You can see the list of commands by using the `help` command. With `-h`, `--help` a command shows its own options, `-hh` adds the connection and runtime options, and `-hhh` the environment variables and usage examples.

```console
frodo help
Usage: frodo [options] [command]

Options:
  --release-notes   Show what is new in this release.
  -v, --version     output the version number
  -h, --help        Help
  -hh, --help-more  Help with all options.
  -hhh, --help-all  Help with all options, environment variables, and usage
                    examples.

Runtime Options:
  --no-prompt       Never prompt interactively (same as setting
                    FRODO_NO_PROMPT).

Commands:
  agent             Manage agents.
  aiagent           Manage AI agents.
  app               Manage applications.
  authn             Manage authentication settings.
  authz             Manage authorization policies, policy sets, and resource
                    types.
  connector         Manage IDM connectors.
  email             Manage email templates and configuration.
  esv               [Cloud-only] Manage environment secrets and variables
                    (ESVs).
  feature           [Cloud-only] Manage features of IDM and of the environment
                    (e.g. groups, aiagent, remote-mcp).
  idm               Manage IDM configuration.
  idp               Manage (social) identity providers.
  iga               [Cloud-only] Manage IGA configuration.
  journey           Manage journeys/trees.
  mapping           Manage IDM mappings.
  node              Manage custom nodes.
  oauth             Manage OAuth2 clients, CIMD profiles, trusted JWT issuers
                    and providers.
  realm             Manage realms.
  role              Manage internal (authorization) roles.
  saml              Manage SAML entity providers and circles of trust.
  script            Manage scripts.
  secretstore       Manage secret stores.
  server            Manage servers.
  service           Manage AM services.
  theme             Manage themes.

Utilities:
  admin             Platform admin tasks.
  conn              Manage connection profiles.
  debug             [Experimental] [Cloud-only] Interactively debug Identity
                    Cloud activity
  help              display help for command
  info              Print versions and connection details; the tokens with
                    --show-secrets.
  log               [Cloud-only] List/View Identity Cloud logs
  login             Authenticate to a cloud, forgeops, or classic deployment.
  mcp               [Experimental] Manage Model Context Protocol (MCP)
                    integrations.
  security          [Experimental] Inspect security posture.
  session           Manage sessions.
  settings          Manage CLI settings.
  shell             [Experimental] Launch the frodo JS console, a
                    browser-console-style environment for running JavaScript and
                    REST calls against the connected environment. Add --web to
                    serve the same console as a local web page.

Continuous integration:
  config            Manage configuration: export and import it as JSON, pull,
                    push, migrate and promote it as one file per object for
                    CI/CD pipelines (format compatible with fr-config-manager),
                    delete it, or reset the settings to their default.
                    (formerly: config-manager)
  dcc               [Cloud-only] Direct Configuration Control (DCC) commands.


Run without a sub-command to enter interactive mode.
```

Or to view options for a specific command

```console
frodo journey help
Usage: frodo journey [options] [command]

Manage journeys/trees.

Options:
  -h, --help        Help
  -hh, --help-more  Help with all options.
  -hhh, --help-all  Help with all options, environment variables, and usage
                    examples.

Runtime Options:
  --no-prompt       Never prompt interactively (same as setting
                    FRODO_NO_PROMPT).

Commands:
  delete            Delete journeys/trees.
  describe          Describe the journey/tree that -i names, or every
                    journey/tree of the realm without -i. With -f, describe a
                    journey export file instead, without a tenant.
  disable           Disable journeys/trees.
  enable            Enable journeys/trees.
  export            Export journeys/trees.
  import            Import journey/tree.
  list              List journeys/trees.
  prune             Prune orphaned configuration artifacts left behind after
                    deleting authentication trees. A terminal is asked before
                    anything is deleted.
  validate          Validate journey references and report each finding.

Utilities:
  help              display help for command


Run without a sub-command to enter interactive mode.
```

```console
frodo journey help export
Usage: frodo journey export [options] [host] [realm] [username] [password]

Export journeys/trees.

Arguments:
  host                        AM base URL, e.g.: https://cdk.iam.example.com/am.
                              To use a connection profile, just specify a unique
                              substring or alias.
  realm                       Realm. Specify realm as '/' for the root realm or
                              'realm' or '/parent/child' otherwise. (default:
                              "alpha" for Identity Cloud tenants, "/"
                              otherwise.)
  username                    Username to login with. Must be an admin user with
                              appropriate rights to manage authentication
                              journeys/trees. If given without a password, and
                              it matches the username already stored in the
                              connection profile for the target host, frodo uses
                              that profile's stored password instead of
                              requiring it on the command line.
  password                    Password.

Options:
  -a, --all                   Export all the journeys/trees in a realm. Cannot
                              be used with -i or -A.
  -A, --all-separate          Export all the journeys/trees in a realm as
                              separate files <journey/tree name>.json. Cannot be
                              used with -i, -f or -a.
  --allow-failures            Report operations that fail, but still exit with
                              code 0. Without this option the command runs every
                              operation, prints a summary of what failed and
                              exits with code 1.
  -f, --file <file>           Name of the file to write the exported journey(s)
                              to. Cannot be used with -A.
  -i, --journey-id <journey>  Name of a journey/tree. Cannot be used with -a or
                              -A. (pick from journey)
  -N, --no-metadata           Does not include metadata in the export file.
  --no-coords                 Do not include the x and y coordinate positions of
                              the journey/tree nodes.
  --no-deps                   Do not include any dependencies (scripts, email
                              templates, SAML entity providers and circles of
                              trust, social identity providers, themes).
  --use-string-arrays         Where applicable, use string arrays to store
                              multi-line text (e.g. scripts). (default: off)
  -h, --help                  Help
  -hh, --help-more            Help with all options.
  -hhh, --help-all            Help with all options, environment variables, and
                              usage examples.

Rule:
  one of -a, --all | -A, --all-separate | -i, --journey-id <journey> is required -- choose what to export
```

## MCP Server

Frodo-cli includes a turn-key [MCP](https://modelcontextprotocol.io/) server: point any MCP-compatible client at it and it can discover and operate on your tenant using the same capabilities the CLI itself uses, no separate server to build or host. It reuses a [connection profile](#connection-profiles) you've already saved, so if you can already run `frodo info my-tenant`, you're ready to start the MCP server too.

```console
frodo mcp server start my-tenant
```

For instructions on configuring a specific MCP client (VS Code Copilot, Claude Code, Claude Desktop, and others) to connect to this server, see the [MCP client setup guide](../docs/MCP_CLIENT_SETUP.md).

### One tool surface, many capabilities

Whatever the configuration, a connected client always sees the same five tools: `frodo_discover` (one-time bootstrap: target, deployment type, object families), `frodo_find_capabilities` (rank the capabilities that fit a task, auto-executing a unique read-only recommendation by default), `frodo_describe_capability` (one capability's full contract), `frodo_dispatch_read_only` (run a read-only capability), and `frodo_dispatch` (run a mutating capability). A capability is one operation of the Frodo library, named by a dotted `capabilityId` such as `authn.journey.readJourney`; it is not one of the protocol capabilities that client and server exchange when they connect, and it is not an agent skill (a folder with a `SKILL.md`). What `--policy` and `--profile` control is the capability layer underneath: which of frodo's capabilities those tools are allowed to discover and dispatch. A policy narrows what the client can _do_; a profile narrows what it gets to do _it to_. Use `frodo mcp server info --policy <preset> --profile <profile>` to see the resulting counts for an exact combination, `frodo mcp server capabilities` to browse the active capabilities, and `frodo mcp server policies` / `frodo mcp server profiles` to list the registries.

### Secrets in tool results

A tool shows a secret of the tenant's objects as `<frodo:masked>`. A write that carries `<frodo:masked>` keeps the stored value of the same object at the same destination; where it cannot, nothing is sent and the error says why. A call that makes a new secret, such as a log API key, returns it. The person who starts the server can switch the mask off with `--show-secrets`: the AI client, and whatever it logs or writes, then receives the secrets in clear. No tool call can set it, and it is never a saved default. With the option, what a call that succeeded answers is written as the tenant holds it, headers such as `Authorization` included, so that a write which sends an object back stores what it held; only what the server holds for its own connection reads `<redacted>` there. Errors and logs are redacted as without the option.

### Policies (`--policy`)

A policy is the safety posture applied to every capability before it can be exposed: it filters by operation type (create, read, update, delete, search, list, count, export, import) and by risk class (low, medium, high, critical -- the blast radius of the operation). Every preset except `admin` also denies critical-risk capabilities outright, because some read-shaped operations (e.g. service-account reads) return material that should not reach a client even in an otherwise read-only session.

| Policy      | Default | Can do                                                          | Cannot do                                                                                | Tools (canonical + discovery) | Active capabilities / inventory |
| ----------- | ------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------- |
| `read-only` |         | count, read, search, list                                       | create, update, delete, import, export; critical-risk capabilities; special capabilities | 5 (4 + 1)                     | 231 / 795                       |
| `agentic`   | yes     | create, count, read, update, search, list; special capabilities | delete, import, export; critical-risk capabilities                                       | 5 (4 + 1)                     | 404 / 795                       |
| `standard`  |         | everything `agentic` allows, plus export                        | delete, import; critical-risk capabilities                                               | 5 (4 + 1)                     | 500 / 795                       |
| `admin`     |         | every operation and risk class, including special capabilities  | nothing                                                                                  | 5 (4 + 1)                     | 795 / 795                       |

Counts measured with the default `all` profile and no tenant connection (`frodo mcp server info --policy <preset> --profile all`); they scale down with a narrower profile, so check `info` for your exact combination. "Inventory" is the profile's unfiltered capability pool; "active capabilities" is what survives the policy and backs the tools (frodo reports the same number as "backing capabilities"). The five-tool surface is fixed at every policy -- `frodo_dispatch` stays registered even under `read-only`; it just has no mutating capabilities to reach.

The default is `agentic`: the `standard` posture (which permits data _export_ for operator-led maintenance) with `export` additionally denied, so an autonomous assistant can make progress with create/update flows but can neither destroy anything, nor bulk-import, nor bulk-extract tenant data. `read-only` is for audits, inventory, and least-privilege sessions; `standard` for operator-led maintenance that needs extraction but keeps destructive paths guarded; `admin` removes all built-in restrictions and should only run in trusted sessions with change control. `agentic`, `standard`, and `admin` also include frodo's "special" capabilities (operations outside the CRUD vocabulary, e.g. recon cancellation and signing-key generation); `read-only` excludes them.

### Profiles (`--profile`)

A profile scopes the surface by _subject area_ instead of by danger: it selects the capabilities that concern one administrative responsibility and hides the rest. Where a policy protects the tenant from the client, a profile protects the client's context -- a journey engineer's assistant does not need IDM reconciliation capabilities in its search space. Profiles compose freely with policies (`--policy read-only --profile authentication` is exactly what it sounds like).

| Profile           | Default | Scopes the surface to                                                                                                           | Typical use                                | Active capabilities / inventory (agentic policy) |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------ |
| `all`             | yes     | every non-disabled domain -- the full derived universe                                                                          | broad agent sessions; exploratory work     | 404 / 795                                        |
| `authentication`  |         | journeys, nodes, OAuth/OIDC, login, sessions (`authn`, `oauth2oidc`, `login`, `session`)                                        | end-to-end authentication administration   | 60 / 118                                         |
| `journey-dev`     |         | journey engineering only: journeys, nodes, journey settings (`authn.journey`, `authn.node`, `authn.settings`)                   | building and tuning login journeys         | 28 / 44                                          |
| `authorization`   |         | access control, policy sets, resource types, roles, user-adjacent operations (`authz`, `role`, `user`)                          | access-control administration              | 27 / 66                                          |
| `federation`      |         | SAML, WS-Federation, admin federation (`saml2`, `cloud.adminFed`, `cloud.wsfed`)                                                | trust and federation configuration         | 36 / 266                                         |
| `iga`             |         | certifications, events, glossary, request forms/types, workflows (`cloud.iga`)                                                  | identity-governance operations             | 36 / 242                                         |
| `apps`            |         | application lifecycle, SSO/provisioning apps, AI-agent app workflows (`app`, `cloud.env.enableAIAgentFeature`, `cloud.feature`) | app onboarding and access-app workflows    | 26 / 278                                         |
| `managed-objects` |         | IDM object model and lifecycle: managed objects, mappings, recon, connectors, organization, config, system, script (`idm.*`)    | identity data modeling and synchronization | 67 / 142                                         |
| `security`        |         | security findings and checks, reads only: nothing is written and no mitigation is offered (`security`)                          | looking up findings and checks             | 3 (none with `read-only`)                        |
| `self-service`    |         | only the capabilities marked safe for a caller who is not an administrator, from all domains                                    | delegated-user sessions                    | 18 / 795                                         |

Counts use the default `agentic` policy and no tenant connection (`frodo mcp server info --profile <profile>`); the pool behind each profile (the inventory number) is larger than what a policy activates. Internal frodo domains (`state`, `cache`, `factory`, `utils`) are never exposed by any profile -- `--include-domains` and `--exclude-domains` override the profile's top-level domain selection, and `--include-utils` affects the inventory pool only; no profile or policy exposes utils capabilities.

### Large results

A list or search result says whether it is complete, in the fields that come before `data`: `truncated`, `returned` and `total`, and, when `truncated` is `true`, `nextPageOffset` (pass it as `pageOffset`) or `nextPageToken` (pass it as `pageToken`) and a `warning`. The server cuts a list or search result to a size limit, so a list can hold fewer items than exist even when the client asked for more with `pageSize`: do not count a truncated page, and do not conclude from it that an item does not exist. A capability that cannot tell whether it stopped at a limit of its own (a log search that removes duplicate events afterwards) gives `returned` and a `warning` but no `truncated` and no `total`: a missing `truncated` is not a sign that the result is complete, so read the `warning`. Read on with `pageOffset` or `pageToken`, or use a count capability for the exact total. A semantic count adds up every realm-qualified type of a family; a list reads one type. Compare a list with a count of the same type and filter; `total` of a list result is that count.

This server also replaces a result whose indented JSON is larger than 256 KiB (2 MiB for the catalog detail of `frodo_discover`) by a note: `data` is `{ "_truncated": true, "message": ... }`, and the top-level fields say `truncated: true`, `returned: 0`, the `total` when it is known, and what to do. For a list or search of a capability that pages that is a smaller `pageSize` (or a more specific read of a single large item); for `frodo_find_capabilities` it is a smaller `limit`; for any other result it is the sentence that the capability carries on how to read less of its result, for example one part of the large `managed` configuration entity with `idm.config.readSubConfigEntity`, or else to narrow the request. `metadata.result.warning` holds the sentence of the capability when it has one. The text names only what the capability has. `metadata.pagination` agrees with it: nothing returned, `isPartial: true`, and no pointer to a next page, because that page was not delivered. The rule that a result which was cut says so in its first fields is recorded in [A result that was cut says so in the first fields of the result](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0025-a-result-that-was-cut-says-so-in-the-first-fields-of-the-result.md).

### Deployment modes

The server runs in one of two modes, selected with `--transport` (default `stdio`).

#### Developer client (stdio) -- the recommended default

In the default mode the MCP client itself launches `frodo mcp server start` as a subprocess and talks to it over stdin/stdout, once per client session. Nothing listens on the network at all: the server exists only while the client session exists, runs with the user's own saved [connection profile](#connection-profiles), and is gone when the client closes. This is the right mode for a single developer working from their own machine, and it is why it is the default -- there is no port to protect, no process to supervise, and nothing for anyone else to reach.

```json
{
  "mcpServers": {
    "frodo": {
      "command": "frodo",
      "args": ["mcp", "server", "start", "my-tenant"]
    }
  }
}
```

The exact config file and schema differ per client (VS Code uses a `servers` key and an explicit `"type": "stdio"`; Claude Code uses `claude mcp add`) -- the [MCP client setup guide](../docs/MCP_CLIENT_SETUP.md) has copy-paste snippets for each. Extra scoping is just more arguments, e.g. `["mcp", "server", "start", "--policy", "read-only", "--profile", "journey-dev", "my-tenant"]`.

#### Shared server (HTTP transport)

For a server that outlives one client session -- a gateway that several clients or agents share, or a container that cannot spawn processes on your host -- start it yourself as a long-running process over the HTTP transport:

```console
frodo mcp server start --transport http --bind-host 0.0.0.0 --port 6277 --mcp-auth-token <secret> my-tenant
```

The flags that matter:

- `<profile>` (positional, after the flags) -- which saved [connection profile](#connection-profiles) to connect with: a unique substring of, or the alias for, one profile's host URL (also settable via `FRODO_HOST`). Without it the server starts and `/health` answers, but it is connected to nothing and every tool call fails. The profile's stored password must be decryptable on this machine (the `masterkey.key` from the machine that saved the profile).
- `--transport http` -- serve `POST /mcp` (MCP) and `GET /health` (liveness) instead of stdio.
- `--bind-host` -- interface to bind. Default `127.0.0.1` (local machine only); `0.0.0.0` or a LAN address exposes the port and is what triggers the token requirement below.
- `--port` -- default `6277`; `--port auto` lets the OS pick an ephemeral port and reports the resolved value.
- `--mcp-auth-token <secret>` -- bearer token required on every `/mcp` request. Prefer the `FRODO_MCP_AUTH_TOKEN` environment variable for anything long-lived (keeps the secret out of `ps`); the flag wins if both are set. Required when binding a non-loopback host; on loopback frodo makes a token when you give none (see the security model below).
- `--allowed-hosts <host...>` -- extra `Host` header values to accept, extending the localhost default (see the security model below). Variadic: it swallows everything after it, so put positional arguments before it or separate them with `--`.

The canonical shared-server story is an AI gateway in a Docker container on the same machine: the container dials the host via `host.docker.internal` (accepted automatically on a non-loopback bind), frodo binds non-loopback with a token, and the gateway authenticates with the same secret. The repo also ships a `Dockerfile` and compose stack for running frodo's MCP server itself in Docker -- the compose example mounts `Connections.json` **and its `masterkey.key`** read-only and selects the profile via `FRODO_HOST` (the image's default CMD carries no tenant; a container started without one comes up healthy but connected to nothing). The [client setup guide's HTTP transport section](../docs/MCP_CLIENT_SETUP.md#running-the-http-transport) walks through all of it, including the compose fragments, `frodo mcp server stop`, the PID lockfile, and the operational knobs (`--max-body-size`, `--max-concurrent-requests`, heartbeat) -- the README gives the pattern, that guide gives the detail.

#### OAuth 2.1 resource server (per-caller identity)

`--mcp-auth-token` gives every caller the _same_ identity -- whoever holds the shared secret runs every MCP request as the one account the server authenticated with at startup. `--oauth-resource-server` is the alternative for a shared HTTP server where callers should be distinguishable: each `POST /mcp` request presents its own bearer token, verified per request, and executes with that caller's own identity instead of one shared startup credential. It requires `--transport http` and is mutually exclusive with `--mcp-auth-token`/`--allow-unauthenticated`.

```console
frodo mcp server start --transport http --bind-host 0.0.0.0 --port 6277 --oauth-resource-server my-tenant --type cloud
```

By default (**AM as IdP**) a caller's token is verified directly against the target tenant's own `/oauth2/tokeninfo` endpoint and used as-is as the AM credential -- the caller authenticated to AM/AIC itself, and frodo just confirms the token is live before using it. Pass `--external-idp-issuer <url> --external-idp-audience <audience> --claims-config <file>` (all three together) to instead validate tokens from a third-party OIDC provider (Entra ID, Okta, etc.): the caller never touches AM directly, and a claim on the verified token (named by `claimsConfig.claimName`) is looked up in the claims-config file's `mappings` to pick which of the target's [additional service accounts](#connection-profiles) actually talks to AM on that caller's behalf. A claim matching nothing in the table is refused -- there is no default/fallback credential, and the mapping can only ever point at a named additional service account, never an admin account or the profile's own primary credential.

The claims-config file is JSON: `claimName`, the claim of the token to read, and `mappings`, each a `claimValue` and the name of an additional service account (see `frodo conn service-account add`). A claim value may be listed once. A claim that is a list matches on its first value that is mapped. For example, `claims.json`:

```json
{
  "claimName": "groups",
  "mappings": [
    { "claimValue": "frodo-readers", "serviceAccount": "reader" },
    { "claimValue": "frodo-admins", "serviceAccount": "deployer" }
  ]
}
```

Both modes serve RFC 9728/8414 OAuth discovery documents (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`) so a compliant MCP client can find its authorization server on its own from a `401` alone, no manual client configuration needed on a happy path where the authorization server already supports what the client needs.

That happy path assumes the authorization server supports Dynamic Client Registration (DCR) -- most don't. AM's own real DCR endpoint exists but requires an initial access token frodo/clients don't have; Entra ID has no DCR support at all. `--registered-client-id <client-id>` closes that gap: it turns this server into a lightweight, entirely stateless OAuth proxy for a single, pre-provisioned, public (no-secret, PKCE-only) client already registered directly with AM/AIC or the external IDP.

```console
frodo mcp server start --transport http --oauth-resource-server \
  --external-idp-issuer https://login.microsoftonline.com/<tenant>/v2.0 \
  --external-idp-audience <client-id> --claims-config claims.json \
  --registered-client-id <client-id> --public-url https://mcp.example.com \
  --oauth-scope openid api://<client-id>/.default my-tenant
```

With it set, this server becomes the advertised OAuth `issuer` and serves three proxy endpoints: `/oauth2/register` always hands back the same configured client_id (nothing is actually registered), `/oauth2/authorize` is a stateless redirect to the real upstream authorize endpoint, and `/oauth2/token` is a byte-faithful relay to the real upstream token endpoint. The real authorize/token decisions are still made entirely by AM/the external IDP against that app registration's own policy; this server only ever relays bytes and never stores anything. Nearly every parameter on both legs -- including the connecting client's own redirect URI -- passes through unmodified, with one deliberate exception: the MCP-mandated RFC 8707 `resource` parameter is stripped before forwarding upstream, since most external IDPs don't implement RFC 8707 and Entra ID's v2.0 endpoint rejects the request outright if it's present (`AADSTS9010010: The resource parameter provided in the request doesn't match with the requested scopes`) -- confirmed live, and a known incompatibility across other MCP-on-Entra integrations. This server's own RFC 9728 `resource` value, which the connecting client validates independently on its side of the flow, is unaffected. A native/loopback MCP client's own (typically ephemeral-port) redirect URI working without being individually pre-registered relies on [RFC 8252 §7.3](https://datatracker.ietf.org/doc/html/rfc8252#section-7.3), which requires authorization servers to accept any port on a loopback-IP redirect URI -- confirmed against both AM and Entra ID. A connecting client's actual requested redirect URI is always logged (at the default `info` level) the first time it registers, for confirming or debugging what the app registration needs to allow.

Getting this far only gets a client to the authorize redirect -- some authorization servers still reject the resulting request if it has no `scope` parameter at all, which an MCP client with no scope of its own configured will produce unless told otherwise (confirmed live against a real Entra ID tenant: `AADSTS900144: The request body must contain the following parameter: 'scope'`). `--oauth-scope <scope...>` fixes this: it names the scope(s) a client should request, advertised via both the protected-resource metadata's `scopes_supported` and the `401` challenge's `WWW-Authenticate: ... scope="..."` -- the two sources, in priority order, a spec-compliant client consults to fill in `scope` when it has none configured itself. Set it to whatever the target OAuth2 client/app registration actually needs -- for AM this is typically just `openid`; for Entra, an access token audienced to your own app also needs that app's own exposed scope, e.g. `api://<client-id>/.default`.

`--public-url` overrides the externally-reachable base URL this server advertises (in both the plain resource-server case and the `--registered-client-id` proxy case above) when it can't be inferred from the incoming request -- normally a request's own `Host` header (once checked against the same allow-list as `--allowed-hosts`) already gives the right answer even behind a wildcard bind, but a reverse proxy or TLS-terminating gateway in front of this process needs it stated explicitly.

### HTTP transport security model

The HTTP transport is built on an explicit layered model; nothing is exposed without deliberate configuration:

- **Loopback-only by default.** The server binds `127.0.0.1:6277`, reachable only from the machine it runs on.
- **DNS-rebinding-safe Host and Origin validation.** Every request's `Host` and `Origin` headers are validated against the localhost set (`localhost`, `127.0.0.1`, `[::1]`); a foreign Host header -- the shape a DNS-rebinding attack produces -- is answered `403` before the MCP endpoint is touched. `--allowed-hosts` _extends_ the set, and `host.docker.internal` is added automatically to the Host allow-list (the Origin check stays localhost-only) whenever the bind host is non-loopback, so a bridge-network container can reach the host without weakening the default.
- **A token on loopback too.** When no token is given, the server makes one at the first start, keeps it in `McpServerToken` of the frodo config directory (`~/.frodo`, or `FRODO_CONFIG_PATH`), readable by its owner only, and requires it on every `/mcp` request. The start names the file and never prints the token. A client sends `Authorization: Bearer <token>`. `--allow-unauthenticated` switches this off. The stdio transport needs no token.
- **Leaving loopback requires a token of your own.** Binding a non-loopback host without `--mcp-auth-token` (or `FRODO_MCP_AUTH_TOKEN`) **refuses to start**; `--allow-unauthenticated` is the explicitly named escape hatch for accepting that risk.
- **Bearer auth on `/mcp` only.** Unless `--allow-unauthenticated` is given, every `POST /mcp` must carry a matching `Authorization: Bearer` header -- compared timing-safely over SHA-256 digests -- and failures get `401` with a `WWW-Authenticate: Bearer` challenge. `GET /health` stays open for liveness probes (it can only ever answer `{"status":"ok"}`). The token value is never logged or echoed; startup summaries report only `HTTP auth: on`.
- **Bounded request handling.** Request bodies are capped at 1 MiB (`--max-body-size`, env `FRODO_MCP_MAX_BODY_SIZE`) -- enforced as a `Content-Length` pre-check and a mid-stream accumulation cap; over-limit requests are answered `413` with a JSON-RPC error and the socket is closed. Concurrent handler executions are capped at 64 (`--max-concurrent-requests`, env `FRODO_MCP_MAX_CONCURRENT_REQUESTS`) -- over-cap requests get `429` with `Retry-After: 1` rather than queueing.
- **Stateless operation.** The transport keeps no sessions -- there is no session state to hijack, and every request is evaluated on its own merits: Host/Origin gates, then the bearer check when configured.
- **The port is privileged.** The server authenticates to the tenant once at startup (with the [connection profile](#connection-profiles) credentials -- typically an admin account or service account), and every MCP request it accepts executes with those credentials. Treat a listening MCP HTTP port accordingly: keep it on loopback unless something specific needs otherwise, require a token for any non-loopback bind, and keep it off untrusted networks. The design makes the safe path the default path -- on loopback a client needs the token that frodo made, and the port cannot leave loopback without an explicit token (or an explicit `--allow-unauthenticated`).

Request metadata headers are validated era-conditionally: current-protocol clients get the full header cross-checks, while earlier-era gateways (e.g. LiteLLM's default 2025-11-25 revision) are not 400'd for headers their protocol era never sends.

The server authenticates before accepting MCP requests and uses Frodo's detected or explicitly overridden deployment type when ranking capabilities. Cloud and ForgeOps deployments prefer `frodo.idm.managed` for user management, while classic deployments prefer `frodo.user`. When the deployment is known, incompatible capabilities are hidden from `frodo_find_capabilities` by default; pass `includeIncompatible: true` for diagnostics. Direct incompatible dispatch remains rejected before invocation.

For Cloud and ForgeOps, startup performs a bounded, best-effort hydration of tenant managed-object type names. Semantic queries such as `count users`, `users/groups`, or a native type such as `alpha_user` can then find managed-object capabilities; matching concrete types are returned in a bounded `matchedObjectTypes` list. Hydration failures fall back to static capability metadata. `frodo_discover` reports the sanitized active host and MCP profile so clients do not need to inspect local MCP configuration. It also says which server answers: `server.cli.version` and `server.lib.version` (the versions of the CLI and of frodo-lib), `service.policy` (the policy the server runs with) and `authMode`, the type of the credential that the server logged in with (the one that frodo-lib recorded as used, which is not always the first credential that the connection holds: a connection with a service account and a user can log in as the user, and a cached browser session can be reused). It is exactly one of `service-account`, `admin-account`, `browser`, `bearer-token`, `state-config` and `amster`. `bearer-token`, or the service account that the claims of the token map to, is what a request says in resource-server mode, where each request brings its own verified identity; Before a login was recorded the word is the one for the credential that the connection holds, and `state-config` when it holds none. The startup line `Auth mode:` of the server uses its own words, not these. These are names and version numbers; no value of a credential, token, key or user name is in them. They stand in front of the other fields of the result, and a failure to read them leaves the result as frodo-lib made it, never an error. The credential this server runs with (see `authMode`) is the only one that these tools use. A local `frodo` command in a shell runs under the login of the operator, which can be wider than that credential, so an agent that runs with a read-only policy should not run one in a read-only task unless asked to; the instructions of the server say the same to the client.

For agent discovery, start with a concise `query`, the intended `operationTypes`, and a small `limit` such as 5. The logical `user.User` coordinates are deployment-aware: they select `idm.ManagedObject` identity capabilities on Cloud/ForgeOps and AM `user.User` capabilities on classic. Other `domain` and `objectType` selectors remain exact capability coordinates rather than tenant object names. A zero-result response caused by exact filters includes guidance to retry without those selectors rather than treating the capability as unavailable. Active target and deployment metadata appear first in `frodo_discover`, ahead of its larger capability catalog.

Routine startup information is sent to compatible MCP clients as protocol-level `info` messages rather than process stderr. MCP server logging is controlled exclusively by `--mcp-log-level off|error|warn|info|debug` and defaults to `info`; the existing `--verbose` and `--debug` options retain their legacy Frodo behavior but do not change MCP protocol logging. Frodo emits the selected levels even when a client does not call `logging/setLevel`, although clients may still hide received records in their own output. At the default MCP `info` level, `frodo_find_capabilities` logs its supplied free-text query or structured selectors, candidate count, and up to five ranked candidates with their routing status in a compact single-line record. Credentials, object-valued authentication records, dispatch arguments, and result payloads are not logged. MCP logging does not create a log file. Live stdio sessions reserve stdout for JSON-RPC and do not write routine MCP diagnostics to stderr. Use `--dry-run --json` for a structured startup summary without starting a transport.

## Feature requests

Please use the repository's [issues](https://github.com/rockcarver/frodo-cli/issues) to request new features/enhancements or report bugs/issues.

## Contributing

If you would like to contribute to frodo, please refer to the [contributing instructions](../docs/CONTRIBUTE.md).

## Maintaining

If you are a maintainer of this repository, please refer to the [pipeline and release process instructions](../docs/PIPELINE.md) and the [build environment documentation](../docs/BUILD-ENV.md) (toolchain, packaging, signing, dependency automation).

## Maintainer Notes

- The root-level `frodo -h` output now mirrors the command tables in this
  README: the same three groups (`Commands:`, `Utilities:`,
  `Continuous integration:`) in the same order, with single-deployment-type
  commands marked inline by a `[Cloud-only]` badge (magenta; generic across
  `[Classic-only]`/`[ForgeOps-only]`) instead of separate `(Cloud-only)`
  sub-sections, so every group stays alphabetical. The README tables use the
  same badge notation. Stability badges still render first
  (`[Experimental] [Cloud-only] ...`).
- Removed the legacy command aliases in 5.0.0: `logs`, `connection`,
  `connections`, `details`, `ig`, `policyset`, and
  `direct-configuration-control` (the former complete inventory of
  `.alias(` calls in `src/cli`). `frodo conn save` retains its `add` alias.
  Documented under [Breaking changes](#breaking-changes) and in
  [MIGRATION.md](../MIGRATION.md).
- Stub-parent commands (`log`, `dcc`, `esv`, `debug`, `feature`, `iga`) now
  declare their deployment types explicitly (`FrodoStubCommand`'s constructor
  accepts a `types` argument); previously they inherited types from their
  children via `addCommand`'s type-merge, so a sub-command added without an
  explicit `deploymentTypes` argument would silently un-cloud the whole
  family in the help grouping. Other stub parents remain type-inherited.
