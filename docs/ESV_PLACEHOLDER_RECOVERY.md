# ESV placeholders in script text: what can go wrong, and how to recover

A script (an AM script, or the script of a custom node) can name an ESV with a placeholder, `&{esv.<name>}`. Ping Identity warns that a script that references an ESV that does not exist, even in a comment, can lead to system errors, and asks that all ESVs mentioned in a script are valid and exist (**DOCUMENTED**: [Use ESVs in scripts](https://docs.pingidentity.com/pingoneaic/tenants/esvs-scripting.html)). That page documents reading an ESV in an AM script with `systemEnv.getProperty("esv.my.variable")`; it does not describe the placeholder form in script text. That AM resolves such a placeholder when it starts, and stops answering when the ESV does not exist, is **REPORTED**: one report, not reproduced (see below). This page says what frodo does about that, and what to do if AM has already stopped answering.

Every claim below about the platform or a tenant carries a label: **DOCUMENTED** (a page of the platform documentation says it, and the claim cites the page), **REPORTED** (it was seen once, in one report, and was not reproduced) or **UNVERIFIED** (it is expected, but neither documented nor tried on a tenant). Read the labels before you rely on a step. The section on what frodo does describes this program, and its own tests cover it.

## What frodo does

- **frodo-lib refuses to write the text** of a script or custom node script that names an ESV placeholder for an ESV the tenant does not hold. The refusal names the placeholder and the id it looked for: `&{esv.example.name}` is looked for as `esv-example-name` (dots become dashes). A placeholder with a default value, a bare `esv.example.name` and a name outside `esv.` are not checked.
- **It refuses a configuration object in the same way**, when a `config push` command pushes the files of a file set (an access config, a schedule, a KBA, an agent and the other types of configuration) and an object names such a placeholder in any of its text values or member names. That a missing ESV in a configuration value stops AM was not measured (**UNVERIFIED**); the guard treats it like script text for what a wrong guess costs, a tenant that frodo cannot repair, against what a refusal costs, an object that waits until the ESV exists or the option is given. The ten imports (`script import`, `journey import`, `config import` and the others) and `config push` apps, journeys and scripts check script text only: a configuration file that they write is not checked, and a placeholder in it is written without a refusal. Two of the commands that push a file set check only some of their paths, and their help says which: `config push all-static` checks the files of every step, and its `journeys` step checks only the script text in a journey, and `config push oauth2-agents` refuses an agent but writes an OAuth2 client without a refusal.
- **frodo does not check the form that Ping documents** for reading an ESV in an AM script, `systemEnv.getProperty("esv.my.variable")`, either. That ESV must exist as well (**DOCUMENTED**: the same page asks that all ESVs mentioned in a script exist), and a script that reads an ESV that does not exist in that form is written without a refusal.
- **A refused script is a failed item.** The other items of the command still run, the command prints one summary and exits with 1 (see [a command that runs many operations runs them all, then fails if any failed](https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)). `--allow-failures` only keeps the exit code at 0; it never writes a refused script.
- **When the ESVs cannot be read** on an Advanced Identity Cloud tenant (the credential lacks the scope `fr:idc:esv:read`, or the request failed), the text is refused as well: it could not be checked. On a tenant that is not Advanced Identity Cloud there is no ESV API, so frodo only prints a notice.
- **A person can override the refusal with `--allow-unresolved-esv`** on the commands that write script text and on the `config push` commands that push the files of a file set. It is not `--allow-failures`, and it is never saved as a default. The MCP server takes the same option on `frodo mcp server start`, for the person who starts it; no tool call can set it. Use it only if you know the ESV will exist when AM next starts.

## If AM answers 503 after an import

You imported scripts or custom nodes, and soon after, a login or any command ends in `503 Service Unavailable`. If a placeholder in a script names an ESV that does not exist, that can be the reason.

- **REPORTED:** one custom node, with an example placeholder in a comment, was followed by a tenant that answered 503. It was seen once and was not reproduced. The exact trigger is **UNVERIFIED**: it is not known whether only a placeholder in running text, or one in a comment as well, stops AM.
- **DOCUMENTED:** Ping documents a reference to an ESV that does not exist in a script as a cause of system errors, comments included ([Use ESVs in scripts](https://docs.pingidentity.com/pingoneaic/tenants/esvs-scripting.html)).
- **DOCUMENTED:** a 503 says that the server cannot handle the request now, and it has other causes than this one ([RFC 9110, 503 Service Unavailable](https://www.rfc-editor.org/rfc/rfc9110#name-503-service-unavailable)). Do not assume this one without looking at what you changed last.

### What frodo cannot do while AM is down

Every login needs AM, so every command that logs in fails while AM answers 503. This is **UNVERIFIED** against a tenant: it follows from how frodo logs in (it asks AM for a token), and it was not tried while a tenant's AM was down. Whether a token that was cached before the failure still reaches the environment API (to create an ESV) is **UNVERIFIED** as well. The routes below that use frodo need such a token, or AM answering again.

### Three routes

1. **Edit the stored script so the text is gone.** Take the placeholder out of the text, comments included, and write the script back, for example with `frodo script import -f fixed.script.json`, or `frodo node import` for a custom node. Without the placeholder the script needs no ESV. This needs a login, so it works only if AM answers or a cached token still works (**UNVERIFIED**: not tried while AM was down).
2. **Create the ESV, with any value, so that the placeholder resolves at the next start.** For a variable, `frodo esv variable create --variable-id esv-example-name --value x`, then `frodo esv apply` so that the tenant applies it. This needs the environment API to be reachable while AM is down (**UNVERIFIED**: not tried while AM was down). Choose a value that is harmless if the placeholder is ever used.
3. **Restore the previous configuration revision through Ping Identity support.** The report that led to this page names this route. **UNVERIFIED**: frodo cannot do it, and whether and how Ping Identity support offers it was not checked.

## Prevention

- Do not name an ESV with a placeholder (`&{esv.<name>}`) in script text, comments included, unless the ESV exists. Read an ESV in a script with `systemEnv.getProperty("esv.my.variable")` instead of a placeholder (**DOCUMENTED**, same page); that ESV must exist as well, and frodo does not check this form.
- Search an export for placeholders of the form `&{esv.<name>}` before you commit or import it.
- Leave the guard on. `--allow-unresolved-esv` is for a person who knows the ESV will exist, for example when it is created in the same change.
