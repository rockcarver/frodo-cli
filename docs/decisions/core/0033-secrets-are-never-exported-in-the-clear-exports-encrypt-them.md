---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/**
  - src/utils/**
  - src/api/**
  - src/lib/**
  - src/mcp/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# Secrets are never exported in the clear, a classic export encrypts them with frodo's key, and stored credentials are encrypted

## Context and problem statement

[core 0013](0013-secrets-are-never-exported-in-the-clear.md), which this record replaces, said that secrets are never exported in the clear. When this was decided, on 2026-12-26, a classic export still wrote what a tenant answers in the clear, and export and import are how many users move configuration without any secret store.

## Decision

- **An export never writes a secret in the clear.** A pull writes a variable or a reference for it ([core 0032](0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)). A classic export encrypts, with frodo's key, every secret that the tenant returns in clear, and whole what no variable can stand for, as `{ "$frodoSecret": { "version", "algorithm", "keyId", "value" } }` (with `"list": true` for a list) in its place. The key is `FRODO_EXPORT_KEY` when it is set, which is used for export files only, else the master key. Without a key the export fails.
- **An import opens them with whichever of those keys matches and never creates one.** Without it, everything else is written and the tenant's values are kept: a value that the tenant does not have is left out, a new object is created without it (one whose script or source is encrypted is not created), and an object whose file changes where a kept value would be sent is left unchanged, each with a warning.
- **No entry is ever written to a tenant, and no MCP call encrypts or opens one.**
- ESV secret values are exported only encrypted, with the keys of the source environment (the default) or of the target environment. A value that the tenant returns encrypted (`$crypto`) stays as it is, and ESV variables are configuration.
- Platform passwords and secrets that a tenant does not return are not exported. Administrators use placeholders and ESVs, and may put raw secrets into import data, which is imported.
- Connection profiles keep passwords, secrets and keys encrypted on disk. The token cache is on by default, tokenised and encrypted on disk, and can be turned off (`FRODO_NO_CACHE`, `--no-cache`).
- Credential files are created with restrictive permissions on macOS and Linux (on Windows they have the permissions of their folder); the pipeline of frodo-lib runs a test of this on all three.
- No real credentials, keys or tokens in the repositories, including test fixtures and recordings.

## Consequences

- An export with secrets needs its key to restore them: whoever gets the file needs the key too, and `FRODO_EXPORT_KEY` keeps the saved connections private. A lost key loses the secrets of old files, not the rest of them.
- Each export gives new ciphertext, so two exports of the same secrets differ.
- A library caller that reads what an export returns opens it (`frodo.utils.secrets.decryptSecrets`).
- A version of frodo that does not know the entry stores it as a value where an object has no schema, so this ships before a stable release of its major version.
- A feature that would print or write a secret value in the clear needs a new record.

## Alternatives considered

- Only pull and push move secrets: every user who moves configuration would need variables or a secret store.
- Encrypt with the tenant's keys, as ESV secret values are: needs both tenants and the right to run scripts on them, and does not work without IDM.
