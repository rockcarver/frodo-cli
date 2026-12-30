---
status: proposed
date: 2026-12-29
decision-makers:
  - maintainers
applies-to:
  - src/ops/**
  - src/cli/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# The credentials of an upper environment are not saved next to the master key that encrypts them

## Context and problem statement

A connection profile stores credentials encrypted with the master key, and by default the master key is a file in the frodo home, on the same disk. Whoever can read that disk can read the credentials. For a tenant that serves, or prepares to serve, real users that is too much to lose.

## Decision

- The rule is for PingOne Advanced Identity Cloud. ForgeOps and self-managed AM are not affected. Another deployment type, declared or detected, does not lift it by itself: a saved connection that is a Cloud one stays one, and after a sign-in only a host that answers its environment info endpoint with 404 is taken as not Cloud. A refusal or any other failure leaves the environment unknown.
- The environment is named by `promotionTierInfo.tierDisplayName` of the environment info endpoint, by `tier` only when that is missing. `development` and `other` (sandbox, demo) may store credentials. Every other name, and an environment that cannot be determined, is an upper environment.
- A profile keeps the name it was saved with, which stands when the info is not read, as for a save without validation. Without it, such a save is one whose environment cannot be determined.
- Credentials are the password of a user, the private key of a service account, a log API key with its secret, and an Amster private key. The host, the alias, the user name and the sign-in preferences are not.
- The master key is held elsewhere only when `FRODO_MASTER_KEY` gives its value, or when the key file in use lies on a file system in memory (Linux tmpfs or ramfs), and in both cases no copy of it is on the disk: not in the `masterkey.key` of the frodo home, and not in a file that `FRODO_MASTER_KEY_PATH` names on a disk. Every other key is on the local disk.
- For an upper environment with a key on the local disk, no writer of the connection profiles adds a credential, and nothing is created in the tenant that could then not be saved. A save that nobody asked for leaves the credential out and writes the rest.
- A person can accept the risk, on the command line with `--allow-local-master-key`, which at a terminal also asks for the tenant URL to be typed. The profile records the acceptance, and later saves do not ask. The option is never saved as a default.
- A profile saved before keeps working with what it holds, and is given no new credential: frodo warns at each sign-in, and deletes nothing.
- The library applies the rule and names no command or option. The command line prints the refusal, the ways out and the warning.

## Consequences

- A script that saves the credential of an upper environment with a local key fails until the key is held elsewhere or the option is given.
- A save without validation of a new connection is refused, also for a ForgeOps or self-managed deployment whose type is not given. Without a sign-in, a declared type stands for a connection that no earlier save knew as Cloud.
- What needs a new credential for an old upper connection, such as a log command that would create a log API key, is refused.
- Saving a Cloud connection reads the environment info endpoint, and so does a sign-in with a profile that holds credentials, a local key and no name yet. Adding a credential to a connection of another type asks for it too, and is refused for a host that answers it with anything but 404, such as one behind a proxy that forbids the path or serves a page for it.
- The acceptance and the name are plain values of the profile: the rule guards against a habit, not against someone who can edit the files.

## Alternatives considered

- Refusing every local key: development and sandbox tenants would lose the convenience for little gain.
- Judging by `tier`: a UAT reports `staging`.
- Refusing to use, or deleting, the profiles that are saved: an upgrade would break setups that work.
