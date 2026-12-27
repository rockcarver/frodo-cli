// Record Keeper, the revert writer: opens the revert pull requests that the plan offers (docs/revert.md, "The part that opens the pull request (slice 4)").
//
// One file. It imports the kit's own files and nothing else: the plan and the check (record-keeper.mjs), the reader of the evidence of the audit (run-audit.mjs) and the
// request, the redaction, `printable` and `span` of the updater (updater.mjs). It reads the plan of the default branch as `revert-plan` prints it, asks GitHub what it holds for each
// commit that the plan offers, and for the newest ones (three open at once at most) pushes one branch and opens one pull request. It never merges, approves, comments,
// closes, reopens or deletes, and it never replaces or moves a ref: its push is `--force-with-lease` with an empty expectation, so it can only create a branch.
//
//   node revert.mjs plan --repo <owner/name> [--dry-run]     reads; writes nothing but `write=yes|no` to $GITHUB_OUTPUT when that variable is set
//   node revert.mjs open --repo <owner/name> [--dry-run]     reads, and writes; with --dry-run it is `plan`
//
// It reads GITHUB_TOKEN (every read), RECORD_KEEPER_TOKEN (the writes of `open`: GET /user, the push and POST /pulls), GITHUB_EVENT_NAME (`open` runs for `schedule` and
// `workflow_dispatch` only), GITHUB_OUTPUT and GITHUB_API_URL (https://api.github.com by default). The working directory is the clean tip of the default branch, with the whole
// history, and its `origin` is the repository. Exit status: 0 for a run that did what it was asked (it also opened nothing, or was a report, or found the tip moved), 1 when a
// write failed or a commit was refused, 2 when it cannot run.
//
// The token of the writes goes to ONE process, the push: git reads it from `GIT_CONFIG_VALUE_0` as the header of an address. The program takes both tokens out of its own
// environment before it starts anything, so no other process has them, and its requests to the API follow no redirect.
//
// The file is in two parts. The first is pure (the reading of a pull request, the decision for each commit, the text of a body): it is what a second implementation compares.
// The second is the runner: GitHub and git.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_RULES, CHANGE_RULES, COMMIT_RULES, FORMAT_RULES, SETTINGS_RULES, Unreadable, audit, findAdoption, openCommit, planReverts, readEvidence, readSettings, run, runGit } from './record-keeper.mjs';
import { CannotRun, collectAuditEvidence } from './run-audit.mjs';
import { DEFAULT_API, Failed, TIMEOUT_MS, apiBase, isSource, nextPage, printable, redact, request, span, wait } from './updater.mjs';

/** The most revert pull requests open at once. */
export const CAP = 3;
/** How many of the commits that the plan offers are looked at in one run (their branch and their pull requests). */
export const LOOKED = 50;
/** The most pages of a listing that are read (open pull requests, the pull requests of a branch). */
export const PAGES = 50;
/** The most characters of the body of a pull request. */
export const BODY_LIMIT = 60_000;
/** How long the run waits before it looks for a pull request that GitHub may have made while it answered an error. */
export const RECOVER_WAIT_MS = 5000;
/** The most violations and the most paths or acts that a text names before it says `and N more`. */
export const NAMED = 10;
export const BRANCH_PREFIX = 'record-keeper/revert-';
export const REMOTE = 'origin';
export const EVENTS = ['schedule', 'workflow_dispatch'];

const PUSH_TIMEOUT_MS = 300_000;
const SAID = 200;
const PLAN_WORDS = 400;
const AGENT = 'record-keeper-revert';
const USAGE = 'Usage:\n  revert.mjs plan --repo <owner/name> [--dry-run]\n  revert.mjs open --repo <owner/name> [--dry-run]\n';
const FULL_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BRANCH_FORM = /^record-keeper\/revert-([0-9a-f]{12})$/;
const MARKER_FORM = /^<!-- record-keeper:revert ([0-9a-f]{40}|[0-9a-f]{64}) -->$/;
const RULE_FORM = /^[A-Z]-[0-9]{2}$/;
const LOGIN_FORM = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\[bot\])?$/;
const BRANCH_NAME = /^[\x21-\x7e]{1,200}$/;
const RECORD_FILE = /^[0-9]{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const STATUSES = ['offered', 'not-possible', 'undone', 'excused'];
const BOT = { name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' };
const BOT_PERSON = `${BOT.name} <${BOT.email}>`;
/** The statuses that GitHub answers to a request that was refused: the answer is read, and the line says it. */
const REFUSALS = Array.from({ length: 100 }, (_, index) => 400 + index);
/** The rule tables of the kit, in the order in which `check-pr` words a rule. */
const RULE_TABLES = [SETTINGS_RULES, FORMAT_RULES, COMMIT_RULES, CHANGE_RULES, AUDIT_RULES];
const UNREADABLE_OPTIONS = 'the options of the run are not readable';
// The git variables that the push keeps from its environment: where the configuration files are (a test pins them). Every other GIT_ variable, and both tokens, are dropped.
const GIT_KEPT = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_SYSTEM'];
// What git reads from the repository and the machine for the push and must not: a hook (it would have the token), a credential helper, a file system monitor.
const PUSH_CONFIG = ['-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=', '-c', 'core.fsmonitor=false'];
const LOCAL_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false'];

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Reading what a caller or GitHub gives: own data properties only, and a fixed refusal for anything that is not what the program reads.

/** A member of an object as an own data property, or undefined: a polluted Object.prototype, a getter or an accessor gives nothing. */
const own = (object, name) => {
  if (typeof object !== 'object' && typeof object !== 'function') return undefined;
  if (object === null) return undefined;
  const found = Object.getOwnPropertyDescriptor(object, name);
  return found !== undefined && Object.hasOwn(found, 'value') ? found.value : undefined;
};
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value) => Number.isSafeInteger(value) && value > 0 && value < 1e15;
const isCommit = (value) => typeof value === 'string' && FULL_ID.test(value);
const isShort = (value) => typeof value === 'string' && /^[0-9a-f]{12}$/.test(value);
const isText = (value) => typeof value === 'string';

/** The words of a refusal for an answer that is not what the program reads. */
const notWhatItNeeds = (target) => new CannotRun(`the answer to ${printable(String(target).replace(/^https?:\/\/[^/]*/, '').replace(/\?.*$/, '')).slice(0, 120)} is not what the revert needs`);

/** An array that is a whole array: no hole, no member that is not an own data property. Throws a TypeError for anything else (the callers guard it). */
function listOf(value) {
  if (!Array.isArray(value)) throw new TypeError('not a list');
  const items = [];
  for (let index = 0; index < value.length; index++) {
    const found = Object.getOwnPropertyDescriptor(value, String(index));
    if (found === undefined || !Object.hasOwn(found, 'value')) throw new TypeError('not a whole list');
    items.push(found.value);
  }
  return items;
}

/**
 * The text of a line with every secret taken out. A text that was cut (an answer of GitHub or of git is cut to a few hundred characters) may end inside a secret, and what is left of
 * it is a start of the secret: a start of eight characters or more at the end of the text is taken out as well.
 */
function hide(text, secrets) {
  let out = redact(text, secrets);
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret === '') continue;
    for (let length = Math.min(secret.length - 1, out.length); length >= 8; length--) {
      if (out.endsWith(secret.slice(0, length))) {
        out = `${out.slice(0, out.length - length)}***`;
        break;
      }
    }
  }
  return out;
}

