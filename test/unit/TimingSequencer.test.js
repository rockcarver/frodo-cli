import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';

/**
 * tools/TimingSequencer.cjs splits the Jest suites over the shards of the
 * `Test` job in .github/workflows/pipeline.yml (`jest --shard=i/N`). The
 * property that matters is the partition: every suite runs in exactly one
 * shard, whatever the shard count and whatever the timings file says. A suite
 * that falls out of every shard is not run by CI at all, and nothing else
 * would notice. How balanced the shards are is secondary (a hint that costs
 * time, never correctness). docs/PIPELINE.md, "Test".
 */

const require = createRequire(import.meta.url);
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TimingSequencer = require('../../tools/TimingSequencer.cjs');
const Sequencer = require('@jest/test-sequencer').default;

const SHARD_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8];

/** The object Jest hands to `shard()` for one suite. */
function suite(rel, bytes = 2048, rootDir = '/repo') {
  return {
    path: `${rootDir}/${rel}`,
    context: {
      config: { rootDir },
      hasteFS: { getSize: () => bytes },
    },
  };
}

/** A sequencer that reads the given seconds instead of test/jest-timings.json. */
class Fixed extends TimingSequencer {
  constructor(seconds) {
    super({});
    this.seconds = new Map(Object.entries(seconds));
  }

  timings() {
    return this.seconds;
  }
}

const relOf = (test) =>
  path.posix.relative(test.context.config.rootDir, test.path);

/** Every shard of one count, as lists of relative paths. */
function allShards(sequencer, tests, shardCount) {
  return Array.from({ length: shardCount }, (_, i) =>
    sequencer.shard(tests, { shardIndex: i + 1, shardCount }).map(relOf)
  );
}

/** The partition property: the shards together are the whole list, nothing twice. */
function expectPartition(shards, tests) {
  const all = shards.flat();
  expect(all.length).toBe(tests.length);
  expect(new Set(all).size).toBe(all.length);
  expect([...all].sort()).toEqual(tests.map(relOf).sort());
}

/** 120 suites with every kind of number: big, small, equal, and not in the file. */
function fixture() {
  const tests = [];
  const seconds = {};
  for (let i = 0; i < 120; i += 1) {
    const rel = `test/unit/Suite${String(i).padStart(3, '0')}.test.js`;
    tests.push(suite(rel, 1024 * (1 + (i % 17))));
    if (i % 4 !== 3) seconds[rel] = i % 10 === 0 ? 100 + i : 2 + (i % 5) * 3; // 3 in 4 are listed, many equal
  }
  return { tests, seconds };
}

/** Same list, other order: a deterministic shuffle. */
function shuffled(list) {
  return list
    .map((item, i) => ({ item, key: (i * 7919) % 104729 }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

let stderr;
let reportFile;

beforeEach(() => {
  stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  reportFile = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'timing-sequencer-')),
    'report.json'
  );
  process.env.TIMING_SEQUENCER_REPORT = reportFile;
});

afterEach(() => {
  stderr.mockRestore();
  delete process.env.TIMING_SEQUENCER_REPORT;
  fs.rmSync(path.dirname(reportFile), { recursive: true, force: true });
});

const report = () => JSON.parse(fs.readFileSync(reportFile, 'utf8'));

