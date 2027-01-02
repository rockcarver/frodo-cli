// Record Keeper, the re-run: when an owner has reviewed a pull request, asks GitHub to run the check of that pull request again (docs/rerun.md).
//
// One file, no dependencies. A review does not start the check `Records integrity`, which runs when a pull request is opened, pushed to, edited or
// reopened. The workflow `Records re-run` starts this program for the commit that a review was given on, and the program asks for the latest run of
// the check for each open pull request of that commit to be run again, so that it reads the reviews as they are now. It reads GitHub and writes
// one thing: the request for the re-run. It never checks out, installs or runs anything that a pull request holds.
//
//   node rerun.mjs --repo <owner/name> --head-sha <40 hexadecimal digits>
//
// The token is read from GITHUB_TOKEN and the address of the API from GITHUB_API_URL (default https://api.github.com). The working directory is a
// checkout of the default branch: the owners are read from its settings file. Every step is printed. Exit status: 0 when the re-run was asked for or
// there was nothing to do, 2 when a request or a read failed or the call is wrong.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETTINGS_PATH, Unreadable, parseSettings, printable, readReviews } from './record-keeper.mjs';

const DEFAULT_API = 'https://api.github.com';
const MAX_PAGES = 20;
const TIMEOUT_MS = 30_000;
const POLL_MS = 10_000;
const WAIT_MS = 120_000;
// How many times a read is made in all (the first time and the times it is asked again), and how long the program waits before the next time: 1000 milliseconds times the attempt that has just failed.
const ATTEMPTS = 3;
// A connection that the server closed, or that the network dropped, while the program was computing, and that the program then used again: the write on it
// fails with a reset or, when nothing answers any more, with ETIMEDOUT (the code of a socket, as in `write ETIMEDOUT`; the abort after TIMEOUT_MS has no cause, so no such code).
const RESET = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'ETIMEDOUT']);
// The longest wait that GitHub may ask for with `retry-after` (a 403 or a 429) that the program makes.
const MAX_WAIT_SECONDS = 60;
/** The workflow that is run again, by the name of its file, and the event of its runs for a pull request. */
export const WORKFLOW_FILE = 'records-integrity.yml';
export const WORKFLOW_EVENT = 'pull_request_target';
/** The states of a review that count: an approval, a request for changes, and a review that was dismissed. A comment does not. */
export const COUNTING_STATES = ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'];
const UTC_TIME = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/;
const HEAD_SHA = /^[0-9a-f]{40}$/;
const USAGE = 'Usage:\n  rerun.mjs --repo <owner/name> --head-sha <40 hexadecimal digits>\n';

/** Why the re-run could not be asked for: it is no answer of the records, it is a request that could not be made or a call that is wrong. */
export class CannotRun extends Error {}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value) => Number.isSafeInteger(value) && value > 0 && value < 1e15;
const isNumber = (value) => Number.isSafeInteger(value) && value >= 1 && value <= 999_999_999;

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The core: what to do. No request, no clock, no file.

/**
 * Whether to ask for a re-run for a pull request (docs/rerun.md): only when an owner has a review of it that counts, in the state APPROVED,
 * CHANGES_REQUESTED or DISMISSED. The owners are matched by the number of the account, as the check matches them, never by the login. `owners` are
 * { login, id } as the settings give them and `reviews` the reviews as `readReviews` of record-keeper.mjs returns them. Returns { rerun, owners }
 * with the owners that have such a review, in the order of the settings, each with the states of its reviews in alphabetical order.
 */
export function decide({ owners, reviews }) {
  const counting = [];
  for (const { login, id } of owners) {
    const states = [...new Set(reviews.filter((review) => review.user === id && COUNTING_STATES.includes(review.state)).map((review) => review.state))].sort();
    if (states.length > 0) counting.push({ login, id, states });
  }
  return { rerun: counting.length > 0, owners: counting };
}

/**
 * The run to run again: the newest run of the check for a pull request, among `runs` ({ id, event, head, created, pulls }). It is a run of the event
 * `pull_request_target` whose commit is `head`, the head of the pull request as it is now, and that does not belong to another pull request: GitHub
 * lists the pull request in a run, except for a pull request from a fork, where the list is empty. Of two runs the later one is newer (the
 * identifier when both began in the same second). Returns the run, or null.
 */
