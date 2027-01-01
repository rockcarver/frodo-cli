import cp from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Command } from 'commander';
import highlights from '../../src/help/ReleaseHighlights.json' with { type: 'json' };
import {
  asksForReleaseNotes,
  countRun,
  registerReleaseNotes,
} from '../../src/utils/settings/ReleaseNotes.ts';

const streams = [process.stdin, process.stdout, process.stderr];

const setTty = (stream, value) =>
  Object.defineProperty(stream, 'isTTY', { value, configurable: true });

describe('the notice of a new release', () => {
  let folder;
  let env;
  let ttys;

  beforeEach(() => {
    env = { ...process.env };
    ttys = streams.map((stream) =>
      Object.getOwnPropertyDescriptor(stream, 'isTTY')
    );
    streams.forEach((stream) => setTty(stream, true));
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-notes-'));
    process.env.FRODO_CONFIG_PATH = folder;
    delete process.env.CI;
    delete process.env.FRODO_NO_RELEASE_NOTES;
    // Pin to the one real curated entry: these tests must pass no matter
    // what the live package.json version happens to be (CI bumps it on
    // every build), not only when it coincides with a covered release.
    process.env.FRODO_TEST_RELEASE_VERSION = '5.0.0';
  });

  afterEach(() => {
    process.env = env;
    streams.forEach((stream, index) => {
      if (ttys[index]) Object.defineProperty(stream, 'isTTY', ttys[index]);
      else delete stream.isTTY;
    });
    fs.rmSync(folder, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  /** Runs `frodo <words>` of a small tree and returns what went to stderr. */
  async function run(...words) {
    const program = new Command('frodo');
    registerReleaseNotes(program);
    const leaf = (parent, name) =>
      parent
        .command(name)
        .option('--json')
        .option('-s, --script-friendly')
        .action(() => {});
    leaf(program, 'info');
    leaf(program.command('mcp').command('server'), 'start');
    let written = '';
    // inside Jest, console.error is not process.stderr
    jest.spyOn(console, 'error').mockImplementation((text) => {
      written += `${text}\n`;
    });
    await program.parseAsync(words, { from: 'user' });
    jest.restoreAllMocks();
    return written;
  }

  test('a command for a person carries it, in at most two lines', async () => {
    const written = await run('info');
    expect(written).toContain("run 'frodo --release-notes'");
    expect(written.trimEnd().split('\n').length).toBeLessThanOrEqual(2);
  });

  test.each([
    [['info', '--json']],
    [['info', '--script-friendly']],
    [['mcp', 'server', 'start']],
  ])('%j does not, and counts nothing', async (words) => {
    expect(await run(...words)).toBe('');
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  test.each([0, 1, 2])('stream %i without a terminal', async (index) => {
    setTty(streams[index], false);
    expect(await run('info')).toBe('');
  });

  test('the showings start again for a changed text and for the final release', () => {
    const shows = (version, text) => countRun('notices', version, [text]);
    const five = (version, text) =>
      Array.from({ length: 6 }, () => shows(version, text));
    const first = [true, true, true, true, true, false];

    expect(five('5.0.0-51', 'one')).toEqual(first);
    // the next prerelease with the same text stays quiet
    expect(shows('5.0.0-52', 'one')).toBe(false);
    // a changed text is shown
    expect(five('5.0.0-53', 'two')).toEqual(first);
    // the final release counts afresh, also with the same text
    expect(five('5.0.0', 'two')).toEqual(first);
    // and what another install shows is still remembered
    expect(shows('5.0.0-51', 'one')).toBe(false);
  });

  test('--release-notes counts only before a command, without -v or -h', () => {
    const asks = (...words) => asksForReleaseNotes(['node', 'frodo', ...words]);
    expect(asks('--release-notes')).toBe(true);
    expect(asks('info', '--release-notes')).toBe(false);
    expect(asks('-v', '--release-notes')).toBe(false);
    expect(asks('--release-notes', '--help')).toBe(false);
  });
});

describe('the text of the highlights', () => {
  test('5.0.0 has it', () => {
    expect(highlights['5.0.0'].length).toBeGreaterThan(0);
  });

  test.each(Object.entries(highlights))(
    '%s is short and names what is new before what breaks',
    (_release, lines) => {
      expect(lines.length).toBeLessThanOrEqual(13);
      // one headline may stand first; every other line says which it is
      const items = /^(New|Breaking): /.test(lines[0]) ? lines : lines.slice(1);
      expect(items.filter((line) => !/^(New|Breaking): /.test(line))).toEqual(
        []
      );
      const breaking = items.map((line) => line.startsWith('Breaking: '));
      expect(breaking).toEqual([...breaking].sort((a, b) => a - b));
    }
  );

  test.each([
    ['5.0.0', 0],
    ['v5.0.0', 0],
    ['99.0.0-1', 0],
    // a final release with no highlights is only noticed, never failed:
    // they are optional, never a requirement.
    ['99.0.0', 0],
    ['', 1],
  ])('the release check of %j exits %i', (version, status) => {
    const result = cp.spawnSync(process.execPath, [
      'tools/check-release-highlights.mjs',
      version,
    ]);
    expect(result.status).toBe(status);
  });
});
