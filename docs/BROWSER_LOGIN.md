# Browser Login

`frodo login --browser` (and the `--browser`/`--device` flags every other command also accepts) authenticates through a real interactive browser flow instead of a username and password on the command line. This is useful when you don't want to type or script a password at all, when your login journey requires MFA/WebAuthn/federation that CLI-only mode can't drive, or when you'd rather delegate to whoever is sitting at the browser.

## Supported deployment types

| Deployment type | Status |
| --- | --- |
| `cloud` (PingOne Advanced Identity Cloud) | Supported |
| `forgeops` | Supported |
| `classic` | Supported (session-capture script required — see below) |

## Quick start

```console
# Cloud (the deployment type is detected from the host, see below)
frodo login --browser https://openam-example.forgeblocks.com/am --save

# ForgeOps, loopback redirect
frodo login --browser --login-client-id my-browser-client --type forgeops https://openam.example.com/am --save

# ForgeOps, device authorization grant (for headless/SSH sessions with no local browser)
frodo login --device --login-client-id my-browser-client --type forgeops https://openam.example.com/am --save

# Classic (requires the session-capture script — see below; there is no fallback)
frodo login --browser --login-client-id my-browser-client --type classic https://openam-classic.example.com:8080/am --save
```

`--save` on `frodo login` persists a connection profile so later commands (`frodo journey list <host>`, etc.) reuse the same login mode without repeating `--browser` — this sets the profile's `--preferred-credential` to `browser`, since asking `login` to both authenticate interactively and remember it *is* the explicit "remember this" request. Every other `frodo` command accepts `--browser`/`--device` too, but only for that one invocation; an unrelated command's own `--save`-like behavior never infers a persisted preference from that on its own. To make browser login the persisted default from a command other than `login`, pass `--preferred-credential browser` explicitly, e.g. `frodo conn save --preferred-credential browser <host>`.

`--preferred-credential` (`user`/`svcacct`/`amster`/`browser`) is the one persisted preference for which credential type later implicit commands against a host should use — it replaces the old `--default-credential`, now also covering browser login. View or change it at any time with `frodo conn <host>` (an interactive picker offering only what that profile actually has configured) or `frodo conn save --preferred-credential <type> <host>` directly. For device flow specifically, `--preferred-device-flow`/`--no-preferred-device-flow` on `conn save` persists that choice too, so a headless/SSH profile doesn't need `--device` repeated on every command.

When `FRODO_USERNAME` and `FRODO_PASSWORD` are both set, and `FRODO_SA_ID` and `FRODO_SA_JWK` are not, the preferred sign-in method of a saved connection is not applied.

Cloud uses a fixed, built-in OAuth2 client and needs no further setup — just `--browser`/`--device` and the host. ForgeOps and classic are fully customer-controlled and need the setup below.

## How frodo finds the deployment type and your session

`--type` is optional with `--browser`/`--device`. frodo takes the deployment type from, in this order:

1. `--type` (or `-m`), which always wins and is never second-guessed;
2. the connection profile saved for the host, whether you name the host by URL, alias or a unique part of it;
3. an anonymous check of the host: two requests to `/oauth2/authorize` with the built-in admin client ids, no credentials. Cloud and ForgeOps are recognised by their built-in OAuth2 clients, classic when both clients are unknown to an AM. A host that does not answer, or does not look like an AM, gives no type, and the command fails with a message that says to pass `--type` or save a profile.

The check is skipped whenever 1 or 2 give a type. It times out after 8 seconds. Pass `--type` when the host cannot be reached without credentials (a gateway that needs headers, for example) or when you prefer not to make the extra requests; a saved profile keeps the headers and the `--insecure` setting for the host.

With `--browser`/`--device`, or for a profile that prefers browser login, every command except `frodo login` reuses a valid cached browser session for the host and opens the browser only when there is none. `frodo login --browser` always performs a fresh login. A session is valid while it has more than 30 seconds left, and it is found under the host's full URL, so naming the host by alias or by a unique part of it finds it as well. See [decision record 0031](decisions/0031-a-saved-credential-or-a-fresh-cached-session-completes-the-connection.md) for when a saved profile or a cached session counts as a complete connection in interactive mode.

## ForgeOps setup

`frodo login setup <host>` does all of the steps below. It lists what it will change and asks before it writes (`-y` approves the listed plan). Sign in to it as an administrator who may change global configuration.

### 1. Register an OAuth2 client

Create a public OAuth2 client in the realm your admin (or delegated end-user) login journey lives in. It needs:

