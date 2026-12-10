import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { summarize, summarizeFiles } from '../../tools/jest-shard-summary.mjs';

/**
 * The line that each `Test` shard writes to its step summary
 * (.github/workflows/pipeline.yml, docs/PIPELINE.md "Test"): it is what lets a
 * maintainer see from the run page whether the four shards are balanced. It
 * reads the file of `jest --json` (which has no perfStats: a suite takes its
 * endTime minus its startTime) and the report of tools/TimingSequencer.cjs.
 * It only reports, so it must never fail.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const T0 = 1_800_000_000_000;

/** The parts of a `jest --json` file that the summary reads. */
const results = {
  startTime: T0,
  numTotalTestSuites: 3,
  numTotalTests: 1234,
  numFailedTests: 2,
  testResults: [
    { name: 'a', startTime: T0 + 1000, endTime: T0 + 101_000 },
    { name: 'b', startTime: T0 + 2000, endTime: T0 + 62_000 },
    { name: 'c', startTime: T0 + 101_000, endTime: T0 + 161_000 },
  ],
};
const plan = {
  shardIndex: 2,
  shardCount: 4,
  suites: 3,
  expectedSeconds: 2275,
  expectedSecondsOfAllShards: 9100,
  loads: [2275, 2275, 2275, 2275],
  estimatedFromSize: 1100,
};

describe('summarize', () => {
  it('prints the counts, the jest time, the suite time and what the sequencer expected', () => {
    const line = summarize(results, plan);
    expect(line.startsWith('- Shard 2 of 4: ')).toBe(true);
    expect(line).toContain('3 suites, 1,234 tests, 2 failed');
    expect(line).toContain('jest 2.7 min (161 s)'); // the last suite ended 161 s after the start
    expect(line).toContain('suite time 220 s'); // 100 + 60 + 60
    expect(line).toContain(
      'sequencer expected 2,275 s, 25.0 % of 9,100 s (1,100 suites estimated from file size)'
    );
    expect(line).not.toContain('\n');
  });

  it('works without the report of the sequencer', () => {
    const line = summarize(results);
    expect(line.startsWith('- Shard: ')).toBe(true);
    expect(line).not.toContain('sequencer');
  });

  it('takes a run without suites as zero seconds', () => {
    expect(
      summarize({
        startTime: T0,
        numTotalTestSuites: 0,
        numTotalTests: 0,
        numFailedTests: 0,
        testResults: [],
      })
    ).toContain('jest 0.0 min (0 s)');
  });
});

describe('summarizeFiles and the command', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shard-summary-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (name, value) => {
    const file = path.join(dir, name);
    fs.writeFileSync(
      file,
      typeof value === 'string' ? value : JSON.stringify(value)
    );
    return file;
  };

  it('reads the two files', () => {
    const line = summarizeFiles(
      write('r.json', results),
      write('p.json', plan)
    );
    expect(line).toContain('Shard 2 of 4');
    expect(line).toContain('suite time 220 s');
  });

  it('says so when the job stopped before Jest wrote its file', () => {
    expect(
      summarizeFiles(
        path.join(dir, 'none.json'),
        path.join(dir, 'none-plan.json')
      )
    ).toContain('No Jest result file');
  });

  it('says so when a file is not JSON, and does not throw', () => {
    expect(summarizeFiles(write('bad.json', '{ "testResults": ['))).toContain(
      'could not be summarized'
    );
  });

  it('leaves out the sequencer when its report is missing', () => {
    const line = summarizeFiles(
      write('r.json', results),
      path.join(dir, 'none-plan.json')
    );
    expect(line).toContain('suite time 220 s');
    expect(line).not.toContain('sequencer');
  });

  it('exits 0 with one line on stdout, also for a missing file (it must not decide the result of the job)', () => {
    const run = (...files) =>
      spawnSync(
        process.execPath,
        [path.join(ROOT, 'tools/jest-shard-summary.mjs'), ...files],
        { encoding: 'utf8' }
      );
    const ok = run(write('r.json', results), write('p.json', plan));
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim().split('\n')).toHaveLength(1);
    expect(ok.stdout).toContain('Shard 2 of 4');
    const missing = run(path.join(dir, 'none.json'));
    expect(missing.status).toBe(0);
    expect(missing.stdout).toContain('No Jest result file');
  });
});