/** A text of the repository or of an answer, made safe for a line: white space collapsed, `printable`, cut to `limit` characters. */
const said = (text, limit = SAID) => printable(String(text).replace(/\s+/g, ' ').trim()).slice(0, limit);
const short = (id) => id.slice(0, 12);
/** The first `limit` items joined with ", ", and ` and N more` for the rest. */
const named = (items, limit = NAMED) => `${items.slice(0, limit).join(', ')}${items.length > limit ? ` and ${items.length - limit} more` : ''}`;
const ruleWords = (rule) => RULE_TABLES.map((table) => (Object.hasOwn(table, rule) ? table[rule] : undefined)).find((words) => words !== undefined) ?? '';

export const branchOf = (commit) => `${BRANCH_PREFIX}${short(commit)}`;
export const titleOf = (commit) => `revert: ${short(commit)}`;
export const markerOf = (commit) => `<!-- record-keeper:revert ${commit} -->`;

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The pure part: a pull request, the plan, the decision, the body

/**
 * Whether an item of a listing of pull requests is a revert pull request, as the program knows one, and for which commit: its head is a branch of this repository (a fork is not
 * ours), the branch is `record-keeper/revert-` and 12 lower-case hex digits, its base is the default branch, and the first line of its body is exactly the marker of a commit whose id
 * starts with those 12 digits. A title is never read. Everything that is not such a pull request, whatever its shape, is not ours: it is read as own data properties only, and
 * nothing it holds can stop the run. Returns { commit } or null.
 */
export function revertOf(item, { repo, defaultBranch }) {
  const head = own(item, 'head');
  const full = own(own(head, 'repo'), 'full_name');
  const ref = own(head, 'ref');
  const base = own(own(item, 'base'), 'ref');
  const body = own(item, 'body');
  if (typeof full !== 'string' || full.toLowerCase() !== repo.toLowerCase() || base !== defaultBranch || typeof ref !== 'string' || typeof body !== 'string') return null;
  const branch = BRANCH_FORM.exec(ref);
  if (branch === null) return null;
  const marker = MARKER_FORM.exec(body.split('\n')[0]);
  return marker !== null && marker[1].startsWith(branch[1]) ? { commit: marker[1] } : null;
}

/**
 * A revert pull request of GitHub as the program reads it: { number, open, merged, user, sha }. Throws a TypeError for an answer of the wrong shape (a number that is no number, a
 * field of the wrong kind, a missing field): the callers say that the answer is not what the revert needs. It is read for the pull requests that `revertOf` knows only.
 */
export function readPull(item) {
  try {
    return readPullNow(item);
  } catch {
    throw new TypeError('not a pull request');
  }
}

function readPullNow(item) {
  if (!isObject(item)) throw new TypeError('not a pull request');
  const state = own(item, 'state');
  const mergedAt = own(item, 'merged_at');
  const pull = { number: own(item, 'number'), open: state === 'open', merged: mergedAt !== null && mergedAt !== undefined, user: own(own(item, 'user'), 'id'), sha: own(own(item, 'head'), 'sha') };
  if (!(isId(pull.number) && (state === 'open' || state === 'closed') && (mergedAt === null || isText(mergedAt)) && isId(pull.user) && isCommit(pull.sha))) throw new TypeError('not a pull request');
  return pull;
}

/** The entries of the plan as the program reads them, or a TypeError when one is not what the plan makes. */
export function readEntries(entries) {
  try {
    return readEntriesNow(entries);
  } catch {
    throw new TypeError('not the entries of the plan');
  }
}

function readEntriesNow(entries) {
  return listOf(entries).map((entry) => {
    const status = own(entry, 'status');
    const commit = own(entry, 'commit');
    if (!isObject(entry) || !STATUSES.includes(status) || !isCommit(commit)) throw new TypeError('not an entry of the plan');
    const slim = { commit, status, parent: null, restore: [], leftAlone: [], violations: [], built: null, reason: null };
    if (status === 'not-possible') {
      const reason = own(entry, 'reason');
      if (!isText(own(reason, 'text'))) throw new TypeError('not an entry of the plan');
      slim.reason = own(reason, 'text');
    }
    if (status !== 'offered') return slim;
    const parent = own(entry, 'parent');
    const built = own(entry, 'built');
    if (!(parent === null || isCommit(parent)) || !isObject(built) || !isCommit(own(built, 'tree')) || !isCommit(own(built, 'commit')) || own(built, 'problems') !== 0) throw new TypeError('not an entry of the plan');
    slim.parent = parent;
    slim.restore = listOf(own(entry, 'restore')).map((item) => { if (!isText(item) || item === '') throw new TypeError('not a path'); return item; });
    slim.leftAlone = listOf(own(entry, 'leftAlone')).map((item) => { if (!isText(item) || item === '') throw new TypeError('not a path'); return item; });
    if (slim.restore.length === 0) throw new TypeError('nothing to restore');
    slim.built = {
      tree: own(built, 'tree'),
      commit: own(built, 'commit'),
      acts: listOf(own(built, 'acts')).map((act) => {
        const kind = own(act, 'kind');
        const actPath = own(act, 'path');
        if (!isText(kind) || !isText(actPath)) throw new TypeError('not an act');
        return { kind, path: actPath };
      }),
    };
    slim.violations = listOf(own(entry, 'violations')).map((violation) => {
      const rule = own(violation, 'rule');
      const file = own(violation, 'file');
      const detail = own(violation, 'detail');
      const state = own(violation, 'state');
      const paths = listOf(own(violation, 'paths'));
      if (!isText(rule) || !RULE_FORM.test(rule) || !(file === null || isText(file)) || !isText(detail) || !isText(state) || !paths.every(isText)) throw new TypeError('not a violation');
      return { rule, file, detail, state, paths };
    });
    return slim;
  });
}

