import cp from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';

/**
 * What a user sees of a new release, run as a person runs it: on a real
 * terminal, and through pipes.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const LAUNCHER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/launch.cjs'
);
const NOTICE = "run 'frodo --release-notes'";
const HIGHLIGHTS = 'What is new in frodo';
const COMMAND = ['settings', 'update-check', 'describe'];
const TIMEOUT = 180000;

suite('release notes', () => {
  let home;

  beforeAll(() => ensureFrodoArtifact());
  beforeEach(() => {
    home = createShellTestHome();
  });
  afterEach(() => removeShellTestHome(home));

  const state = () => path.join(home, '.frodo', 'ReleaseNotes.json');
  const counts = () => JSON.parse(fs.readFileSync(state(), 'utf8')).shown;
  const environment = (env) => ({
    FRODO_TEST: '',
    FRODO_CONFIG_PATH: '',
    FRODO_NO_RELEASE_NOTES: '',
    FRODO_NO_UPDATE_CHECK: '1',
    CI: '',
    ...env,
  });

  /** `frodo <args>` on a terminal. */
  const terminal = (args, env = {}) => {
    const result = runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: environment(env),
      binary: process.execPath,
      args: [LAUNCHER, ...args],
      actions: [
        { type: 'wait_exit', timeoutMs: 60000 },
        { type: 'capture', label: 'all' },
      ],
    });
    return { code: result.exitCode, output: JSON.stringify(result) };
  };

  /** `frodo <args>` through pipes. */
  const piped = (args, env = {}) =>
    cp.spawnSync(process.execPath, [LAUNCHER, ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, ...environment(env) },
    });

  test(
    'the first five commands carry the notice, the sixth does not',
    () => {
      const runs = Array.from({ length: 6 }, () => terminal(COMMAND));
      expect(runs.map((run) => run.code)).toEqual([0, 0, 0, 0, 0, 0]);
      expect(runs.map((run) => run.output.includes(NOTICE))).toEqual([
        true,
        true,
        true,
        true,
        true,
        false,
      ]);
    },
    TIMEOUT
  );

  test(
    'the first five -v runs show the highlights, and count on their own',
    () => {
      terminal(COMMAND);
      const runs = Array.from({ length: 6 }, () => terminal(['-v']));
      expect(runs.map((run) => run.output.includes(HIGHLIGHTS))).toEqual([
        true,
        true,
        true,
        true,
        true,
        false,
      ]);
      expect(runs[5].code).toBe(0);
      expect(Object.values(counts())).toEqual([{ versionRuns: 5, notices: 1 }]);
    },
    TIMEOUT
  );

  test(
    'another text counts on its own, and a corrupt file breaks nothing',
    () => {
      fs.mkdirSync(path.dirname(state()), { recursive: true });
      fs.writeFileSync(
        state(),
        JSON.stringify({
          shown: { 'final:other': { versionRuns: 5, notices: 5 } },
        })
      );
      expect(terminal(COMMAND).output).toContain(NOTICE);
      // what another install counted is kept
      expect(counts()['final:other']).toEqual({ versionRuns: 5, notices: 5 });
      fs.writeFileSync(state(), '{not json');
      const run = terminal(COMMAND);
      expect(run.code).toBe(0);
      expect(run.output).toContain(NOTICE);
      expect(Object.values(counts())).toEqual([{ versionRuns: 0, notices: 1 }]);
    },
    TIMEOUT
  );

  test(
    'a state file that cannot be written means no notice, and the command runs',
    () => {
      fs.mkdirSync(state(), { recursive: true });
      const run = terminal(COMMAND);
      expect(run.code).toBe(0);
      expect(run.output).not.toContain(NOTICE);
    },
    TIMEOUT
  );

  test.each([
    ['in CI', { CI: 'true' }],
    ['with FRODO_NO_RELEASE_NOTES', { FRODO_NO_RELEASE_NOTES: '1' }],
  ])(
    'nothing is volunteered %s',
    (_name, env) => {
      expect(terminal(COMMAND, env).output).not.toContain(NOTICE);
      expect(terminal(['-v'], env).output).not.toContain(HIGHLIGHTS);
      expect(fs.existsSync(state())).toBe(false);
    },
    TIMEOUT
  );

  test(
    'through pipes -v and a command are as before, and --release-notes prints',
    () => {
      const version = piped(['-v']);
      expect(version.status).toBe(0);
      expect(version.stdout).not.toContain(HIGHLIGHTS);
      expect(version.stdout.trimEnd().split('\n').pop()).toMatch(/^node: /);
      expect(piped(COMMAND).stderr).not.toContain(NOTICE);

      const notes = piped(['--release-notes']);
      expect(notes.status).toBe(0);
      expect(notes.stdout).toContain(HIGHLIGHTS);
      expect(notes.stdout).toContain('docs/UPGRADING-5.md');
      const { version: running } = JSON.parse(
        fs.readFileSync('package.json', 'utf8')
      );
      expect(notes.stdout.trimEnd().split('\n').pop()).toBe(
        `Release notes: https://github.com/rockcarver/frodo-cli/releases/tag/v${running}`
      );
      expect(piped(['-v', '--release-notes']).stdout).toContain(HIGHLIGHTS);
      // a command beside it is not silently left out
      const both = piped(['--release-notes', ...COMMAND]);
      expect(both.status).toBe(1);
      expect(both.stdout).toBe('');
      expect(both.stderr).toContain("cannot be combined with 'settings'");
      expect(fs.existsSync(state())).toBe(false);
    },
    TIMEOUT
  );
});
