# The security workflow: scan, decide, record, repeat

`frodo security` scans a tenant against a catalogue of security checks, reports what it finds, under a profile that gives each check its risk and the dates on which it rises, and keeps a baseline of what you already know and decided, so that, of the findings, only a new or reopened one at or above `--fail-on` makes a repeated scan exit 1. This page teaches the order to use the commands in. `frodo security` is experimental: its output and exit codes can still change.

The help of every `frodo security` command says what the command reads, what it writes, and where it fits in this workflow. `frodo security -h` shows the five steps below in short form, and so does `frodo security scan -hh`.

## The five steps

The examples use the connection profile `matrix` and the realm `/alpha`.

1. **Scan.** Without a realm every realm of the tenant is scanned, with a realm only that one; [what belongs to no realm](#what-belongs-to-no-realm) is scanned once. A scan is a look at the tenant: it writes no result and no file in your project, and no later command uses its result (see [How the commands connect](#how-the-commands-connect)).

   ```console
   $ frodo security scan matrix /alpha
   ```

2. **Decide, finding by finding.** Each finding has an id. `describe` looks the finding up again by its id, reading only what that finding needs instead of the whole realm (the lists, its subject and, for a journey, what else of the journeys it depends on), and shows it in full: what it is, the evidence, and how to deal with it. Below the risk, the row `Mitigation` says whether the first level that the finding has a plan for is `assisted` or `manual` (`check describe` says it for the first level of the check). `assisted` is a change that frodo can make on this kind of deployment; a command with no connection, such as `check list`, says `assisted` when frodo can make it on some kind of deployment. A check lists its mitigation in levels, lowest first, and `describe` shows the plan of each level that applies to the finding, each under its level (`Mitigation (level 2)`). A check that has one level shows one plan, with no level in its heading. One level of a check can be its hard stop, which `describe` calls by that word and shows without a number, with the sentence that the library gives for it. `describe` only shows the plans. Then either fix the finding in the tenant (by hand, or with [`mitigate`](#fix-a-finding-with-mitigate-and-revert-it) for the findings that frodo can change), or accept the risk (see steps 3 and 5).

   ```console
   $ frodo security describe -i SEC-ATH-012ABCDE matrix /alpha
   ```

   For a journey finding `describe` also shows the way to Success and what the verdict means (see [The path and the verdict of a journey finding](#the-path-and-the-verdict-of-a-journey-finding)).

3. **Record what you know.** `baseline create` scans the tenant itself and saves every finding of that scan as known, without asking you. It needs no scan before it, but read one first, so that you know what you record. It never replaces a file, so you run it once per file (see [One baseline file, many realms](#one-baseline-file-many-realms)). Then record each decision to accept a finding with `baseline accept`: it works only on a finding that the baseline already holds, and it needs a reason and an owner. The acceptance ends after 90 days unless `--expires` gives a day.

   ```console
   $ frodo security baseline create matrix /alpha
   $ frodo security baseline accept -i SEC-ATH-012ABCDE -b ./.frodo/security-scan/matrix.baseline.json --reason 'Reviewed application exception' --owner security-owner
   ```

4. **Repeat the scan as a routine**, for example in a pipeline. A `known` or `acknowledged` finding does not make the scan exit 1; a `new` or `reopened` finding at or above `--fail-on` does.

   ```console
   $ frodo security scan matrix /alpha
   ```

5. **Keep the baseline up to date, after a review.** `baseline diff` scans the tenant again, compares the scan with the baseline, prints the same report as `scan`, and writes no result and no file in your project. `baseline update` scans the tenant itself and writes the baseline (see [Updating the baseline](#updating-the-baseline-and-previewing-the-update)); a scan alone never changes the baseline. A finding that appeared after the baseline was made gets into it only with `update`, and `baseline accept` works only on a finding that the baseline holds: run `update` first, then `accept`.

   ```console
   $ frodo security baseline diff matrix /alpha
   $ frodo security baseline update matrix /alpha
   ```

The scan finds the baseline file by itself (see [The baseline file](#the-baseline-file)). It runs the checks that come with frodo and the layers of your own that you give it with `--catalogue`, and it applies the policy that you give it with `--policy` (see [The checks](#the-checks)). What the policy file holds is in [The policy file](#the-policy-file).

## How the commands connect

Each command that needs the tenant looks at the tenant itself, when you run it. No command uses the scan of an earlier command: a scan stores no result, so there is nothing for `baseline create` or `baseline update` to pick up. The only thing that one command leaves for another is the baseline file (see [The baseline file](#the-baseline-file)): `baseline create`, `baseline update` and `baseline accept` write it, and `scan`, `describe`, `baseline diff` and `baseline update` read it to compare with. What the runs that scan also have in common is the checks that they run: those that come with frodo, and the layers and the policy that you give them with `--catalogue` and `--policy`. Give the same layers and the same policy each time. `baseline diff` adds the lines `Baseline metadata changed:` when a catalogue layer that the baseline recorded (the bundled catalogue or one of your own) has changed or is gone, or when the policy is not the one that made the baseline; a layer that you added since the baseline was made gets no such line.

- **`scan` is a look, not a step that feeds the others.** It compares the tenant with the baseline file if there is one, and prints the report. It writes no result and no file in your project. It is a good first look because `baseline create` makes every finding that it finds known, without asking you; but `create` does not need a scan before it, and it records the tenant as it is when `create` runs, which can differ from what an earlier scan showed.
- **`baseline create` and `baseline update` make their own scan** and write the baseline file from it. `baseline diff` also makes its own scan. `describe` looks its finding up by the id. It scans a realm only where the search cannot say what a scan says: when the finding may take the place of a record of another journey check in the baseline (`Supersedes`), and when the search finds nothing, you gave a layer of your own, and a check (of any layer, the bundled one included) could not be searched by id (its subjects are in no list that can be searched, or the list could not be read). `baseline accept` needs no tenant, only the baseline file.
- **Why `baseline update` is needed, and a scan is not enough.** A scan never changes the baseline. A finding that appeared after the baseline was made therefore stays `new` in every later scan, and makes the scan exit 1 when it is at or above `--fail-on`, until `baseline update` writes it into the baseline as known.

## The words

| Word | Means |
| ---- | ----- |
| check | One test of the catalogue, with an id such as `authn.lockout-disabled`. Checks belong to families. |
| catalogue | All checks: those that come with frodo and those in your own layer files (`--catalogue`). |
| finding | What a check found, in a realm or in [no realm](#what-belongs-to-no-realm), with an id such as `SEC-ATH-012ABCDE`, a risk, and evidence. |
| component | The part of the platform that a check is about: Access Management (`am`, which has the realms), Identity Management (`idm`) or Cloud Environment (`cloud`). |
| profile | Which checks run, their risk, the policy values and the dates; one is always in force (see [Profiles and dates](#profiles-and-dates)). |
| risk | `critical`, `high`, `medium`, `low`, `review` or `info`, from most to least severe. `--fail-on` takes one of them. |
| baseline | A file that lists the findings you already know and decided about. |
| `new` | The finding is not in the baseline. |
| `known` | The finding is in the baseline, unchanged. |
| `acknowledged` | The finding is in the baseline and was accepted with `baseline accept`, and the acceptance has not ended. |
| `reopened` | The finding is in the baseline, but its risk rose (also because a day of its schedule arrived), its journey has a new way to Success that no gate stops (where the baseline records no ways: its evidence has changed), its acceptance ended, or it is back after it was `resolved` or `superseded`. |
| `resolved` | The baseline holds the finding, the scan no longer finds it, and something that the check read changed, or that cannot be told. |
| `withdrawn` | The baseline holds the finding and the scan no longer finds it, although nothing that the check read changed: a newer catalogue or a changed policy reports it no more. |
| `superseded` | The baseline holds the finding, and another journey check reports the journey now. The new finding needs an acceptance of its own. |

A scan exits 1 (see [Exit codes](#exit-codes)) for a `new` or `reopened` finding at or above `--fail-on`, which is `high` unless you say otherwise. `known` and `acknowledged` findings are still printed, with their status (unless `--risk` hides their line), and never make it exit 1. A `resolved` finding is not printed: the scan only counts it (`N resolved` in the line `Outcome:`, and `summary.byStatus.resolved` with `--json`). The same holds for a `withdrawn` and a `superseded` one, which the line names when there are any. `baseline diff` lists the records of all three, and so does the list `gone` with `--json`. A finding that is gone never makes a scan exit 1.

## The path and the verdict of a journey finding

`describe` shows the way that a journey finding rests on under `Journey path`, as a table with the columns `#`, `Node type`, `Node` and `Outcome`. The first row is the start of the journey (`EntryNode`), then each step has its node type, its node and the outcome that leaves it, and the last row is `Success` (`SuccessOutcomeNode`) with how it is reached.

```text
Journey path
  ┌───┬──────────────────────────┬────────────────────────┬────────────────────────────────────────┐
  │ # │ Node type                │ Node                   │ Outcome                                │
  ├───┼──────────────────────────┼────────────────────────┼────────────────────────────────────────┤
  │ 1 │ EntryNode                │ Start                  │                                        │
  │ 2 │ ValidatedUsernameNode    │ Platform Username      │ outcome                                │
  │ 3 │ IdentifyExistingUserNode │ Identify Existing User │ false                                  │
  │ 4 │ MessageNode              │ Not Found              │ true                                   │
  │ 5 │ SuccessOutcomeNode       │ Success                │ reached with no proof of who is asking │
  └───┴──────────────────────────┴────────────────────────┴────────────────────────────────────────┘
```

On a narrower terminal the cells of `Outcome`, then of `Node`, wrap at their spaces. When the table still does not fit, each node is two lines instead: its number and name, then its node type and outcome. A long way is cut in the middle: a row without a number says how many steps are not shown, and the numbers after it go on past them, so `#` is the position on the way. A journey that the scan could not follow shows the reason instead of a table. `--json` keeps the path as the library writes it, one `name[NodeType]outcome` for each step.

Under `Evidence`, the verdict of the journey has its meaning beside it. A proof is a step that proves who is asking, such as a password that Identity Store Decision checks.

| Verdict | Means |
| ------- | ----- |
| `GATED` | Every way to Success passes a step that proves who is asking. |
| `PROBABLY_GATED` | Every way to Success that no known proof guards passes a custom step that seems to decide (a script or a custom node whose outcomes look like a decision). |
| `UNGATED_POSSIBLE` | A way to Success that no known proof guards passes a step that the scan cannot judge (such as a script that does not look like a decision, or a node that is unknown or cannot be read), or the journey is too large to follow. |
| `UNGATED_DEFINITE` | A way reaches Success with no proof of who is asking, through steps that the scan understands. |
| `EMAIL_LINK_NOT_BOUND` | The only proof on a way to Success is an emailed link that is not shown to belong to the account. |
| `GATE_CONDITION` | Success is reached through a side exit of a proof step, such as for an expired password. |
| `NO_SUCCESS_PATH` | The journey cannot reach Success. |

When a journey has more than one way to Success, the verdict and the path are of the way that the checks rate highest. For the finding of a proof step outcome that should deny and leads to Success, the path is that way.

### When there are other ways as serious

Other ways of the journey can be as serious as that one: the same verdict, and rated no lower by the checks (for the finding of an outcome that should deny, other ways through such an outcome). `describe` then shows each way in a table of its own, `Path 1` (the way above), `Path 2` and so on, at most five, and leaves `otherPaths` and `morePaths` out of the rows under `Evidence`.

```text
Path 1
  ┌───┬──────────────────────────┬────────────────────────┬────────────────────────────────────────┐
  │ # │ Node type                │ Node                   │ Outcome                                │
  ├───┼──────────────────────────┼────────────────────────┼────────────────────────────────────────┤
  │ 1 │ EntryNode                │ Start                  │                                        │
  │ 2 │ ValidatedUsernameNode    │ Platform Username      │ outcome                                │
  │ 3 │ IdentifyExistingUserNode │ Identify Existing User │ false                                  │
  │ 4 │ MessageNode              │ Not Found              │ true                                   │
  │ 5 │ SuccessOutcomeNode       │ Success                │ reached with no proof of who is asking │
  └───┴──────────────────────────┴────────────────────────┴────────────────────────────────────────┘

Path 2
  ┌───┬──────────────────────────┬────────────────────────┬────────────────────────────────────────┐
  │ # │ Node type                │ Node                   │ Outcome                                │
  ├───┼──────────────────────────┼────────────────────────┼────────────────────────────────────────┤
  │ 1 │ EntryNode                │ Start                  │                                        │
  │ 2 │ ValidatedUsernameNode    │ Platform Username      │ outcome                                │
  │ 3 │ IdentifyExistingUserNode │ Identify Existing User │ true                                   │
  │ 4 │ MessageNode              │ Found                  │ true                                   │
  │ 5 │ SuccessOutcomeNode       │ Success                │ reached with no proof of who is asking │
  └───┴──────────────────────────┴────────────────────────┴────────────────────────────────────────┘
```

When not every such way is shown, a line after the last table says so:

| Line | Means |
| ---- | ----- |
| `and 3 more` | Three more ways as serious were found and are not shown. |
| `and at least 3 more` | The same, and the search did not follow every way, so that there may be still more. |
| `there may be more` | The search did not follow every way, and counted none beyond those shown. |

Not every way of the journey is listed: a less serious one is left out (a scan reports it once the worse ones are gone), a listed way passes no node twice, two ways that read the same are one, and a way through an inner journey is one step. With `--json`, `evidence.otherPaths` holds the other ways, each like `evidence.path`, `evidence.morePaths` the number of further ones and `evidence.morePathsIsMinimum` is `true` when there may be still more. A finding with no other way as serious has none of the three. They do not change the id or the fingerprint of a finding.

## What changed since the baseline

A baseline records, for each finding, short digests of what the check read, and, for a journey, the ways to Success that no gate stops, identified by node ids and outcomes and not by names. A scan compares them with the tenant:

- **A new way** to Success reopens an accepted journey finding, also a new way inside an inner journey. The lines `new step:` under the finding name the steps that the baseline does not hold, and `start ->` marks another way into the journey. A renamed step reopens nothing.
- **Ways that are gone** keep the status, and the line of the finding ends with `(reduced)`.
- **An edit that adds no way**, of a script, a node or an inner journey, keeps the acceptance, and the line of an accepted finding ends with `(changed since you reviewed it)` until you accept it again. `describe` lists what changed.
- **Another check** that reports the journey now says `supersedes:` with the id of the old record.
- **A baseline that an earlier version of frodo wrote** is taken as it is, and reopens nothing for that. The first `baseline update` adds the ways and the digests as they are then. `scan`, `baseline diff` and `baseline update` name the accepted journey findings that have more than one way, whose ways are all accepted with them: read them once.

## The first scan has no baseline

A first scan works: without a baseline it reports every finding as `new`, and the exit code follows the same rule as any other scan.

- Each realm prints a line `Outcome:` with the counts, then the findings grouped by check: a heading with the name of the check, the id of the check in parentheses and the number of findings, and under it one line per finding with its id, risk and status. Under the line of a `critical` journey finding, a `path:` line names the nodes that the finding rests on, in order, each with the outcome by which the path leaves it (the default `outcome` of a node that has no other is left out); a long path leaves out only steps with an ordinary outcome (`true`, `outcome`, `success`), never one with another outcome, and says how to see the whole of it. When something is new or reopened, a last line says how to describe a finding. A scan without a realm ends with `Overall scan result`, which adds up every realm.

  ```text
  Security scan: /alpha, evaluated 2026-01-15
    Outcome: 2 finding(s), 2 new, 0 reopened, 0 resolved
    ...
  Account lockout disabled (authn.lockout-disabled) — 1 finding
    SEC-ATH-012ABCDE [HIGH/new] <title of the finding>
    ...
    Describe: frodo security describe -i <finding-id> <connection> /alpha
  ```

  The id of the check is the stable name of the check; the id of a finding starts with the family of its check, which several checks share, and ends with a hash that differs from one finding to the next. `frodo security check describe -i <check id>` describes the check. A check that has no name is shown by its id alone.

- Nothing in the output says that no baseline was used. The default baseline file is looked up silently. If you name a file with `-b, --baseline` that does not exist, the scan says so once on standard error (`No baseline at <file>: every finding is new`) and goes on.
- With `--json`, each finding carries `status: "new"`, and the report has `summary.byStatus`, `failOn` and `exitCode`. Standard output stays pure JSON.
- The exit code is 1 when a new finding is at or above `--fail-on` (or, as for any scan, when a realm could not be scanned or the login failed), 2 when the coverage was incomplete (see [Exit codes](#exit-codes)), and 0 otherwise.

So the first scan is the way to see what there is. Read it, and fix what you want to fix. When you want what you already know to stop making the scan exit 1, run `baseline create`: it scans the tenant itself, so it records the tenant as it is then, and makes every finding of its own scan known. From then on, of the findings, only a new or reopened one at or above `--fail-on` makes a scan exit 1.

## Exit codes

`scan` and `baseline diff` end with one of three codes.

| Code | When |
| ---- | ---- |
| 0 | The coverage was complete in every realm that was scanned, no realm failed and neither did the scan of [what belongs to no realm](#what-belongs-to-no-realm) (or `--allow-failures` forgave it, and a realm was scanned; a failed realm only with another one that was scanned), and no new or reopened finding is at or above `--fail-on`. |
| 1 | A new or reopened finding is at or above `--fail-on`; or a realm, or what belongs to no realm, could not be scanned (`--allow-failures` ignores that, if a realm was scanned); or the realms could not be listed; or the login or an option was wrong, a [profile](#profiles-and-dates) or a day of `--as-of` among them; or the baseline file is not a baseline at all (not JSON, another schema, or `findings` that is not an object); or the default baseline file was made for another host or deployment type, which is refused (a file named with `-b` only gets a warning). |
| 2 | The coverage was incomplete: a source could not be read; `--strict-catalogue` was given and a definition was not loaded; no realm was scanned at all, because the tenant has no realm or, with `--allow-failures`, because every realm that was to be scanned failed (without `--allow-failures` a failed realm is code 1; and a run that looked at nothing says nothing about security); or, for `scan` and `baseline diff`, the baseline file holds a record that the library refuses (an unknown status, a record without a check, an acknowledgement that lacks a field it needs, or an expiry that is not a day). |

If one scan has both, code 2 is given in place of the 1 of a finding; the 1 of a realm that failed is given in place of 2. `baseline diff` follows the same rule with the risk fixed at `high`: it has no `--fail-on`. The other commands end with 0, or 1 when they failed.

## Fix a finding, or accept it

- **Fix it** in the tenant, by hand or with [`mitigate`](#fix-a-finding-with-mitigate-and-revert-it). The next scan no longer finds it, and counts it as `resolved`: the baseline still holds it. `baseline update --prune` removes resolved and superseded records from the file, and keeps the withdrawn ones: the acceptance of a withdrawn finding counts again when a later version reports it.
- **Accept it** when you know the risk and keep it. `baseline accept` works only on a finding that the baseline already holds; otherwise it says `Unknown finding id`. For the first baseline, run `baseline create` first. For a finding that appeared after the baseline was made, or for a realm that the file does not hold yet, run `baseline update` first (`create` refuses to replace a file). It needs `-b`, `--reason` and `--owner`. The finding becomes `acknowledged`, and reports show it as `[HIGH/acknowledged]`.

  ```console
  $ frodo security baseline accept --check authn.lockout-disabled --realm /alpha -b ./.frodo/security-scan/matrix.baseline.json --reason 'Reviewed application exception' --owner security-owner
  ```

  `--check` accepts every finding of one check; when the baseline holds several realms, `--realm` says which one. `--expires` takes a day as `YYYY-MM-DD`, today or later, and ends the acceptance on that day instead of after 90 days.

An acceptance does not last for ever: the finding is `reopened` the day after `--expires` (90 days after you accepted it, if you gave no date), and also as soon as its risk rises (a day of [a schedule](#profiles-and-dates) included) or its journey has a new way (see [What changed since the baseline](#what-changed-since-the-baseline); where the baseline records no ways, as soon as its evidence changes), because then you decided about something else. To accept a `reopened` finding again, run `baseline update` first, which sets it back to known and drops the old acceptance, and then `baseline accept`. An accept before the update has no effect when the finding was reopened for something that changed, and the update drops it.

`baseline accept` says how long the acceptance holds: until its expiry, or, when the risk of the finding rises on an earlier day, until that day, for example `The acceptance holds until 2031-01-01, when the risk rises to medium`. It refuses a record whose day has already passed: run `baseline update` first.

## Fix a finding with mitigate, and revert it

`frodo security mitigate` changes the tenant so that a finding goes away, and `frodo security revert` puts back what it changed.

**Frodo can make these changes today,** on a Cloud tenant that says that it accepts direct changes:

| Check | What `mitigate` can do |
| - | - |
| `authn.tree-cookie-not-httponly` | Level 1 makes the sign-in cookie of a realm HttpOnly. |
| `authn.lockout-disabled` | Turns account lockout on for a realm. With a lockout duration of 0, a locked account stays inactive until an administrator reactivates it, also after a revert. |
| `oauth2.pkce-not-enforced` | Requires PKCE (a code verifier) in the OAuth 2.0 provider of a realm: a client of the authorization code grant that sends none then fails. |
| `oauth2.access-token-signing-quantum-vulnerable` | Signs the access tokens of a realm with HS256, only with [a secret of your own](#a-secret-of-your-own-for-hs256). Resource servers that verify tokens with the published keys then reject them. |
| `journey.session-not-gated`, `journey.gate-outcome-reaches-success`, `journey.session-not-gated-no-subject` | Level 1 makes the journey inner tree only: it can no longer be started by its name, and a journey that evaluates it keeps working. The platform may take about two minutes to refuse a start by name. The level `hard-stop`, a hard stop, disables the journey: within seconds a start by name is refused and a journey that evaluates it fails. |

Level 2 of the journey checks (no session) sets the journey to create no session when it ends in success, with frodo-lib 5.0.1 or newer, and is `manual` before that; a journey that evaluates it still gives a session. Every other change is `manual`: `mitigate` says that frodo cannot make them and asks nothing about them, and `security describe -i <finding-id>` shows how you make them by hand. A journey that no journey calls can, once it is inner tree only, not be started at all. A finding of the first two journey checks on such a journey has no level 1. `journey.session-not-gated-no-subject` still offers level 1 on such a journey, since every finding of that check already has no caller: `mitigate -a --level 1` leaves it as it is instead of taking it, and says to use `-i <finding-id> --level 1`, which still takes it after the usual question. On a ForgeOps or Classic deployment no change is made. The platform checks no revision of a journey, so a change that somebody else makes to it while it is written is lost without notice; what was written is read back.

### A secret of your own for HS256

HS256 signs with a shared secret. `mitigate` makes the change only when the realm has an ESV secret of its own, with the encoding `base64hmac`, not used in placeholders and with an enabled version, mapped to the secret label `am.services.oauth2.stateless.signing.HMAC`; without one AM may sign with its publicly known demo key. Frodo checks the mapping and never creates, changes or reads the secret. To create and map one:

```console
$ openssl rand -base64 64 | tr -d '\n' > hmac.key
$ frodo esv secret create -i esv-oauth2-token-signing --encoding base64hmac --no-use-in-placeholders -f hmac.key matrix
$ frodo secretstore mapping create -i ESV -s am.services.oauth2.stateless.signing.HMAC -a esv-oauth2-token-signing matrix /alpha
$ rm hmac.key
```

When the label is mapped already, make the new secret its active alias instead of creating the mapping:

```console
$ frodo secretstore mapping alias create -i ESV -s am.services.oauth2.stateless.signing.HMAC -a esv-oauth2-token-signing --activate matrix /alpha
```

Without such a secret, `mitigate` shows no plan and asks nothing: it says why and shows these commands. With `-i` the run fails for that finding; with `-a` the finding is reported as left as it is, which is no failure.

The check needs a session that may read ESV secrets (scope `fr:idc:esv:read`).

```console
$ frodo security mitigate -a -d matrix
$ frodo security mitigate -i SEC-ATH-012ABCDE matrix
$ frodo security mitigate -a -y matrix /alpha
```

- **What is changed.** `-i, --finding-id` names a finding, once for each finding. `-a, --all` takes every finding of the checks that frodo can change, and only those checks are run; a finding that the baseline holds as accepted is left as it is. **A journey is changed by `-a` only when `--level` is given**, because inner tree only refuses whatever starts the journey by its name, a login page included. Without `--level` the journey findings are listed and left as they are, with how to include them (`--level 1`, or `-i` with the finding), in a dry run too; they do not make the run incomplete or set the exit code. A finding that `-i` names is changed also when the baseline accepts it, and the command says so. Without a realm every realm is looked at.
- **What you approve.** For each finding the change is shown (what the property holds and what it gets, and the consequences of it), then you are asked; the default is no. `-y, --yes` answers every question, and without a terminal it is required. A tenant of another type than Cloud, which does not say whether it accepts direct changes, is named as such among the consequences. The changes are made after the last question is answered, so a run that you stop with Ctrl+C at a question has changed nothing. A change is written only when the tenant still holds what was shown.
- **Dry run.** `-d, --dry-run` reads what a run reads, says for each finding whether frodo would change it, and changes nothing and writes no file. It ends with the exit code of the run that it previews, except for a write that the platform would refuse.
- **Levels and parameters.** A level is a number, or `hard-stop`: the level that disables what is affected. It keeps that name whatever the other levels are, is never chosen by a number, and is refused with `-a`. `--level` chooses it. Without `--level`, a finding with one level has that one. A finding with several is asked about on a terminal, in a list with nothing preselected, and then you approve the change as usual; a manual level that you pick shows its steps. Without a terminal, or with `-y`, it is refused, with the command for each level. `describe -i` prints the same commands, as `Run:` under each `assisted` level, with the connection as you gave it. `-a` leaves a finding with several levels as it is unless `--level` is given. `--param <check>.<name>=<value>` sets a parameter of a mitigation.
- **Exit codes.** 0: every selected change was made, or there was none to make. 1: something was not made, was refused or was not approved (a no is never forgiven by `--allow-failures`). When a part of what the plan needs cannot be read, a run that would ask asks nothing and changes nothing.

### The journal

Each change is recorded in a journal file before it is made and again after it, `.frodo/security-scan/<connection alias or host>.journal.json` unless `-f, --file` names another one. The file holds the host and the deployment type that it was made for, and is refused for another one. It holds the values that were changed, as they are: keep it as you keep the configuration. `revert` puts back only an entry that a mitigation could have written: the settings and values that `mitigate` writes, one level of one finding, with the finding id of what the entry names in its realm. Any other entry is refused, and nothing is requested for it. The file is not signed, and a finding id is made of facts that are not secret, so these tests do not say who wrote an entry: someone who can write the file can make an entry that passes them. It can still ask only for a write that `mitigate` makes, and `revert` sends it only while the tenant holds the value that the entry says `mitigate` gave it. Keep the journal where only those who may change the tenant can write it. `revert` shows each entry with its realm and asks before it writes, unless you give `-y`.

`frodo security journal list` shows what a journal records. It reads the file only: it logs in nowhere and asks the tenant nothing. It prints the finding ids, one to a line; `-l, --long` prints a table with the time of each change (UTC), the finding, the check, the realm, the status and the run id, and `--json` prints these with the subject and the credential. The values that were changed are never shown. The journal is that of the connection that you name or that `FRODO_HOST` holds, or the file of `-f`; no connection is asked for. A journal that was made for another host is listed too, with that host, although `mitigate` and `revert` refuse it. A realm, `-i` and `--run-id` narrow the list.

```console
$ frodo security journal list matrix
$ frodo security journal list -l matrix /alpha
```

### Revert

```console
$ frodo security revert -i SEC-ATH-012ABCDE -d matrix
$ frodo security revert --run-id 7f3a2c10-5b8e-4d6a-9c1f-2e4b8a9d0c35 matrix
```

When a change was applied, `mitigate` ends with the command that puts it back, `frodo security revert -i <finding-id> <connection>`, with one `-i` for each finding, and with the command that shows what the journal records, `frodo security journal list -l -f <journal file>`. The connection in the first is the one that you typed, or the alias of the profile that you picked from the list; when `FRODO_HOST` gave it, none is named. When the run had a realm, typed or from `FRODO_REALM`, both commands name it after the connection, with `"$FRODO_HOST"` for a connection that was not typed, so that another `FRODO_REALM` does not change what they do. `revert` repeats the `-f` of the run, and both repeat its `-D`. A change that cannot be put back is named, and gets no `revert` command. Without `--run-id`, `-i` puts back the last change that the journal records for each finding. A journey that was made inner tree only, or disabled by the hard stop, is put back like any other change: `revert` turns a disabled journey on again. Every entry is looked at before the first question: when something that one of them needs cannot be read, nothing is asked and nothing is put back, also with `-y`. `revert` takes the run (`--run-id`), findings (`-i`), or both. It puts a change back only while the tenant still holds what the mitigation gave it, so a setting that somebody changed since is left alone, and it never puts a change back twice. Without a realm the entries of every realm are put back, each in its own realm; with a realm only those of that one. The finding comes back with the change.

## The baseline file

The default file is `.frodo/security-scan/<connection alias>.baseline.json`, relative to the working directory; `-D, --directory` moves it. A connection without an alias uses its host and path, without the scheme, with `/` and `:` replaced by `-`: `https://openam-matrix.example.com/am` gives `openam-matrix.example.com-am.baseline.json`. For the connection `matrix` it is `./.frodo/security-scan/matrix.baseline.json`. The file name has no realm in it. `-b, --baseline <file>` names another file; `baseline accept` has no connection and so needs `-b`.

The file lists, for each finding: its id, realm, check, subject, risk, evidence fingerprint, status, the days it was first and last seen, and the acknowledgement (reason, owner, expiry); digests of what the check read and, for a journey, of its ways; and, for a record that is gone, what became of it; and, for a finding that follows dates, the next day on which its risk rises. It also records the host, the profile (its id and a digest of what it changes), and the versions of the tool that made it. It holds no evidence and no configuration, only the fingerprint and the digests. It is meant to be committed: it is the written record of what your team decided, and a change to it is a decision that can be reviewed.

`baseline create` never replaces a file that exists. It, and `baseline update`, refuse to write when their own scan had a realm that failed, a source that could not be read, or a realm in which no check ran: a baseline made from a scan that looked at nothing would say that nothing is wrong.

## Updating the baseline, and previewing the update

`baseline update` scans the tenant itself, compares its scan with the baseline, and writes the baseline. It does not use a scan that you ran before. It does with each finding what its status in its own scan says:

| Status in the scan | What `baseline update` does |
| ------------------ | --------------------------- |
| `new` | adds it to the baseline, so that the next scan reports it as `known` |
| `reopened` | sets it back to `known` and drops its acknowledgement |
| `known` | keeps it `known` |
| `acknowledged` | keeps it `acknowledged`, with its acknowledgement: the acceptance has not ended |
| `resolved` | keeps it in the file, unless you give `--prune`, which removes the resolved findings of the realms that were scanned |
| `superseded` | keeps it in the file, unless you give `--prune`, which removes the superseded ones too |
| `withdrawn` | keeps it in the file, also with `--prune` |

Before it says that it wrote the file, `update` prints what you should look at: the reopened findings with their new steps, the findings that supersede a record, how many records are gone, with `--prune` the records that it removed, and the accepted journey findings that have more than one way.

So an update can hide a new finding that nobody has looked at, and it records the tenant as it is when it runs, not as the scan or the diff before it showed it. It should follow a review: run `scan` or `baseline diff` first, read the new and reopened findings, and fix what you decided to fix. Then run `baseline update`, and after it `baseline accept` for each finding that you decided to accept: `accept` works only on a finding that the baseline holds, and for a finding that was reopened for something that changed, an accept before the update has no effect and the update drops it. Do not run `update` blindly in a pipeline.

`baseline diff` makes the same comparison as `scan` against an existing baseline (without one it ends with exit code 1) and prints the same report, not a list of changes, with the list of the records that are gone added: look at the `new`, `reopened`, `resolved`, `withdrawn` and `superseded` counts. It adds lines `Baseline metadata changed:` when a catalogue layer that the baseline recorded (the bundled catalogue or one of your own) has changed or is gone, or when the policy is not the one that made the baseline; after an upgrade of frodo with a newer bundled catalogue, expect such a line. It has no `--fail-on`, `--risk`, `--checks` or `--strict-catalogue`.

## In a pipeline

Make the run non-interactive, as [Frodo in CI pipelines](../.github/README.md#frodo-in-ci-pipelines-guarantee-non-interactive-runs) says, and let the exit code decide. A pipeline connects with a [connection profile](../.github/README.md#connection-profiles) or with the variables `FRODO_HOST`, `FRODO_SA_ID` and `FRODO_SA_JWK`. Name the baseline with `-b`, so that the file does not depend on how the connection is named:

```console
$ export FRODO_NO_PROMPT=1
$ frodo security scan matrix /alpha -b ./.frodo/security-scan/matrix.baseline.json --fail-on high
```

The job fails when the scan exits 1 or 2: for a new or reopened finding at or above `--fail-on`, for a realm that could not be scanned, or for incomplete coverage (see [Exit codes](#exit-codes) for every case). Keep the baseline file in the repository next to the pipeline, so that the scan finds it.

## Realms

`scan`, `describe`, `baseline create`, `baseline update` and `baseline diff` take a realm after the connection. Without one they work on every realm of the tenant: `describe` searches the realms in turn until one holds the finding, and a baseline of every realm holds the findings of each. With one, they work on that realm only; a baseline of several realms keeps the records of the others unchanged. `mitigate` and `revert` follow the same rule: without a realm, `mitigate` looks at every realm, and `revert` puts back the selected entries of every realm.

## One baseline file, many realms

The baseline file belongs to the connection, or to the file that you name with `-b`; it does not belong to a realm. The default file name has no realm in it, so, by default, every realm of one connection uses the same file. Each record in the file carries its realm, and the file lists the realms that it covers.

- `baseline create` makes the file once: for the realm that you name, or for every realm of the tenant when you name none. A second `baseline create` for another realm is refused (`Baseline already exists: <file>. To add a realm to it, use baseline update.`, exit code 1), and nothing is written.
- To add a realm later, run `baseline update` with that realm. It adds the findings of that realm as known, leaves the records of the realms that are already in the file as they are, and adds the realm to the realms that the file covers, also when the realm has no finding.
- A `scan`, a `baseline diff` or a `baseline update` that names a realm works on that realm only. The records of the other realms are not counted as `resolved`, and an update leaves them as they are, also with `--prune`, which removes only the resolved and superseded records of the realm that was scanned.
- A scan of every realm compares each realm with the records that the file holds for it. A finding for which the file holds no record is `new`, also when its realm is not one that the file covers.
- To keep a separate file for each realm, give `-b` a different file for each realm, in every command that reads or writes it.

## What belongs to no realm

The checks of Identity Management and of the Cloud Environment are about the whole environment: their findings belong to no realm.

- **Without a realm**, each realm is scanned for Access Management, and what belongs to no realm is scanned once, after the realms. It is one report of its own, headed `Security scan: no realm (IDM, Cloud Environment)`; with `--json` it is one more report in the array, with `environment.realms` empty.
- **With a realm**, `scan` and `baseline diff` also scan what belongs to no realm, in the same report, and mark those findings with their component and `no realm`.
- **Writes with a realm.** `baseline create` and `baseline update` for a named realm write only the findings of that realm, and say how many new or reopened findings with no realm they did not write. `--include-none-realm` writes them too. Without a realm they are always written.
- **`--realm-only`** leaves what belongs to no realm out of `scan` and the baseline commands, with a realm and without one. The records of those findings in a baseline are left as they are.
- **Accepting.** `baseline accept` needs no `--realm` for such a finding, and refuses one with `--check`.
- **A browser or device login** does not get the scope that the certificates of a Cloud Environment are read with (`fr:idc:certificate:read`): the source is unreadable, so the scan is incomplete (exit code 2) and no baseline is written. Use a service account that has the scope, or `--realm-only`.

## Profiles and dates

A **profile** says which checks run, their risk, the policy values and the dates on which risks rise. One is always in force: `nist` when nothing names another.

| Profile | What it gives the checks that follow dates |
| ------- | ------------------------------------------ |
| `nist` | `info` today, `medium` from 2031-01-01 and `high` from 2036-01-01, the days of NIST IR 8547. |
| `pqc-strict` | Nowhere less strict than `nist`: transport and encryption are `high` now; signatures `medium` now and `high` from 2031-01-01. |

A check that follows dates names a schedule (`transport`, `signatures` or `encryption`), and the profile holds the steps of it. `frodo security check list -l` shows the risk of today and the next step, `describe` shows it in the `Risk` row (`INFO (medium from 2031-01-01)`), and a scan says in one line how many findings rise on each later day, with `Preview: --as-of` and the first of those days under it:

```text
  Cryptography deadlines (NIST IR 8547): 12 findings become medium on 2031-01-01, high on 2036-01-01
  Preview: --as-of 2031-01-01
```

The count is left out of the second day only when the same findings rise on it as on the first; else each day has its own, such as `15 findings become high on 2036-01-01`. The line names the standard only under `nist`; a scan with another profile says `Profile: <name>` under its heading. A report with no finding that follows a date has neither of the two lines.

```console
$ frodo security profile list -l
$ frodo security profile describe -i pqc-strict
$ frodo security scan --profile pqc-strict matrix
```

`profile list -l` (column `Applies to`) and `profile describe` (row `Applies to`) say what a profile applies to: the checks whose dates or risk it sets, such as `cryptography (11 checks)`. For a profile of your own the number is that of the checks that this profile runs, followed by the profile that it extends and what its file changes of it. The number is that of the checks of your command line, a layer of your own included.

**Choosing the profile.** `--profile <name|file>` of the command, else the `"profile"` of `.frodo/security-scan/config.json`, else `nist`. The name is the id of a bundled profile, the id of a profile in `.frodo/security-scan/profiles/*.json`, or the path of a profile file. A profile that is unknown or cannot be used ends the run with exit code 1: it is never left out, which would lower risks without a word. A printed output, that of a scan, `check list -l` or `check status` among them, names the profile only when it is not `nist`; their `--json` output always holds it, and `security profile list -l` shows which profile is in force. A run warns about every check that the profile lowers below `nist` or does not run.

For a team, commit `.frodo/security-scan/config.json`:

```json
{ "profile": "matrix.payments" }
```

A profile file, such as `.frodo/security-scan/profiles/payments.json`, holds the document below.

**Policy values.** A threshold or a list of the policy that is loosened drops findings, so a run warns about every value that the profile or the [policy file](#the-policy-file) sets differently from the default, and names it: `WARNING profile matrix.payments sets policy crypto.minRsaBits to 3072, which is not the default`. A stricter value is named too. Keys of your own, under the namespace of a layer, have no default and are not named.

**A profile of your own** changes one bundled profile. Its id has a dot, and it can replace a schedule, give a check a fixed risk (which ends its dates), select checks and change policy values:

```json
{
  "kind": "profile",
  "schema": 1,
  "profile": "matrix.payments",
  "extends": "nist",
  "title": "Matrix payments",
  "requires": { "lib": "5.0.0-98" },
  "schedules": {
    "encryption": [
      { "risk": "medium" },
      { "from": "2029-01-01", "risk": "high" }
    ]
  },
  "risk": { "oauth2.client.jwks-uri-not-https": "high" },
  "select": { "exclude": ["SES"] },
  "policy": { "crypto": { "minRsaBits": 3072 } }
}
```

`frodo security check validate -f <file>` also takes such a file and says what is wrong with it.

**Previewing a later day.** `--as-of <date>` of `scan`, `describe` and `baseline diff` shows the risks and the end of acceptances as they are on that day (`YYYY-MM-DD`, UTC, today or later), and ends with the exit code of that day, so a job can warn ahead of a step. Nothing of a preview is written to a baseline.

**Dates and the baseline.** A finding is `reopened` once at a step, because its risk rose, and an acceptance ends there. `baseline update` then records the new risk. A baseline that another profile made gets the line `Baseline metadata changed: profile` from `scan`, `baseline diff` and `baseline update`.

A custom layer can change the risk of a check (`override`), which ends its dates; a scan says so.

## The policy file

The **policy** holds the limits and the algorithm lists that the checks compare the tenant with. Frodo ships a default for each, a [profile](#profiles-and-dates) can change some, and a **policy file** changes them for your own runs.

**Which file.** The file of `--policy <file>`, else `.frodo/security-scan/policy.json` in the working directory (`-D, --directory` moves it), if there is one. `--policy` takes the place of that file: the two are not combined. `scan`, `describe`, `mitigate`, the `baseline` commands that scan and the `check` commands read it. `security profile list` and `security profile describe` have no `--policy` and read `.frodo/security-scan/policy.json`, if there is one. When that file does not hold a JSON object, both end with exit code 1. When a key or a value in it is refused, `profile describe` ends with exit code 1, and `profile list` still lists the profiles and warns once that the policy file cannot be used.

**What it holds.** A JSON object with only the values that differ, in the sections `session`, `password` and `crypto`. For example, `security-policy.json`:

```json
{
  "password": { "minLength": 14 },
  "session": { "maxIdleMinutes": 10 },
  "crypto": { "minRsaBits": 3072 }
}
```

```console
$ frodo security check list --policy ./security-policy.json
$ frodo security scan --policy ./security-policy.json matrix
```

The first command needs no connection: it refuses a file that cannot be used, and warns about each value that is not the default:

```text
WARNING the policy file ./security-policy.json sets policy password.minLength to 14, which is not the default
WARNING the policy file ./security-policy.json sets policy session.maxIdleMinutes to 10, which is not the default
WARNING the policy file ./security-policy.json sets policy crypto.minRsaBits to 3072, which is not the default
```

**The order.** The defaults apply first, then the values of the profile in force, then those of the file, so the file has the last word. A value that the file does not name stays as the defaults and the profile give it.

| Setting | Default | What it is |
| ------- | ------- | ------------ |
| `session.maxIdleMinutes` | `15` | The longest idle time of a session, in minutes. |
| `session.maxSessionMinutes` | `120` | The longest time of a session, in minutes. |
| `password.minLength` | `12` | The shortest password length that the password policy of a realm has to require. |
| `crypto.minRsaBits` | `2048` | The smallest RSA key that the OAuth 2.0 provider may publish. |
| `crypto.jws.quantumVulnerable` | the `RS`, `PS` and `ES` algorithms and `EdDSA` | Signing algorithms that a quantum computer can break. |
| `crypto.jwe.quantumVulnerable` | the `RSA-OAEP` and `ECDH-ES` algorithms | Key management algorithms that a quantum computer can break. |
| `crypto.jwe.weak` | `["RSA1_5"]` | Key management algorithms that are weak today. |
| `crypto.xml.weak` | the SHA-1 algorithms of XML signatures | Weak SAML signature and digest algorithms. |
| `crypto.keys.quantumVulnerableTypes` | `["RSA", "EC", "OKP", "DSA", "DH"]` | Key types that a quantum computer can break. |

A list in the file takes the place of the whole default list, so name every entry that you want to keep. A scan warns about the default entries that a list leaves out.

**What is refused.** The file is read strictly: a key that is not a key of the policy (`password.minimumLength` instead of `password.minLength`), a value of another type, and a file that does not hold a JSON object (a list or `null`, for example) end the run with exit code 1, with the reason:

```text
Invalid security policy: policy password.minimumLength is not a key of the policy; a key of your own stands under the namespace of your layer
```

A [layer of your own](#the-checks) can name values of its own in the file, under the namespace of the layer.

## The checks

`frodo security check` is local: no connection and no tenant, and no file is written in your project.

- `check list` prints the ids of the checks that a scan runs, bundled and your own, one to a line. With `-l` it shows them in a table, with the risk of today and, in `Next risk`, the next step of the profile in force (`--profile`). Its Mitigation column is the strategy of level 1 of the check, or a dash for a check that has no level 1. What the profile lowers or does not run is warned about on standard error, with and without `-l`.
- `check describe -i <check id>` explains one check, and prints the mitigation of every level of the check, lowest first, as the check lists it. It is not `describe`, which explains a finding of a scan. On a terminal, without `-i`, you pick the check from the list of the checks that the command line loads.
- A mitigation is `assisted` or `manual`. An `assisted` one is a change that frodo can make for the person who approves it; a `manual` one you make by hand. In a check file, `assisted` says that the mitigation has a script, and a script alone does not make it `assisted`: frodo writes only what is on its own list of writes. A check of your own is therefore always `manual`: `describe` shows the changes of its script, with a warning, `check validate` says so, and `mitigate` changes nothing for it.
- A check may give a route in the console for a mitigation (`manual.console`). The checks that come with Frodo give none: the summary of a mitigation names the setting, and the guides link the documentation. `describe` writes a placeholder in it such as `<journey>` or `<client>` as the name of the subject of the finding, and `<realm>` as its realm; `check describe` has no finding and prints it as it is.
- `check status` shows the catalogue and tool versions and what is loaded.
- `check validate -f <file...>` checks your own layer files before a scan uses them (`--catalogue`), and your own profile files.
- `frodo security profile list` prints the ids of the profiles (with `-l`, their titles, what they apply to and which one is in force), and `frodo security profile describe -i <id>` shows one.

The families are `ATH` Authentication, `FED` Federation (SAML), `IDM` Identity management, `JRN` Journeys, `KEY` Keys and certificates, `OA2` OAuth 2.0 and OpenID Connect, `PWD` Password policy and `SES` Session; `--families` takes their codes.

A check reads one source. When a source cannot be read, the scan is incomplete (exit code 2); one that a deployment does not offer is listed as not applicable.

| Source | What is read |
| ------ | ------------ |
| `authn-settings`, `session-service`, `password-policy` | The authentication, session and password settings of a realm. |
| `oauth2-provider`, `oauth2-clients` | The OAuth 2.0 provider of a realm and its clients. |
| `journeys` | The journeys of a realm, with their nodes and scripts. |
| `oauth2-jwks` | The keys that the OAuth 2.0 provider of a realm publishes, read without a credential. A key is judged by its type and size; one finding stands for every key of one use, type and size. |
| `saml-entities` | The hosted SAML 2.0 entities of a realm: their configuration and the metadata that the platform exports. |
| `secret-mappings` | The mappings of the secret stores of a realm (the `ESV` store on Cloud; the global secret stores are not read), judged by their label. A scan counts the labels that do not say what kind of key they take. |
| `secret-mapping-targets` | The mappings of the `ESV` store of a realm and the list of the ESV secrets (their names, no value), to find a mapping that names a secret that does not exist. Cloud only, with the scope `fr:idc:esv:read`. |
| `idm-access` | The access rules of Identity Management (Cloud and ForgeOps). |
| `env-certificates` | The certificates of a Cloud Environment that are active or live: expired, or about to expire. The key of a certificate cannot be read. |

## Checks of your own

A **layer** is a JSON file with checks that you write. frodo reads every `.json` file of `.frodo/security-scan/layers` in the working directory (`-D, --directory` moves it), plus the files of `--catalogue <file...>`. For example, `acme.json` flags a realm that allows more than 5 failed logins:

```json
{
  "schema": 1,
  "namespace": "acme",
  "checks": [
    {
      "id": "acme.lockout-count",
      "family": "XAT",
      "title": "Lockout allows more than 5 failed logins",
      "risk": "medium",
      "explanation": "Many tries help an attacker guess a password.",
      "riskRationale": "A higher count allows more guesses.",
      "requires": { "lib": "5.0.0-71" },
      "applies": { "deployments": ["cloud", "forgeops", "classic"] },
      "read": "authn-settings",
      "evaluate": {
        "type": "property",
        "path": "accountlockout.loginFailureCount",
        "op": "gt",
        "value": 5
      },
      "subject": { "type": "authn-settings", "id": "{realm}" },
      "evidence": ["accountlockout.loginFailureCount"],
      "mitigation": [
        {
          "level": 1,
          "strategy": "manual",
          "summary": "Lower the failure count.",
          "reversible": true,
          "manual": { "console": "Realm > Authentication > Settings" },
          "preconditions": []
        }
      ]
    }
  ]
}
```

The namespace must not be one of the bundled catalogue, every check id starts with it, and a family of your own starts with `X`. `read` is one of the sources of [The checks](#the-checks). `manual` needs a console path, a REST call or documentation. Validate the file before you move it into the layers folder (a file that is there already is loaded twice and reported as defined twice):

```console
$ frodo security check validate -f acme.json
$ mkdir -p .frodo/security-scan/layers && mv acme.json .frodo/security-scan/layers/
$ frodo security check list -l
$ frodo security scan matrix --checks acme.lockout-count
```

A finding of your own check is marked as custom, and every run warns that a custom layer is in use.

## What each command reads and writes

| Command | Reads | Writes |
| ------- | ----- | ------ |
| `frodo security scan` | the tenant, and the baseline file if there is one | no result and no file in your project |
| `frodo security describe` | the tenant (the lists and the subject of the finding), and the baseline file if there is one | no result and no file in your project |
| `frodo security mitigate` | the tenant, and the baseline file if there is one | the tenant (only what you approve), and the journal file |
| `frodo security revert` | the tenant, and the journal file | the tenant (only what you approve), and the journal file |
| `frodo security journal list` | the journal file (no login) | no file in your project |
| `frodo security baseline create` | the tenant (it makes its own scan) | the baseline file (a new one: it never replaces a file that exists) |
| `frodo security baseline update` | the tenant (it makes its own scan), and the baseline file | the baseline file (the records of the realm it scans; the other realms stay as they are) |
| `frodo security baseline diff` | the tenant (it makes its own scan), and the baseline file | no result and no file in your project |
| `frodo security baseline accept` | the baseline file (no connection) | the baseline file |
| `frodo security check list` | local files | no file in your project |
| `frodo security check describe` | local files | no file in your project |
| `frodo security check validate` | the layer files you name | no file in your project |
| `frodo security check status` | local files | no file in your project |
| `frodo security profile list` | local files | no file in your project |
| `frodo security profile describe` | local files | no file in your project |

"In your project" leaves out the files that frodo keeps for itself under the `.frodo` folder of your home folder, such as the token cache and the master key: any frodo command may write them.

The groups `frodo security`, `frodo security journal`, `frodo security baseline`, `frodo security check` and `frodo security profile` list their commands. For every option of a command, run the command with `-hh`.
