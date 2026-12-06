# ESV placeholders in script text: what can go wrong, and how to recover

A script (an AM script, or the script of a custom node) can name an ESV with a placeholder, `&{esv.<name>}`, which AM resolves when it starts. Ping Identity warns that a script that references an ESV that does not exist, even in a comment, can lead to system errors ([Use ESVs in scripts](https://docs.pingidentity.com/pingoneaic/tenants/esvs-scripting.html)). This page says what frodo does about that, and what to do if AM has already stopped answering.

Every claim below carries a label: **DOCS** (the Ping documentation says it), **INCIDENT** (it was seen once, in one report) or **UNVERIFIED** (it is expected but was not tried on a tenant). Read the labels before you rely on a step.

## What frodo does

- **frodo-lib refuses to write the text** of a script or custom node script that names an ESV placeholder for an ESV the tenant does not hold. The refusal names the placeholder and the id it looked for: `&{esv.example.name}` is looked for as `esv-example-name` (dots become dashes). A placeholder with a default value, a bare `esv.example.name` and a name outside `esv.` are not checked.
- **A refused script is a failed item.** The other items of the command still run, the command prints one summary and exits with 1 (see [a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). `--allow-failures` only keeps the exit code at 0; it never writes a refused script.
- **When the ESVs cannot be read** on an Advanced Identity Cloud tenant (the credential lacks the scope `fr:idc:esv:read`, or the request failed), the text is refused as well: it could not be checked. On a tenant that is not Advanced Identity Cloud there is no ESV API, so frodo only prints a notice.
- **A person can override the refusal with `--allow-unresolved-esv`** on the commands that write script text. It is not `--allow-failures`, and it is never saved as a default. The MCP server takes the same option on `frodo mcp server start`, for the person who starts it; no tool call can set it. Use it only if you know the ESV will exist when AM next starts.

## If AM answers 503 after an import

You imported scripts or custom nodes, and soon after, a login or any command ends in `503 Service Unavailable`. If a placeholder in a script names an ESV that does not exist, that can be the reason.

- **INCIDENT:** one custom node, with an example placeholder in a comment, was followed by a tenant that answered 503. The exact trigger is **UNVERIFIED**: it is not known whether only a placeholder in running text, or one in a comment as well, stops AM.
- **DOCS:** Ping documents a reference to an ESV that does not exist in a script as a cause of system errors, comments included.
- A 503 can have other causes (a gateway, a deployment in progress). Do not assume this one without looking at what you changed last.

### What frodo cannot do while AM is down

Every login needs AM, so every command that logs in fails while AM answers 503. Whether a token that was cached before the failure still reaches the environment API (to create an ESV) is **UNVERIFIED**. The routes below that use frodo need such a token, or AM answering again.

### Three routes

1. **Edit the stored script so the text is gone.** Take the placeholder out of the text, comments included, and write the script back, for example with `frodo script import -f fixed.script.json`, or `frodo node import` for a custom node. Without the placeholder the script needs no ESV. This needs a login, so it works only if AM answers or a cached token still works (**UNVERIFIED**).
2. **Create the ESV, with any value, so that the placeholder resolves at the next start.** For a variable, `frodo esv variable create --variable-id esv-example-name --value x`, then `frodo esv apply` so that the tenant applies it. This needs the environment API to be reachable while AM is down (**UNVERIFIED**). Choose a value that is harmless if the placeholder is ever used.
3. **Restore the previous configuration revision through Ping Identity support.** This does not depend on frodo or on AM answering; it is the route when the first two cannot be reached.

## Prevention

- Do not name an ESV with a placeholder (`&{esv.<name>}`) in script text, comments included, unless the ESV exists. Read an ESV in a script with `systemEnv.getProperty("esv.my.variable")` instead of a placeholder.
- Search an export for placeholders of the form `&{esv.<name>}` before you commit or import it.
- Leave the guard on. `--allow-unresolved-esv` is for a person who knows the ESV will exist, for example when it is created in the same change.