describe('TimingSequencer: the shards are a partition of the suites', () => {
  it.each(SHARD_COUNTS)(
    'puts every suite of a mixed list in exactly one of %i shard(s)',
    (count) => {
      const { tests, seconds } = fixture();
      const shards = allShards(new Fixed(seconds), tests, count);
      expect(shards).toHaveLength(count);
      expectPartition(shards, tests);
      if (count <= tests.length) {
        for (const shard of shards) expect(shard.length).toBeGreaterThan(0);
      }
    }
  );

  it.each(SHARD_COUNTS)(
    'does the same with an empty timings file, %i shard(s)',
    (count) => {
      const { tests } = fixture();
      expectPartition(allShards(new Fixed({}), tests, count), tests);
    }
  );

  it('keeps the whole list in the one shard of a split into one', () => {
    const { tests, seconds } = fixture();
    const [only] = allShards(new Fixed(seconds), tests, 1);
    expect([...only].sort()).toEqual(tests.map(relOf).sort());
  });

  it('handles fewer suites than shards (some shards stay empty, none repeats a suite)', () => {
    const tests = [suite('a.test.js'), suite('b.test.js')];
    expectPartition(allShards(new Fixed({ 'a.test.js': 5 }), tests, 8), tests);
  });

  it('handles an empty list', () => {
    expect(new Fixed({}).shard([], { shardIndex: 1, shardCount: 4 })).toEqual(
      []
    );
  });

  it('puts every suite of the REAL list, with the REAL timings file, in exactly one shard for 1 to 8 shards', () => {
    const listed = spawnSync(
      process.execPath,
      [path.join(ROOT, 'node_modules/jest/bin/jest.js'), '--listTests'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    expect(listed.status).toBe(0);
    const files = listed.stdout.split('\n').filter((l) => l.trim() !== '');
    expect(files.length).toBeGreaterThan(1000);
    const tests = files.map((file) => ({
      path: file,
      context: {
        config: { rootDir: ROOT },
        hasteFS: { getSize: (p) => fs.statSync(p).size },
      },
    }));
    for (const count of SHARD_COUNTS) {
      expectPartition(allShards(new TimingSequencer({}), tests, count), tests);
    }
  }, 120000);
});

describe('TimingSequencer: the split is the same in every shard job', () => {
  it('does not depend on the order of the list, ties included', () => {
    const { tests, seconds } = fixture();
    for (const count of [3, 4, 7]) {
      const a = allShards(new Fixed(seconds), tests, count);
      const b = allShards(new Fixed(seconds), shuffled(tests), count);
      expect(b.map((s) => [...s].sort())).toEqual(a.map((s) => [...s].sort()));
    }
  });

  it('gives the same answer twice', () => {
    const { tests, seconds } = fixture();
    expect(allShards(new Fixed(seconds), tests, 4)).toEqual(
      allShards(new Fixed(seconds), tests, 4)
    );
  });

  it('breaks a tie by path: equal suites go round the shards in path order', () => {
    const tests = ['d', 'b', 'a', 'c'].map((n) => suite(`${n}.test.js`));
    const seconds = Object.fromEntries(tests.map((t) => [relOf(t), 10]));
    expect(allShards(new Fixed(seconds), tests, 2)).toEqual([
      ['a.test.js', 'c.test.js'],
      ['b.test.js', 'd.test.js'],
    ]);
  });
});

describe('TimingSequencer: the balance', () => {
  it('puts the longest suite first and each next one into the lightest shard', () => {
    const tests = ['big', 'mid', 'small1', 'small2', 'small3'].map((n) =>
      suite(`${n}.test.js`)
    );
    const seconds = {
      'big.test.js': 100,
      'mid.test.js': 60,
      'small1.test.js': 40,
      'small2.test.js': 40,
      'small3.test.js': 20,
    };
    const sequencer = new Fixed(seconds);
    // 100 -> shard 1; 60 -> shard 2; 40 (small1) -> shard 2, 60 < 100; 40 (small2) -> shard 1,
    // 100 against 100 goes to the first; 20 -> shard 2, 100 < 140
    expect(allShards(sequencer, tests, 2)).toEqual([
      ['big.test.js', 'small2.test.js'],
      ['mid.test.js', 'small1.test.js', 'small3.test.js'],
    ]);
    sequencer.shard(tests, { shardIndex: 1, shardCount: 2 });
    expect(report().loads).toEqual([140, 120]);
  });

  it('never lets two shards differ by more than the longest suite', () => {
    const { tests, seconds } = fixture();
    const longest = Math.max(...Object.values(seconds));
    for (const count of SHARD_COUNTS) {
      new Fixed(seconds).shard(tests, { shardIndex: 1, shardCount: count });
      const { loads } = report();
      expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(
        longest
      );
    }
  });
});

describe('TimingSequencer: suites that the timings file does not list', () => {
  it('estimates them at one second plus a quarter second per KB, and counts them', () => {
    const tests = [
      suite('known.test.js', 1024),
      suite('unknown.test.js', 40 * 1024),
    ];
    new Fixed({ 'known.test.js': 7 }).shard(tests, {
      shardIndex: 1,
      shardCount: 1,
    });
    expect(report().estimatedFromSize).toBe(1);
    expect(report().expectedSeconds).toBe(7 + 1 + 0.25 * 40);
  });

  it('puts a large unlisted suite ahead of small listed ones (it is probably a new slow suite)', () => {
    const tests = [
      suite('large-new.pty.test.js', 400 * 1024),
      suite('a.test.js'),
      suite('b.test.js'),
    ];
    const shards = allShards(
      new Fixed({ 'a.test.js': 30, 'b.test.js': 30 }),
      tests,
      2
    );
    // 101 s estimated: alone in one shard, the two 30 s suites together in the other
    expect(shards.find((s) => s.includes('large-new.pty.test.js'))).toEqual([
      'large-new.pty.test.js',
    ]);
  });

  it('takes a missing size as zero', () => {
    const test = suite('x.test.js');
    test.context.hasteFS.getSize = () => null;
    new Fixed({}).shard([test], { shardIndex: 1, shardCount: 1 });
    expect(report().expectedSeconds).toBe(1);
  });

  it('ignores listed paths that are not among the suites', () => {
    const { tests, seconds } = fixture();
    const extra = {
      ...seconds,
      'test/unit/Gone.test.js': 9999,
      'src/Removed.test.ts': 500,
    };
    for (const count of [2, 4]) {
      const withExtra = allShards(new Fixed(extra), tests, count);
      expect(withExtra).toEqual(allShards(new Fixed(seconds), tests, count));
      expectPartition(withExtra, tests);
    }
  });
});

describe('TimingSequencer: what it reports', () => {
  it('prints one line to stderr with the loads of every shard', () => {
    const { tests, seconds } = fixture();
    new Fixed(seconds).shard(tests, { shardIndex: 2, shardCount: 4 });
    const lines = stderr.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes('TimingSequencer'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /shard 2\/4: \d+ of 120 suites, expected load \d+ s \(\d+\.\d %/
    );
    expect(lines[0]).toMatch(/loads \d+, \d+, \d+, \d+\)/);
    expect(lines[0]).toMatch(/\d+ suite\(s\) not in test\/jest-timings\.json/);
    expect(lines[0].endsWith('\n')).toBe(true);
  });

  it('writes the same facts as JSON to the file named by TIMING_SEQUENCER_REPORT', () => {
    const { tests, seconds } = fixture();
    const mine = new Fixed(seconds).shard(tests, {
      shardIndex: 3,
      shardCount: 4,
    });
    const facts = report();
    expect(facts).toMatchObject({
      shardIndex: 3,
      shardCount: 4,
      suites: mine.length,
      suitesInAllShards: 120,
    });
    expect(facts.loads).toHaveLength(4);
    expect(facts.loads[2]).toBe(facts.expectedSeconds);
    expect(facts.loads.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(facts.estimatedFromSize).toBe(30);
  });

  it('writes no file when TIMING_SEQUENCER_REPORT is not set', () => {
    delete process.env.TIMING_SEQUENCER_REPORT;
    new Fixed({}).shard([suite('a.test.js')], { shardIndex: 1, shardCount: 1 });
    expect(fs.existsSync(reportFile)).toBe(false);
  });
});

describe('TimingSequencer: only shard() is replaced', () => {
  it('leaves sort(), the cache and the rest to Jest', () => {
    expect(
      Object.getOwnPropertyNames(TimingSequencer.prototype).sort()
    ).toEqual(['constructor', 'shard', 'timings'].sort());
    for (const name of [
      'sort',
      'allFailedTests',
      'cacheResults',
      'hasFailed',
      'time',
    ]) {
      expect(TimingSequencer.prototype[name]).toBe(Sequencer.prototype[name]);
    }
  });

  it('is what package.json tells Jest to use', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
    );
    expect(pkg.jest.testSequencer).toBe('<rootDir>/tools/TimingSequencer.cjs');
    expect(fs.existsSync(path.join(ROOT, 'tools/TimingSequencer.cjs'))).toBe(
      true
    );
    // the base class it extends comes from an explicit devDependency, not from whatever jest brings
    expect(pkg.devDependencies['@jest/test-sequencer']).toMatch(
      /^\d+\.\d+\.\d+$/
    );
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});

describe('readTimings: the file is a hint that can be wrong', () => {
  const { readTimings } = TimingSequencer;
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timings-file-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads seconds by path', () => {
    const file = path.join(dir, 't.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ 'a.test.js': 12.5, 'b.test.js': 0 })
    );
    expect([...readTimings(file)]).toEqual([
      ['a.test.js', 12.5],
      ['b.test.js', 0],
    ]);
  });

  it('warns and goes on when the file is missing', () => {
    expect(readTimings(path.join(dir, 'none.json')).size).toBe(0);
    expect(String(stderr.mock.calls.at(-1)[0])).toContain('cannot read');
  });

  it('warns and goes on when the file is not JSON', () => {
    const file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, '{ "a.test.js": 1,');
    expect(readTimings(file).size).toBe(0);
    expect(String(stderr.mock.calls.at(-1)[0])).toContain('not valid JSON');
  });

  it('skips values that are not a number of seconds', () => {
    const file = path.join(dir, 'odd.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        ok: 3,
        text: '4',
        negative: -1,
        nothing: null,
        list: [1],
        nested: { s: 1 },
      })
    );
    expect([...readTimings(file)]).toEqual([['ok', 3]]);
    fs.writeFileSync(file, 'null');
    expect(readTimings(file).size).toBe(0);
  });

  it('skips a number that JSON.parse turns into Infinity (1e999), which would swallow a whole shard', () => {
    const file = path.join(dir, 'huge.json');
    fs.writeFileSync(file, '{ "ok": 3, "huge": 1e999 }');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).huge).toBe(Infinity);
    expect([...readTimings(file)]).toEqual([['ok', 3]]);
  });
});

