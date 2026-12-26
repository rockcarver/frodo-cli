import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';
import { ShellHistory } from './ShellHistoryOps';

/**
 * History is one entry per line in a file. A script with line breaks, which
 * the web console produces, must survive a save and a reload as one entry,
 * and history files written before that was possible must read unchanged.
 */

describe('ShellHistory multi-line entries', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-history-'));
    // The library keeps its files under os.homedir()/.frodo. Jest hands tests
    // a copy of process.env, so setting HOME here would not reach the real
    // environment that os.homedir() reads; replace the function instead.
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    // Guard, in beforeEach so that no test body runs if isolation fails:
    // these tests write history files and must never touch the real ~/.frodo.
    if (frodo.utils.getFrodoHome() !== path.join(home, '.frodo')) {
      throw new Error(
        `History tests are not isolated: frodo home is ${frodo.utils.getFrodoHome()}`
      );
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('keeps one entry per distinct input, moved to newest on repeat', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('first');
    history.addLine('second');
    history.addLine('first');
    expect(history.getLines()).toEqual(['first', 'second']);
    // A repeat of the newest entry changes nothing.
    history.addLine('first');
    expect(history.getLines()).toEqual(['first', 'second']);
    // And the file follows suit across a reload.
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toEqual(['first', 'second']);
  });

  it('caps the file at 10k entries, dropping the oldest first', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    for (let i = 0; i < 10_050; i++) history.addLine(`cmd-${i}`);
    const lines = history.getLines(); // newest first
    expect(lines).toHaveLength(10_000);
    // The 50 oldest (cmd-0 .. cmd-49) fell off; the newest and the
    // boundary entries survive.
    expect(lines[0]).toBe('cmd-10049');
    expect(lines).not.toContain('cmd-49');
    expect(lines).toContain('cmd-50');
    // The cap also survives a reload (applied at load time too).
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toHaveLength(10_000);
    expect(reloaded.getLines()[0]).toBe('cmd-10049');
  });

  it('collapses repeats already in the file from an older version', () => {
    const path = `${frodo.utils.getFrodoHome()}/shell-history/tenant_example_com_am.txt`;
    fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    fs.writeFileSync(path, ['dup', 'dup', 'other', 'dup'].join('\n'));
    const history = new ShellHistory('https://tenant.example.com/am');
    expect(history.getLines()).toEqual(['dup', 'other']);
  });

  it('keeps a multi-line script as one entry across a reload', () => {
    const script = 'const a = 1;\nconst b = 2;\na + b';
    const first = new ShellHistory('https://tenant.example.com/am');
    first.addLine('1 + 1');
    first.addLine(script);

    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toEqual([script, '1 + 1']);
  });

  it('stores the file with one line per entry', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('a\nb');
    history.addLine('c');
    const raw = fs.readFileSync(history.getHistoryPath(), 'utf-8');
    expect(raw.split('\n')).toHaveLength(2);
  });

  it('writes a multi-line entry with its metadata as one #h: line', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('a\nb', { ts: 1_700_000_000_000, host: 'h' });
    const raw = fs.readFileSync(history.getHistoryPath(), 'utf-8');
    expect(raw.split('\n')).toHaveLength(1);
    expect(raw).toBe(
      `#h:${JSON.stringify({ text: 'a\nb', id: 1, ts: 1_700_000_000_000, host: 'h' })}`
    );
    // And it reloads with the metadata whole.
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()).toEqual([
      { text: 'a\nb', id: 1, ts: 1_700_000_000_000, host: 'h' },
    ]);
  });

  it('offers single-line entries only to the terminal', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('one');
    history.addLine('two\nlines');
    history.addLine('three');
    expect(history.getLines({ singleLineOnly: true })).toEqual([
      'three',
      'one',
    ]);
    expect(history.getLines()).toHaveLength(3);
  });

  it('reads a history file written before the encoding existed', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    fs.writeFileSync(history.getHistoryPath(), 'old one\nold two\n', 'utf-8');
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toEqual(['old two', 'old one']);
  });

  it('keeps a line that merely starts like an encoded entry', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    fs.writeFileSync(history.getHistoryPath(), '#h:not json\n', 'utf-8');
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toEqual(['#h:not json']);
  });
});

