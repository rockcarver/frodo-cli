'use strict';
/**
 * A Jest test sequencer that splits the suites over the shards of
 * `jest --shard=i/N` by how long they take, instead of by the hash of their
 * path (Jest's default). The CI `Test` job runs four shards in parallel, one
 * runner each, so the slowest shard sets the wall time of every pull request;
 * a handful of suites of 100 to 370 seconds decide that, and the hash split
 * cannot see them.
 *
 * - Only `shard()` is replaced. `sort()` (failed first, then the order inside
 *   one shard), the cache and everything else stay Jest's. Without `--shard`
 *   this class does nothing, so `npm test` behaves as before.
 * - Longest suite first, each one into the shard with the least load so far
 *   (the "longest processing time" rule). A suite takes its seconds from
 *   `test/jest-timings.json`, or from its file size when the file does not
 *   list it. Ties go by path.
 * - Deterministic: every shard job computes the same split from the same suite
 *   list and the same file, so each suite is in exactly one shard, for any
 *   shard count, whatever the numbers are. The numbers are a hint, never a
 *   fact: a wrong or missing value costs balance, never correctness. That is
 *   why a file that cannot be read only produces a warning.
 * - It prints one line to stderr with the expected load of every shard, and
 *   writes the same facts as JSON to the file named by TIMING_SEQUENCER_REPORT
 *   (the pipeline's step summary reads it).
 *
 * How the file is made and refreshed: docs/PIPELINE.md, "Test".
 */
const fs = require('node:fs');
const path = require('node:path');
const Sequencer = require('@jest/test-sequencer').default;

const TIMINGS_FILE = path.join(__dirname, '..', 'test', 'jest-timings.json');

/**
 * What a suite that the timings file does not list is assumed to cost: this
 * many seconds ...
 */
const BASE_SECONDS = 1;
/**
 * ... plus this many per KB of its file. The file lists only the suites of 2
 * seconds or more, so most absent suites are fast ones (median 1.6 KB, 0.85
 * seconds on average in the first runs); file size predicts the time of the
 * suites that start the CLI many times (fake tenant and PTY suites, r about
 * 0.7) and hardly of any other (r about 0.2 among the absent ones). It is a
 * weak hint, and the quarter second is a choice, not a fit: it puts a large new
 * suite ahead of the small ones. In a simulation over the CI runs, every slope
 * from 0 to 1.5 seconds per KB balanced the shards alike within the noise
 * between runs (docs/PIPELINE.md). The loads that the line prints are for
 * comparing the shards with each other: their sum is larger than the suite
 * time that a run measures.
 */
const SECONDS_PER_KB = 0.25;

const toPosix = (p) => p.split(path.sep).join('/');

/** The seconds that the file lists, by posix path relative to the root. Never throws. */
function readTimings(file) {
  const timings = new Map();
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    process.stderr.write(
      `TimingSequencer: cannot read ${file} (${error.code ?? error.message}); every suite is estimated from its size.\n`
    );
    return timings;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    process.stderr.write(
      `TimingSequencer: ${file} is not valid JSON (${error.message}); every suite is estimated from its size.\n`
    );
    return timings;
  }
  for (const [rel, seconds] of Object.entries(parsed ?? {})) {
    if (
      typeof seconds === 'number' &&
      Number.isFinite(seconds) &&
      seconds >= 0
    ) {
      timings.set(rel, seconds);
    }
  }
  return timings;
}

/**
 * Splits the items over `shardCount` shards. Each item is `{ key, seconds }`;
 * `key` only breaks ties, so the answer does not depend on the order of the
 * input. Returns one `{ load, items }` per shard, in shard order.
 */
function balance(items, shardCount) {
  const order = items
    .map((item, index) => ({ ...item, index }))
    .sort(
      (a, b) =>
        b.seconds - a.seconds ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index)
    );
  const shards = Array.from({ length: shardCount }, () => ({
    load: 0,
    items: [],
  }));
  for (const item of order) {
    let lightest = shards[0];
    for (const shard of shards) {
      if (shard.load < lightest.load) lightest = shard;
    }
    lightest.load += item.seconds;
    lightest.items.push(item);
  }
  return shards;
}

class TimingSequencer extends Sequencer {
  /** Seconds by path, read per call so that a test can swap the file. */
  timings() {
    return readTimings(TIMINGS_FILE);
  }

  shard(tests, { shardIndex, shardCount }) {
    const timings = this.timings();
    let estimated = 0;
    const items = tests.map((test) => {
      const key = path.posix.relative(
        toPosix(test.context.config.rootDir),
        toPosix(test.path)
      );
      let seconds = timings.get(key);
      if (seconds === undefined) {
        const kb = (test.context.hasteFS.getSize(test.path) ?? 0) / 1024;
        seconds = BASE_SECONDS + SECONDS_PER_KB * kb;
        estimated += 1;
      }
      return { key, seconds, test };
    });
    const shards = balance(items, shardCount);
    const mine = shards[shardIndex - 1];
    const loads = shards.map((s) => Math.round(s.load));
    const total = shards.reduce((sum, s) => sum + s.load, 0);
    const share = total > 0 ? (100 * mine.load) / total : 100 / shardCount;
    process.stderr.write(
      `TimingSequencer: shard ${shardIndex}/${shardCount}: ${mine.items.length} of ${items.length} suites, ` +
        `expected load ${loads[shardIndex - 1]} s (${share.toFixed(1)} % of ${Math.round(total)} s; loads ${loads.join(', ')}), ` +
        `${estimated} suite(s) not in test/jest-timings.json, estimated from file size\n`
    );
    if (process.env.TIMING_SEQUENCER_REPORT) {
      fs.writeFileSync(
        process.env.TIMING_SEQUENCER_REPORT,
        `${JSON.stringify({
          shardIndex,
          shardCount,
          suites: mine.items.length,
          suitesInAllShards: items.length,
          expectedSeconds: Math.round(mine.load),
          expectedSecondsOfAllShards: Math.round(total),
          loads,
          estimatedFromSize: estimated,
        })}\n`
      );
    }
    return mine.items.map((item) => item.test);
  }
}

module.exports = TimingSequencer;
module.exports.balance = balance;
module.exports.readTimings = readTimings;
module.exports.BASE_SECONDS = BASE_SECONDS;
module.exports.SECONDS_PER_KB = SECONDS_PER_KB;
