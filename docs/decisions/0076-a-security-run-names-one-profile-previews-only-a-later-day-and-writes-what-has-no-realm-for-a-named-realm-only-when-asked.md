---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/cli/security/**
  - src/ops/SecurityOps.ts
  - src/ops/SecurityProfileOps.ts
  - src/utils/domain/SecurityCatalogue.ts
seal: sha256-g1:3e8b9291e379f43f53c47a98e0d5023410c51663ff1ee80ba1fe0a35aa0b6e0b
---

# A security run names one profile, previews no past day, and writes what has no realm for a named realm only when asked

## Context and problem statement

The library gives every security run a profile and dated risks, and only Access Management has realms (frodo-lib records on [profiles](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0040-a-security-profile-holds-selection-risk-policy-and-dates-is-always-in-force-and-an-unusable-one-refuses-the-run.md), [dates](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0041-a-dated-risk-rises-on-its-day-a-baseline-reopens-only-at-a-step-and-an-as-of-run-writes-nothing.md) and [components](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0043-the-components-are-am-idm-and-cloud-only-am-has-realms-and-a-finding-without-a-realm-is-made-once.md)). The command line has to say how a person chooses a profile and a day, and what a run does with findings that belong to no realm.

## Decision

- **Profile.** `--profile <name|file>` on `security scan`, `describe`, `baseline create|update|diff`, `mitigate` and `check list|describe|status`. Without it, the `profile` of `.frodo/security-scan/config.json`, else `nist`. A name is the id of a bundled profile, then the id of a file of `.frodo/security-scan/profiles/`, then a path. What names no usable profile refuses the run: nothing falls back to another profile. `security profile list` and `security profile describe -i <id>` show the profiles, and `check validate -f` also takes a profile file.
- **Preview.** `--as-of <date>` is an option of `scan`, `describe` and `baseline diff` only. No command that writes the baseline takes it.
- **No realm.** Without a realm, each realm is scanned for Access Management, and what has no realm is scanned once, after the realms. With a realm, `scan` and `baseline diff` cover both in one run; `baseline create` and `update` write only the findings of the realm and say what they did not write, unless `--include-none-realm` is given. `--realm-only` leaves what has no realm out of a run. The two options cannot be combined. A summary of failures counts realms only: a failure of what has no realm is said beside it, and `--allow-failures` forgives it when a realm was scanned.
- **A profile and a policy weaken nothing silently.** The report of a scan and the check list name the profile, and a description names one that is not `nist`. A run warns about every check that the profile lowers below `nist` or does not run, about every policy value that the profile or the policy file sets differently from the default, naming the value, and about entries of the default policy lists that are left out. Keys of a layer of your own have no default and are not named.
- **Never saved.** `--profile`, `--as-of`, `--realm-only` and `--include-none-realm` are never saved as defaults. The configuration file is where a profile is kept.

## Consequences

- A run that covers the certificates of a Cloud Environment with a browser or device login is incomplete (exit code 2), since such a login does not get their scope. A service account that has it, or `--realm-only`, completes it.
- A baseline written for a named realm without `--include-none-realm` does not hold the findings with no realm, so scans report them as new until they are written.

## Alternatives considered

- Write what has no realm with every write for a named realm: a person who keeps a baseline file for each realm would hold the same records in each.
- Scan what has no realm with each realm: the same finding would be reported once for each realm.
