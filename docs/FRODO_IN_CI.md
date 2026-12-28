# Frodo in CI

How to run frodo in a pipeline against PingOne Advanced Identity Cloud: log in, never wait for an answer, keep secrets out of the repository, and push in the right order.

Every `frodo config pull`, `push`, `migrate` and `promote` command is experimental: names, options, output and files can change in any release. Pin one exact version, and read [MIGRATION.md](../MIGRATION.md) before you move to another.

## Pin a version

```console
$ npm install --global @rockcarver/frodo-cli@5.0.0
```

The npm package needs Node.js 26 or later. The binary of a release from the [release page](https://github.com/rockcarver/frodo-cli/releases), for example `frodo-linux-x64-5.0.0.zip`, needs no Node.js. The Homebrew formulas follow the newest release, so they do not pin. `frodo -v` prints the version that runs.

## Log in with a service account

Set these variables for the job. No connection profile and no password are needed.

| Variable                  | Value                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `FRODO_HOST`              | AM base URL, for example `https://openam-matrix.id.forgerock.io/am`                                     |
| `FRODO_SA_ID`             | Id of the service account                                                                               |
| `FRODO_SA_JWK`            | Its private key, the JWK text itself (`--sa-jwk-file` is the option that takes a file)                  |
| `FRODO_NO_PROMPT=1`       | Never ask; fail instead. A missing permission is then not followed by a login with a user and password. |
| `FRODO_NO_CACHE=1`        | Keep no token on the runner                                                                             |
| `FRODO_NO_UPDATE_CHECK=1` | No request to GitHub or npm for a newer version                                                         |

Without `FRODO_NO_CACHE`, frodo keeps its tokens, encrypted, below `~/.frodo`, and the steps of a job share one login.

The first argument of a command is the host. `FRODO_HOST` stands in for it, but a realm can only follow a host: `frodo config pull all -D config "$FRODO_HOST" alpha`. Without a realm, `pull` and `push` work on every realm.

### Scopes

Grant the `:*` scopes. With these variables frodo asks for the full scope of each API, so an account that holds only a `:read` scope of one does not get it. A command that lacks a scope fails and names it.

| Grant                                                        | For                                                                                                                                                               |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fr:am:*`                                                    | Every run (the login needs it), and realm configuration: journeys, scripts, services, authentication, agents, OAuth2 clients, SAML, policies, secret mappings     |
| `fr:idm:*`                                                   | IDM configuration: managed objects, connectors, mappings, endpoints, schedules, emails, themes, UI and access settings, internal roles. Applications and CORS too |
| `fr:idc:esv:*`                                               | ESV variables and secrets, `esv apply`, and the check of ESV names that a push makes                                                                              |
| `fr:idc:cookie-domain:*`, `fr:idc:content-security-policy:*` | `cookie-domains` and `csp`, which are also steps of `pull all` and `push all-static`                                                                              |
| `fr:idc:telemetry:*`, `fr:iga:*`                             | `telemetry` and `iga-workflows`                                                                                                                                   |
| `fr:idc:promotion:*`                                         | `config promote`                                                                                                                                                  |

## Exit codes and confirmations

- `0`: the command did what it was asked. Warnings do not change this, so read the log.
- `1`: something failed or was refused, for example an item of a run, a placeholder without a value, a missing scope, or a confirmation that nobody can give.
- A command that works on many items runs them all, lists what failed and exits with `1`. `--allow-failures` makes that `0` in most cases (the help of a command names the others); it does not write an item that was refused.
- `frodo security scan` has its own codes: `1` for a new or reopened finding at or above `--fail-on`, `2` for an incomplete scan ([security workflow](SECURITY_WORKFLOW.md)).

Commands that delete, restart or promote ask first. Without a terminal they refuse, unless you pass `-y, --yes`. Among them:

- `config promote run`, `dry-run` and `rollback`
- `config push connector-mappings`, and `push all-static`, when the tenant holds connector mappings that the tree lacks (`--dry-run` lists them)
- `config push secrets --prune` and `config push restart`
- `config delete`, and the `delete` commands that delete many objects

`esv apply` differs: it asks even with `FRODO_NO_PROMPT`, and can wait for an answer while the input of the job stays open. Always give it `-y`.

## The tree

`config pull` writes files below the folder `-D`:

```text
frodo-config-manager.json        the layout of the tree; commit it
esvs/variables/, esvs/secrets/   ESVs, their values as ${...}
email-templates/, endpoints/,    one folder for each tenant-wide type
  managed-objects/, sync/, ...
realms/<realm>/
  applications/<name>/           an application and what it owns
  journeys/<journey>/
  realm-config/agents/<type>/    OAuth2 clients and agents that no application owns
  realm-config/saml/             hosted/, remote/, COT/
  scripts/                       scripts-config/, scripts-content/
  secret-mappings/
  services/, themes/, ...
```

`config pull all` pulls every type except `telemetry` and `iga-workflows`, which have commands of their own. A few types are pulled from a list that you write, such as `service-objects.json`, and are skipped without it (`-C` names its folder).

### Applications

`config pull all` and `pull apps` keep an application and what it owns (OAuth2 client, SAML providers, connector and mappings) in one folder. In such a tree `pull oauth-clients` and `pull saml` skip what an application owns: use `apps` for those. A tree that already holds files of agents, SAML, connectors or mappings and no `frodo-config-manager.json` keeps them by type, and `pull apps` refuses it. So start a new tree with `config pull all`, or move an old one with `config migrate apps` (`-d` shows what it would do).

### Deletions and differences

A pull adds and overwrites files. It does not remove the file of an object that is gone from the tenant; only `pull journeys --clean` removes stale journeys and nodes. To see what is gone, pull into an empty folder (copy `frodo-config-manager.json` into it first) and compare the two. Files keep some server data, such as `_rev` and the `lastModifiedDate` of a script, so two environments differ in more than their configuration.

A push writes what the tree holds and does not delete an object because the tree lacks it, with two exceptions:

- `push managed-objects` without `-i`, also as a step of `push all-static`, replaces the managed configuration. A type that the tree lacks is deleted, without a question.
- `push connector-mappings` without `-i` (also a step of `push all-static`) replaces the sync configuration, after the confirmation above.

### Static and dynamic configuration

Advanced Identity Cloud [promotes](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions.html) static configuration from environment to environment; staging and production do not take direct changes to it. Dynamic configuration, among it OAuth2 clients and SAML providers, is not promoted, so a pipeline pushes it to each environment ([which is which](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions-faqs.html)).

`config push all-static` pushes the static types, to the environment where you may change them. It skips a type whose folder is not in the tree, with a warning. There is no `push all`: each dynamic type has its own command (`oauth-clients`, `saml`, `apps`, `agents`, `authz-policies`, `variables`, `secrets` and so on).

## Secrets

| In a file      | Who fills it                                                                                       | Where                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `${NAME}`      | frodo, at push time: from `-E NAME=value`, else `--env-file`, else the environment variable `NAME` | Any file. The tenant stores the value.                                                                        |
| `&{esv.name}`  | The tenant, from an ESV                                                                            | [Static configuration only](https://docs.pingidentity.com/pingoneaic/tenants/configuration-placeholders.html) |
| A secret label | The tenant, from the ESV secret that a secret mapping of the realm names for the label             | OAuth2 clients and some other objects                                                                         |

A pull writes a `${...}` variable in the place of a secret and names it in a warning. A push fails an item whose variable has no value. frodo sends `&{esv.name}` as it is, and refuses a script or a configuration that names an ESV which the tenant does not hold.

The files of `variables` and `secrets` hold a variable for each value: give the plain value, frodo encodes it. A new or changed value that a placeholder or a script reads takes effect after `frodo esv apply -y`, which restarts services and can take ten minutes. A secret behind a secret label [can be read as soon as the ESV is set](https://docs.pingidentity.com/pingoneaic/tenants/esvs.html).

### OAuth2 clients

- A confidential client gets `"userpassword": "${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}"`, for example `${APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET}` for `matrix-client` in realm `alpha`. Give the value to each push.
- A client with a secret label identifier needs no value when it signs in with `client_secret_basic` or `client_secret_post` and signs and encrypts nothing with its secret. The file has no `userpassword`, and a push sends `null`. Map `am.applications.oauth2.client.<identifier>.secret` to an ESV secret in each environment. When no secret store of the realm maps it, the push warns and still exits with `0`, and a new client has no secret.
- A client that signs in with a key or a certificate gets no variable.
- Do not put `&{esv.name}` in `userpassword`. A client is dynamic configuration, and frodo sends the text as it is.

### SAML providers

- A secret of a provider is a variable `${SAML_PROVIDERS_...}`. Give the value to each push. A push refuses `&{esv.name}` there.
- The basic authentication password of a remote provider gets no variable when the realm maps the label `am.applications.federation.entity.providers.saml2.<identifier>.basicauth`. Map it in each environment you push to.

Journey nodes that can take a secret from a label (CAPTCHA, OTP email and SMS sender, persistent cookie) work the same way: no variable when the label is mapped, and the target has to map it too.

### Variables that a push never reads

A placeholder is never filled from the environment variable of frodo's own credentials (`FRODO_SA_JWK`, `FRODO_PASSWORD`, `FRODO_MASTER_KEY` and others), or of a CI system, cloud provider or package registry (`GITHUB_TOKEN`, `GH_TOKEN`, `ACTIONS_RUNTIME_TOKEN`, `CI_JOB_TOKEN`, `NPM_TOKEN`, `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET`, `GOOGLE_APPLICATION_CREDENTIALS` and others). A file that names one fails; [the full lists](https://github.com/rockcarver/frodo-lib/blob/main/src/utils/secrets/SecretNames.ts). A value given with `-E` or `--env-file` is used whatever its name is. A push names on stderr the environment variables whose values it took.

The JSON `export` commands are a different format: they encrypt secrets with `FRODO_EXPORT_KEY`, else with frodo's master key. A runner has no lasting master key, so set `FRODO_EXPORT_KEY` if a job exports.

## Push order

1. ESVs: `config push variables` and `config push secrets`, then `frodo esv apply -y` if a placeholder or a script reads a changed value.
2. Static configuration: `config push all-static`.
3. Dynamic configuration: `config push oauth-clients`, `saml`, `apps` and so on.

A tenant refuses the mapping of the secret label of an OAuth2 client until a client names the label, and `push all-static` writes the mappings before you have pushed any client. In a new environment, or when a run adds a client with a new label, use this order:

```console
$ frodo config push all-static -D config --allow-failures
$ frodo config push oauth-clients -D config
$ frodo config push secretstore-mappings -D config
```

The first command reports the new mappings as failed, the last one writes them. `--allow-failures` also lets every other failure of the first command through, so read its summary, or run `push all-static` once more without it.

## Promote

`config promote` runs the promotion of Advanced Identity Cloud. It needs a service account, and `FRODO_HOST` set to the [upper environment](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions-api.html) of the two.

```console
$ frodo config promote dry-run --full --yes
$ frodo config promote run --full --yes
```

- `--full` locks both environments, runs, waits and unlocks. Without `--full` or `--wait`, `0` only means that the request was accepted.
- A promotion that still runs when the wait ends (45 minutes unless `--timeout` says otherwise), or a job that is cancelled, leaves the lock in place. The command prints how to find and release it.
- `--yes` does not answer the question about encrypted secrets; `-I` does.
- `status`, `lock-status` and `report` print text, not JSON.

## A GitHub Actions example

It pushes the committed tree `config/` to a development environment. For a new environment or a new secret label, use the order above.

```yaml
name: Push configuration
on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  push:
    runs-on: ubuntu-latest
    environment: development
    env:
      FRODO_HOST: ${{ vars.FRODO_HOST }}
      FRODO_SA_ID: ${{ secrets.FRODO_SA_ID }}
      FRODO_SA_JWK: ${{ secrets.FRODO_SA_JWK }}
      FRODO_NO_PROMPT: '1'
      FRODO_NO_CACHE: '1'
      FRODO_NO_UPDATE_CHECK: '1'
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: npm install --global @rockcarver/frodo-cli@5.0.0
      - run: frodo config push all-static -D config
      - run: frodo config push oauth-clients -D config
        env:
          APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET: ${{ secrets.MATRIX_CLIENT_SECRET }}
```
