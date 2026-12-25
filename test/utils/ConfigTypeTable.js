import cp from 'child_process';
import { createHash, generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from './FakeAmLog.js';
import { startFakeAm } from './StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The runner of a table of scenarios for one configuration type: each scenario is one run of one `frodo config pull|push` command
 * as the real CLI of this checkout, against a fake tenant (`test/utils/FakeAm.mjs`, in a separate process) through the real library.
 * What a run did is pinned as a snapshot in two parts: the exit code, the requests that reached the tenant (login left out; method,
 * path with its query, and a hash of the body of a write), the bodies of the writes, and the files below the working directory; and,
 * apart, what the command printed, on the standard output and on the standard error. The first part is the proof that a move of a
 * type onto the library's file-set functions changes nothing that the tenant or the tree can see: a row of it that changes in a
 * commit is a change of behaviour, and the commit says why. The second part moves where the library says a thing in its own words.
 *
 * A scenario is `{ id, args: ['pull' | 'push', '<type word>', ...arguments], ... }` and may also say: `deploy: 'forgeops'` (a ForgeOps
 * login with a user and a password, and the root realm among the realms of the tenant), `deploy: 'classic'` (a Classic login with a
 * user and a password), `world` (what the tenant holds, as the table
 * of the type understands it), `fake` (more options of the fake tenant), `files` (files put in the working directory before the run),
 * `dirs` (folders put there), `links` (a link made in the working directory to a file or a folder of `outside`), `innerLinks` (a link made
 * in the working directory to a file or a folder of the working directory itself), `outside` (files next
 * to the working directory, whose content after the run is in the snapshot), `chmod` (the mode of a file or a folder of the scenario; the superuser is not stopped by a mode, so a scenario with it is left out when the tests run as the superuser), `env`
 * (more environment variables), `unordered` (the requests are sorted: a command that sends requests together, as a pull that reads the
 * nodes of a journey, does not send them in one order; without it the snapshot holds the requests in the order in which they arrived),
 * `inOrder` (a regular expression, written as text: the requests of `requests` that match it are listed once more, in the order in which
 * they arrived, as `inOrder`, when two or more match: this is how a table that sorts the requests still pins the order of the ones that a
 * command sends one after the other), `whicheverFirst` (texts of which the command prints the one whose answer arrived first, as the ids
 * of several nodes that the tenant does not have: each is written as `<whichever answered first>` in what the command printed, so that
 * the snapshot does not depend on the order of the answers; a text that is not one of them still shows), `color` (the command
 * colours its messages as in a terminal, so that the snapshot holds the control sequences that tell an error from a warning from
 * plain text; without it `NO_COLOR` is set and the levels of messages read alike;
 * the `NO_COLOR` and `FORCE_COLOR` that the test itself runs with never reach the command), `never` (patterns of requests that must not
 * be among the requests, whatever the snapshot says), `exit` (the exit code that the run must have, whatever the snapshot says: a
 * rule that a decision binds) and `focus`, for a command that runs many steps of which a table pins one
 * (`pull all`, `pull all-static`, `push all-static`): `focus: { step, requests, files, words }` keeps, in what a run did, only the
 * requests that match `requests`, the files below the working directory whose path matches `files` (and the folders and the files that
 * stayed as they were), and the blocks of printed lines that match `words` (a block is a line and the indented lines below it); all are
 * regular expressions, written as text. The exit code, which is the one of every step, is replaced by whether the step named by `step` is
 * among the steps that the summary lists as failed (`step failed`, otherwise `step ran`). `uuids: true` writes every UUID of the requests,
 * the bodies, the files and the printed lines as `<uuid-N>`, numbered in the order of first appearance (a command that makes new ids makes
 * the same snapshot on every run). `skip: true` leaves a scenario out, for a row that needs a disk that the machine does not have.
 *
 * No tenant, no secret, no master key, no terminal; the values that look like secrets are made up. A temporary HOME and working
 * directory keep it away from real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */

const TIMEOUT = 120000;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

/**
 * A value with the characters that change how a text reads (a text direction control, a line separator, a paragraph separator)
 * written as `\uXXXX`, in the names and the texts of an object or a list, so that a snapshot shows them and no viewer of a
 * file hides them. With `controls` a raw control character (below U+0020 but a tab and a line end, DEL, and U+0080 to U+009F: the
 * escape that starts a colour among them) is written as `<U+XXXX>`: no terminal that shows the snapshot obeys it, and it differs from
 * the `\uXXXX` that a command writes when it makes a name printable, so that a snapshot tells a name that was written out from one that
 * was not.
 * @param {unknown} value what a snapshot is to hold
 * @param {boolean} [controls] true to write out the raw control characters too
 * @returns {unknown} the same, with those characters written out
 */
function visible(value, controls = false) {
  if (typeof value === 'string') {
    const shown = value.replace(
      /[\u202a-\u202e\u2066-\u2069\u2028\u2029]/gu,
      (character) =>
        `\\u${character.codePointAt(0).toString(16).padStart(4, '0')}`
    );
    return controls
      ? shown.replace(
          /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu,
          (character) =>
            `<U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`
        )
      : shown;
  }
  if (Array.isArray(value))
    return value.map((member) => visible(member, controls));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [
        visible(key, controls),
        visible(member, controls),
      ])
    );
  }
  return value;
}

