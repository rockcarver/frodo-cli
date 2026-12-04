---
name: record-a-core-decision
description: Write, supersede or index a core decision record, the kind that binds several Frodo repositories (frodo-cli, frodo-lib, the Homebrew tap) and lives in docs/decisions/core/. Use when a decision spans repositories, when a pull request edits or removes the Known deviations section of a core record, or when someone asks to document a rule that more than one repository follows. A decision that concerns only the CLI is not a core record and follows the record-a-decision skill, which Record Keeper installs.
---

# Record a core decision

A core record is one decision that binds several repositories. Its file is identical in each of them, so a change to it is a change in every one of them. The record that governs core records is [core 0029](../../../docs/decisions/core/0029-core-decision-records-live-in-each-repository-outside-the-record-keeper-kit.md); this skill is the order of the steps and the traps. It is not a how-to for the records of the CLI alone: those are in `docs/decisions/` and follow the `record-a-decision` skill, which Record Keeper installs and replaces at every update, so it is never edited here.

**Record Keeper does not read `docs/decisions/core/`** ([core 0029](../../../docs/decisions/core/0029-core-decision-records-live-in-each-repository-outside-the-record-keeper-kit.md)): a core record has no seal, is not audited and is not judged by the check `Records integrity`. Its checks are this repository's own: `test/unit/DecisionRecords.test.js`, and a weekly workflow that compares the folder with frodo-lib's. The rules of Record Keeper (seals, errata, the vouching of a supersession) do not apply to a core record; core 0029 and the steps below do.

## Is it a core record?

Write one for a lasting decision that binds more than one repository: something a maintainer would be surprised to see reversed without discussion, such as a layering rule, a naming rule or what a gate does. Do not write one for a bug fix, a routine refactor, an implementation note or a one-off choice.

- Concerns only this repository: not a core record. Use the `record-a-decision` skill; the records are in `docs/decisions/`.
- Binds more than this repository (frodo-lib, the Homebrew tap): a core record, the same file in `docs/decisions/core/` here and in the `core/` folder of every repository it binds (frodo-lib keeps them in `decisions/core/`; the tap holds the ones that bind it). That is one pull request per repository with an identical file. The umbrella repository rockcarver/frodo is archived: do not add records there.
- Not sure: ask a maintainer in the issue or pull request before you write it.

## Steps

1. **Read first.** Open the index in `docs/decisions/README.md` (the "Core decisions" table and the records of this repository) and the records near your change. If your task conflicts with an accepted record, stop and say so in the issue or pull request, unless replacing that record is the whole point of the change and a maintainer asked for it. The binding cross-repository records are listed in [AGENTS.md](../../../AGENTS.md).
2. **Pick the number** in `docs/decisions/core/`: the next one after the highest in any repository that holds core records. Core numbers are one sequence across the repositories, separate from the numbers of the records of this repository, and are never reused; the tap holds only the records that bind it, so its `core/` has gaps. Cite a core record as "core NNNN" with a link, never as a bare number: both numberings start at `0001`.
3. **Copy the template.** `cp docs/decisions/template.md docs/decisions/core/NNNN-short-title.md`. The file name is lower case with hyphens and says what was decided (`0018-core-decision-records-are-kept-in-each-repository.md`).
4. **Fill in the front matter.** Only these keys are accepted:
   - `status:` `proposed`, `accepted`, `rejected`, `deprecated` or `superseded by NNNN`: the list of the core test, which a core record follows. The kit has no bare `deprecated` for the records of `docs/decisions/`, so prefer `superseded by NNNN` to `deprecated`. Write `proposed`: a proposed record is not binding, and accepting it is an act of the owners, in their own commit.
   - `date:` a real `YYYY-MM-DD` date.
   - `decision-makers:` normally `maintainers`. No personal names or e-mail addresses.
   - `applies-to:` path globs the decision governs, where that helps. Write globs that are right in each repository, listing both layouts when they differ. They are not checked for existence in a core record, because one file serves repositories with different layouts.
   - `issues:` related issues as `owner/repo#123`.
   - `repos:` required: every repository the record binds, as `rockcarver/<name>`, the tap included when it binds the tap; at least one of frodo-cli and frodo-lib. Lists are `- item` lines under the key.

   No other key (not `seal:` and not `supersedes:`, which are keys of Record Keeper), no repeated key. Do not put anything specific to one repository into the text. A core record may name a tool when the decision is about it.
