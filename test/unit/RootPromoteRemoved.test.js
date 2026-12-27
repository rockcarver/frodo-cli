import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import { describe, expect, test } from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The root `frodo promote` is removed (frodo-cli#1263). It never ran a
 * promotion of Advanced Identity Cloud: it compared two local directories of a
 * frodo export and ran the ordinary import and delete for the files that
 * differed. The platform's promotion is `frodo config promote`, which stays,
 * with the old spelling `frodo config-manager promote`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0056-the-configuration-command-group.md,
 * the root promote is retired, and
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0048-a-major-release-may-change-commands-a-minor-or-patch-release-does-not-break-them.md,
 * a major release may remove a command). A removed command leaves nothing
 * behind: its name is unknown to the parser, and MIGRATION.md tells the reader
 * what to use.
 *
 * The parts that run the built CLI use a host that nothing listens on: an
 * unknown command fails while the command line is parsed, before the command
 * looks for a connection profile or opens a connection. The control is
 * `frodo conn test`, which gets past the parser and stops at the missing
 * connection profile, which proves that the assertions tell a parse error from
 * a later failure.
 */

const HOST = 'https://openam-matrix.example.com/am';

const CONFIG_PROMOTE_VERBS = [
  'dry-run',
  'lock',
  'lock-status',
  'report',
  'rollback',
  'run',
  'status',
  'unlock',
];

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

describe('the root promote is removed (#1263)', () => {
  test('the command tree has no root promote, and keeps the eight config promote commands', async () => {
    const names = (await loadLeafCommands()).map(fullName);

    expect(names.filter((name) => /^frodo promote( |$)/.test(name))).toEqual(
      []
    );
    expect(
      names.filter((name) => name.startsWith('frodo config promote ')).sort()
    ).toEqual(CONFIG_PROMOTE_VERBS.map((v) => `frodo config promote ${v}`));
  });

  test('the root help does not list promote, and still lists config', () => {
    const { status, stdout } = run(['-h']);

    expect(status).toBe(0);
    expect(stdout).not.toMatch(/^\s+promote\s/m);
    expect(stdout).toMatch(/^\s+config\s/m);
  });

  test.each([
    ['without options', ['promote']],
    [
      'with the options it had',
      ['promote', '-M', 'master', '-e', 'export', HOST],
    ],
  ])(
    'frodo promote %s is rejected as an unknown command, exit code 1',
    (_, args) => {
      const { status, stderr, all } = run(args);

      expect(status).toBe(1);
      // the refusal names no typed word, the group that does not know it
      expect(stderr).toContain("error: unknown command for 'frodo'.");
      // the parser stopped the command: it never tried to log in
      expect(all).not.toMatch(/Error getting tokens/);
      expect(all).not.toMatch(/No connection profile found/);
    }
  );

  test('control: conn test gets past the parser', () => {
    const { status, all } = run(['conn', 'test', HOST]);

    expect(status).toBe(1);
    expect(all).not.toMatch(/unknown command/);
    expect(all).toMatch(/No connection profile found matching/);
  });

  test.each([
    ['config', 'promote'],
    ['config-manager', 'promote'],
  ])('%s %s -h still shows the page of config promote', (group, verb) => {
    const { status, stdout } = run([group, verb, '-h']);

    expect(status).toBe(0);
    expect(stdout).toContain('Usage: frodo config promote [options] [command]');
  });

  test('the source of the removed command and its ops module are gone', () => {
    for (const file of [
      'src/cli/promote/promote.ts',
      'src/ops/PromoteOps.ts',
    ]) {
      expect(fs.existsSync(new URL(`../../${file}`, import.meta.url))).toBe(
        false
      );
    }
  });

  describe('MIGRATION.md', () => {
    const migration = fs.readFileSync(
      new URL('../../MIGRATION.md', import.meta.url),
      'utf8'
    );
    const [upgrading5] = migration.split('## Upgrading to 4.x');
    const start = upgrading5.indexOf('**`frodo promote` is removed**');
    const entry = upgrading5.slice(start).split('\n**`')[0];

    test('the 5.x section says that frodo promote is removed, not deprecated', () => {
      expect(start).toBeGreaterThan(-1);
      expect(upgrading5).not.toContain('`frodo promote` is deprecated');
      expect(entry).toContain("error: unknown command for 'frodo'.");
    });

    test('the entry quotes the message and the exit code that the real CLI gives', () => {
      const { status, stderr } = run(['promote']);
      const message = stderr.split('\n')[0];

      expect(entry.replace(/\s+/g, ' ')).toContain(
        `\`${message}\` and exit code ${status}`
      );
    });

    test('the table names the spellings of the current commands, every verb of config promote among them', () => {
      const row = (what) =>
        entry.split('\n').find((line) => line.startsWith(`| ${what}`)) ?? '';
      const promoteRow = row('Run the promotion of the platform');
      const bringRow = row('Bring a tenant to a tree of files');
      const removeRow = row('Delete what was removed from a tree');

      expect(promoteRow).toMatch(
        /\|\s+`frodo config promote run <connection>`/
      );
      // `run` is in the command that opens the row, the other seven follow it
      for (const verb of CONFIG_PROMOTE_VERBS.filter((v) => v !== 'run')) {
        expect(promoteRow).toContain(`\`${verb}\``);
      }
      expect(bringRow).toMatch(
        /`frodo config import -A -D <master> <connection>`/
      );
      expect(bringRow).toContain('the `frodo config push` commands');
      // the per-type delete commands of `frodo config` are removed too: the
      // delete command of the group of the type is what replaces them
      expect(removeRow).toMatch(/\|\s+the delete command of the type's group/);
      // the example names one object (`-i`): `-a` would delete every journey,
      // not what left the tree
      expect(removeRow).toContain('`frodo journey delete -i <id>`');
      expect(removeRow).not.toContain('delete -a');
      // the old spellings are named only as still working
      for (const line of [promoteRow, bringRow, removeRow]) {
        expect(line).not.toMatch(/\|\s+`frodo config-manager/);
      }
      expect(promoteRow).toContain('still work and print a notice');
    });

    test('the entry keeps the two gaps that have no replacement yet', () => {
      expect(entry).toContain('`frodo config promote`');
      expect(entry).toMatch(
        /There is no replacement yet for the automatic delete of the files that\s+disappeared from the tree, and for the report of the differences/
      );
    });
  });
});