/** Who opened a pull request, when it is not an owner: the suffix of the line, or nothing. The owners are those of the settings and the account is the id that GitHub gives for the pull request. */
const byWho = (user, owners) => (owners.some((owner) => owner.id === user) ? '' : ` (by account ${user}, who is not an owner)`);

/** What the plan says of the commit of an open pull request that is not a candidate, in words. */
function planSays(entry) {
  if (entry === undefined) return 'there is no entry for the commit';
  if (entry.status === 'not-possible') return said(entry.reason, PLAN_WORDS);
  if (entry.status === 'undone') return 'the violations are undone';
  if (entry.status === 'excused') return 'the violations are excused';
  return 'a revert pull request can be made';
}

/**
 * What the run does for each commit that the plan offers (docs/revert.md, "The run, step by step", step 5). `entries` are the entries of the plan (as `readEntries` gives them),
 * `open` the open revert pull requests of the repository ({ number, user, sha, commit }, as `revertOf` knows them), `found` what GitHub holds for each of the first `LOOKED`
 * candidates (a Map from the commit to { pulls, branch }: the pull requests of its branch in every state that are revert pull requests of that commit, and the id that the exact
 * branch is at, or null). Returns { counts, open, room, items, more, others }: `items` has one item for each looked-at candidate, in plan order, with its `row`:
 *   open, merged, closed (rows 1 to 3: nothing), pull (row 4: the pull request only), other (row 5: nothing, named), limit (row 6), push (row 7: the branch and the pull request).
 * `others` are the open revert pull requests of a commit that is not one of the looked-at candidates, lowest number first. Nothing is read from anywhere but the arguments.
 */
export function decide({ entries, owners, open, found, cap = CAP, looked = LOOKED }) {
  const candidates = entries.filter((entry) => entry.status === 'offered');
  const counts = Object.fromEntries(STATUSES.map((status) => [status, entries.filter((entry) => entry.status === status).length]));
  const room = Math.max(0, cap - open.length);
  let allocated = 0;
  const items = [];
  for (const entry of candidates.slice(0, looked)) {
    const here = found.get(entry.commit) ?? { pulls: [], branch: null };
    const mine = [...here.pulls].sort((a, b) => a.number - b.number);
    const pick = (test) => mine.find(test);
    const opened = pick((pull) => pull.open);
    const merged = pick((pull) => !pull.open && pull.merged);
    const closed = pick((pull) => !pull.open && !pull.merged);
    const item = { commit: entry.commit, built: entry.built.commit };
    if (opened !== undefined) items.push({ ...item, row: 'open', pull: opened, stale: opened.sha !== entry.built.commit, user: opened.user });
    else if (merged !== undefined) items.push({ ...item, row: 'merged', pull: merged });
    else if (closed !== undefined) items.push({ ...item, row: 'closed', pull: closed });
    else if (here.branch !== null && here.branch !== entry.built.commit) items.push({ ...item, row: 'other', at: here.branch });
    else if (allocated >= room) items.push({ ...item, row: 'limit', count: cap });
    else {
      allocated += 1;
      items.push({ ...item, row: here.branch === null ? 'push' : 'pull' });
    }
  }
  const shown = new Set(items.filter((item) => item.row === 'open').map((item) => item.commit));
  const byCommit = new Map(entries.map((entry) => [entry.commit, entry]));
  const others = [...open].filter((pull) => !shown.has(pull.commit)).sort((a, b) => a.number - b.number)
    .map((pull) => ({ pull, says: planSays(byCommit.get(pull.commit)) }));
  return { counts, open: open.length, room, items, more: Math.max(0, candidates.length - looked), others };
}

/** The line of a decision that writes nothing, or null for a decision that writes (rows 4 and 7). */
export function wordsOf(item, owners) {
  const id = short(item.commit);
  if (item.row === 'open') {
    const stale = item.stale ? `; its branch is at ${short(item.pull.sha)}, not at the planned commit ${short(item.built)}: left alone` : '';
    return `${id}: pull request #${item.pull.number} is open already${stale}${byWho(item.user, owners)}`;
  }
  if (item.row === 'merged') return `${id}: pull request #${item.pull.number} was merged and the violation stands again: not opened again`;
  if (item.row === 'closed') return `${id}: pull request #${item.pull.number} was closed without a merge: not opened again`;
  if (item.row === 'other') return `${id}: branch ${branchOf(item.commit)} exists at ${short(item.at)} and has no pull request of this commit; the planned commit is ${short(item.built)}: left as it is`;
  if (item.row === 'limit') return `${id}: not opened: ${item.count} revert pull requests are open (the limit)`;
  return null;
}

/** Whether every violation of the commit that stands has a record file, which is the only thing that a note excuses. */
const noteExcuses = (entry) => {
  const standing = entry.violations.filter((violation) => violation.state === 'standing');
  return standing.length > 0 && standing.every((violation) => violation.file !== null && RECORD_FILE.test(violation.file));
};

/**
 * The body of a revert pull request (docs/revert.md, "The branch, the title and the body"): the marker; what is put back and what is left alone; the violations that stand, one line
 * each (at most ten, and then `and N more`); the verdict of the check with its acts and the approvals line; the exits; and who made it. Every text of the repository is in a code span
 * with the backtick and the `@` written as escapes, and nothing names an issue, a pull request or a closing keyword outside a span. The body is at most `limit` characters: violation
 * lines are dropped from the end, and then paths named, and nothing is cut inside a code span. `author` is the login of the account of the token, `approvals` the line that `check-pr`
 * prints for the built commit (or null). Returns the text, or null when no body of the words fits (a path would not fit by itself).
 */