- The authorization code grant with PKCE, and/or the device authorization grant if you want `--device` to work.
- A loopback redirect URI. Frodo binds an ephemeral local port by default (`http://127.0.0.1:<port>`) and sends back the exact `redirect_uri` it used, so a wildcard/pattern-matched registration (e.g. `http://127.0.0.1:*`, if your AM version supports it) covers it. If your client's redirect URI must instead be registered as one exact, literal value, pass `--login-redirect-uri` with that exact value — its port is used for the local listener, and the URI itself is sent to AM verbatim rather than reconstructed. (PingOne Advanced Identity Cloud's own built-in browser-login client needs exactly this: AM only accepts its one registered, literal redirect URI, no wildcard support — confirmed empirically, not assumed.)
- Scope `openid fr:idm:*` by default (override with `--login-scope`). A request for `openid` carries a `nonce`, which frodo sends.
- Implied consent (`isConsentImplied` under the advanced settings), or the person has to answer a consent screen. The override settings of step 2 must allow it (`clientsCanSkipConsent`).

### 2. Recommended: the session-capture script

AM's OAuth2 scripting API exposes a `session` binding to legacy-evaluator scripts in the `OAUTH2_ACCESS_TOKEN_MODIFICATION` context — a real `SSOToken` whose `getTokenID()` is the tenant's actual, literal AM session token id. Attaching a script that captures it onto your client's token response is the recommended way to unlock AM-domain operations (config export/import, journeys, scripts, and everything else that isn't IDM), because it hands Frodo a genuine session cookie and lets every one of Frodo's existing session-based AM code paths run completely unchanged — no guessing whether AM will accept a bearer token.

On the client, set:

```json
{
  "overrideOAuth2ClientConfig": {
    "providerOverridesEnabled": true,
    "accessTokenModificationPluginType": "SCRIPTED",
    "accessTokenModificationScript": "<your-script-id>",
    "statelessTokensEnabled": true,
    "clientsCanSkipConsent": true
  }
}
```

`statelessTokensEnabled` is required: a server-side token cannot carry extra data. With `providerOverridesEnabled`, the override settings of the client replace those of the OAuth2 provider.

And the script itself (legacy evaluator, `OAUTH2_ACCESS_TOKEN_MODIFICATION` context):

```javascript
if (typeof session !== 'undefined' && session) {
  var sessionId = String(session.getTokenID().toString());
  try {
    accessToken.addExtraData('sessionId', sessionId);
  } catch (e) {
    accessToken.addExtraData('sessionId', function () {
      return sessionId;
    });
  }
}
```

The script adds nothing when there is no `session` (the device grant has none), and it tries a `String` value before a function because AM versions differ in what `addExtraData` takes.

### 3. Allow the session id class in the script engine

`session.getTokenID()` returns a `com.iplanet.sso.providers.dpro.SSOTokenIDImpl`. The script engine refuses it, and AM answers the token request with a 500, unless that class is on the allow list of `OAUTH2_ACCESS_TOKEN_MODIFICATION` scripts. In the AM admin console: Configure > Global Services > Scripting > Secondary Configurations > `OAUTH2_ACCESS_TOKEN_MODIFICATION` > Secondary Configurations > `engineConfiguration` > Java class whitelist.

This is a server-wide setting: it applies to every script of that type in every realm. `frodo login setup` lists the change in its plan when the class is missing, adds only that class after the confirmation, and tells you how to remove it. If it cannot write the setting, it writes nothing else, tells you to add the class by hand and exits with an error. If it cannot read the setting, it writes the script and the client, tells you to check the class by hand and exits with an error, because it cannot tell whether the login will work.

This only captures the identity of whoever authenticates through *that specific client*, in *that client's realm* — exactly the behavior you want for both an admin client and a separate, more restricted delegated-user client. Frodo detects the `sessionId` field on the token response automatically; no CLI flag is needed to opt in.

### Fallback: bearer-token model (no script)

If you'd rather not touch AM scripting, Frodo falls back to a two-tier bearer-token model automatically when no `sessionId` is present on the token response:

- **Tier A — IDM-domain operations**: always works. IDM is a genuine OAuth2 resource server, so the bearer token is used directly.
- **Tier B — AM-domain operations**: unverified/best-effort. AM's REST API is not resource-server-protected by default, so whether it accepts a bearer token at all depends on your AM configuration. Frodo probes this once per session (a single cheap authenticated read) and prints a clear warning if AM rejects it, rather than letting every subsequent AM call fail with an opaque 401.

The session-capture script avoids this uncertainty entirely, so it's the recommended path even though the fallback exists.

## Classic setup

Classic has no bearer-token concept at all today — it's session-cookie only. Browser login on classic therefore supports **only** the session-capture script (steps 2 and 3 above); there is no bearer-token fallback, because classic has no IDM to fall back to for Tier A the way ForgeOps does. A token response with no `sessionId` fails with a clear error rather than silently leaving you with a session that can't do anything.