5. **Write the body.** A `# Title` line, then `## Context and problem statement` (what forced the decision, two or three sentences), `## Decision` (the rules a contributor or agent can follow, with paths in backticks) and `## Consequences` (what changes, what gets harder, what to watch). Optional, in this order after those: `## Known deviations` (where reality does not match yet) and `## Alternatives considered`. Aim for under 40 lines; 60 is the hard limit. Each section needs content.

   **Write what stays true.** A decision outlives the code around it, and an accepted record is not edited when a number moves, so a record that states a changing value is wrong sooner or later. State the rule, not the value: "budgets follow measured runs, e.g. 8 credits for one gate", not "the budget is currently 8 credits". Avoid "currently", "now", "today", "the latest" and any current version, count, size, budget or line number. Say "e.g." or "for example" when an example helps. When a fact is part of why you decided, put it in the context with its date ("when this was decided, on 2026-10-24, the pin was ..."): a dated fact is a measurement and stays true. For a value that changes, name where it lives (the file, the command, the test) instead of copying it. Before you finish, read each sentence and ask whether it could become false while the decision stands. If so, reword it or date it.
6. **Index it** with a row in the "Core decisions" table of `docs/decisions/README.md`: the number written "core NNNN" and linked to its file (`core/NNNN-short-title.md`), the title, the status and the `applies-to` globs in backticks, or `repository-wide` when there are none, and one sentence of the rule. The status text in the row must match the record's status exactly. A core record needs no row anywhere else, and the row of a record that does not bind this repository says "not this repository".
7. **Open the same file in frodo-lib** (`decisions/core/`), and in the tap when the record binds it, each with its own row in the decisions README of that repository, and merge the pull requests together. `.github/workflows/core-records-drift.yml` runs `tools/check-core-records-drift.mjs` every week, compares the two folders and fails the run on any difference.
8. **Superseding and correcting** ([core 0029](../../../docs/decisions/core/0029-core-decision-records-live-in-each-repository-outside-the-record-keeper-kit.md)). A changed decision is a new core record, written `proposed`. In the old record change only the status to `superseded by NNNN`, in every repository that holds it, and update its index row; say in the new record's context what changed and why. A correction (a typo, a wording) is the same edit in every repository that holds the record, in one set of pull requests whose descriptions say so, and both owners approve. Never edit the decision of an accepted core record, and never renumber. If an accepted record already states a changing fact as permanent, do not edit it yourself: tell a maintainer, who decides whether it is a correction or needs a new record.
9. **Known deviations.** The section of a core record is a live status note, not the kit's append-only deviation entry ([core 0029](../../../docs/decisions/core/0029-core-decision-records-live-in-each-repository-outside-the-record-keeper-kit.md)): it names the tracking issue and the commit it was written against, and the pull request that fixes the deviation or opens its tracking issue may add, edit or remove it without a new record, saying so in the description. Make the same edit in every repository that holds the record, so the copies stay identical and a record never claims that a fixed defect is still open. This rule is for core records only: a record of `docs/decisions/` is sealed, and its deviation entries are an act of Record Keeper that the owners approve (the `record-a-decision` skill).
10. **Make it findable.** If the record binds agents, add it to the `Decisions` section of `AGENTS.md` once it is accepted. If a rule needs a checklist at edit time, put the checklist in the matching file under `.github/instructions/` and link the record instead of copying the rule, so the rule lives in one place.
11. **Check.**

    ```console
    npm run test:only -- test/unit/DecisionRecords.test.js
    ```

    It checks the file name, the numbers, the front matter, the sections in order, the status values, the index rows and links, the length and e-mail addresses. It cannot judge the content, so do the screen below yourself.

## Sensitivity screen

Records are public. Before you commit, read your text for:

- credentials, keys, tokens and tenant or host names;
- how a security problem was found, reproduced or exploited: record the rule that follows from it, not the incident;
- names, e-mail addresses or other personal information of people, and anything said in private;
- internal chat, tickets or links a reader cannot open.

If the reason for a decision is sensitive, state the rule and leave the reason out, or ask a maintainer how to word it.

## The pull request

- The pull request that changes a decided behaviour contains the record that adds or supersedes it. A record about work that is not in the pull request goes in its own pull request.
- One record per decision. Say in the description which decision it is, which issue it comes from and what it replaces.
- The owners accept. Never write `accepted` in a record and do not merge: accepting is an act of the owners, in their own commit.

## Stop and ask when

- Your change contradicts an accepted record.
- You are not sure whether the decision binds this repository only or several.
- The reasoning you would have to write down is sensitive.
- The check in `test/unit/DecisionRecords.test.js` fails in a way you cannot explain: do not weaken it to get a pass.