export function renderBody({ entry, author, approvals, limit = BODY_LIMIT }) {
  const standing = entry.violations.filter((violation) => violation.state === 'standing');
  const make = (shownViolations, paths) => {
    const acts = entry.built.acts.map(({ kind, path: actPath }) => `${kind} ${span(actPath)}`);
    const where = entry.parent === null ? 'in the empty tree, which a commit with no first parent is judged against' : `at ${short(entry.parent)}, the first parent of commit ${entry.commit}`;
    let puts = `This pull request puts ${named(entry.restore.map(span), paths)} back as ${entry.restore.length === 1 ? 'it was' : 'they were'} ${where}.`;
    if (entry.leftAlone.length > 0) puts += ` It leaves ${named(entry.leftAlone.map(span), paths)} alone.`;
    const lines = standing.slice(0, shownViolations).map((violation) => `- [${violation.rule}] ${ruleWords(violation.rule)}${violation.detail === '' ? '' : ` (${span(violation.detail)})`}: ${named(violation.paths.map(span), paths)}`);
    if (standing.length > shownViolations) lines.push(`- and ${standing.length - shownViolations} more`);
    const verdict = acts.length === 0 ? 'The check accepts this pull request, and it carries no act, so it needs no approval.'
      : `The check accepts this pull request, and it carries the act${acts.length === 1 ? '' : 's'} ${named(acts, paths)}, which the owners must approve. As the check counts them for this pull request, with ${author} as its author: ${span(approvals ?? '')}`;
    const exits = noteExcuses(entry) ? 'If the change was meant, do not merge this pull request: add a note that names the commit to the Known deviations of the record, and close it.' : 'If you do not want this revert, close this pull request.';
    return [markerOf(entry.commit), '', puts, '', 'What the audit of the default branch found at that commit:', '', ...lines, '', verdict, '', `${exits} No other pull request is opened for this commit.`, '',
      'Made by the Record Keeper revert workflow. It never merges, approves or pushes to the default branch.'].join('\n');
  };
  for (let violations = Math.min(NAMED, standing.length); violations >= 0; violations--) {
    const body = make(violations, NAMED);
    if (body.length <= limit) return body;
  }
  for (let paths = NAMED - 1; paths >= 1; paths--) {
    const body = make(0, paths);
    if (body.length <= limit) return body;
  }
  return null;
}

/**
 * What the commit that is about to be pushed differs in from what the plan judged (docs/revert.md, step 6.3): `fields` are what the object says (`parents`, `tree`, `author`,
 * `committer`, `message`, `other`: the header lines that are none of the first four) and `paths` the paths in which it differs from the tip. Returns the reasons, in words, or none.
 */
