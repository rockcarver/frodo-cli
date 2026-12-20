import cp from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const {
    binaryPath: seaBinaryPath,
    ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const driverPath = path.join(repoRoot, 'test', 'utils', 'shell_pty_driver.py');

function sleepSync(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function createShellTestHome() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-shell-'));
}

export function removeShellTestHome(homeDir) {
    fs.rmSync(homeDir, { recursive: true, force: true });
}

export function runShellScenario({
    actions,
    homeDir,
    env = {},
    args = ['shell'],
    // The program that args are given to. The test binary (the dev shim or the
    // SEA binary) unless a test has to start something else, such as
    // `node dist/launch.cjs` itself: the shim is a process of its own, and a
    // test of what a terminal's Ctrl+C does to the program must not have one
    // more process between the terminal and the program.
    binary = null,
    allowPrompting = false,
    // where the command runs; the repository's own root unless a test needs a
    // working directory it controls (the file system picker starts in it)
    cwd = repoRoot,
    // the size of the terminal, `{ cols, rows }`; a member left out is the
    // driver's own (120 columns, 40 rows)
    size = undefined,
}) {
    // The shell tests exercise the interactive shell of THIS checkout's build.
    // The SEA binary is the artifact customers run, so prefer it; build it on
    // demand if missing. The npm dist build stays as a fallback so the shell
    // tests remain runnable on a bare checkout without a Node >= 25.5.
    ensureFrodoArtifact();
    const scenarioHomeDir = homeDir ?? createShellTestHome();
    const scenario = {
        command: [binary ?? seaBinaryPath, ...args],
        cwd,
        homeDir: scenarioHomeDir,
        env: {
            ...env,
            // FRODO_TEST=1 disables interactive prompting (canPrompt()); the
            // shell scenarios pin it for determinism. Opt-in escape hatch for
            // tests that must exercise a real prompt (e.g. the bare-stub
            // sub-command picker) -- set allowPrompting to blank it. The
            // blank is load-bearing: the PTY driver merges the runner's
            // environment (jest sets FRODO_TEST=1) under the scenario env,
            // so an omitted key would LEAK the runner's value into the child.
            FRODO_TEST: allowPrompting ? '' : '1',
            FRODO_NO_CACHE: 'true',
            TERM: 'xterm-256color',
            // Blank only when the caller didn't supply a profiles path
            // (e.g. mock-tenant scenarios need the repo's Connections.json).
            ...(env.FRODO_CONNECTION_PROFILES_PATH
                ? {}
                : { FRODO_CONNECTION_PROFILES_PATH: '' }),
            // Clear Jest's NODE_OPTIONS so --experimental-vm-modules and
            // similar flags don't interfere with the shell's own loader setup.
            NODE_OPTIONS: '',
        },
        actions,
        size,
    };

    const stdout = cp.execFileSync('python3', [driverPath], {
        cwd: repoRoot,
        input: JSON.stringify(scenario),
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
    });

    return {
        ...JSON.parse(stdout),
        homeDir: scenarioHomeDir,
    };
}