describe('ShellHistory.shared (the web console)', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-history-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    if (frodo.utils.getFrodoHome() !== path.join(home, '.frodo')) {
      throw new Error(
        `History tests are not isolated: frodo home is ${frodo.utils.getFrodoHome()}`
      );
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('writes one file for every connection, not one per host', () => {
    const first = ShellHistory.shared();
    first.addLine('against tenant one');
    const second = ShellHistory.shared();
    second.addLine('against tenant two');
    // The second instance sees the first's entry, and there is exactly
    // one file carrying both.
    expect(second.getLines()).toEqual([
      'against tenant two',
      'against tenant one',
    ]);
    const files = fs.readdirSync(path.join(home, '.frodo', 'shell-history'));
    expect(files).toEqual(['shared-v2.txt']);
  });

  it('folds existing per-host files into the shared one', () => {
    const dir = path.join(home, '.frodo', 'shell-history');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'yyc_dev.txt'),
      'yyc command\nshared command\n',
      'utf-8'
    );
    fs.writeFileSync(
      path.join(dir, 'sox.txt'),
      'sox command\nshared command\n',
      'utf-8'
    );
    const shared = ShellHistory.shared();
    // Per-host order kept, duplicates collapsed. Files are read in
    // directory order (sox before yyc_dev here), so newest overall is
    // yyc's last entry; getLines() hands them back newest-first.
    expect(shared.getLines().sort()).toEqual([
      'shared command',
      'sox command',
      'yyc command',
    ]);
    // A later entry persists to the shared file with everything folded in.
    shared.addLine('new one');
    const again = ShellHistory.shared();
    expect(again.getLines()[0]).toBe('new one');
    expect(again.getLines().sort()).toEqual([
      'new one',
      'shared command',
      'sox command',
      'yyc command',
    ]);
  });
});