Two differences from the ForgeOps setup above:

- Classic doesn't ship AM's OAuth2 Provider service enabled by default the way cloud does — enable it first, then follow ForgeOps's client-registration and script steps.
- Use scope `openid` (the default if you omit `--login-scope`) rather than `openid fr:idm:*` — classic has no IDM-domain scope to request.

## Device flow

`--device` uses the OAuth2 Device Authorization Grant instead of a loopback redirect — useful for headless or SSH sessions with no local browser to open. A device login has no AM session, so on ForgeOps only the bearer-token fallback below applies to it (Access Management commands may fail), and it cannot be used on classic. With `frodo login setup`, `--device` only enables the grant on the client that it sets up. It requires your OAuth2 provider to have the device grant enabled on the client; this is optional, not required, for browser login to work. To persist this as a profile's default (so a headless/SSH host doesn't need `--device` repeated on every command), save it explicitly with `frodo conn save --preferred-credential browser --preferred-device-flow <host>` — see `--preferred-credential` above.

## What a browser or device login can do

On a PingOne Advanced Identity Cloud tenant, `--browser` and `--device` use the built-in client of the platform. A login with that client reaches less than a service account, and the two flows differ from each other. frodo-lib reports what a session can do (its access profile) and the command line says so: after every new interactive login, in `frodo info` (also with `--json`), in `frodo conn describe` for a saved session, in the help of the commands that no interactive login can run, and in the advice that follows a scope error.

| Area of the API | Browser login | Device login | Service account (granted the scope) |
| --- | --- | --- | --- |
| Access Management | yes | no: the token carries no Access Management session | yes |
| Identity Management | yes | yes | yes |
| Environment secrets and variables | yes | yes | yes |
| Governance | no | no | yes |
| Configuration promotion | no | no | yes |
| Release information | no | no | yes |
| Environment features | no | no | yes |
| Certificates | no | no | yes |
| Custom domains | no | no | yes |
| Content security policy | no | no | yes |
| Cookie domains | no | no | yes |
| SSO cookie | no | no | yes |
| Direct configuration session | no | no | yes |
| Admin federation | no | no | yes |
| Telemetry | no | no | yes |
| PingFederate administration | no | no | yes |

`frodo security scan` and the baseline commands of `frodo security` read the certificates of a Cloud Environment. With a browser or device login that source cannot be read, so the scan is incomplete (exit code 2); use a service account that has the scope, or `--realm-only`, which leaves what belongs to no realm out ([the security workflow](SECURITY_WORKFLOW.md#what-belongs-to-no-realm)).

Notes that apply to both flows:

- **The session lasts about 30 minutes and cannot be refreshed.** There is no refresh token: when it ends, log in again.
- **The library adapts the login to the tenant.** A device login does not ask for the Access Management scope (a device login that asks for it fails after the approval on the tenants where this was measured), so the choice of flow succeeds and the notice says what is missing. A browser login asks for every scope the client offers. The notice lists any adaptation.
- **A saved connection profile does not change this.** If a command needs an area the login cannot reach, use a service account (`frodo conn save` saves one with the connection profile); for Access Management with a device login, use a browser login.

The commands that always need an area no interactive login reaches say so in their help, at the end: `frodo iga`, `frodo dcc`, `frodo admin federation`, `frodo log exporter delete` for telemetry, and the `frodo config promote`, `config pull` and `config push` commands for promotion, governance workflows, cookie domains, content security policy and telemetry. A command that touches many sections, such as `frodo config export`, reports a section that the login cannot reach by name and goes on with the others.

## Login journey configuration

Because this is a real interactive login through an actual browser (or another device, for the device flow), your realm's login journey can include MFA, WebAuthn, or federation steps the way it would for any other user-facing login — none of the `checkAndHandle2FA` limitations that apply to CLI-only mode (which can't drive a WebAuthn ceremony or a federation redirect) apply here.

## Known issues

**Chrome may not complete the loopback redirect.** Confirmed live (2026-09-21) against a real cloud tenant: after granting consent, Chrome (including Incognito, which rules out an extension) never followed the resulting `302` redirect to `http://localhost:<port>` — the tab just stayed on the consent page with no visible error. Network capture confirmed AM's side was correct the whole time: the `/oauth2/authorize` POST returned a well-formed `302` with a valid authorization code to exactly the right `redirect_uri`. Firefox completed the same flow immediately with no changes. The leading theory is Chrome's Private Network Access enforcement silently declining a top-level navigation from a public HTTPS origin to a private/`localhost` target, though this hasn't been confirmed against Chrome's own release notes. If your browser opens automatically but the flow never completes, the CLI always prints the authorize URL too (even on a successful auto-open) — copy it into a different browser rather than assuming the login itself failed.
