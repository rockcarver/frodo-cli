import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Command } from 'commander';
import pkg from '../../../package.json' with { type: 'json' };
import highlightsByRelease from '../../help/ReleaseHighlights.json' with { type: 'json' };
import { getConfigPath } from '../Config.js';
import { printMessage } from '../terminal/Console.js';
import { isTruthyOptInValue } from './EnvFlags.js';

/**
 * Telling a user what a new release brought: `frodo --release-notes`, the
 * highlights under `frodo -v`, and a short notice on the first commands after
 * an update. The text is written by hand, one list per release, in
 * `src/help/ReleaseHighlights.json`, a headline, then new features first. It is bundled, so
 * the npm package, the binaries and Homebrew all have it.
 */

/** How many `-v` runs, and how many other commands, speak after an update. */
export const RELEASE_NOTES_RUNS = 5;

/**
 * The version whose highlights frodo shows: `package.json`'s own, unless
 * `FRODO_TEST_RELEASE_VERSION` says otherwise. That override exists only for
 * `test/unit/ReleaseNotes.pty.test.js`, which runs the real built binary and
 * needs a version it chooses — never whatever a CI build's automatic bump
 * happens to carry that day. No real install has a reason to set it, and it
 * is not a documented option.
 */
function shownVersion(): string {
  return process.env.FRODO_TEST_RELEASE_VERSION || pkg.version;
}

export const RELEASE_NOTES_STATE_FILE = 'ReleaseNotes.json';

const REPOSITORY = 'https://github.com/rockcarver/frodo-cli';
const DOCS = `${REPOSITORY}/blob/main`;

/** How many texts the state file remembers. */
const TEXTS_KEPT = 20;

type Counter = 'versionRuns' | 'notices';

/**
 * The counts of each text that was shown (see `textKey`). One entry per text,
 * so that two installs that share a home folder, or a downgrade, do not start
 * each other again.
 */
type ReleaseNotesState = Record<string, Record<Counter, number>>;

/** The highlights of a version: a prerelease has those of its release. */
export function releaseHighlights(version: string = shownVersion()): string[] {
  const release = version.split('-')[0];
  return (highlightsByRelease as Record<string, string[]>)[release] ?? [];
}

/** The highlights as printed, with where to read the rest. */
export function formatReleaseNotes(version: string = shownVersion()): string {
  const lines = releaseHighlights(version);
  return [
    lines.length
      ? `What is new in frodo ${version.split('-')[0]}:`
      : `There are no highlights for frodo ${version}.`,
    // a line without a label is the headline of the release
    ...lines.map((line) =>
      /^(New|Breaking): /.test(line) ? `  - ${line}` : `  ${line}`
    ),
    `All changes:   ${DOCS}/CHANGELOG.md`,
    `Upgrading:     ${DOCS}/docs/UPGRADING-5.md`,
    // the tags of the releases are `v<version>`
    `Release notes: ${REPOSITORY}/releases/tag/v${version}`,
  ].join('\n');
}

/**
 * Whether frodo may speak about a release without being asked: only to a
 * person at a terminal, never in CI, and not when FRODO_NO_RELEASE_NOTES says
 * so.
 */
function mayVolunteer(): boolean {
  return (
    !!process.stdin.isTTY &&
    !!process.stdout.isTTY &&
    !!process.stderr.isTTY &&
    ['', '0', 'false'].includes((process.env.CI ?? '').toLowerCase()) &&
    !isTruthyOptInValue(process.env.FRODO_NO_RELEASE_NOTES)
  );
}

/**
 * What the counts belong to: the text, and whether a final release or a
 * prerelease shows it. A new prerelease with the same text stays quiet, a
 * changed text is shown again, and so is the final release.
 */
function textKey(version: string, lines: string[]): string {
  const kind = version.includes('-') ? 'prerelease' : 'final';
  const hash = createHash('sha256').update(lines.join('\n')).digest('hex');
  return `${kind}:${hash.slice(0, 16)}`;
}

