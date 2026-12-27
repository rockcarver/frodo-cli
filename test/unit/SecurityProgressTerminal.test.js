import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `security scan` over the realms of a fake tenant, the REAL CLI of this checkout: what a script sees when stdout
 * and stderr are pipes or files, and what a person sees at a terminal.
 *
 * - At a terminal the progress is on stderr: with stdout sent away the bar is still on the screen and names each
 *   realm, with stderr sent away nothing of it is.
 * - Without a terminal there is no bar and no screen control sequence: a file or a pipe holds what it always held.
 * - What stdout carries is the same with and without a terminal, and so is the exit code.
 * - With --verbose there are plain lines, `(n of N)`, and no bar.
 * - With --debug there is no bar, because it would erase the debug lines, and the debug lines are all there.
 *
 * The fake tenant serves the realms, their authentication settings, OAuth2 clients and journeys; the sources it does
 * not serve end unreadable, so the scan exits with 2. That does not matter here: the assertions are about bytes and
 * about the progress, not about findings.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = process.platform === 'win32' ? describe.skip : describe;
const ptySuite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);

const BAR = /[█░]/u;
const ESCAPE = '\u001b';

suite('security scan, at a terminal and without one', () => {
  let home;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = createShellTestHome();
    fakeAm = await startFakeAm({
      journey: 'password',
      realms: ['alpha', 'bravo', 'charlie'],
      authnSettings: { alpha: {}, bravo: {}, charlie: {} },
      oauth2Clients: ['client-one'],
      trees: ['Login'],
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const command = (extra = []) => [
    'security',
    'scan',
    ...extra,
    '-m',
    'classic',
    `http://127.0.0.1:${fakeAm.port}/am`,
  ];

  /** The command with stdout and stderr as pipes, which is what a script gets. */
  function piped(extra) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, command(extra), {
        cwd: home,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_TEST: '',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          FRODO_USERNAME: 'admin',
          FRODO_PASSWORD: 'secret',
          FRODO_REALM: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  test(
    'without a terminal: no bar, no screen control sequence, no line about the realms, and the report on stdout',
    async () => {
      const { code, stdout, stderr } = await piped();

      expect(code).toBe(2);
      expect(stdout).toContain('Security scan: /alpha');
      expect(stdout).toContain('Security scan: /charlie');
      for (const output of [stdout, stderr]) {
        expect(output).not.toMatch(BAR);
        expect(output).not.toContain(ESCAPE);
        expect(output).not.toMatch(/Scanning \/|\d of 3/);
      }
    },
    TIMEOUT
  );

  test(
    'with --verbose and without a terminal: a plain line for the start and the end of each realm, (n of N)',
    async () => {
      const { code, stderr } = await piped(['--verbose']);

      expect(code).toBe(2);
      for (const [index, realm] of ['alpha', 'bravo', 'charlie'].entries()) {
        expect(stderr).toContain(
          `Scanning security configuration in realm "/${realm}" (${index + 1} of 3)...\n`
        );
        expect(stderr).toContain(
          `Scanned realm "/${realm}" (${index + 1} of 3).\n`
        );
      }
      expect(stderr).not.toMatch(BAR);
      expect(stderr).not.toContain(ESCAPE);
    },
    TIMEOUT
  );

  ptySuite('at a terminal', () => {
    /** Runs the command in a shell on a terminal, with the redirections of `redirect`. */
    function run(redirect, extra = [], realm = '') {
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          FRODO_USERNAME: 'admin',
          FRODO_PASSWORD: 'secret',
          FRODO_HOST: '',
          FRODO_REALM: '',
          NO_COLOR: '',
        },
        binary: '/bin/sh',
        args: [
          '-c',
          `"$0" "$@" ${realm} ${redirect}`,
          binaryPath,
          ...command(extra),
        ],
        actions: [{ type: 'wait_exit', timeoutMs: 90000 }],
      });
    }

    test(
      'stderr at the terminal shows the bar with the realms done out of all and the realm being scanned',
      () => {
        const result = run('1>/dev/null');

        expect(result.exitCode).toBe(2);
        for (const [done, realm] of ['alpha', 'bravo', 'charlie'].entries()) {
          expect(result.plainOutput).toContain(`${done}/3 Scanning /${realm}`);
        }
        expect(result.plainOutput).toMatch(BAR);
        // the summary of the run comes after the bar was taken off the screen
        expect(result.plainOutput).toContain('Realms scanned: 3/3');
      },
      TIMEOUT
    );

    test(
      'one realm that is named gets a spinner that names it, and no count',
      () => {
        const result = run('1>/dev/null', [], 'alpha');

        expect(result.exitCode).toBe(2);
        expect(result.plainOutput).toMatch(/Scanning alpha/);
        expect(result.plainOutput).not.toMatch(BAR);
        expect(result.plainOutput).not.toMatch(/\d\/\d Scanning/);
      },
      TIMEOUT
    );

    test(
      'no bar goes to a file: with stderr in a file, the file holds what it always held and no bar',
      () => {
        const file = path.join(home, 'stderr.log');
        const result = run(`2>"${file}"`);

        const content = fs.readFileSync(file, 'utf8');
        expect(result.exitCode).toBe(2);
        expect(content).toContain('Realms scanned: 3/3');
        expect(content).not.toMatch(BAR);
        expect(content).not.toMatch(/Scanning \/|\d of 3|\d\/3 Scanning/);
        expect(content).not.toContain(ESCAPE);
        // the report is on the screen, and the progress is not
        expect(result.plainOutput).toContain('Security scan: /alpha');
        expect(result.plainOutput).not.toMatch(BAR);
        expect(result.plainOutput).not.toMatch(/\d\/3 Scanning/);
      },
      TIMEOUT
    );

    test(
      'the bar is on stderr: with stderr sent away, nothing of it is on the screen',
      () => {
        const result = run('2>/dev/null');

        expect(result.exitCode).toBe(2);
        expect(result.plainOutput).toContain('Security scan: /alpha');
        expect(result.plainOutput).not.toMatch(BAR);
        expect(result.plainOutput).not.toMatch(/\d\/3 Scanning|Realms scanned/);
      },
      TIMEOUT
    );

    test(
      'stdout in a file holds the same bytes, and the exit code is the same, as with stdout and stderr as pipes',
      async () => {
        const file = path.join(home, 'stdout.log');
        const result = run(`1>"${file}"`);
        const withoutTerminal = await piped();

        expect(result.exitCode).toBe(withoutTerminal.code);
        expect(result.plainOutput).toMatch(/\d\/3 Scanning/);
        const bytes = fs.readFileSync(file, 'utf8');
        expect(bytes).not.toBe('');
        expect(bytes).toBe(withoutTerminal.stdout);
        expect(bytes).not.toContain(ESCAPE);
        expect(bytes).not.toMatch(/Scanning \/|\d of 3/);
      },
      TIMEOUT
    );

    test(
      'with --debug there is no bar, so that no debug line is erased, and the debug lines are all there',
      () => {
        const result = run('1>/dev/null', ['--debug']);

        expect(result.exitCode).toBe(2);
        expect(result.plainOutput).not.toMatch(BAR);
        expect(result.plainOutput).not.toMatch(/\d+\/3 Scanning/);
        // a bar would have made indicators, which --debug says; the three realms' own debug lines are there
        expect(result.plainOutput).not.toContain('createProgressIndicator');
        expect(
          result.plainOutput.match(/getAuthenticationSettings: end/g)
        ).toHaveLength(3);
        // nothing is announced beyond what --debug alone printed before
        expect(result.plainOutput).not.toMatch(/Scanned realm|\d of 3/);
        expect(result.plainOutput).toContain('Realms scanned: 3/3');
      },
      TIMEOUT
    );

    test(
      'with --verbose there are plain lines for each realm, (n of N), and no bar',
      () => {
        const result = run('1>/dev/null', ['--verbose']);

        expect(result.exitCode).toBe(2);
        expect(result.plainOutput).toContain(
          'Scanning security configuration in realm "/alpha" (1 of 3)...'
        );
        expect(result.plainOutput).toContain(
          'Scanned realm "/alpha" (1 of 3).'
        );
        expect(result.plainOutput).toContain(
          'Scanned realm "/charlie" (3 of 3).'
        );
        expect(result.plainOutput).not.toMatch(BAR);
        expect(result.plainOutput).not.toMatch(/\d+\/3 Scanning/);
      },
      TIMEOUT
    );
  });
});
