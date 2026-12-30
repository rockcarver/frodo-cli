---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/**
  - src/api/**
  - src/ops/**
  - src/cli/**
  - src/mcp/**
  - test/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# frodo shows a secret only where it was asked for, and a file with key material is readable by its owner only

## Context and problem statement

[Core 0032](0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md) says what counts as a secret and what a pull writes, and [core 0033](0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md) what an export writes. A secret also reaches a terminal, a log or a repository in other ways: the error of a request holds its configuration, debug and curl output repeat requests, a server repeats a value in its answer, and recordings are committed.

## Decision

- **Errors are views.** The error of a failed request, and an error of the library, write themselves (`JSON.stringify`, `util.inspect`, `console`) from a list of what may be shown, with credentials replaced, never as the request configuration. The user name and password of a URL are not printed. A new kind of error that holds a request is described the same way.
- **An answer is printed masked.** An answer of a server that a message repeats has the values of its request, and its secret members, replaced (`frodo.utils.getPrintableResponseData`).
- **A refusal repeats nothing that can be a secret.** A command line that the parser refuses is refused without repeating a typed value, and an error about a file whose placeholders were filled names the file and never a value of its text.
- **Debug output passes one function** of the library, which replaces secrets by name and shape. What the command line writes as debug output through its console passes one of its own too, which in a line of text also replaces the values of the connection. A new debug channel goes through both.
- **Curl output is masked.** `--curlirize` replaces the credentials of headers, URL and body. Only the person of a run shows them (`--curlirize-secrets`, `FRODO_CURLIRIZE_SECRETS`, `setCurlirizeSecrets`) and is warned; no saved default does, and the MCP server does not take the option.
- **Other output is not masked,** so a message, a progress line or verbose output is never built with a secret value in it. A credential is printed only where handing it out is what was asked for, for example by a command that returns a token or a new secret.
- **A recording holds no secret.** The recorder replaces them by the library's rules, a committed recording that holds one fails a test, there is no list of exceptions, and such a recording is recorded again or cleared with the function of the library, never edited by hand.
- **Key material makes a file owner-only.** A file that the library writes with private key material, an encrypted value of a tenant or an active secret value in it is readable by its owner only (`saveJsonToFile`, `saveTextToFile`, `appendTextToFile`), by its file mode on macOS and Linux; on Windows it has the permissions of its folder. Code writes such a file through these or through the `writeSecureFile` functions.

## Consequences

- A new output or a new file is a new path: its test puts made-up secrets on it and looks for them in what comes out.
- A secret that the rules do not tell apart is added in the one module ([core 0032](0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)).
- Tests in frodo-lib, in `src/`: `utils/secrets/SecretRulesGuard`, `utils/secrets/SecretsHidden`, `utils/Console.debugMasking`, `api/BaseApi.curlirizeMasking`, `api/BaseApi.errorSerialization`, `ops/FrodoError.serialization`, `ops/FrodoError.hostUserInfo`, `recordingSecrets` and `utils/ExportImportUtils.ownerOnly`.
- Tests in frodo-cli, in `test/unit/`: `SecretRulesGuard`, `ConsoleDebugMasking`, `CurlirizeSecrets`, `CurlirizeSecretsOption`, `PrintErrorAnswer`, `ParseErrorsNameNoValue` and `RecordingSecrets`.