function readState(file: string): ReleaseNotesState {
  const count = (value: unknown) =>
    Number.isSafeInteger(value) && (value as number) > 0
      ? (value as number)
      : 0;
  try {
    const { shown } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(
      Object.entries(shown as ReleaseNotesState).map(([key, runs]) => [
        key,
        {
          versionRuns: count(runs?.versionRuns),
          notices: count(runs?.notices),
        },
      ])
    );
  } catch {
    // no file, or one that cannot be read: start again
    return {};
  }
}

/**
 * Counts one showing of the text of this version and says whether it is one of
 * the first. The answer is yes only when the count was written, so that a home folder that
 * cannot be written to never makes frodo repeat itself for ever. Two runs at
 * the same moment may count as one. Never throws.
 */
export function countRun(
  counter: Counter,
  version: string = shownVersion(),
  lines: string[] = releaseHighlights(version)
): boolean {
  let temporary: string | undefined;
  try {
    const folder = getConfigPath();
    const file = path.join(folder, RELEASE_NOTES_STATE_FILE);
    const shown = readState(file);
    const key = textKey(version, lines);
    const runs = shown[key] ?? { versionRuns: 0, notices: 0 };
    if (runs[counter] >= RELEASE_NOTES_RUNS) return false;
    runs[counter] += 1;
    shown[key] = runs;
    const kept = Object.fromEntries(Object.entries(shown).slice(-TEXTS_KEPT));
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    // written beside the file and renamed over it: never half a file
    temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ shown: kept }), {
      mode: 0o600,
      flag: 'wx',
    });
    fs.renameSync(temporary, file);
    return true;
  } catch {
    try {
      if (temporary) fs.rmSync(temporary, { force: true });
    } catch {
      // nothing to do: this must never break a command
    }
    return false;
  }
}

/** The root options of a command line: those before the first command. */
function rootOptions(argv: string[]): string[] {
  const args = argv.slice(2);
  const command = args.findIndex((arg) => !arg.startsWith('-'));
  return command < 0 ? args : args.slice(0, command);
}

/**
 * Whether the command line asks for the release notes and nothing that
 * commander answers itself (the version, the help).
 */
export function asksForReleaseNotes(argv: string[] = process.argv): boolean {
  const options = rootOptions(argv);
  return (
    options.includes('--release-notes') &&
    !options.some((option) => /^(-v|--version|-h|--help.*)$/.test(option))
  );
}

/**
 * Prints the release notes that were asked for. `--release-notes` runs nothing
 * else, so a command or another argument beside it is refused rather than
 * silently left out.
 */
export function printReleaseNotes(argv: string[] = process.argv): void {
  const other = argv
    .slice(2)
    .find((arg) => !['--release-notes', '--no-prompt'].includes(arg));
  if (other !== undefined) {
    printMessage(
      `error: --release-notes cannot be combined with '${other}': run 'frodo --release-notes' on its own.`,
      'error'
    );
    process.exitCode = 1;
    return;
  }
  printMessage(formatReleaseNotes(), 'data');
}

/** Whether this command serves a program and not a person. */
function servesAProgram(command: Command): boolean {
  const mcpServer =
    command.name() === 'start' &&
    command.parent?.name() === 'server' &&
    command.parent.parent?.name() === 'mcp';
  return (
    mcpServer ||
    command.getOptionValue('json') === true ||
    command.getOptionValue('scriptFriendly') === true
  );
}

/**
 * Adds `--release-notes`, the highlights under `-v` and the notice of the
 * first commands to the root command.
 */
export function registerReleaseNotes(program: Command): void {
  program.option('--release-notes', 'Show what is new in this release.');

  // commander prints the version and ends the process; this is called between
  // the two, and also before it ends for a usage error, which stays as it is
  program.exitOverride((error) => {
    if (error.code !== 'commander.version') return;
    const asked = rootOptions(process.argv).includes('--release-notes');
    if (
      asked ||
      (mayVolunteer() && releaseHighlights().length && countRun('versionRuns'))
    ) {
      printMessage(`\n${formatReleaseNotes()}`, 'data');
    }
  });

  program.hook('preAction', (_program, actionCommand) => {
    if (
      mayVolunteer() &&
      !servesAProgram(actionCommand) &&
      releaseHighlights().length &&
      countRun('notices')
    ) {
      printMessage(
        `New in frodo v${shownVersion()}: run 'frodo --release-notes' to see what changed and what may break.`,
        'info'
      );
    }
  });
}
