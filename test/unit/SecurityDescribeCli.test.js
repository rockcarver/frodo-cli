import cp from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { runShellScenario } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo security describe -i <finding>` through the REAL CLI of this checkout (dist/launch.cjs), against the fake
 * tenant of test/utils/FakeAm.mjs, which serves the authentication settings of a realm (the source of the
 * `authn.*` checks). What it pins is the document that a person reads, once as a pipe and once on a terminal of 80
 * columns: the heading and the blank line under it, the rows in their order, the evidence as a list (its keys are
 * longer than a label can be), the mitigation and the guides, and the widths. The texts of the library are not
 * pinned here (they change with the library), the layout is.
 *
 * No tenant and no secrets: a temporary HOME keeps the run away from real profiles. Skipped on Windows.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

const SETTINGS = {
  accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
};

suite('frodo security describe, through the CLI against a fake tenant', () => {
  let fakeAm;
  let home;
  let env;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-security-describe-'));
    fakeAm = await startFakeAm({
      recordPath: path.join(home, 'requests.jsonl'),
      journey: 'password',
      realms: ['alpha'],
      authnSettings: { alpha: SETTINGS },
    });
    env = {
      HOME: home,
      USERPROFILE: home,
      FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
      FRODO_NO_CACHE: 'true',
      FRODO_NO_PROMPT: '1',
      FRODO_NO_UPDATE_CHECK: '1',
      NO_COLOR: '1',
      FRODO_HOST: '',
      FRODO_REALM: '',
      FRODO_USERNAME: '',
      FRODO_PASSWORD: '',
      FRODO_SA_ID: '',
      FRODO_SA_JWK: '',
      FRODO_CREDENTIAL: '',
    };
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;
  const login = () => [host(), 'alpha', 'someone', 'secret', '-m', 'classic'];

  const run = (args) =>
    cp.spawnSync(process.execPath, [launch, ...args], {
      cwd: home,
      input: '',
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });

  /** The id that the library gives the finding of the lockout check in the realm of the fake. */
  const findingId = () => {
    const scanned = run([
      'security',
      'scan',
      ...login(),
      '--checks',
      'authn.lockout-disabled',
      '--json',
    ]);
    return JSON.parse(scanned.stdout).findings[0].id;
  };

  /** The rows of a document: `[label, value lines]`, a line with an empty label continuing the row above. */
  const rowsOf = (lines) => {
    const rows = [];
    for (const line of lines) {
      const bar = line.indexOf('│');
      if (bar < 0) continue;
      const label = line.slice(0, bar).trim();
      if (label === '' && rows.length > 0)
        rows[rows.length - 1][1].push(line.slice(bar + 1));
      else rows.push([label, [line.slice(bar + 1)]]);
    }
    return rows;
  };

  const EVIDENCE = [
    '  accountlockout.loginFailureLockoutMode',
    '    false',
    '  accountlockout.loginFailureCount',
    '    5',
  ];

  test(
    'prints the description as one document, not wrapped when stdout is a pipe, with the notices on stderr and none of its rows',
    () => {
      const id = findingId();
      const result = run(['security', 'describe', '-i', id, ...login()]);
      expect(result.status).toBe(0);
      // stderr holds the notices (the experimental feature, the deployment type), never a row of the document
      expect(result.stderr).toContain(
        "Experimental feature in use: 'frodo security describe'. This feature may change without notice."
      );
      expect(result.stderr).not.toMatch(/Check|Evidence|Mitigation|│/);
      const lines = result.stdout.trimEnd().split('\n');
      // the heading, a blank line, the rows of the block in their order
      expect(lines[0]).toMatch(new RegExp(`^${id}: .+`));
      expect(lines[1]).toBe('');
      expect(rowsOf(lines.slice(2, 9)).map(([label]) => label)).toEqual([
        'Check',
        'Family',
        'Risk',
        'Definition',
        'Subject',
        'Severity',
        'Impact',
      ]);
      expect(rowsOf(lines.slice(2, 4))).toEqual([
        ['Check', ['authn.lockout-disabled']],
        ['Family', ['Authentication (ATH)']],
      ]);
      // the evidence keys are too long to be labels: a line of their own, the value below, none of them cut
      const at = lines.indexOf('Evidence');
      expect(lines.slice(at - 1, at + 1 + EVIDENCE.length)).toEqual([
        '',
        'Evidence',
        ...EVIDENCE,
      ]);
      // the rest of the document: the sections, each after a blank line, in this order
      const titles = lines.filter(
        (line, index) => index > 2 && lines[index - 1] === '' && line !== ''
      );
      expect(titles).toEqual(['Evidence', 'Mitigation', 'Guides']);
      // not a terminal: no row is wrapped, so each of the rows Severity and Impact is one line
      for (const label of ['Severity', 'Impact'])
        expect(rowsOf(lines).find(([name]) => name === label)[1]).toHaveLength(
          1
        );
    },
    TIMEOUT
  );

  test(
    'prints the same description as JSON, byte for byte the object of the library, when asked',
    () => {
      const id = findingId();
      const result = run([
        'security',
        'describe',
        '-i',
        id,
        ...login(),
        '--json',
      ]);
      expect(result.status).toBe(0);
      const description = JSON.parse(result.stdout);
      expect(description.id).toBe(id);
      expect(description.evidence).toEqual({
        'accountlockout.loginFailureLockoutMode': false,
        'accountlockout.loginFailureCount': 5,
      });
      expect(result.stdout).toBe(JSON.stringify(description, null, 2) + '\n');
    },
    TIMEOUT
  );

  (hasPty ? test : test.skip)(
    'wraps the rows at the width of a terminal of 80 columns and keeps every word, URL and key whole',
    () => {
      const id = findingId();
      const piped = run(['security', 'describe', '-i', id, ...login()]);
      const scenario = runShellScenario({
        homeDir: home,
        // the driver gives the terminal 40 rows and 120 columns just after it forked: wait until it has, then take 80
        // columns with `stty`, so that the CLI starts on a terminal of 80 and the driver cannot undo it
        binary: '/bin/sh',
        args: [
          '-c',
          'n=0; while [ "$(stty size)" != "40 120" ] && [ $n -lt 100 ]; do sleep 0.05; n=$((n+1)); done; stty cols 80; exec "$0" "$@"',
          process.execPath,
          launch,
          'security',
          'describe',
          '-i',
          id,
          ...login(),
        ],
        env,
        actions: [{ type: 'wait_exit', timeoutMs: 90000 }],
      });
      expect(scenario.exitCode).toBe(0);
      const lines = scenario.plainOutput
        .split(/\r?\n/)
        .map((line) => line.trimEnd());
      const start = lines.findIndex((line) => line.startsWith(`${id}: `));
      expect(start).toBeGreaterThanOrEqual(0);
      const document = lines.slice(start);
      expect(document[1]).toBe('');
      // a line holds at most 79 columns, except a word that cannot be broken (the URL of a guide, the path of a route)
      for (const line of document)
        if (line.includes(' ') && line.trim().split(/\s+/).length > 2)
          expect([line, [...line].length <= 79]).toEqual([line, true]);
      // the rows wrapped: Impact needs more than one line at 80 columns, not in a pipe
      const wrapped = rowsOf(document).find(([label]) => label === 'Impact')[1];
      expect(wrapped.length).toBeGreaterThan(1);
      // the evidence is a list of whole keys
      const at = document.indexOf('Evidence');
      expect(document.slice(at + 1, at + 1 + EVIDENCE.length)).toEqual(
        EVIDENCE
      );
      // nothing is lost: the words of the document are those of the pipe, in the same order
      const words = (text) => text.replace(/[│\s]+/g, ' ').trim();
      expect(words(document.join('\n'))).toBe(words(piped.stdout.trimEnd()));
    },
    TIMEOUT
  );

  test(
    'reads only what the finding needs: the settings of its realm, not every source of every check',
    () => {
      const id = findingId();
      const recorded = path.join(home, 'requests.jsonl');
      fs.writeFileSync(recorded, '');
      const result = run(['security', 'describe', '-i', id, ...login()]);
      expect(result.status).toBe(0);
      const asked = fs
        .readFileSync(recorded, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => new URL(JSON.parse(line).url, host()).pathname);
      // beside the login, one read: the authentication settings of the realm
      const reads = asked.filter((url) => url.includes('/realm-config/'));
      expect(reads).toEqual([
        '/am/json/realms/root/realms/alpha/realm-config/authentication',
      ]);
      expect(asked.filter((url) => url.startsWith('/openidm/'))).toEqual([]);
    },
    TIMEOUT
  );
});