export function chooseRun(runs, { head, number }) {
  const later = (a, b) => (a.created === b.created ? a.id > b.id : a.created > b.created);
  let newest = null;
  for (const run of runs) {
    if (run.event !== WORKFLOW_EVENT || run.head !== head || !(run.pulls.length === 0 || run.pulls.includes(number))) continue;
    if (newest === null || later(run, newest)) newest = run;
  }
  return newest;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The runner: GitHub and the settings

function apiBase(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new CannotRun('API address: not an address');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const plain = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  if (!plain || url.username !== '' || url.password !== '' || /[?#]/.test(address)) {
    throw new CannotRun('API address: must be an https address without credentials, query or fragment');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

const notWhatItNeeds = (context, url) => new CannotRun(`the answer to ${printable(url.slice(context.base.length))} is not what the re-run needs`);

/**
 * How many milliseconds to wait before a GET is asked again after this answer, or null when it is not asked again. A status from 500 to 599 is asked
 * again after 1000 milliseconds times the number of the attempt that failed. A 403 or a 429 that carries `retry-after` (the secondary limit) is asked
 * again after that many seconds when it is a number above 0 and up to `MAX_WAIT_SECONDS`, unless `x-ratelimit-remaining` is 0: the primary limit is
 * used up, and a wait that is short enough to make would not help. Any other answer is not asked again. This is the rule of the updater.
 */
function waitBefore(response, attempt) {
  if (response.status >= 500 && response.status <= 599) return 1000 * attempt;
  if (response.status !== 403 && response.status !== 429) return null;
  if (response.headers.get('x-ratelimit-remaining') === '0') return null;
  const after = Number(response.headers.get('retry-after'));
  return Number.isFinite(after) && after > 0 && after <= MAX_WAIT_SECONDS ? after * 1000 : null;
}

/**
 * One request. A redirect is never followed, so the token cannot be sent to another place. A GET is asked again, at most `ATTEMPTS` times in all, when its
 * connection was reset or dropped (`RESET`), when GitHub answered it with a status from 500 to 599 or when GitHub asked it to wait (`waitBefore`); the wait before a new attempt
 * after a reset, a dropped connection or a 5xx is 1000 milliseconds times the number of the attempt that failed. A request that writes is made once, because it may have been
 * received, whatever the error that it ended with. The answer of a request that writes is not read: GitHub answers 201 with nothing in it that the program needs.
 */
async function request(context, method, url, { ok = [200] } = {}) {
  const where = printable(url.slice(context.base.length));
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await context.fetch(url, {
        method,
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${context.token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'record-keeper' },
        redirect: 'error',
        signal: AbortSignal.timeout(context.timeout),
      });
    } catch (error) {
      if (method === 'GET' && attempt < ATTEMPTS && RESET.has(error.cause?.code)) {
        await context.sleep(1000 * attempt);
        continue;
      }
      throw new CannotRun(`${method} ${where} failed: ${printable(error.cause?.message || error.cause?.code || error.message).slice(0, 200)}`);
    }
    if (!ok.includes(response.status)) {
      const wait = method === 'GET' && attempt < ATTEMPTS ? waitBefore(response, attempt) : null;
      if (wait !== null) {
        // The answer is not read: the connection is let go, and the program asks again.
        await response.body?.cancel();
        await context.sleep(wait);
        continue;
      }
      throw new CannotRun(`${method} ${where} answered ${response.status}`);
    }
    if (method !== 'GET') return { body: null, link: null };
    try {
      return { body: await response.json(), link: response.headers.get('link') };
    } catch {
      throw notWhatItNeeds(context, url);
    }
  }
}

/** The page after this one, or null: the `Link` header of GitHub, `rel="next"`, which must stay on the API. */
function nextPage(context, link, current, seen) {
  const next = [...(link ?? '').matchAll(/<([^>]*)>([^<]*)/g)].find(([, , parameters]) => /;\s*rel="([^"]*\s)?next(\s[^"]*)?"/.test(parameters));
  if (next === undefined) return null;
  let url;
  try {
    url = new URL(next[1], current).href;
  } catch {
    throw new CannotRun('the link to the next page is not the API');
  }
  if (!url.startsWith(`${context.base}/`) || seen.has(url)) throw new CannotRun('the link to the next page is not the API');
  return url;
}

/** Every page of a listing, as one list of what `take` picks out of each answer (a null from `take` is an answer that does not fit). */
async function readPages(context, first, noun, take) {
  const items = [];
  const seen = new Set();
  let url = first;
  let pages = 0;
  while (url !== null) {
    if (pages === MAX_PAGES) throw new CannotRun(`more than ${MAX_PAGES} pages of ${noun}`);
    pages += 1;
    seen.add(url);
    const { body, link } = await request(context, 'GET', url);
    const page = take(body);
    if (!Array.isArray(page)) throw notWhatItNeeds(context, url);
    items.push(...page);
    url = nextPage(context, link, url, seen);
  }
  return items;
}

/** The owners of the settings file of the working tree, as { login, id }. A repository without the file has none, as the kit reads it. */
function readOwners(cwd) {
  const file = path.join(cwd, SETTINGS_PATH);
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new CannotRun(`${SETTINGS_PATH} cannot be read (${error.code})`);
  }
  if (!stat.isFile()) throw new CannotRun(`${SETTINGS_PATH} is not a regular file`);
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    throw new CannotRun(`${SETTINGS_PATH} cannot be read (${error.code})`);
  }
  const { settings, problems } = parseSettings(bytes);
  if (problems.length > 0) {
    const [first] = problems;
    throw new CannotRun(`${SETTINGS_PATH} has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`} (the first is ${first.rule}${first.line === null ? '' : ` at line ${first.line}`}): the owners are not read from a file that is not right`);
  }
  return settings.owners;
}

/** The open pull requests that GitHub lists for a commit, as numbers in ascending order. */
async function readOpenPulls(context, sha) {
  const url = `${context.base}/repos/${context.repo}/commits/${sha}/pulls?per_page=100`;
  const found = await readPages(context, url, 'pull requests', (body) => body);
  const numbers = [];
  for (const item of found) {
    if (!isObject(item) || !isNumber(item.number) || typeof item.state !== 'string') throw notWhatItNeeds(context, url);
    if (item.state === 'open' && !numbers.includes(item.number)) numbers.push(item.number);
  }
  return numbers.sort((a, b) => a - b);
}

/** The pull request as it is now: its state and its head commit. */
async function readPull(context, number) {
  const url = `${context.base}/repos/${context.repo}/pulls/${number}`;
  const { body } = await request(context, 'GET', url);
  if (!isObject(body) || body.number !== number || typeof body.state !== 'string' || !isObject(body.head) || !HEAD_SHA.test(body.head.sha)) throw notWhatItNeeds(context, url);
  return { open: body.state === 'open', head: body.head.sha };
}

/** The reviews of a pull request, every page, as `readReviews` of record-keeper.mjs reads them. */
async function readPullReviews(context, number) {
  const url = `${context.base}/repos/${context.repo}/pulls/${number}/reviews?per_page=100`;
  const found = await readPages(context, url, 'reviews', (body) => body);
  try {
    return readReviews(Buffer.from(JSON.stringify(found)));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    throw new CannotRun(`the answer to ${printable(url.slice(context.base.length))} is not what the re-run needs (${printable(error.message)})`);
  }
}

/** A run as the core reads it, or null when the answer does not fit. */
function shapeRun(item) {
  const fits = isObject(item) && isId(item.id) && typeof item.status === 'string' && (item.conclusion === null || typeof item.conclusion === 'string')
    && typeof item.event === 'string' && typeof item.head_sha === 'string' && typeof item.created_at === 'string' && UTC_TIME.test(item.created_at)
    && Array.isArray(item.pull_requests) && item.pull_requests.every((pull) => isObject(pull) && isNumber(pull.number))
    && (item.run_attempt === undefined || isNumber(item.run_attempt));
  if (!fits) return null;
  return { id: item.id, status: item.status, conclusion: item.conclusion, event: item.event, head: item.head_sha, created: item.created_at, attempt: item.run_attempt ?? null, pulls: item.pull_requests.map((pull) => pull.number) };
}

/** The runs of the check for one commit, as the core reads them. */
async function readRuns(context, head) {
  const url = `${context.base}/repos/${context.repo}/actions/workflows/${WORKFLOW_FILE}/runs?event=${WORKFLOW_EVENT}&head_sha=${head}&per_page=100`;
  const found = await readPages(context, url, 'runs', (body) => (isObject(body) ? body.workflow_runs : null));
  return found.map((item) => {
    const run = shapeRun(item);
    if (run === null) throw notWhatItNeeds(context, url);
    return run;
  });
}

/** One run as it is now. */
async function readRun(context, id) {
  const url = `${context.base}/repos/${context.repo}/actions/runs/${id}`;
  const { body } = await request(context, 'GET', url);
  const run = shapeRun(body);
  if (run === null || run.id !== id) throw notWhatItNeeds(context, url);
  return run;
}

const word = (run) => `${run.status}${run.conclusion === null ? '' : `, ${run.conclusion}`}`;

/**
 * Asks for the re-run for the open pull requests of a commit. Returns { code, stdout, stderr } like the other programs of the kit. `fetch` is the one
 * of Node, `timeout` the milliseconds for one request, `sleep` waits for some milliseconds (while a run is polled, and before a read is asked again) and `now` is the clock; the tests replace them. `write` is
 * called with every line as it is printed, so that a job shows a wait as it happens; the lines are also in `stdout`.
 */
export async function rerun({ repo, headSha, token, api = DEFAULT_API, cwd = '.', fetch = globalThis.fetch, timeout = TIMEOUT_MS, now = Date.now, sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), write = () => {} }) {
  const lines = [];
  const say = (text) => {
    const line = `${new Date(now()).toISOString().replace(/\.\d+Z$/, 'Z')} ${text}\n`;
    lines.push(line);
    write(line);
  };
  const failures = [];
  try {
    if (typeof token !== 'string' || !/^\S+$/.test(token)) throw new CannotRun('no token');
    const parts = typeof repo === 'string' ? repo.split('/') : [];
    if (parts.length !== 2 || !parts.every((part) => /^[A-Za-z0-9._-]{1,100}$/.test(part) && part !== '.' && part !== '..')) {
      throw new CannotRun('repository: must be owner/name');
    }
    if (typeof headSha !== 'string' || !HEAD_SHA.test(headSha)) throw new CannotRun('head sha: must be 40 hexadecimal digits, in lower case');
    const context = { base: apiBase(api), repo, token, fetch, timeout, sleep };
    say(`re-run of the check for commit ${headSha} in ${repo}`);

    const owners = readOwners(cwd);
    if (owners === null) say(`${SETTINGS_PATH} is not in this checkout: no owners`);
    else say(`owners of the default branch: ${owners.length === 0 ? 'none' : owners.map(({ login, id }) => `${printable(login)} (${id})`).join(', ')}`);

    const numbers = await readOpenPulls(context, headSha);
    if (numbers.length === 0) say(`no open pull request for ${headSha}`);
    else say(`open pull requests for ${headSha}: ${numbers.join(', ')}`);

    for (const number of numbers) {
      const here = `pull request ${number}:`;
      try {
        const pull = await readPull(context, number);
        if (!pull.open) {
          say(`${here} not open any more: nothing to re-run`);
          continue;
        }
        say(`${here} head ${pull.head}${pull.head === headSha ? '' : ' (not the commit of the review: the pull request has moved on)'}`);
        const reviews = await readPullReviews(context, number);
        const decision = decide({ owners: owners ?? [], reviews });
        say(`${here} ${reviews.length} ${reviews.length === 1 ? 'review' : 'reviews'} read`);
        if (!decision.rerun) {
          say(`${here} no review by an owner: nothing to re-run`);
          continue;
        }
        for (const owner of decision.owners) say(`${here} review by an owner: ${printable(owner.login)} (${owner.id}) ${owner.states.join(', ')}`);

        const runs = await readRuns(context, pull.head);
        say(`${here} ${runs.length} ${runs.length === 1 ? 'run' : 'runs'} of ${WORKFLOW_FILE} for ${pull.head}: ${runs.map((run) => `${run.id} (${word(run)})`).join(', ') || 'none'}`);
        let run = chooseRun(runs, { head: pull.head, number });
        if (run === null) {
          say(`${here} no run of ${WORKFLOW_FILE} for this head: nothing to re-run`);
          continue;
        }
        say(`${here} newest run: ${run.id}, ${word(run)}${run.attempt === null ? '' : `, attempt ${run.attempt}`}`);
        for (let waited = 0; run.status !== 'completed'; waited += POLL_MS) {
          if (waited >= WAIT_MS) throw new CannotRun(`run ${run.id} did not complete within ${WAIT_MS / 1000} seconds (${run.status})`);
          say(`${here} run ${run.id} is ${run.status}: waiting ${POLL_MS / 1000} seconds (${waited / 1000} of ${WAIT_MS / 1000} used)`);
          await sleep(POLL_MS);
          run = await readRun(context, run.id);
        }
        await request(context, 'POST', `${context.base}/repos/${context.repo}/actions/runs/${run.id}/rerun`, { ok: [201] });
        say(`re-run of run ${run.id} for pull request ${number} requested`);
      } catch (error) {
        if (!(error instanceof CannotRun)) throw error;
        failures.push(`${here} ${error.message}`);
        say(`${here} failed: ${error.message}`);
      }
    }
  } catch (error) {
    if (!(error instanceof CannotRun)) throw error;
    failures.push(error.message);
  }
  const stderr = failures.length === 0 ? '' : `Re-run of the check could not be made: ${failures.join('; ')}\n`;
  return { code: failures.length === 0 ? 0 : 2, stdout: lines.join(''), stderr };
}

/** The command line, without the process around it. Returns { code, stdout, stderr }. */
export async function runCli(argv, env, options = {}) {
  const usage = { code: 2, stdout: '', stderr: USAGE };
  const given = new Map();
  for (let at = 0; at < argv.length; at += 2) {
    if (!['--repo', '--head-sha'].includes(argv[at]) || given.has(argv[at]) || at + 1 >= argv.length) return usage;
    given.set(argv[at], argv[at + 1]);
  }
  if (given.size !== 2) return usage;
  return rerun({ repo: given.get('--repo'), headSha: given.get('--head-sha'), token: env.GITHUB_TOKEN, api: env.GITHUB_API_URL || DEFAULT_API, ...options });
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
  const { code, stderr } = await runCli(process.argv.slice(2), process.env, { write: (line) => process.stdout.write(line) });
  process.stderr.write(stderr);
  process.exitCode = code;
}