describe('ShellHistory entry metadata (ts, host)', () => {
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-history-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    if (frodo.utils.getFrodoHome() !== path.join(home, '.frodo')) {
      throw new Error(
        `History tests are not isolated: frodo home is ${frodo.utils.getFrodoHome()}`
      );
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('stores and reloads ts and host with the text', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('with meta', {
      ts: 1_700_000_000_000,
      host: 'tenant.example.com',
    });
    history.addLine('without meta');
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()).toEqual([
      { text: 'without meta', id: 2 },
      {
        text: 'with meta',
        id: 1,
        ts: 1_700_000_000_000,
        host: 'tenant.example.com',
      },
    ]);
    // getLines is unchanged for the REPL: just the texts.
    expect(reloaded.getLines()).toEqual(['without meta', 'with meta']);
  });

  it('stamps a stable, monotonic id: repeats keep theirs, new ones continue the sequence', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('first');
    history.addLine('second');
    history.addLine('first', { ts: 5 });
    // The repeat kept the id it was born with and spent none (it is not
    // an insertion); the newest new entry holds the highest id.
    expect(history.getEntries().map((e) => e.id)).toEqual([1, 2]);
    // The sequence continues past the file's ids across a reload.
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    reloaded.addLine('third');
    expect(reloaded.getEntries()[0]).toMatchObject({ id: 3 });
  });

  it('writes entries with any metadata (id included) as #h: lines', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('rich one', { ts: 123, host: 'h' });
    history.addLine('id only');
    const raw = fs.readFileSync(history.getHistoryPath(), 'utf-8');
    const lines = raw.split('\n').filter((l) => l.length > 0);
    expect(lines[0]).toBe(
      `#h:${JSON.stringify({ text: 'rich one', id: 1, ts: 123, host: 'h' })}`
    );
    // An id alone is metadata: the rich form is what makes it survive
    // a reload.
    expect(lines[1]).toBe(`#h:${JSON.stringify({ text: 'id only', id: 2 })}`);
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()[0]).toEqual({ text: 'id only', id: 2 });
  });

  it('a repeat moves the entry and refreshes its metadata', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('cmd', { ts: 111, host: 'old.example.com' });
    history.addLine('other');
    history.addLine('cmd', { ts: 222, host: 'new.example.com' });
    // Newest first: the moved repeat is the newest entry, with the id it
    // was born with (the id is the entry's, not the run's).
    expect(history.getEntries()).toEqual([
      { text: 'cmd', id: 1, ts: 222, host: 'new.example.com' },
      { text: 'other', id: 2 },
    ]);
    // The repeat survives a reload with the refreshed metadata.
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()[0]).toEqual({
      text: 'cmd',
      id: 1,
      ts: 222,
      host: 'new.example.com',
    });
  });

  it('a repeat without metadata keeps the metadata it had', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('cmd', { ts: 111, host: 'h' });
    history.addLine('cmd');
    expect(history.getEntries()).toEqual([
      { text: 'cmd', id: 1, ts: 111, host: 'h' },
    ]);
  });

  it('reads a file of bare lines into metadata-less entries', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    fs.writeFileSync(history.getHistoryPath(), 'old one\nold two\n', 'utf-8');
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()).toEqual([
      { text: 'old two' },
      { text: 'old one' },
    ]);
  });

  it('ignores a malformed #h: line, keeping its raw text', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    fs.writeFileSync(history.getHistoryPath(), '#h:{broken\n', 'utf-8');
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getEntries()).toEqual([{ text: '#h:{broken' }]);
  });

  it('a folded per-host entry keeps its file as its host', () => {
    const dir = path.join(home, '.frodo', 'shell-history');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'yyc_dev.txt'), 'yyc command\n', 'utf-8');
    const shared = ShellHistory.shared();
    expect(shared.getEntries()).toEqual([
      { text: 'yyc command', host: 'yyc.dev', id: 1 },
    ]);
    // And it persists stamped, so the fold is one-time.
    shared.addLine('next', { ts: 5, host: 'other' });
    const again = ShellHistory.shared();
    expect(again.getEntries()).toEqual([
      { text: 'next', id: 2, ts: 5, host: 'other' },
      { text: 'yyc command', host: 'yyc.dev', id: 1 },
    ]);
  });

  it('deleteEntry removes exactly the entry named, persisted', () => {
    const history = new ShellHistory('https://tenant.example.com/am');
    history.addLine('first');
    history.addLine('second');
    history.addLine('multi\nline');
    expect(history.deleteEntry('second')).toBe(true);
    expect(history.getLines()).toEqual(['multi\nline', 'first']);
    // The deletion survives a reload: it went to the file.
    const reloaded = new ShellHistory('https://tenant.example.com/am');
    expect(reloaded.getLines()).toEqual(['multi\nline', 'first']);
    // Removing what is not there says so, and changes nothing.
    expect(history.deleteEntry('second')).toBe(false);
    expect(history.deleteEntry('')).toBe(false);
    expect(history.getLines()).toEqual(['multi\nline', 'first']);
  });
});

