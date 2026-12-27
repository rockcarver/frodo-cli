import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, test } from '@jest/globals';
import {
  fullName,
  loadCommandTree,
  loadLeafCommands,
} from '../utils/CommandExamples.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { REMOVED_DELETE_COMMANDS } from '../utils/ConfigDeleteReplacements.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The per-type `frodo config delete` commands are removed: `frodo config` has no
 * `delete` verb, and every type that had one is deleted by the delete command of
 * its own group. The commands existed in prereleases of 5.0.0 only, so
 * MIGRATION.md has one entry that lists the replacement of each
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md,
 * a major release may remove a command). A removed command leaves nothing
 * behind: its name is unknown to the parser.
 *
 * The parts that run the built CLI use a host that nothing listens on: an
 * unknown command fails while the command line is parsed, before the command
 * looks for a connection profile or opens a connection. The control is
 * `frodo conn test`, which gets past the parser and stops at the missing
 * connection profile, which proves that the assertions tell a parse error from
 * a later failure.
 */

const HOST = 'https://openam-matrix.example.com/am';
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** Runs `frodo <args>` in an empty home and returns what it printed and its exit code. */
function run(args) {
  ensureFrodoArtifact();
  const homeDir = createShellTestHome();
  try {
    const result = cp.spawnSync(binaryPath, args, {
      cwd: homeDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: homeDir,
        USERPROFILE: homeDir,
        FRODO_TEST: '1',
        NO_COLOR: '1',
        FRODO_NO_CACHE: 'true',
        FRODO_CONNECTION_PROFILES_PATH: '',
        NODE_OPTIONS: '',
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      all: `${result.stdout}${result.stderr}`,
    };
  } finally {
    removeShellTestHome(homeDir);
  }
}

describe('the table of the removed commands', () => {
  test('has one row for each of the 23 commands that the group had, each named once', () => {
    const removed = REMOVED_DELETE_COMMANDS.map((row) => row.removed);

    expect(removed).toHaveLength(23);
    expect(new Set(removed).size).toBe(23);
    // the spellings that a removed command answered to are named once too
    const spellings = REMOVED_DELETE_COMMANDS.flatMap((row) => [
      row.removed,
      ...row.aliases,
    ]);
    expect(new Set(spellings).size).toBe(spellings.length);
  });

  test('names a command of the tree for every replacement, and no replacement is below `frodo config`', async () => {
    const names = new Set((await loadLeafCommands()).map(fullName));

    for (const row of REMOVED_DELETE_COMMANDS) {
      expect(row.instead.length).toBeGreaterThan(0);
      for (const words of row.instead) {
        expect([row.removed, names.has(`frodo ${words.join(' ')}`)]).toEqual([
          row.removed,
          true,
        ]);
        expect(words[0]).not.toBe('config');
      }
    }
  });

  test('gives a delete command that has the options of a delete command: -d, -y, -a and --allow-failures', async () => {
    const leaves = new Map(
      (await loadLeafCommands()).map((leaf) => [fullName(leaf), leaf])
    );

    for (const row of REMOVED_DELETE_COMMANDS) {
      for (const words of row.instead) {
        const command = leaves.get(`frodo ${words.join(' ')}`);
        const flags = command.options.map((option) => option.flags);
        expect([
          words.join(' '),
          flags.some((flag) => /^-d, --dry-run\b/.test(flag)),
          flags.some((flag) => /^-y, --yes\b/.test(flag)),
          flags.some((flag) => /^-a, --all\b/.test(flag)),
          command.options.some((option) => option.long === '--allow-failures'),
        ]).toEqual([words.join(' '), true, true, true, true]);
      }
    }
  });

  test('every replacement command is a row of the guard coverage test, or has a command test of its own', () => {
    const source = fs.readFileSync(
      path.join(ROOT, 'test/unit/RegularDeleteGuardCoverage.test.js'),
      'utf8'
    );
    const commands = new Set(
      REMOVED_DELETE_COMMANDS.flatMap((row) =>
        row.instead.map((words) => words.join(' '))
      )
    );

    expect(commands.size).toBe(22);
    for (const command of commands) {
      expect([
        command,
        source.includes(`'frodo ${command}': {`) ||
          source.includes(`'${command}': '`),
      ]).toEqual([command, true]);
    }
  });
});

describe('frodo config delete is the delete of the whole configuration and nothing below it', () => {
  test('the command tree has one config delete command, no per-type one below it, and keeps the verbs that work on a tree of files', async () => {
    const names = (await loadLeafCommands()).map(fullName);
    const { groups } = await loadCommandTree();
    const config = groups.find((group) => group.name() === 'config');

    expect(names.filter((name) => /^frodo config delete( |$)/.test(name))).toEqual(
      ['frodo config delete']
    );
    expect(config.commands.map((command) => command.name()).sort()).toEqual(
      [
        'delete',
        'export',
        'import',
        'migrate',
        'preset',
        'promote',
        'pull',
        'push',
        'reset',
      ]
    );
    // the old group word reaches no delete either
    expect(
      names.filter((name) => /^frodo config-manager delete( |$)/.test(name))
    ).toEqual([]);
  });

  test('the help of config does not list delete (the command is hidden until the baseline of platform defaults exists), and still lists the other verbs', () => {
    const { status, stdout } = run(['config', '-h']);

    expect(status).toBe(0);
    expect(stdout).not.toMatch(/^\s+delete\s/m);
    for (const verb of [
      'export',
      'import',
      'migrate',
      'promote',
      'pull',
      'push',
      'reset',
    ]) {
      expect(stdout).toMatch(new RegExp(`^\\s+${verb}\\s`, 'm'));
    }
    expect(stdout).not.toMatch(/pull, push, delete/);
  });

  test.each(
    REMOVED_DELETE_COMMANDS.flatMap((row) => [row.removed, ...row.aliases]).map(
      (word) => [word]
    )
  )(
    'frodo config delete %s fails before the login because --all is missing, exit code 1',
    (word) => {
      const { status, stderr, all } = run(['config', 'delete', word, HOST]);

      expect(status).toBe(1);
      expect(stderr).toContain(
        "error: one of '--all' is required to choose what to delete"
      );
      // the parser stopped the command: it never tried to log in
      expect(all).not.toMatch(/Error getting tokens/);
      expect(all).not.toMatch(/No connection profile found/);
    }
  );

  test.each(
    REMOVED_DELETE_COMMANDS.flatMap((row) =>
      [row.removed, ...row.aliases].map((word) => [word, row.instead])
    )
  )(
    'frodo config delete --all %s is refused as a host before the login, and names the command that replaces it',
    (word, instead) => {
      const { status, stderr, all } = run(['config', 'delete', '--all', word]);

      expect(status).toBe(1);
      expect(stderr).toContain(`'${word}' is the name of a removed command`);
      for (const words of instead) {
        expect(stderr).toContain(`frodo ${words.join(' ')}`);
      }
      expect(all).not.toMatch(/Error getting tokens/);
      expect(all).not.toMatch(/No connection profile found/);
    }
  );

  test('frodo config-manager delete reaches the same command, after the notice of the old group word', () => {
    const { status, stderr } = run(['config-manager', 'delete', 'journeys', HOST]);

    expect(status).toBe(1);
    expect(stderr).toContain(
      "error: one of '--all' is required to choose what to delete"
    );
  });

  test('control: conn test gets past the parser', () => {
    const { status, all } = run(['conn', 'test', HOST]);

    expect(status).toBe(1);
    expect(all).not.toMatch(/unknown command/);
    expect(all).toMatch(/No connection profile found matching/);
  });
});

describe('MIGRATION.md', () => {
  const migration = fs.readFileSync(path.join(ROOT, 'MIGRATION.md'), 'utf8');
  const [upgrading5] = migration.split('## Upgrading to 4.x');
  const start = upgrading5.indexOf(
    '**The per-type `frodo config delete` commands are removed'
  );
  // the entry ends where the next bold paragraph begins
  const entry = upgrading5.slice(start + 2).split('\n**')[0];
  const rows = entry.split('\n').filter((line) => line.startsWith('| `frodo'));

  test('has the entry in the 5.x section, and says that the commands existed in prereleases only', () => {
    expect(start).toBeGreaterThan(-1);
    expect(entry).toContain('existed in prereleases of 5.0.0 only');
    expect(entry).toContain('no stable release has them');
  });

  test('quotes the message and the exit code that the real CLI gives', () => {
    const { status, stderr } = run(['config', 'delete', 'journeys', HOST]);
    // the line `Experimental feature in use` comes first, then the error
    const message = stderr.split('\n').find((line) => line.startsWith('error:'));

    expect(message).toBe(
      "error: one of '--all' is required to choose what to delete"
    );
    expect(entry.replace(/\s+/g, ' ')).toContain(
      `\`${message}\` and exit code ${status}`
    );
  });

  test('has a row for each removed command, with the commands that replace it', () => {
    expect(rows).toHaveLength(23);
    for (const row of REMOVED_DELETE_COMMANDS) {
      const line = rows.find((candidate) =>
        candidate.startsWith(`| \`frodo config delete ${row.removed}\` `)
      );
      expect([row.removed, line !== undefined]).toEqual([row.removed, true]);
      for (const words of row.instead) {
        expect([row.removed, line]).toEqual([
          row.removed,
          expect.stringContaining(`\`frodo ${words.join(' ')}`),
        ]);
      }
    }
  });

  test('has no entry that names a new `config-manager delete` command, and no alias row for one', () => {
    expect(migration).not.toMatch(/New command: `frodo config-manager delete/);
    expect(migration).not.toMatch(
      /^\| `frodo config-manager delete (?!test`)[a-z-]+` +\|/m
    );
    // the one command of 4.x that stays in the table of the renamed commands
    expect(migration).toContain(
      '| `frodo config-manager delete test` | `frodo conn test` |'
    );
  });
});

describe('the live text', () => {
  /**
   * Files that may name a removed command: this test and its table, the recordings that were
   * made with a removed command (the header of the e2e test files and the
   * entries of the identity check that keep the recorded command line), the
   * sealed decision records and the changelog. MIGRATION.md is read above.
   */
  const ALLOWED = [
    'test/unit/ConfigDeleteRemoved.test.js',
    'test/utils/ConfigDeleteReplacements.js',
    'test/unit/E2eRecordingIdentityExceptions.js',
    'MIGRATION.md',
    'CHANGELOG.md',
  ];
  const SKIPPED_DIRECTORIES = new Set([
    '.git',
    'node_modules',
    'dist',
    'dist-sea',
    'mocks',
    'exports',
    'decisions',
  ]);
  // `frodo config delete --all` is the command that exists now: a removed command is the
  // name followed by the word of a type
  const WORDS = REMOVED_DELETE_COMMANDS.flatMap((row) => [
    row.removed,
    ...row.aliases,
  ]).join('|');
  // The typed spelling (`config delete journeys`), the spelling as an array of
  // arguments (`['config', 'delete', 'journeys']`, also over several lines and
  // with double quotes or backticks) and the name of a removed file or folder.
  const QUOTE = '[\'"`]';
  const TYPED = `config(?:-manager)?[ \\t]+delete[ \\t]+(?:${WORDS})\\b`;
  const ARRAY = `${QUOTE}config(?:-manager)?${QUOTE}\\s*,\\s*${QUOTE}delete${QUOTE}\\s*,\\s*${QUOTE}(?:${WORDS})${QUOTE}`;
  const PATTERN = new RegExp(`${TYPED}|${ARRAY}|config-manager-delete`, 'g');

  /**
   * The lines that start a removed spelling in a text. The whole text is
   * scanned, not line by line, so that an array of arguments over several
   * lines is found too; the line of its first word is reported.
   * @param {string} text the text of a file
   * @returns {{ index: number, text: string }[]} the line (from 0) and its text
   */
  function offendingLines(text) {
    const lines = text.split('\n');
    const found = new Map();
    for (const match of text.matchAll(PATTERN)) {
      const index = text.slice(0, match.index).split('\n').length - 1;
      found.set(index, lines[index]);
    }
    return [...found].map(([index, line]) => ({ index, text: line }));
  }

  function* walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) {
          yield* walk(path.join(directory, entry.name));
        }
      } else if (/\.(ts|js|mjs|cjs|md|json|snap|yml|yaml)$/.test(entry.name)) {
        yield path.join(directory, entry.name);
      }
    }
  }

  test('names no removed command in the source, the tests, the docs and the README', () => {
    const offenders = [];
    for (const top of ['src', 'test', 'docs', '.github', 'tools']) {
      for (const file of walk(path.join(ROOT, top))) {
        const relative = path.relative(ROOT, file).split(path.sep).join('/');
        if (ALLOWED.includes(relative)) continue;
        // the headers of the e2e tests record the command that was typed when the recording was made
        if (/^test\/e2e\/[^/]+\.e2e\.test\.js$/.test(relative)) continue;
        for (const { index, text } of offendingLines(
          fs.readFileSync(file, 'utf8')
        )) {
          offenders.push(`${relative}:${index + 1}: ${text.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test('the e2e tests name a removed command only in the header that says how the recording was made', () => {
    const offenders = [];
    for (const file of fs.readdirSync(path.join(ROOT, 'test/e2e'))) {
      if (!file.endsWith('.e2e.test.js')) continue;
      const text = fs.readFileSync(path.join(ROOT, 'test/e2e', file), 'utf8');
      const headerEnd = text
        .split('\n')
        .findIndex((line) => line.trim() === '*/');
      for (const { index, text: line } of offendingLines(text)) {
        if (!(headerEnd >= 0 && index < headerEnd)) {
          offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test('the source of the removed commands is gone', () => {
    expect(
      fs.existsSync(path.join(ROOT, 'src/cli/config-manager/config-manager-delete'))
    ).toBe(false);
  });
});