export function differences({ fields, paths, entry, tip, date }) {
  const reasons = [];
  if (fields.parents.length !== 1 || fields.parents[0] !== tip) reasons.push('the commit has not exactly the tip as its parent');
  if (fields.tree !== entry.built.tree) reasons.push('the tree is not the tree that the check judged');
  if (fields.author !== `${BOT_PERSON} ${date}` || fields.committer !== `${BOT_PERSON} ${date}`) reasons.push('the identity or the date is not the one of the plan');
  if (fields.message !== `revert: ${short(entry.commit)}\n`) reasons.push('the message is not the subject of the plan');
  if (fields.other > 0) reasons.push('the commit has a field that the commit of the plan has not');
  // every path that differs from the tip is a path of the restore set, a path under one, or a file that stood in its way
  const allowed = (changed) => entry.restore.some((target) => changed === target || changed.startsWith(`${target}/`) || target.startsWith(`${changed}/`));
  const outside = paths.filter((changed) => !allowed(changed)).length;
  if (outside > 0) reasons.push(`the commit changes ${outside} path(s) that are not in the restore set`);
  return reasons;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The command line

/** The command and its options, or null when the arguments are not a command line of this program. */
export function parseArgs(argv) {
  let words;
  try {
    words = listOf(argv);
  } catch {
    return null;
  }
  if (words.length === 0 || !words.every(isText) || !['plan', 'open'].includes(words[0])) return null;
  const opts = { command: words[0], repo: null, dryRun: false };
  for (let at = 1; at < words.length; at++) {
    if (words[at] === '--dry-run' && !opts.dryRun) opts.dryRun = true;
    else if (words[at] === '--repo' && opts.repo === null && at + 1 < words.length) opts.repo = words[++at];
    else return null;
  }
  return opts.repo === null ? null : opts;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The runner: GitHub

/** One request: the answer, or a Failed (or a CannotRun for an answer that is not an answer). A request that fails in a way that the program cannot read is `not what the revert needs`. */
async function ask(context, method, target, options) {
  try {
    return await request(context, method, target, options);
  } catch (error) {
    if (error instanceof Failed) throw error;
    throw notWhatItNeeds(target);
  }
}

/** The JSON of an answer of GitHub, or the refusal for one that is not JSON or is larger than the program reads. */
function jsonOf(answer, target) {
  try {
    if (answer.over) throw new TypeError('too large');
    return JSON.parse(answer.bytes.toString('utf8'));
  } catch {
    throw notWhatItNeeds(target);
  }
}

/** Every page of a listing (at most `PAGES`), as one list of what the answers hold. */
async function readPages(context, first, noun) {
  const items = [];
  const seen = new Set();
  let url = first;
  let pages = 0;
  while (url !== null) {
    if (pages === PAGES) throw new CannotRun(`more than ${PAGES} pages of ${noun}`);
    pages += 1;
    seen.add(url.startsWith('http') ? url : context.base + url);
    const answer = await ask(context, 'GET', url);
    const body = jsonOf(answer, url);
    try {
      items.push(...listOf(body));
      url = nextPage(context, answer.headers.get('link'), seen);
    } catch (error) {
      if (error instanceof Failed) throw error;
      throw notWhatItNeeds(url);
    }
  }
  return items;
}

/** The pull requests of a listing, each read by `readPull` and kept when it is a revert pull request: [{ number, open, merged, user, sha, commit }]. */
async function readRevertPulls(context, first, filter) {
  const target = first;
  const items = await readPages(context, first, 'pull requests');
  const pulls = [];
  try {
    for (const item of items) {
      if (!isObject(item)) throw new TypeError('not a pull request');
      const known = revertOf(item, filter);
      if (known === null) continue;
      const pull = readPull(item);
      pulls.push({ number: pull.number, open: pull.open, merged: pull.merged, user: pull.user, sha: pull.sha, commit: known.commit });
    }
  } catch {
    throw notWhatItNeeds(target);
  }
  return pulls;
}

const refPath = (name) => name.split('/').map(encodeURIComponent).join('/');

/** The id that a branch is at, or null when there is no such branch (404). */
async function readBranch(context, repo, name) {
  const target = `/repos/${repo}/git/ref/heads/${refPath(name)}`;
  const answer = await ask(context, 'GET', target, { ok: [200, 404] });
  if (answer.status === 404) return null;
  const body = jsonOf(answer, target);
  const sha = own(own(body, 'object'), 'sha');
  if (!isCommit(sha)) throw notWhatItNeeds(target);
  return sha;
}

/** The name of the default branch, which must be a name that the program may use in a request and that git accepts after `refs/heads/`. */
async function readDefaultBranch(context, repo) {
  const target = `/repos/${repo}`;
  const name = own(jsonOf(await ask(context, 'GET', target), target), 'default_branch');
  let fits = typeof name === 'string' && BRANCH_NAME.test(name);
  if (fits) {
    try {
      runGit(['check-ref-format', `refs/heads/${name}`]);
    } catch {
      fits = false;
    }
  }
  if (!fits) throw notWhatItNeeds(target);
  return name;
}

/** The account of the token: { id, login }. */
async function readAccount(context) {
  const target = '/user';
  const body = jsonOf(await ask(context, 'GET', target), target);
  const id = own(body, 'id');
  const login = own(body, 'login');
  if (!isId(id) || typeof login !== 'string' || !LOGIN_FORM.test(login)) throw notWhatItNeeds(target);
  return { id, login };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The runner: git

/** One git command of this program, with the configuration that a repository could use to run its own program (a file system monitor) turned off. */
const gitIn = (cwd, args, extra) => runGit(['-C', cwd, ...LOCAL_CONFIG, ...args], extra);

/** The commit that HEAD is, and whether the work tree has a change that is not committed. Throws CannotRun with fixed words. */
function checkCheckout(cwd, tip) {
  let head;
  let dirty;
  try {
    head = gitIn(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']).toString('utf8').trim();
    dirty = gitIn(cwd, ['status', '--porcelain', '--untracked-files=all'], { env: { GIT_OPTIONAL_LOCKS: '0' } }).toString('utf8') !== '';
  } catch {
    throw new CannotRun('the working directory is not a repository that git can read');
  }
  if (head !== tip) throw new CannotRun(`the checkout is not the tip of the default branch: HEAD is ${FULL_ID.test(head) ? short(head) : 'not a commit'} and the tip is ${short(tip)}`);
  if (dirty) throw new CannotRun('the checkout has changes that are not committed');
}

/** The address that the push goes to, without a trailing slash. */
function readRemote(cwd) {
  let address;
  try {
    address = gitIn(cwd, ['remote', 'get-url', '--push', REMOTE]).toString('utf8').replace(/\n$/, '');
  } catch {
    throw new CannotRun(`the checkout has no remote named ${REMOTE}`);
  }
  if (address === '' || /[\n\0]/.test(address)) throw new CannotRun(`the remote ${REMOTE} has no address that the push can use`);
  return address.replace(/\/+$/, '');
}

/** What the object of a commit says, as `differences` reads it, and the paths in which it differs from the tip. */
function readBack(cwd, tip, built) {
  const raw = gitIn(cwd, ['cat-file', 'commit', built]).toString('utf8');
  const cut = raw.indexOf('\n\n');
  const header = (cut < 0 ? raw : raw.slice(0, cut)).split('\n');
  const fields = { parents: [], tree: null, author: null, committer: null, message: cut < 0 ? '' : raw.slice(cut + 2), other: 0 };
  for (const line of header) {
    const space = line.indexOf(' ');
    const key = space < 0 ? line : line.slice(0, space);
    const value = space < 0 ? '' : line.slice(space + 1);
    if (key === 'parent') fields.parents.push(value);
    else if (key === 'tree' && fields.tree === null) fields.tree = value;
    else if (key === 'author' && fields.author === null) fields.author = value;
    else if (key === 'committer' && fields.committer === null) fields.committer = value;
    else fields.other += 1;
  }
  const tipRaw = gitIn(cwd, ['cat-file', 'commit', tip]).toString('utf8');
  const when = /^committer .*> ([0-9]+ [+-][0-9]{4})$/m.exec(tipRaw.split('\n\n')[0]);
  if (when === null) throw new Unreadable('the tip has no committer time');
  const paths = gitIn(cwd, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', tip, built]).toString('utf8').split('\0').filter((name) => name !== '');
  return { fields, paths, date: when[1] };
}

/** The first line of git's answer, in words that a line may hold: one line, `printable`, cut. */
const answerOf = (text) => said(text, SAID);

/**
 * Runs `git push` and nothing else with the token: the exact arguments are `push --force-with-lease=refs/heads/<name>: <remote> <commit>:refs/heads/<name>` (the expectation after the
 * colon is empty, so the push creates the branch and is refused when anything is there), git's configuration is pinned on the command line, and the environment is the one of the
 * program without any GIT_ variable but the files of the configuration and without both tokens, plus `GIT_CONFIG_COUNT=1` and the header for the address of the repository, which
 * is the one place that the token goes to. Returns { ok, said }.
 */
function push({ cwd, gitEnv, address, token, name, commit }) {
  const header = `Authorization: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const base = Object.fromEntries(Object.entries(gitEnv).filter(([key, value]) => typeof value === 'string' && key !== 'RECORD_KEEPER_TOKEN' && key !== 'GITHUB_TOKEN' && (!key.startsWith('GIT_') || GIT_KEPT.includes(key))));
  const env = { ...base, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.${address}/.extraheader`, GIT_CONFIG_VALUE_0: header };
  const args = [...PUSH_CONFIG, 'push', `--force-with-lease=refs/heads/${name}:`, REMOTE, `${commit}:refs/heads/${name}`];
  return new Promise((resolve) => {
    let child;
    let done = false;
    const chunks = [];
    let size = 0;
    const finish = (ok, text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok, said: text });
    };
    const take = (data) => {
      if (size < 65_536) {
        chunks.push(data);
        size += data.length;
      }
    };
    const timer = setTimeout(() => { child?.kill('SIGKILL'); }, PUSH_TIMEOUT_MS);
    try {
      child = spawn('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      finish(false, 'git could not be started');
      return;
    }
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', () => finish(false, 'git could not be run'));
    child.on('close', (status) => finish(status === 0, Buffer.concat(chunks).toString('utf8')));
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The run

/** The options of the run, read as own data properties only; throws CannotRun with fixed words for anything that is not readable. */
function readOptions(options) {
  try {
    if (!isObject(options)) throw new TypeError('not options');
    const given = Object.create(null);
    for (const name of ['command', 'repo', 'dryRun', 'githubToken', 'writeToken', 'eventName', 'outputFile', 'api', 'cwd', 'fetch', 'sleep', 'timeout', 'write', 'gitEnv', 'bodyLimit']) {
      const found = Object.getOwnPropertyDescriptor(options, name);
      if (found === undefined) continue;
      if (!Object.hasOwn(found, 'value')) throw new TypeError('an accessor');
      given[name] = found.value;
    }
    const { command, repo, dryRun = false, githubToken, writeToken, eventName, outputFile, api = DEFAULT_API, cwd = '.', fetch = globalThis.fetch, sleep = wait, timeout = TIMEOUT_MS, write = () => {}, gitEnv = process.env, bodyLimit = BODY_LIMIT } = given;
    if (!['plan', 'open'].includes(command) || typeof dryRun !== 'boolean' || typeof api !== 'string' || typeof cwd !== 'string' || cwd === '' || typeof fetch !== 'function' || typeof sleep !== 'function'
      || typeof timeout !== 'number' || !(timeout > 0) || typeof write !== 'function' || !isObject(gitEnv) || !Number.isSafeInteger(bodyLimit) || bodyLimit < 1) throw new TypeError('not options');
    for (const value of [repo, githubToken, writeToken, eventName, outputFile]) if (value !== undefined && typeof value !== 'string') throw new TypeError('not options');
    // the environment of git is copied as own data properties, so that the push reads nothing that a getter or a polluted prototype says
    const environment = {};
    for (const name of Object.keys(gitEnv)) {
      const found = Object.getOwnPropertyDescriptor(gitEnv, name);
      if (found !== undefined && Object.hasOwn(found, 'value') && typeof found.value === 'string') environment[name] = found.value;
    }
    return { command, repo, dryRun, githubToken, writeToken, eventName, outputFile, api, cwd: path.resolve(cwd), fetch, sleep, timeout, write, gitEnv: environment, bodyLimit };
  } catch {
    throw new CannotRun(UNREADABLE_OPTIONS);
  }
}

const isToken = (value) => typeof value === 'string' && /^\S+$/.test(value);

/** The run: prints with `say`, returns { code, wrote } and throws CannotRun or Failed for a run that cannot be made. */
async function execute(input, say) {
  const { command, repo, dryRun, githubToken, writeToken, eventName, outputFile, cwd, gitEnv, bodyLimit } = input;
  // 1. where it is
  if (!isSource(repo)) throw new CannotRun('--repo must be owner/name');
  if (!isToken(githubToken)) throw new CannotRun('GITHUB_TOKEN is not set, or has white space in it');
  const writing = command === 'open' && !dryRun;
  if (command === 'open' && !EVENTS.includes(eventName)) throw new CannotRun('open runs for the events schedule and workflow_dispatch only');
  if (writing && !isToken(writeToken)) throw new CannotRun('RECORD_KEEPER_TOKEN is not set, or has white space in it');
  const reads = { base: apiBase(input.api), token: githubToken, fetch: input.fetch, sleep: input.sleep, timeout: input.timeout, agent: AGENT };
  const writes = { ...reads, token: writeToken };
  const defaultBranch = await readDefaultBranch(reads, repo);
  const tip = await readBranch(reads, repo, defaultBranch);
  if (tip === null) throw notWhatItNeeds(`/repos/${repo}/git/ref/heads/${defaultBranch}`);
  checkCheckout(cwd, tip);
  const address = writing ? readRemote(cwd) : null;
  const output = (word) => {
    if (command !== 'plan' || outputFile === undefined || outputFile === '') return;
    try {
      fs.appendFileSync(outputFile, `write=${word}\n`);
    } catch {
      throw new CannotRun('GITHUB_OUTPUT cannot be written');
    }
  };

  // 2. the setting
  let settings;
  try {
    settings = readSettings(openCommit(cwd, tip)).settings;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    throw new CannotRun(`the settings of the default branch cannot be read: ${said(error.message)}`);
  }
  const setting = own(settings, 'revert') === 'pull-request' ? 'pull-request' : 'report';
  say(`revert: ${setting} (the settings of the default branch at ${short(tip)})`);
  if (setting === 'report') {
    say('revert: report: nothing to do');
    output('no');
    return { code: 0 };
  }
  const owners = listOf(own(settings, 'owners')).map((owner) => ({ id: own(owner, 'id') }));

  // 3. the plan
  const account = writing ? await readAccount(writes) : null;
  let entries;
  try {
    const evidence = await collectAuditEvidence({ repo, token: githubToken, api: input.api, cwd, fetch: input.fetch, timeout: input.timeout, sleep: input.sleep });
    const adopted = findAdoption(cwd, tip);
    if (adopted === null) throw new CannotRun('the history has no commit that adopted the kit');
    const result = audit(cwd, tip, { from: adopted, evidence: readEvidence(Buffer.from(JSON.stringify(evidence))) });
    entries = readEntries(planReverts(cwd, result));
  } catch (error) {
    if (error instanceof Unreadable) throw new CannotRun(`the audit could not read the history: ${said(error.message)}`);
    if (error instanceof TypeError) throw new CannotRun('the plan is not what the revert needs');
    throw error;
  }

  // 4. what GitHub holds
  const filter = { repo, defaultBranch };
  const open = (await readRevertPulls(reads, `/repos/${repo}/pulls?state=open&per_page=100`, filter)).map((pull) => ({ number: pull.number, user: pull.user, sha: pull.sha, commit: pull.commit }));
  const found = new Map();
  const owner = repo.split('/')[0];
  for (const entry of entries.filter((item) => item.status === 'offered').slice(0, LOOKED)) {
    const name = branchOf(entry.commit);
    const branch = await readBranch(reads, repo, name);
    const pulls = (await readRevertPulls(reads, `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${name}`)}&per_page=100`, filter))
      .filter((pull) => pull.commit === entry.commit);
    found.set(entry.commit, { pulls, branch });
  }
  const decided = decide({ entries, owners, open, found });
  say(`plan: ${decided.counts.offered} offered, ${decided.counts['not-possible']} not possible, ${decided.counts.undone} undone, ${decided.counts.excused} excused`);
  say(`open revert pull requests: ${decided.open} (the limit is ${CAP})`);

  // 5 and 6. each candidate, in plan order
  const byCommit = new Map(entries.map((entry) => [entry.commit, entry]));
  let opened = 0;
  let stop = null;
  let code = 0;
  const wants = [];
  for (const item of decided.items) {
    const entry = byCommit.get(item.commit);
    const id = short(item.commit);
    const name = branchOf(item.commit);
    const words = wordsOf(item, owners);
    if (words !== null) {
      say(words);
      continue;
    }
    wants.push(item);
    if (!writing) {
      say(item.row === 'push' ? `${id}: would push ${name} (${short(item.built)}) and open a pull request` : `${id}: branch ${name} is at the planned commit and has no pull request: would open a pull request`);
      continue;
    }
    if (stop !== null) {
      say(`${id}: not written: ${stop.why}`);
      continue;
    }
    const result = await writeOne({ item, entry, reads, writes, repo, defaultBranch, tip, cwd, gitEnv, address, writeToken, account, say, sleep: input.sleep, filter, bodyLimit });
    if (result.opened) opened += 1;
    if (result.stop !== undefined) {
      stop = result.stop;
      if (result.stop.code !== undefined) code = result.stop.code;
    }
  }
  if (decided.more > 0) say(`and ${decided.more} more offered commits are not looked at in this run`);
  for (const { pull, says } of decided.others) say(`pull request #${pull.number} is open for ${short(pull.commit)}, for which the plan says: ${says}: left alone${byWho(pull.user, owners)}`);
  if (!writing) {
    say('dry run: nothing was written');
    output(!dryRun && wants.length > 0 ? 'yes' : 'no');
    return { code: 0 };
  }
  say(stop === null ? `done: ${opened} opened` : stop.last(opened));
  return { code };
}

// How a run stops: what the commits that are not written say, the exit status, and the last line.
const REFUSED_COMMIT = { why: 'the run stopped', code: 1, last: (opened) => `the run stopped at the first commit that was refused: nothing more was written (${opened} opened)` };
const REFUSED_WRITE = { why: 'the run stopped', code: 1, last: (opened) => `the run stopped at the first write that was refused: nothing more was written (${opened} opened)` };

/** Writes one commit: the look at the tip, the look at the branch, the read-back, the push and the pull request. Returns { opened, stop }. */
async function writeOne({ item, entry, reads, writes, repo, defaultBranch, tip, cwd, gitEnv, address, writeToken, account, say, sleep, filter, bodyLimit }) {
  const id = short(item.commit);
  const name = branchOf(item.commit);
  // 6.1 the tip, once more: the commits that the plan built are on the old tip
  const now = await readBranch(reads, repo, defaultBranch);
  if (now !== tip) {
    say(`${id}: not written: the default branch moved`);
    return { opened: false, stop: { why: 'the default branch moved', last: (opened) => `the default branch moved while the run was going: nothing more was written (${opened} opened); the next run plans again` } };
  }
  // 6.2 the exact branch, once more (row 7)
  if (item.row === 'push' && (await readBranch(reads, repo, name)) !== null) {
    say(`${id}: branch ${name} appeared: left as it is`);
    return { opened: false };
  }
  // 6.3 the commit, read back
  let reasons;
  try {
    const back = readBack(cwd, tip, entry.built.commit);
    reasons = differences({ ...back, entry, tip });
  } catch {
    reasons = ['the commit cannot be read'];
  }
  if (reasons.length > 0) {
    say(`${id}: refused to push: ${reasons.join('; ')}`);
    return { opened: false, stop: REFUSED_COMMIT };
  }
  // the verdict of the check for the body, with the account of the token as the author and no review
  let approvals = null;
  if (entry.built.acts.length > 0) {
    const verdict = run(['check-pr', '--repo', cwd, '--base', tip, '--head', entry.built.commit, '--reviews', 'reviews.json', '--author', String(account.id)],
      { readFile: (file) => { if (file === 'reviews.json') return Buffer.from('[]'); throw new Error('no such file'); } });
    approvals = `${verdict.stdout}${verdict.stderr}`.split('\n').find((line) => line.startsWith('approvals: ')) ?? null;
    if (approvals === null) {
      say(`${id}: refused to push: the check gives no approvals line for the commit`);
      return { opened: false, stop: REFUSED_COMMIT };
    }
  }
  const body = renderBody({ entry, author: account.login, approvals, limit: bodyLimit });
  if (body === null) {
    say(`${id}: refused to push: the body of the pull request would be longer than ${bodyLimit} characters`);
    return { opened: false, stop: REFUSED_COMMIT };
  }
  // 6.4 the push (row 7): the guarded one, that can only create the branch
  if (item.row === 'push') {
    const pushed = await push({ cwd, gitEnv, address, token: writeToken, name, commit: entry.built.commit });
    if (!pushed.ok) {
      let there = null;
      try {
        there = await readBranch(reads, repo, name);
      } catch {
        there = null;
      }
      if (there !== null) {
        say(`${id}: branch ${name} appeared: left as it is`);
        return { opened: false };
      }
      say(`${id}: the push was refused: ${answerOf(pushed.said)}`);
      return { opened: false, stop: REFUSED_WRITE };
    }
  }
  // 6.5 the pull request
  const made = await createPull({ reads, writes, repo, defaultBranch, name, entry, body, sleep, filter });
  if (made.number === null) {
    say(`${id}: the pull request was refused: ${made.said}`);
    return { opened: false, stop: REFUSED_WRITE };
  }
  say(item.row === 'push' ? `${id}: pushed ${name} (${short(entry.built.commit)}) and opened pull request #${made.number}` : `${id}: branch ${name} is at the planned commit and has no pull request: opened pull request #${made.number}`);
  return { opened: true };
}

/**
 * Asks GitHub to make the pull request: { number } or { number: null, said }. This is the one write of the run that is ever repeated, and only when the first answer does not say
 * whether the pull request was made (a 5xx, or a connection that failed): the run waits, looks for the pull request of the branch with the marker in every state, uses it when it is
 * there and asks once more only when it is not. A 4xx is an answer that says that it was not made, and is not repeated.
 */
async function createPull({ reads, writes, repo, defaultBranch, name, entry, body, sleep, filter }) {
  const ask1 = () => ask(writes, 'POST', `/repos/${repo}/pulls`, { body: { title: titleOf(entry.commit), body, head: name, base: defaultBranch, maintainer_can_modify: false }, ok: [201, ...REFUSALS], limit: 1 << 20 });
  const read = (answer) => {
    if (answer.status !== 201) return { number: null, said: answerOf(answer.bytes.toString('utf8')) };
    let number;
    try {
      number = own(jsonOf(answer, `/repos/${repo}/pulls`), 'number');
    } catch {
      number = null;
    }
    return isId(number) ? { number } : { number: null, said: 'the answer is not a pull request' };
  };
  let answer;
  try {
    answer = await ask1();
  } catch (first) {
    if (!(first instanceof Failed) || !first.outcomeUnknown) return { number: null, said: answerOf(first.message) };
    await sleep(RECOVER_WAIT_MS);
    let there = [];
    try {
      const owner = repo.split('/')[0];
      there = (await readRevertPulls(reads, `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${name}`)}&per_page=100`, filter)).filter((pull) => pull.commit === entry.commit).sort((a, b) => a.number - b.number);
    } catch (lookup) {
      return { number: null, said: answerOf(`${first.message}, and the look for the pull request that GitHub may have made all the same failed too: ${lookup.message}`) };
    }
    if (there.length > 0) return { number: there[0].number };
    try {
      answer = await ask1();
    } catch (second) {
      return { number: null, said: answerOf(second.message) };
    }
  }
  return read(answer);
}

/**
 * Runs the program for a command. Returns { code, stdout, stderr } like the other programs of the kit. The options are { command, repo, dryRun, githubToken, writeToken, eventName,
 * outputFile, api, cwd, fetch, sleep, timeout, write, gitEnv, bodyLimit }: `fetch` is the one of Node, `timeout` the milliseconds for one request, `sleep` waits for some milliseconds (before a
 * read is asked again and before the look for a pull request), `write` is called with every line as it is printed, `gitEnv` is the environment that the push starts from and
 * `bodyLimit` the most characters of a body (60,000: a test makes it small, because no history that a checkout can hold has a path that long); the tests replace them. Both tokens are taken out of `process.env` first, so that nothing the program starts has them but the push.
 */
export async function runRevert(options) {
  const lines = [];
  let secrets = [];
  let given;
  const say = (line) => {
    const text = `${hide(line, secrets)}\n`;
    lines.push(text);
    try {
      given?.write(text);
    } catch {
      // a line that cannot be written is still in `stdout`
    }
  };
  try {
    given = readOptions(options);
    secrets = [given.githubToken, given.writeToken, ...(typeof given.writeToken === 'string' ? [Buffer.from(`x-access-token:${given.writeToken}`).toString('base64')] : [])];
    const done = await execute(given, say);
    return { code: done.code, stdout: lines.join(''), stderr: '' };
  } catch (error) {
    let reason;
    if (error instanceof CannotRun || error instanceof Failed) reason = said(error.message, 300);
    else reason = 'the run could not be completed';
    return { code: 2, stdout: lines.join(''), stderr: `${hide(`revert: cannot run: ${reason}`, secrets)}\n` };
  }
}

/** The command line, without the process around it. Returns { code, stdout, stderr }. `options` replaces what a test must: `cwd`, `fetch`, `sleep`, `timeout`, `write`, `gitEnv` and `bodyLimit`. */
export async function runCli(argv, env, options = {}) {
  const opts = parseArgs(argv);
  if (opts === null) return { code: 2, stdout: '', stderr: USAGE };
  let variables;
  let extra;
  try {
    const read = (name) => {
      const value = own(env, name);
      return typeof value === 'string' ? value : undefined;
    };
    variables = { githubToken: read('GITHUB_TOKEN'), writeToken: read('RECORD_KEEPER_TOKEN'), eventName: read('GITHUB_EVENT_NAME'), outputFile: read('GITHUB_OUTPUT'), api: read('GITHUB_API_URL') || DEFAULT_API };
    extra = Object.fromEntries(['cwd', 'fetch', 'sleep', 'timeout', 'write', 'gitEnv', 'bodyLimit'].map((name) => [name, own(options, name)]).filter(([, value]) => value !== undefined));
  } catch {
    return { code: 2, stdout: '', stderr: `revert: cannot run: ${UNREADABLE_OPTIONS}\n` };
  }
  // No process that this one starts has a token but the push, and that one has the header made from it.
  delete process.env.RECORD_KEEPER_TOKEN;
  delete process.env.GITHUB_TOKEN;
  return runRevert({ ...extra, command: opts.command, repo: opts.repo, dryRun: opts.dryRun, ...variables });
}

// Runs only when this file is the program, also when it is reached through a symbolic link.
function isMain() {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const { code, stdout, stderr } = await runCli(process.argv.slice(2), process.env, { write: (line) => process.stdout.write(line) });
  process.stderr.write(stderr);
  process.exitCode = code;
}