describe('ShellHistory keeps no secret', () => {
  const HOST = 'https://tenant.example.com/am';
  const CANARY = 'CANARY-made-up-value';
  // a mode is not a thing of Windows
  const itOnPosix = process.platform === 'win32' ? it.skip : it;
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-history-'));
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    if (frodo.utils.getFrodoHome() !== path.join(home, '.frodo')) {
      throw new Error(
        `History tests are not isolated: frodo home is ${frodo.utils.getFrodoHome()}`
      );
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const historyFolder = () => path.join(home, '.frodo', 'shell-history');
  const written = (history: ShellHistory) =>
    fs.readFileSync(history.getHistoryPath(), 'utf-8');
  const modeOf = (file: string) => fs.statSync(file).mode & 0o777;

  it('keeps a typed line without the values of its secrets', () => {
    const history = new ShellHistory(HOST);
    history.addLine(`frodo.login.login({ password: '${CANARY}' })`);
    history.addLine(`frodo esv secret create --value ${CANARY} -i esv-x`);

    expect(written(history)).not.toContain(CANARY);
    expect(history.getLines()).toEqual([
      // typed as a command of frodo: every word from the fourth on is masked
      'frodo esv secret create --value <redacted> -i <redacted>',
      "frodo.login.login({ password: '<redacted>' })",
    ]);
  });

  it('keeps one entry for a line that is typed again', () => {
    const history = new ShellHistory(HOST);
    history.addLine(`x.password = '${CANARY}'`);
    history.addLine('1 + 1');
    history.addLine(`x.password = '${CANARY}'`);

    expect(history.getLines()).toEqual(["x.password = '<redacted>'", '1 + 1']);
  });

  it('masks the lines of the terminal when they replace the history', () => {
    const history = new ShellHistory(HOST);
    history.setLinesFromNewest([`x --password ${CANARY}`, 'older']);

    expect(written(history)).not.toContain(CANARY);
    expect(history.getLines()).toEqual(['x --password <redacted>', 'older']);
  });

  it('deletes the entry of a line that is given as it was typed', () => {
    const history = new ShellHistory(HOST);
    history.addLine(`x --password ${CANARY}`);

    expect(history.deleteEntry(`x --password ${CANARY}`)).toBe(true);
    expect(history.getLines()).toEqual([]);
  });

  it('reads the lines of an earlier version masked, and writes them masked', () => {
    fs.mkdirSync(historyFolder(), { recursive: true });
    const file = path.join(historyFolder(), 'tenant_example_com_am.txt');
    fs.writeFileSync(
      file,
      [
        `x --password ${CANARY}`,
        `#h:${JSON.stringify({ text: `y.secret = '${CANARY}'`, id: 7, host: 'h' })}`,
      ].join('\n')
    );

    const history = new ShellHistory(HOST);
    expect(JSON.stringify(history.getEntries())).not.toContain(CANARY);
    history.addLine('1 + 1');

    expect(fs.readFileSync(file, 'utf-8')).not.toContain(CANARY);
  });

  itOnPosix('writes a new file that only its owner can read', () => {
    const history = new ShellHistory(HOST);
    history.addLine('1 + 1');

    expect(modeOf(history.getHistoryPath())).toBe(0o600);
  });

  itOnPosix('closes a file that others could read', () => {
    fs.mkdirSync(historyFolder(), { recursive: true });
    const file = path.join(historyFolder(), 'tenant_example_com_am.txt');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o644);

    const history = new ShellHistory(HOST);
    expect(modeOf(file)).toBe(0o600);

    fs.chmodSync(file, 0o644);
    history.addLine('new');
    expect(modeOf(file)).toBe(0o600);
  });

  itOnPosix(
    'closes the files of earlier versions that the terminal does not read, and leaves them as they are',
    () => {
      fs.mkdirSync(historyFolder(), { recursive: true });
      const old = ['default.txt', 'shared.txt', 'sox.txt'].map((name) => {
        const file = path.join(historyFolder(), name);
        fs.writeFileSync(file, `x --password ${CANARY}\n`);
        fs.chmodSync(file, 0o644);
        return file;
      });

      // the history of the terminal
      new ShellHistory().addLine('1 + 1');

      for (const file of old) {
        expect(modeOf(file)).toBe(0o600);
        expect(fs.readFileSync(file, 'utf-8')).toBe(`x --password ${CANARY}\n`);
      }
    }
  );

  itOnPosix(
    'folds the per-host files into the shared one masked, and closes them',
    () => {
      fs.mkdirSync(historyFolder(), { recursive: true });
      const old = path.join(historyFolder(), 'sox.txt');
      fs.writeFileSync(old, `x --password ${CANARY}\n`);
      fs.chmodSync(old, 0o644);

      const shared = ShellHistory.shared();

      expect(shared.getLines()).toEqual(['x --password <redacted>']);
      expect(written(shared)).not.toContain(CANARY);
      expect(modeOf(shared.getHistoryPath())).toBe(0o600);
      expect(modeOf(old)).toBe(0o600);
    }
  );
});