/** Every file under a folder, relative to it, with its content. */
function treeOf(root) {
  const result = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) result[path.relative(root, full)] = '<link>';
      else if (entry.isDirectory()) walk(full);
      else {
        try {
          result[path.relative(root, full)] = fs.readFileSync(full, 'utf8');
        } catch {
          // a file whose mode a scenario took away
          result[path.relative(root, full)] = '<unreadable>';
        }
      }
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(result).sort());
}

/** Every folder under a folder that has nothing in it, relative to it. */
function emptyFoldersOf(root) {
  const result = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    if (entries.length === 0 && current !== root) {
      result.push(path.relative(root, current));
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
    }
  };
  walk(root);
  return result.sort();
}

/**
 * Registers the table of one type as a Jest suite.
 * @param {string} title the title of the suite
 * @param {object[]} scenarios the scenarios (see the head of this file)
 * @param {(scenario: object, forgeops: boolean) => object} fakeOf the options of the fake tenant for a scenario: what the type holds (`scenario.world` or the default of the type), with the realms of the deployment; the scenario's own `fake` is added after them
 * @param {{ controls?: boolean, neverShown?: string[] }} [options] `controls`: the snapshot writes a raw control character out as `<U+XXXX>` (see `visible`); a table whose snapshot holds such a character already leaves it out. `neverShown`: texts that no run may have in a file that it wrote or in a line that it printed
 */
