# Frodo in CI

How to run frodo in a pipeline against PingOne Advanced Identity Cloud: log in, never wait for an answer, keep secrets out of the repository, and push in the right order.

From 5.0.0, a minor or patch release does not break the `frodo config pull`, `push`, `migrate` and `promote` commands or `frodo dcc`, except to fix a defect. Pin one exact version all the same, and read [MIGRATION.md](../MIGRATION.md) before you move to another.

## The delivery chain

A change is usually written in one environment and delivered, link by link, to production:

```text
sandbox -> development -> UAT -> staging -> production
```

- **Sandbox to development** is the first link: authors build in sandboxes, Git collects their work, and a pipeline pushes it to development. See [Sandbox to development](#sandbox-to-development).
- **Development to UAT, staging and production** goes one of two ways, alternatives to each other. [Static configuration](#static-and-dynamic-configuration) cannot simply be [pushed there](https://docs.pingidentity.com/pingoneaic/tenants/environments.html#comparison-of-environment-characteristics).
  - **Promotion**: `frodo config promote` moves all static configuration of all realms one environment up. Use it for the normal path of a release. See [Promote](#promote).
  - **Direct Configuration Control (DCC)**: open a session in the environment itself, push what you change, then apply the session or abort it. Use it for an urgent fix, or a change that cannot wait for the rest of what development holds, in an environment that has DCC. See [Direct Configuration Control](#direct-configuration-control-dcc).

Dynamic configuration is not promoted and needs no session: push it to each environment. Sandbox and UAT are add-ons, so your chain may be shorter.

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

The first argument of a command is the host. `FRODO_HOST` stands in for it, but a realm can only follow a host: `frodo config pull all -D config "$FRODO_HOST" alpha`. Without a realm, `pull` and `push` work on every realm. With a realm, or `FRODO_REALM`, they read and write that realm only, also when a config file of a `pull` lists other realms; a command whose files belong to no realm, such as `push cors`, is not limited by it.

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
| `fr:idc:direct-configuration:session:*`                      | `dcc session` ([Direct Configuration Control](#direct-configuration-control-dcc))                                                                                 |

## Exit codes and confirmations

- `0`: the command did what it was asked. Warnings do not change this, so read the log.
- `1`: something failed or was refused, for example an item of a run, a placeholder without a value, a missing scope, or a confirmation that nobody can give.
- A command that works on many items runs them all, lists what failed and exits with `1`. `--allow-failures` makes that `0` in most cases (the help of a command names the others); it does not write an item that was refused.
- `frodo security scan` has its own codes: `1` for a new or reopened finding at or above `--fail-on`, `2` for an incomplete scan ([security workflow](SECURITY_WORKFLOW.md)).

Commands that delete, restart or promote ask first. Without a terminal they refuse, unless you pass `-y, --yes`. Among them:

- `config promote run`, `dry-run` and `rollback`
- a push or an import that would delete something of a list that it replaces as a whole ([which ones](#deletions-and-differences); `--dry-run` shows what would go)
- `iga workflow import` and `config import`, when the import of workflows would remove request form assignments
- `config push secrets --prune` and `config push restart`
- `config delete`, and the `delete` commands that delete many objects
- `esv apply`, when it finds updates to apply: it restarts services

## The tree

`config pull` writes files below the folder `-D`:

```text
frodo-config-manager.json              the layout of the tree; commit it
esvs/variables/, esvs/secrets/         ESVs, their values as ${...}
email-templates/, endpoints/,          one folder for each tenant-wide type
  managed-objects/, sync/, ...
realms/<realm>/
  applications/<name>/                 an application and what it owns
  journeys/<journey>/
  realm-config/agents/OAuth2Client/    OAuth2 clients that no application owns
  realm-config/agents/<type>/          agents that no application owns
  realm-config/saml/                   hosted/, remote/, COT/
  scripts/                             scripts-config/, scripts-content/
  secret-mappings/
  services/, themes/, ...
```

`config pull all` pulls every type except `telemetry` and `iga-workflows`, which have commands of their own. A few types are pulled from a list that you write, such as `service-objects.json`, and are skipped without it (`-C` names its folder). The steps `agents` and `oauth-clients` take `agents.json` and `oauth-clients.json` from that folder to choose what they pull; without them they pull everything, and they read the older `oauth2-agents.json` when their own file is absent.

### Applications

`config pull all` and `pull apps` keep an application and what it owns (OAuth2 client, SAML providers, connector and mappings) in one folder. In such a tree `pull oauth-clients` and `pull saml` skip what an application owns: use `apps` for those. A tree that already holds files of agents, SAML, connectors or mappings and no `frodo-config-manager.json` keeps them by type, and `pull apps` refuses it. So start a new tree with `config pull all`, or move an old one with `config migrate apps` (`-d` shows what it would do).

### Deletions and differences

A pull adds and overwrites files. It does not remove the file of an object that is gone from the tenant; only `pull journeys --clean` removes stale journeys and nodes. To see what is gone, pull into an empty folder (copy `frodo-config-manager.json` into it first) and compare the two. Files keep some server data, such as `_rev` and the `lastModifiedDate` of a script, so two environments differ in more than their configuration.

A push writes what the tree holds and does not delete an object because the tree lacks it, with these exceptions. Each replaces a configuration that holds a list, so what the tree lacks of the list is deleted:

- `push managed-objects` without `-i`: managed object types.
- `push connector-mappings` without `-i`: connector mappings. A tree that keeps [applications](#applications) in folders is the exception: its mappings are written one at a time, and none is deleted.
- `push kba`: security questions.
- `push terms-and-conditions`: versions of the terms and conditions.
- `push connector-servers`: remote connector servers, clients and their groups.
- `push org-privileges`: the privilege assignments and privileges that a file lacks.

Each is also a step of `push all-static`. `push raw` does the same with a file of one of these configurations, or of `ui/themerealm` (themes), and `idm import`, `idm schema object import` and `config import` with what they import. All of them ask first when the tenant holds something that would be deleted, as [above](#exit-codes-and-confirmations).

### Static and dynamic configuration

Advanced Identity Cloud [promotes](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions.html) static configuration from environment to environment; staging and production do not take direct changes to it, except in a [DCC session](#direct-configuration-control-dcc). Dynamic configuration, among it OAuth2 clients and SAML providers, is not promoted, so a pipeline pushes it to each environment ([which is which](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions-faqs.html)).

`config push all-static` pushes the static types, to the environment where you may change them. It skips a type whose folder is not in the tree, with a warning. There is no `push all`: each dynamic type has its own command (`oauth-clients`, `saml`, `apps`, `agents`, `authz-policies`, `variables`, `secrets` and so on).

## Secrets

| In a file      | Who fills it                                                                                       | Where                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `${NAME}`      | frodo, at push time: from `-E NAME=value`, else `--env-file`, else the environment variable `NAME` | Any file. The tenant stores the value.                                                                        |
| `&{esv.name}`  | The tenant, from an ESV                                                                            | [Static configuration only](https://docs.pingidentity.com/pingoneaic/tenants/configuration-placeholders.html) |
| A secret label | The tenant, from the ESV secret that a secret mapping of the realm names for the label             | OAuth2 clients and some other objects                                                                         |

A pull writes a `${...}` variable in the place of a secret and names it in a warning. A push fails an item whose variable has no value. frodo sends `&{esv.name}` as it is, and refuses a script or a configuration that names an ESV which the tenant does not hold.

The files of `variables` and `secrets` hold a variable for each value: give the plain value, frodo encodes it. A new or changed value that a placeholder or a script reads takes effect after `frodo esv apply -y`, which restarts services and can take ten minutes. A secret behind a secret label [can be read as soon as the ESV is set](https://docs.pingidentity.com/pingoneaic/tenants/esvs.html).

### Giving values to a push

frodo takes the value of `${NAME}` from, in this order:

1. `-E NAME=value` (repeat `-E` for more),
2. a file given with `--env-file` (repeat it; a later file wins),
3. the environment variable `NAME` (except the [variables that a push never reads](#variables-that-a-push-never-reads)).

The file of `--env-file` holds one `NAME=value` per line. For example, `dev.env`:

```properties
# one value per line; no quotes, no "export"
APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET=not-a-real-secret
ESV_ZION_URL=https://zion.example.com
APP_ALPHA_MATRIX_CLIENT_JWKSET={"keys":[{"kty":"RSA","kid":"example","n":"AQAB","e":"AQAB","d":"AQAB"}]}
```

```console
$ frodo config push oauth-clients -D config --env-file dev.env zion
```

- Spaces around the name and the value are cut off. Lines that start with `#` are comments; a `#` later in a line is part of the value.
- Quotes are part of the value, and `export NAME=value` does not set `NAME`.
- `${OTHER}` in a value is not expanded. Do not use `[section]` lines: they change the names that follow.
- A value stands on one line, also a key set.
- Where the placeholder stands inside quotes in the pulled file, a backslash in the value can read as an escape (`\t` becomes a tab). Write `C:\\temp` to get `C:\temp`. This holds for `-E` and environment variables too.
- The file holds secrets: keep it out of Git.

### OAuth2 clients

- A confidential client gets `"userpassword": "${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}"`, for example `${APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET}` for `matrix-client` in realm `alpha`. Give the value to each push.
- A client with a secret label identifier needs no value when it signs in with `client_secret_basic` or `client_secret_post` and signs and encrypts nothing with its secret. The file has no `userpassword`, and a push sends `null`. Map `am.applications.oauth2.client.<identifier>.secret` to an ESV secret in each environment. When no secret store of the realm maps it, the push warns and still exits with `0`, and a new client has no secret.
- A client that signs in with a key or a certificate gets no variable.
- `config push oauth-clients -i <client id>` pushes one client, of a single realm.
- Do not put `&{esv.name}` in `userpassword`. A client is dynamic configuration, and frodo sends the text as it is.

### SAML providers

- A secret of a provider is a variable `${SAML_PROVIDERS_...}`. Give the value to each push. A push refuses `&{esv.name}` there.
- The basic authentication password of a remote provider gets no variable when the realm maps the label `am.applications.federation.entity.providers.saml2.<identifier>.basicauth`. Map it in each environment you push to.

Journey nodes that can take a secret from a label (CAPTCHA, OTP email and SMS sender, persistent cookie) work the same way: no variable when the label is mapped, and the target has to map it too.

### Variables that a push never reads

A placeholder is never filled from the environment variable of frodo's own credentials (`FRODO_SA_JWK`, `FRODO_PASSWORD`, `FRODO_MASTER_KEY` and others), or of a CI system, cloud provider or package registry (`GITHUB_TOKEN`, `GH_TOKEN`, `ACTIONS_RUNTIME_TOKEN`, `CI_JOB_TOKEN`, `NPM_TOKEN`, `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET`, `GOOGLE_APPLICATION_CREDENTIALS` and others). A file that names one fails; [the full lists](https://github.com/rockcarver/frodo-lib/blob/main/src/utils/secrets/SecretNames.ts). A value given with `-E` or `--env-file` is used whatever its name is. A push names on stderr the environment variables whose values it took.

The JSON `export` commands are a different format: they encrypt secrets with `FRODO_EXPORT_KEY`, else with frodo's master key. A runner has no lasting master key, so set `FRODO_EXPORT_KEY` if a job exports.

## Config files of a pull and reset presets

A `config pull` command takes `--config-file <file>`, a JSON file that says what to pull. `config pull all` reads the files with the names below from the config folder (`-C`, default the working directory); keep a file that must not narrow that run somewhere else. Every `overrides` value is written as you give it, so a `${NAME}` in it is a placeholder that a push fills.

| Command, and its file name for `pull all`                                                                                                                                                            | What the file holds                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pull oauth-clients` (`oauth-clients.json`)                                                                                                                                                          | realm, then agent type `OAuth2Client`, then `id` and `overrides`       |
| `pull agents` (`agents.json`)                                                                                                                                                                        | realm, then agent type (such as `WebAgent`), then `id` and `overrides` |
| `pull oauth-issuers` (`oauth-issuers.json`), `oauth-cimd-profiles` (`oauth-cimd-profiles.json`), `oauth-software-publishers` (`oauth-software-publishers.json`), `aiagents` (not read by `pull all`) | realm, then a list of `id` and `overrides`                             |
| `pull saml` (`saml.json`)                                                                                                                                                                            | realm, then `samlProviders` and `circlesOfTrust`                       |
| `pull authz-policies` (`authz-policies.json`)                                                                                                                                                        | realm, then a list of policy set names                                 |
| `pull service-objects` (`service-objects.json`)                                                                                                                                                      | managed object type, then a list of searches                           |
| `pull raw` (`raw.json`)                                                                                                                                                                              | a list of API paths                                                    |
| `pull csp` (`csp-overrides.json`)                                                                                                                                                                    | values to merge into `enforced` and `report-only`                      |

An example of each shape (the OAuth2 client one is under [What differs between environments](#what-differs-between-environments)):

`oauth-issuers.json`

```json
{
  "alpha": [
    {
      "id": "matrix-issuer",
      "overrides": { "allowedSubjects": ["${SUBJECT}"] }
    }
  ]
}
```

`saml.json`: `fileName` names the file of a provider, and `replacements` swaps text in its configuration.

```json
{
  "alpha": {
    "samlProviders": [
      {
        "entityId": "zion-idp",
        "fileName": "idp",
        "replacements": [{ "search": "zion-idp", "replacement": "${IDP_ID}" }]
      }
    ],
    "circlesOfTrust": ["zion-cot"]
  }
}
```

`authz-policies.json`

```json
{ "alpha": ["zionPolicies"] }
```

`service-objects.json`: each search has to match exactly one object; `fields` and `overrides` are optional.

```json
{
  "alpha_organization": [
    {
      "searchField": "name",
      "searchValue": "Zion",
      "fields": ["name", "mail"],
      "overrides": { "mail": "${ADMIN_MAIL}" }
    }
  ]
}
```

`raw.json` (an item can also hold `pushApiVersion`, see `frodo config pull raw -h`):

```json
[
  {
    "path": "/openidm/config/external.email",
    "overrides": { "host": "${SMTP_HOST}" }
  }
]
```

`csp-overrides.json`

```json
{ "enforced": { "directives": { "frame-ancestors": ["${APP_URL}"] } } }
```

A **preset** of your own says what `config delete` and `config reset` keep (`--preset <file>`, experimental). `frodo config preset describe -i sandbox --json` prints the built-in one in the file format. For example, `keep.preset.json`:

```json
{
  "kind": "preset",
  "schema": 1,
  "title": "Sandbox, and keep the themes",
  "extends": "sandbox",
  "exclude": ["themes"],
  "keep": { "objects": { "services": ["baseurl"] } }
}
```

```console
$ frodo config preset check -f keep.preset.json
$ frodo config delete --all --reset --preset keep.preset.json --dry-run zion
```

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

## Sandbox to development

A [sandbox](https://docs.pingidentity.com/pingoneaic/tenants/environments-sandbox.html) takes changes like development does, but it is outside promotion, so a frodo push is the way across. Development takes direct changes to static and dynamic configuration: push `all-static`, then each dynamic type. A sandbox gets new platform features first, so it can hold settings that development does not know yet.

### Git is where the authors meet

1. Start from a sandbox that holds what `main` holds. A pull overwrites files, so a sandbox that is behind takes your branch back to older contents.
2. Work in the sandbox, then pull it over a branch. `zion` is the connection profile of the sandbox here:

   ```console
   $ frodo config pull all -D config zion
   ```

3. Read the diff and open a pull request. The pull takes all that the sandbox holds, experiments included.
4. After the merge, the pipeline pushes `main` to development.

To bring a sandbox up to `main`, push `main` to it with the commands of [the job](#a-github-actions-example-for-development), but without the `-y` of `push all-static`: at a terminal frodo then says what `push all-static` would delete in your sandbox and asks, and on a no that command sends nothing. Apart from those list entries, a push does not remove what others removed: delete that in your sandbox too, or [rebuild it](#rebuild-a-sandbox), or your next pull brings it back. Without a sandbox, authors work in development and pull from it, and the chain starts there.

### What differs between environments

The tree is one for every environment, and each job brings the values of its own:

- A pull writes secrets as `${...}` variables. Give every push the values of its environment ([Secrets](#secrets)).
- In static configuration, use `&{esv.name}`. Each environment holds its own value of the ESV, which `push variables` and `push secrets` set.
- For another value of dynamic configuration, such as a redirect URI, an override in a config file makes the pull write a variable. `pull oauth-clients` takes one for the clients that no application owns, `overrides/oauth-clients.json` here:

  ```json
  {
    "alpha": {
      "OAuth2Client": [
        {
          "id": "matrix-client",
          "overrides": {
            "coreOAuth2ClientConfig": {
              "redirectionUris": ["${MATRIX_REDIRECT_URI}"]
            }
          }
        }
      ]
    }
  }
  ```

  ```console
  $ frodo config pull oauth-clients --config-file overrides/oauth-clients.json -D config zion
  ```

  A pull with such a file writes only what the file lists, so run it after `pull all`, and keep the file outside `config/`, where `pull all` would read it and pull only what it lists. `pull apps` takes no overrides: do not commit a sandbox value in the files of an application.

### Removals do not travel

A pull adds and overwrites files, and a push writes what the tree holds. So an object that you delete in the sandbox stays in the tree and in development, apart from the cases in [Deletions and differences](#deletions-and-differences).

To see what is gone, pull the sandbox into an empty folder and let Git compare. The layout file, and the lists that `pull all` reads, go along:

```console
$ mkdir ../fresh && cp config/*.json ../fresh/
$ frodo config pull all -D ../fresh zion
$ git diff --no-index --name-status --diff-filter=D config ../fresh
```

Each line is a file of the tree that the sandbox no longer has. Trust the list only when the pull exits with `0` and you pulled every kind that the tree holds: `telemetry` and `iga-workflows` have commands of their own, and a type that is pulled from a list needs the list. Then `git rm` those files, or the job pushes the objects again.

Then delete those objects in development by name. Write the commands into `removals.sh` in the same pull request; the job runs the file when a push to `main` changes it. Leave out what [the push of the job deletes](#a-github-actions-example-for-development): a delete of what is not there fails.

```bash
frodo journey delete -i matrix "$FRODO_HOST" alpha
frodo oauth client delete -i zion-client "$FRODO_HOST" alpha
frodo email template delete -i zion "$FRODO_HOST"
```

- Deleting one object by name asks nothing for these. Applications (`app delete -n`), scripts (`script delete -i`) and other kinds have `delete` commands of their own; run one with `-h`.
- Delete what names an object before the object. A journey that something still names is not deleted.
- A delete of what is not there exits with `1`. Replace the content of `removals.sh` each time, do not add to it.
- If a run of the job fails before its last step, re-run that run: a later push does not run the file.

Having frodo delete what Git shows as removed [is planned](https://github.com/rockcarver/frodo-cli/issues/1911).

### Rebuild a sandbox

To start a sandbox again from what `main` holds, empty it and push. `config delete` is experimental, cannot be undone, and deletes the configuration of the tenant and of every realm except the root realm:

```console
$ frodo config delete --all --reset --preset sandbox --dry-run zion
$ frodo config delete --all --reset --preset sandbox zion
```

- Commit what you want to keep, then read the dry run and check which tenant it names.
- The second command asks you to type the host name. Do not give it `-y`, and keep it out of pipelines.
- `--preset sandbox` keeps the log exporters, CORS, the cookie domains, the email provider and the `baseurl` service of each realm. The values of ESV secrets stay too.
- `config reset` alone does not empty a tenant: it returns settings to their defaults and deletes nothing.

Then push `main` as to a new environment, in the [push order](#push-order).

### A GitHub Actions example for development

It pushes `config/` after every merge to `main`, then runs `removals.sh` if the merge changed it. Keep the steps of the types that your tree holds, and give each step the values of the variables in its files. For a new environment or a new secret label, use the [push order](#push-order), with `-y` on `push all-static` as here; `--allow-failures` does not replace it.

The merged tree is what development is meant to hold, so an entry that was removed from one of its [lists](#deletions-and-differences) is to be removed from development too: `push all-static` gets `-y, --yes`. Without it the job, which has no terminal, stops at that step when something would be deleted: the step sends nothing, and `removals.sh` does not run. With it the step deletes, without asking, what development holds of the following and the tree lacks, also what somebody added in development itself: managed object types, security questions, versions of the terms and conditions, remote connector servers, clients and their groups, organization privileges and their assignments, and, in a tree without application folders, connector mappings. `frodo config push all-static -D config --dry-run` shows what would go.

```yaml
name: Deliver to development
on:
  push:
    branches: [main]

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
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: npm install --global @rockcarver/frodo-cli@5.0.0
      - run: frodo config push variables -D config
      - run: frodo config push secrets -D config
      - run: frodo esv apply -y
      - run: frodo config push all-static -D config -y
      - name: Push the dynamic configuration
        env:
          APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET: ${{ secrets.MATRIX_CLIENT_SECRET }}
          MATRIX_REDIRECT_URI: ${{ vars.MATRIX_REDIRECT_URI }}
        run: |
          frodo config push oauth-clients -D config
          frodo config push saml -D config
          frodo config push apps -D config
      - name: Delete what this change removed
        run: |
          if [ -f removals.sh ] && ! git diff --quiet ${{ github.event.before }} ${{ github.sha }} -- removals.sh; then
            bash -e removals.sh
          fi
```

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

## Direct Configuration Control (DCC)

With DCC you change the static configuration of an environment that otherwise takes no direct changes, without a promotion. You open a session, push, and then apply the session or abort it. `frodo dcc session` runs the session (`state`, `init`, `apply`, `abort`); the changes are made with `config push`. Ping's public references are the [API reference](https://apidocs.id.forgerock.io/), which names the scopes, and its sample tool [fr-config-manager](https://github.com/ForgeRock/fr-config-manager/tree/main/packages/fr-config-push), which has the same four session commands. Ask Ping Identity how to get DCC for an environment.

A session lives beside the environment. A request with the header `X-Configuration-Type: mutable`, which `--dcc` sends, sees and changes the session's copy of the configuration. A request without it sees what the environment serves, which changes only at `apply`.

### DCC beside promotion

- A promotion [always takes all static configuration of all realms](https://docs.pingidentity.com/pingoneaic/tenants/self-service-promotions-faqs.html#can-i-partially-promote-configuration-or-promote-the-configuration-for-an-individual-realm). DCC changes one environment without that.
- When you use both, make the DCC change in development too, and commit it. Else a later promotion overwrites it with what the environment below holds.

### Where it applies

- **Static configuration.** Dynamic configuration and ESVs you change in every environment without a session.
- **An environment that takes no direct changes to static configuration** ([UAT, staging and production](https://docs.pingidentity.com/pingoneaic/tenants/environments.html#comparison-of-environment-characteristics)) and has DCC, which is the environment feature `customer-controlled-config`. `frodo feature list --source cloud -l` shows it.
- Outside a session such an environment refuses a push, with exit code `1`: it says `this environment is immutable`, or, with `--dcc`, `a mutable session has not been initialised`.
- Elsewhere frodo sends nothing to the session: `init`, `apply` and `abort` say why and exit with `1`, and `state` says why and exits with `0`. In a development or sandbox environment, push without a session.

### Scopes for DCC

- `fr:idc:direct-configuration:session:*` for all four session commands. The `:read` scope alone is not enough, not even for `state`.
- `fr:idc:feature:read` (or `fr:idc:feature:*`), with which frodo tells whether DCC applies. Without it the command is sent anyway.
- `fr:am:*` and the scopes of what you push, as [above](#scopes).

### The steps of a change

1. **Check that no session is open.** `frodo dcc session state` then shows `Status: NO_SESSION` or `Status: SESSION_APPLIED`. Stop otherwise: one session is open at a time and the session commands take no session id, so `apply` and `abort` would act on somebody else's session.
2. **Start a session** with `frodo dcc session init --wait`, which returns when the session is ready (`SESSION_INITIALISED`). While one is open it fails with `a configuration session is already in progress` and exit code `1`.
3. **Push** with `--dcc`, which sends the header with every request to static configuration and with no other request. frodo does not add this header by itself: it sends it only when you pass `--dcc`, and it does not look for a session; fr-config-manager sends it with `--direct-control`. Without it the environment refuses the push, in a session too: it says `this environment is immutable`. Push the types that you change: `push all-static` [replaces more](#deletions-and-differences) than a fix needs. For a single fix, `--dcc` works the same with `journey import`, `script import` and the other commands.
4. **Verify.** A push exits with `1` when an item fails, and a pull with `--dcc` returns what the session holds. So remove the pushed folder from the checkout, pull it again with `--dcc` and run `git diff --exit-code` on it: it fails when the tenant lacks a file of the tree or holds it differently. It needs a tree as `pull` writes it.
5. **Apply** with `frodo dcc session apply --wait`, which copies the session's configuration into the environment and restarts it, or **abort** with `frodo dcc session abort --wait`.
6. **Never leave a session open.** When a step fails or the job is cancelled, abort: that discards the session's changes, and the environment never served them. If a runner is lost before it can, look with `state` and abort by hand.

### Waiting and exit codes

| Command        | `0`                                                                        | `1`                                                                  |
| -------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `state`        | It said what the session does, whatever that is, or why DCC does not apply | The state could not be read                                          |
| `init`         | The session is being initialized, or is initialized                        | A session is open already, or anything else                          |
| `init --wait`  | The session is initialized                                                 | It was not initialized, or the wait timed out                        |
| `apply`        | The session is being applied: the tenant took the request, no more         | The apply did not start                                              |
| `apply --wait` | The session is applied                                                     | The apply did not start or did not go through, or the wait timed out |
| `abort`        | The session is being aborted, or the tenant answers `NO_SESSION`           | Anything else                                                        |
| `abort --wait` | The session has ended, or the tenant answers `NO_SESSION`                  | The session did not end, or the wait timed out                       |

- frodo reads these statuses: `NO_SESSION`, `SESSION_INITIALISE_REQUESTED`, `SESSION_INITIALISING`, `SESSION_INITIALISED`, `MUTABLE_COMMIT_*`, `MUTABLE_RESTART_*`, `USERSTORE_COMMIT_*`, `SESSION_APPLY_REQUESTED`, `SESSION_APPLYING`, `SESSION_APPLIED`, `SESSION_ABORT_REQUESTED`, `SESSION_ABORT_PROGRESSING`, `SESSION_ABORTING`, `MISSING_ESV` and `ERROR`. `frodo dcc session state -h` says what each means. At `MISSING_ESV` and `ERROR` the command says what to do next and prints what else the tenant sent.
- `--wait` reads the status every 10 seconds and prints it. It gives up with exit code `1` after 2700 seconds (45 minutes), or after `--timeout <seconds>`. It only reads: a timeout, or stopping the command, does not stop the tenant. With `--json` it prints the last state that it read. A read that fails ends the wait; `--retry network` tries it again first.
- After an apply `state` shows `SESSION_APPLIED`, after an abort `NO_SESSION`.
- In a check with email templates, `init` took about 3 minutes, `apply` 8 to 9 and `abort` about 2.
- With `--json`, `state`, `init`, `apply` and `abort` print the state as JSON instead of the sentence, for example `{ "percentComplete": 100, "status": "NO_SESSION" }`.

### A GitHub Actions example for DCC

It changes the email templates of an environment to those of the committed tree `config/`. Name the types that you change in `Push and verify`. A job whose `init` is refused aborts nothing, so it leaves the other session alone. It aborts only a session that it can read as initializing, open or failed; any other, and one that it cannot read, it leaves to you.

```yaml
name: Change configuration with DCC
on:
  workflow_dispatch:

permissions:
  contents: read

concurrency: dcc-production

jobs:
  change:
    runs-on: ubuntu-latest
    environment: production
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
      - name: Check that no session is open
        run: |
          frodo dcc session state --retry network 2>&1 | tee state.txt
          grep -qE 'Status: (NO_SESSION|SESSION_APPLIED)' state.txt
      - name: Start a session and wait until it is ready
        id: session
        run: |
          set -o pipefail
          frodo dcc session init --wait --timeout 900 --retry network 2>&1 | tee init.txt
      - name: Push and verify
        run: |
          frodo config push email-templates --dcc -D config
          rm -r config/email-templates
          frodo config pull email-templates --dcc -D config
          git diff --exit-code -- config/email-templates
      - name: Apply
        run: frodo dcc session apply --wait --timeout 1800 --retry network
      - name: Abort a session that was not applied
        if: (failure() || cancelled()) && steps.session.outcome != 'skipped'
        run: |
          # a start that failed or was cancelled: go on only if the tenant took the request of this job, which init --wait prints
          if [ '${{ steps.session.outcome }}' != success ]; then
            grep -q '^Status: ' init.txt || exit 0
          fi
          frodo dcc session state --retry network 2>&1 | tee state.txt
          if grep -qE 'Status: (SESSION_INITIALIS|ERROR|MISSING_ESV)' state.txt; then
            frodo dcc session abort --wait --retry network
          fi
```