describe('test/jest-timings.json', () => {
  const file = path.join(ROOT, 'test/jest-timings.json');
  const text = fs.readFileSync(file, 'utf8');
  const timings = JSON.parse(text);

  it('lists suites by posix path relative to the repository root, with seconds of 2 or more', () => {
    const entries = Object.entries(timings);
    expect(entries.length).toBeGreaterThan(100);
    for (const [rel, seconds] of entries) {
      expect(rel).toMatch(/^(src|test)\/.+\.test\.(js|ts)$/);
      expect(typeof seconds).toBe('number');
      expect(seconds).toBeGreaterThanOrEqual(2);
    }
  });

  it('has sorted keys and the one stable format, so that a refresh shows only what changed', () => {
    const sorted = Object.fromEntries(
      Object.entries(timings).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
    expect(text).toBe(`${JSON.stringify(sorted, null, 2)}\n`);
  });

  it('rounds to 0.1 second, the one decimal that the refresh recipe writes', () => {
    for (const [rel, seconds] of Object.entries(timings)) {
      expect({
        rel,
        tenths: Math.round(seconds * 10) / 10 === seconds,
      }).toEqual({ rel, tenths: true });
    }
  });

  it('is the file that the sequencer reads (a wrong path would split every shard by file size alone)', () => {
    const read = new TimingSequencer({}).timings();
    expect(read.size).toBe(Object.keys(timings).length);
    expect([...read]).toEqual(Object.entries(timings));
  });

  it('holds no timestamp or other field that is not a suite', () => {
    expect(
      Object.keys(timings).filter((k) => !/\.test\.(js|ts)$/.test(k))
    ).toEqual([]);
  });
});