export function defineTypeTable(title, scenarios, fakeOf, options = {}) {
  const suite = process.platform === 'win32' ? describe.skip : describe;
  suite(title, () => {
    let home;
    let work;
    let fakeAm;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-table-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-table-work-'));
    });

    /** Gives the owner back the right to list, write and remove what a scenario made read-only. */
    const unlock = (folder) => {
      if (!fs.existsSync(folder)) return;
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isSymbolicLink()) continue;
        fs.chmodSync(full, entry.isDirectory() ? 0o755 : 0o644);
        if (entry.isDirectory()) unlock(full);
      }
    };

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      unlock(work);
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Runs one scenario and answers what it did, in a form that does not depend on the machine. */
    async function run(scenario) {
      const record = path.join(home, 'requests.jsonl');
      const forgeops = scenario.deploy === 'forgeops';
      const classic = scenario.deploy === 'classic';
      fakeAm = await startFakeAm({
        journey: forgeops || classic ? 'password' : 'service-account',
        ...(forgeops ? { logApiKeys: [] } : {}),
        recordPath: record,
        ...fakeOf(scenario, forgeops),
        ...(scenario.fake ?? {}),
      });
      for (const [file, text] of Object.entries(scenario.files ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        fs.writeFileSync(path.join(work, file), text);
      }
      for (const dir of scenario.dirs ?? []) {
        fs.mkdirSync(path.join(work, dir), { recursive: true });
      }
      for (const [file, text] of Object.entries(scenario.outside ?? {})) {
        fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
        fs.writeFileSync(path.join(home, file), text);
      }
      for (const [link, target] of Object.entries(scenario.links ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
        fs.symlinkSync(path.join(home, target), path.join(work, link));
      }
      for (const [link, target] of Object.entries(scenario.innerLinks ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
        fs.symlinkSync(path.join(work, target), path.join(work, link));
      }
      for (const [file, mode] of Object.entries(scenario.chmod ?? {})) {
        fs.chmodSync(path.join(work, file), mode);
      }
      const before = treeOf(work);
      const foldersBefore = emptyFoldersOf(work);
      const host = `http://127.0.0.1:${fakeAm.port}/am`;
      const args = [
        'config',
        scenario.args[0],
        scenario.args[1],
        host,
        ...(forgeops
          ? ['-m', 'forgeops']
          : classic
            ? ['-m', 'classic']
            : ['--type', 'cloud']),
        ...scenario.args.slice(2),
      ];
      // whether the command colours its messages is the scenario's to say, never the environment of the test: Node warns when both
      // `NO_COLOR` and `FORCE_COLOR` are set, so only one of them reaches the command
      const environment = {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        FRODO_REALM: '',
        FRODO_TEST: '1',
        FRODO_NO_CACHE: 'true',
        FRODO_NO_PROMPT: '1',
        FRODO_NO_UPDATE_CHECK: '1',
        ...(forgeops || classic
          ? { FRODO_USERNAME: 'admin', FRODO_PASSWORD: 'secret' }
          : {}),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: serviceAccountJwk,
        NODE_OPTIONS: '',
        ...scenario.env,
      };
      delete environment.NO_COLOR;
      delete environment.FORCE_COLOR;
      if (scenario.color) environment.FORCE_COLOR = '1';
      else environment.NO_COLOR = '1';
      const result = await new Promise((resolve, reject) => {
        const child = cp.spawn(binaryPath, args, {
          cwd: work,
          env: environment,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += chunk));
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
      });
      const focus = scenario.focus;
      const focused = (key, text) =>
        !focus?.[key] || new RegExp(focus[key], 'u').test(text);
      // a command that makes new ids: the ids of one run are numbered as they first appear
      const numbers = new Map();
      const numbered = (text) =>
        scenario.uuids
          ? text.replace(UUID, (id) => {
              if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
              return `<uuid-${numbers.get(id)}>`;
            })
          : text;
      const sent = readRequests(record)
        .filter(({ url }) => !LOGIN.test(url))
        .map(({ method, url, body }) => {
          const sentTo = numbered(decodeURIComponent(url));
          const text = body && numbered(body);
          return {
            line: `${method} ${sentTo.replace(/^.*\/(json|openidm)\//, '/$1/')}${
              text
                ? ` #${createHash('sha256').update(text).digest('hex').slice(0, 10)}`
                : ''
            }`,
            body: text ? JSON.parse(text) : undefined,
          };
        });
      const arrived = sent.map(({ line }) => line);
      if (scenario.unordered) sent.sort((a, b) => a.line.localeCompare(b.line));
      const after = treeOf(work);
      const emptyFolders = emptyFoldersOf(work).filter(
        (folder) => !foldersBefore.includes(folder) && focused('files', folder)
      );
      // what the run wrote or changed, not what the scenario put there
      const files = Object.fromEntries(
        Object.entries(after)
          .filter(
            ([file, text]) => before[file] !== text && focused('files', file)
          )
          .map(([file, text]) => [file, numbered(text)])
      );
      const scrub = (text) =>
        numbered(text)
          .split(fs.realpathSync(work))
          .join('<work>')
          .split(work)
          .join('<work>')
          .split(String(fakeAm.port))
          .join('<port>')
          .split(fs.realpathSync(os.tmpdir()))
          .join('<tmp>')
          .split(os.tmpdir())
          .join('<tmp>');
      const anyOfThem = (text) =>
        (scenario.whicheverFirst ?? []).reduce(
          (result, one) => result.split(one).join('<whichever answered first>'),
          text
        );
      const lines = (text) => {
        const kept = anyOfThem(scrub(text))
          .split('\n')
          .filter(
            (line) =>
              // a coloured line is judged without its colour
              !/^$|ExperimentalWarning|trace-warnings|^Connected to|^Running frodo|^Logging in|^Warning:.*API version/.test(
                line.replace(/\u001b\[[0-9;]*m/g, '')
              )
          );
        if (!focus?.words) return kept.join('\n');
        // a block is a line that starts at the left and the lines below it that are indented
        const blocks = [];
        for (const line of kept) {
          if (/^\s/.test(line) && blocks.length)
            blocks[blocks.length - 1].push(line);
          else blocks.push([line]);
        }
        return blocks
          .filter(
            (block) =>
              !/^\d+ of \d+ steps? failed:/.test(block[0]) &&
              new RegExp(focus.words, 'iu').test(block.join('\n'))
          )
          .flat()
          .join('\n');
      };
      const shown = sent.filter(({ line }) => focused('requests', line));
      const inOrder = scenario.inOrder
        ? arrived.filter(
            (line) =>
              focused('requests', line) &&
              new RegExp(scenario.inOrder, 'u').test(line)
          )
        : [];
      return {
        code: focus?.step
          ? `${focus.step} ${new RegExp(`^  - ${focus.step}$`, 'm').test(result.stderr) ? 'failed' : 'ran'}`
          : result.code,
        requests: shown.map(({ line }) => line),
        // the order in which the requests that `inOrder` names arrived: there is none to tell with fewer than two
        ...(inOrder.length > 1 ? { inOrder } : {}),
        bodies: shown
          .filter(({ body }) => body !== undefined)
          .map(({ line, body }) => ({ [line]: body })),
        files,
        emptyFolders,
        untouched: Object.keys(before).filter(
          (file) => after[file] === before[file] && focused('files', file)
        ),
        // what a run left of the files that a scenario put next to the working directory
        ...(scenario.outside
          ? {
              outside: Object.fromEntries(
                Object.keys(scenario.outside).map((file) => [
                  file,
                  fs.existsSync(path.join(home, file))
                    ? fs.readFileSync(path.join(home, file), 'utf8')
                    : '<removed>',
                ])
              ),
            }
          : {}),
        stdout: lines(result.stdout),
        stderr: lines(result.stderr),
      };
    }

    it('has one scenario per title', () => {
      const titles = scenarios.map(({ id }) => id);
      expect(new Set(titles).size).toBe(titles.length);
    });

    const check = async (_title, scenario) => {
      const done = await run(scenario);
      expect(
        visible(
          {
            code: done.code,
            requests: done.requests,
            ...(done.inOrder ? { inOrder: done.inOrder } : {}),
            bodies: done.bodies,
            written: done.files,
            emptyFolders: done.emptyFolders,
            untouched: done.untouched,
            ...(done.outside ? { outside: done.outside } : {}),
          },
          options.controls
        )
      ).toMatchSnapshot('what the tenant and the tree saw');
      expect(
        visible({ stdout: done.stdout, stderr: done.stderr }, options.controls)
      ).toMatchSnapshot('what the command printed');
      // what the snapshot cannot be bent to say: the exit code of a rule that a decision binds
      if (scenario.exit !== undefined) {
        expect(done.code).toBe(scenario.exit);
      }
      // what the snapshot cannot be bent to say: a request that is never sent
      for (const pattern of scenario.never ?? []) {
        expect(
          done.requests.filter((line) => new RegExp(pattern).test(line))
        ).toEqual([]);
      }
      // nor a text that is never in what a run wrote or printed (a value that a command holds and must not show)
      const shown = JSON.stringify([done.files, done.stdout, done.stderr]);
      expect(
        (options.neverShown ?? []).filter((text) => shown.includes(text))
      ).toEqual([]);
    };
    // the superuser is not stopped by a file or a folder whose mode a scenario took away: those scenarios are left out for it
    const superuser =
      typeof process.getuid === 'function' && process.getuid() === 0;
    const rows = scenarios.map((scenario) => [scenario.id, scenario]);
    const takesMode = ([, scenario]) =>
      Object.keys(scenario.chmod ?? {}).length > 0;
    const skipped = rows.filter(([, scenario]) => scenario.skip);
    const owned = rows.filter((row) => !row[1].skip && takesMode(row));
    const others = rows.filter((row) => !row[1].skip && !takesMode(row));
    if (skipped.length) it.skip.each(skipped)('%s', check, TIMEOUT);
    if (others.length) it.each(others)('%s', check, TIMEOUT);
    if (owned.length)
      (superuser ? it.skip : it).each(owned)('%s', check, TIMEOUT);
  });
}
