---
status: proposed
date: 2026-12-03
decision-makers:
  - maintainers
applies-to:
  - docs/decisions/core/**
  - decisions/core/**
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
  - rockcarver/homebrew-frodo-cli
---

# Core decision records live in each repository, outside the Record Keeper kit

## Context and problem statement

[Core 0018](0018-core-decision-records-are-kept-in-each-repository.md) put the records that bind several repositories into the `core/` folder of each of them. Since then each repository has installed the Record Keeper kit (https://github.com/gearsnlevers/record-keeper), which seals and audits the records of a repository's own folder and does not read `core/`. Core 0018 does not say that, says that the numbers of `core/` have no gaps although the Homebrew tap holds only the records that bind it, and is restated in the README, skills and tests of each repository, where the copies of its sentences drifted apart. An accepted record is not edited, so the rule is stated again here.

## Decision

This record supersedes core 0018 and keeps what it decided, except as changed below.

- **Outside the kit.** Record Keeper does not read, seal or audit a core record: each repository names `core` as the shared folder in `.github/record-keeper/settings.yml` and sets `shared-changes: allow`. A core record is checked by the validator of the repository that holds it and by the weekly check below. The records of a repository's own folder follow the kit, not this record.
- **One file in every repository it binds.** A core record is one file in the `core/` folder of every repository it binds, with the same name and the same text, cited as "core NNNN". Its `repos:` lists every repository it binds, the Homebrew tap included when it binds the tap.
- **One sequence of numbers.** Numbers count up from 0001 across all repositories and are never reused. The tap holds only the records that bind it, so a gap in its `core/` is normal; frodo-cli and frodo-lib hold every record, because the weekly check compares their folders as a whole. A new core record takes the next number after the highest in any repository that holds core records.
- **Accepted records are not edited.** A changed decision is a new core record that supersedes the old one; the only change to the old record is its status, `superseded by NNNN`, made in every repository that holds it. A correction (a typo, a wording) is allowed only as the same edit in every repository that holds the record, in the same set of pull requests, which says so in its description, with both owners approving.
- **Known deviations is a live status note.** It names the tracking issue and the commit it was written against, and the pull request that fixes the deviation or opens its issue may add, edit or remove it without a new record. It is not the kit's append-only deviation entry.
- **A weekly check compares** each repository's `core/` with its sibling's and fails the run on a missing file or a difference. It opens no issue.
- **The umbrella repository** rockcarver/frodo stays archived. Its records stay readable there as history, and the sentence of core 0003 that decisions spanning repositories live there no longer holds.
- **Sunset.** This record is replaced when the Record Keeper kit reads shared records.

## Consequences

- A decision that spans repositories costs one pull request in each repository it binds, merged together; the weekly check finds a set that stays apart.
- A core record has no seal, so nothing in the kit stops an edit of it: the approval of the owners and the weekly check are the safeguards, and an edit of one copy only makes the next run of the check fail.
- The README, skills and tests of each repository link this record for the rule instead of restating it, so the wording of the rule lives in one place.
- Core 0018 stays in `core/` as history, with its status changed; text that cites it keeps working.
- When the kit reads shared records, a new core record supersedes this one, and the validators and the weekly check of the repositories can go.

## Alternatives considered

Edit core 0018 in place: its own rule says that an accepted record is not edited. Make the kit read shared records now: a shared record belongs to several repositories while the kit judges one repository at a time, so that is a change to the kit and not to these records.
